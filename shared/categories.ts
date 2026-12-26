import type { Category } from './types';

/**
 * Launch categories. League IDs/seasons are API-Football identifiers.
 * These should be validated by the provider-coverage spike; they are real,
 * configurable values (not a manually maintained player catalogue).
 */
export const CATEGORIES: Category[] = [
  {
    id: 'world-cup',
    label: 'World Cup',
    description: 'Players who appeared at the 2022 FIFA World Cup.',
    logo: '/categories/world-cup.svg',
    logoAlt: 'FIFA World Cup logo',
    leagueIds: [1], // FIFA World Cup
    seasons: [2022],
    kind: 'cup',
    difficultySource: 'unranked',
  },
  {
    id: 'premier-league',
    label: 'Premier League',
    description: "Players from England's top flight.",
    logo: '/categories/premier-league.svg',
    logoAlt: 'Premier League logo',
    leagueIds: [39],
    seasons: [2022, 2023, 2024],
    kind: 'league',
  },
  {
    id: 'la-liga',
    label: 'La Liga',
    description: "Players from Spain's top flight.",
    logo: '/categories/la-liga.svg',
    logoAlt: 'La Liga logo',
    leagueIds: [140],
    seasons: [2022, 2023, 2024],
    kind: 'league',
  },
  {
    id: 'bundesliga',
    label: 'Bundesliga',
    description: "Players from Germany's top flight.",
    logo: '/categories/bundesliga.svg',
    logoAlt: 'Bundesliga logo',
    leagueIds: [78],
    seasons: [2022, 2023, 2024],
    kind: 'league',
  },
  {
    id: 'europe-top5',
    label: 'European Top 5',
    description: 'Premier League, La Liga, Bundesliga, Serie A, Ligue 1.',
    logo: '/categories/europe-top5.svg',
    logoAlt: 'European Top 5 leagues',
    leagueIds: [39, 140, 78, 135, 61],
    seasons: [2022, 2023, 2024],
    kind: 'league',
  },
  {
    id: 'ucl',
    label: 'UEFA Champions League',
    description: 'Players who appeared in the UCL.',
    logo: '/categories/ucl.svg',
    logoAlt: 'UEFA Champions League logo',
    leagueIds: [2],
    seasons: [2022, 2023, 2024],
    kind: 'cup',
  },
];

export function getCategory(id: string): Category | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function isValidCategoryId(id: string): boolean {
  return CATEGORIES.some((c) => c.id === id);
}
