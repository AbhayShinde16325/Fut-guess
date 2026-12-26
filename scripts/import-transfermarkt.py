"""Import the public Transfermarkt snapshot into the existing Supabase catalog.

Run from the repository root after downloading the four public CSV files to
.cache/transfermarkt. Defaults to a local preview; pass --apply to upsert.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATA = Path('.cache/transfermarkt')
PROVIDER = 'transfermarkt'
NOW = datetime.now(timezone.utc).isoformat()
COMPETITIONS: dict[str, tuple[str, int]] = {
    'GB1': ('premier-league', 39),
    'ES1': ('la-liga', 140),
    'L1': ('bundesliga', 78),
    'IT1': ('europe-top5', 135),
    'FR1': ('europe-top5', 61),
    'CL': ('ucl', 2),
    'FIWC': ('world-cup', 1),
}
TOP5_CODES = {'GB1', 'ES1', 'L1', 'IT1', 'FR1'}
SEASONS = {2022, 2023, 2024}


def read_env() -> dict[str, str]:
    result: dict[str, str] = {}
    for file in (Path('.env'),):
        if not file.exists():
            continue
        for line in file.read_text(encoding='utf-8-sig').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            result[key.strip()] = value.strip().strip('"\'')
    result.update({k: v for k, v in os.environ.items() if k in {'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'}})
    return result


def csv_rows(filename: str):
    with gzip.open(DATA / filename, 'rt', encoding='utf-8-sig', newline='') as file:
        yield from csv.DictReader(file)


def normalize(value: str) -> str:
    import unicodedata
    value = ''.join(c for c in unicodedata.normalize('NFKD', value) if not unicodedata.combining(c))
    value = ''.join(c.lower() if c.isalnum() and c.isascii() else (' ' if c.isspace() or not c.isascii() or not c.isalnum() else '') for c in value)
    return ' '.join(value.split())


def accepted_answers(parts: list[str]) -> list[str]:
    answers: set[str] = set()
    for part in parts:
        normalized = normalize(part)
        if not normalized:
            continue
        answers.add(normalized)
        tokens = normalized.split()
        if len(tokens) >= 2:
            first, last = tokens[0], tokens[-1]
            answers.add(f'{first} {last}')
            answers.update(tokens)
    return sorted(answers)


def load_clubs() -> dict[str, str]:
    path = DATA / 'clubs.csv.gz'
    if not path.exists():
        return {}
    return {r['club_id']: r.get('name', '') for r in csv_rows('clubs.csv.gz') if r.get('club_id')}


def build_rows() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    games: dict[str, tuple[str, int]] = {}
    for row in csv_rows('games.csv.gz'):
        try:
            season = int(row.get('season') or 0)
        except ValueError:
            continue
        code = row.get('competition_id', '')
        # Transfermarkt labels the 2022 World Cup by the preceding season.
        if code == 'FIWC' and season == 2021:
            season = 2022
        if code in COMPETITIONS and season in SEASONS:
            games[row['game_id']] = (code, season)

    clubs = load_clubs()
    aggregate: dict[tuple[str, str, int, int], dict[str, Any]] = {}
    for row in csv_rows('appearances.csv.gz'):
        game = games.get(row.get('game_id', ''))
        player_id = row.get('player_id', '')
        if not game or not player_id:
            continue
        code, season = game
        category_id, league_id = COMPETITIONS[code]
        groups = [(category_id, league_id)]
        if code in TOP5_CODES:
            groups.append(('europe-top5', 0))
        for category, league in groups:
            key = (player_id, category, league, season)
            stat = aggregate.setdefault(key, {'appearances': 0, 'minutes': 0, 'teams': Counter()})
            stat['appearances'] += 1
            try:
                stat['minutes'] += int(row.get('minutes_played') or 0)
            except ValueError:
                pass
            team = clubs.get(row.get('player_club_id', ''), '')
            if team:
                stat['teams'][team] += 1

    players: list[dict[str, Any]] = []
    player_ids: set[str] = set()
    profile_by_id: dict[str, dict[str, str]] = {}
    for row in csv_rows('players.csv.gz'):
        raw_id = row.get('player_id', '').strip()
        name = (row.get('name') or '').strip()
        if not raw_id or not name:
            continue
        player_id = f'tm-{raw_id}'
        player_ids.add(raw_id)
        profile_by_id[player_id] = row
        first = (row.get('first_name') or '').strip() or None
        last = (row.get('last_name') or '').strip() or None
        answers = accepted_answers([name, ' '.join(x for x in (first, last) if x)])
        image = (row.get('image_url') or '').strip()
        players.append({
            'provider': PROVIDER,
            'provider_player_id': player_id,
            'name': name,
            'firstname': first,
            'lastname': last,
            'normalized_name': normalize(name),
            'photo_source_url': image if image.startswith(('https://', 'http://')) else None,
            'accepted_answers': answers,
            'last_seen_at': NOW,
            'updated_at': NOW,
        })

    stats: list[dict[str, Any]] = []
    for (raw_id, category, league_id, season), values in aggregate.items():
        if raw_id not in player_ids:
            continue
        profile = profile_by_id.get(f'tm-{raw_id}', {})
        stats.append({
            'provider': PROVIDER,
            'provider_player_id': f'tm-{raw_id}',
            'category_id': category,
            'league_id': league_id,
            'season': season,
            'appearances': values['appearances'],
            'minutes': values['minutes'],
            'lineups': None,
            'team_name': values['teams'].most_common(1)[0][0] if values['teams'] else profile.get('current_club_name') or None,
            'position': profile.get('sub_position') or profile.get('position') or None,
            'nationality': profile.get('country_of_citizenship') or None,
            'last_seen_at': NOW,
            'updated_at': NOW,
        })
    return players, stats


def request_json(base: str, key: str, table: str, rows: list[dict[str, Any]], conflict: str) -> None:
    query = urllib.parse.urlencode({'on_conflict': conflict})
    url = f'{base}/rest/v1/{table}?{query}'
    body = json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    req = urllib.request.Request(url, data=body, method='POST', headers={
        'apikey': key,
        'Authorization': f'Bearer {key}',
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal',
    })
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                if res.status not in (200, 201, 204):
                    raise RuntimeError(f'{table} returned HTTP {res.status}')
                return
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 4:
                raise RuntimeError(f'Failed writing {table} batch after retries: {error}') from error
            time.sleep(2 ** attempt)


def upload(base: str, key: str, table: str, rows: list[dict[str, Any]], conflict: str) -> None:
    batches = [rows[i:i + 500] for i in range(0, len(rows), 500)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(request_json, base, key, table, batch, conflict) for batch in batches]
        for index, future in enumerate(as_completed(futures), 1):
            future.result()
            if index % 10 == 0 or index == len(futures):
                print(f'{table}: completed {index}/{len(futures)} batches')


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--apply', action='store_true', help='upsert rows into Supabase (default: preview only)')
    args = parser.parse_args()
    required = ['players.csv.gz', 'appearances.csv.gz', 'games.csv.gz', 'competitions.csv.gz']
    missing = [name for name in required if not (DATA / name).exists()]
    if missing:
        raise SystemExit(f'Missing dataset files in {DATA}: {", ".join(missing)}')
    players, stats = build_rows()
    print(f'prepared: {len(players):,} players, {len(stats):,} category/league/season stats')
    print('categories:', dict(Counter(row['category_id'] for row in stats)))
    print('players with photo URL:', sum(bool(row['photo_source_url']) for row in players))
    if not args.apply:
        print('preview only; rerun with --apply to write to Supabase')
        return
    env = read_env()
    base = (env.get('SUPABASE_URL') or env.get('VITE_SUPABASE_URL') or '').rstrip('/')
    key = env.get('SUPABASE_SERVICE_ROLE_KEY', '')
    if not base or not key:
        raise SystemExit('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .env or environment')
    upload(base, key, 'football_players', players, 'provider,provider_player_id')
    upload(base, key, 'football_player_stats', stats, 'provider,provider_player_id,league_id,season')
    print('Transfermarkt catalog upsert completed.')


if __name__ == '__main__':
    main()
