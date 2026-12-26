import { getSupabaseAdmin } from './supabaseAdmin.js';
import { notFound } from './http.js';
import type { PublicMatchState, PublicPlayer, PublicRematchState, PublicRoomState } from '../../shared/types.js';

type RoomRow = { id: string; room_code: string; category_id: string; status: string; mode: 'online' | 'same_device'; created_at: string; created_by_player_id: string | null };
type PlayerRow = { id: string; player_number: 1 | 2; display_name: string; connection_status: 'connected' | 'disconnected'; is_creator: boolean };
type MatchRow = {
  id: string; room_id: string; category_id: string; status: 'active' | 'completed' | 'draw' | 'technical_failure';
  current_player_id: string; turn_number: number; turn_started_at: string; turn_deadline_at: string;
  current_provider_player_id: string; current_display_name: string; current_image_url: string | null;
  winner_player_id: string | null; end_reason: 'wrong_answer' | 'timeout' | 'disconnect' | 'technical_failure' | null;
  round_count: number;
};

export async function getPublicRoomState(roomCode: string, playerId: string): Promise<PublicRoomState> {
  const supabase = getSupabaseAdmin();
  const normalizedCode = roomCode.trim().toUpperCase();

  const { data: room, error: roomError } = await supabase
    .from('rooms')
    .select('id, room_code, category_id, status, mode, created_at, created_by_player_id')
    .eq('room_code', normalizedCode)
    .maybeSingle();
  if (roomError) throw roomError;
  if (!room) throw notFound('Room not found');
  const roomRow = room as RoomRow;

  const [playersRes, matchRes, rematchRes] = await Promise.all([
    supabase
      .from('room_players')
      .select('id, player_number, display_name, connection_status, is_creator')
      .eq('room_id', roomRow.id)
      .order('player_number', { ascending: true }),
    supabase
      .from('matches')
      .select('id, room_id, category_id, status, current_player_id, turn_number, turn_started_at, turn_deadline_at, current_provider_player_id, current_display_name, current_image_url, winner_player_id, end_reason, round_count')
      .eq('room_id', roomRow.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('rematch_requests')
      .select('requested_by_player_id, category_id, status')
      .eq('room_id', roomRow.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (playersRes.error) throw playersRes.error;
  if (matchRes.error) throw matchRes.error;
  if (rematchRes.error) throw rematchRes.error;

  const playerRows = (playersRes.data ?? []) as PlayerRow[];
  const you = playerRows.find((p) => p.id === playerId);
  if (!you) throw notFound('Player not found in room');

  const matchRow = (matchRes.data as MatchRow | null) ?? null;

  let publicMatch: PublicMatchState | null = null;
  if (matchRow) {
    const { data: turns, error: turnsError } = await supabase
      .from('match_turns')
      .select('player_id, is_correct, status')
      .eq('match_id', matchRow.id);
    if (turnsError) throw turnsError;

    const correctAnswersByPlayer: Record<string, number> = {};
    for (const p of playerRows) correctAnswersByPlayer[p.id] = 0;
    let totalTurnsCompleted = 0;
    for (const t of (turns ?? []) as Array<{ player_id: string; is_correct: boolean | null; status: string }>) {
      if (t.status === 'correct') {
        correctAnswersByPlayer[t.player_id] = (correctAnswersByPlayer[t.player_id] ?? 0) + 1;
        totalTurnsCompleted += 1;
      } else if (t.status === 'incorrect' || t.status === 'timeout') {
        totalTurnsCompleted += 1;
      }
    }

    const showName = matchRow.status !== 'active';

    publicMatch = {
      id: matchRow.id,
      roomId: matchRow.room_id,
      categoryId: matchRow.category_id,
      status: matchRow.status,
      currentPlayerId: matchRow.current_player_id,
      turnNumber: matchRow.turn_number,
      turnStartedAt: matchRow.turn_started_at,
      turnDeadlineAt: matchRow.turn_deadline_at,
      roundCount: matchRow.round_count,
      winnerPlayerId: matchRow.winner_player_id,
      endReason: matchRow.end_reason,
      currentProviderPlayerId: matchRow.current_provider_player_id ?? null,
      currentImageUrl: matchRow.current_image_url,
      currentPlayerName: showName ? matchRow.current_display_name : null,
      correctAnswersByPlayer,
      totalTurnsCompleted,
    };
  }

  const rematch = rematchRes.data;

  const pendingRematch: PublicRematchState | null = rematch
    ? {
        requestedByPlayerId: (rematch as { requested_by_player_id: string }).requested_by_player_id,
        categoryId: (rematch as { category_id: string }).category_id,
        status: 'pending',
      }
    : null;

  const publicPlayers: PublicPlayer[] = playerRows.map((p) => ({
    id: p.id,
    playerNumber: p.player_number,
    displayName: p.display_name,
    connectionStatus: p.connection_status,
    isCreator: p.is_creator,
  }));

  return {
    room: {
      id: roomRow.id,
      roomCode: roomRow.room_code,
      categoryId: roomRow.category_id,
      status: roomRow.status as PublicRoomState['room']['status'],
      mode: (roomRow.mode ?? 'online') as PublicRoomState['room']['mode'],
      createdAt: roomRow.created_at,
    },
    players: publicPlayers,
    match: publicMatch,
    pendingRematch,
    you: {
      playerId: you.id,
      playerNumber: you.player_number,
      isCreator: you.is_creator,
    },
  };
}
