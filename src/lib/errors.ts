import { ApiClientError } from './api';

export function friendlyApiMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    switch (err.code) {
      case 'daily_quota_exceeded':
        return 'Daily football data limit reached. Please try again tomorrow.';
      case 'provider_rate_limited':
        return 'Football data provider is busy right now. Please try again in a moment.';
      case 'provider_error':
        return 'Football data provider is temporarily unavailable. Please try again shortly.';
      case 'no_eligible_player':
        return 'No player is available for this category right now. Try another category or retry in a moment.';
      case 'room_not_found':
        return 'Room not found. Check the code or create a new room.';
      case 'unauthorized':
        return 'Your session for this room expired. Please rejoin.';
      case 'room_full':
        return 'This room already has two players.';
      case 'room_not_joinable':
        return 'This room cannot be joined right now.';
      case 'match_already_active':
        return 'A match is already active in this room.';
      case 'not_your_turn':
        return 'It is not your turn yet.';
      case 'rate_limited':
        return 'Too many requests. Please wait a moment and try again.';
      case 'rate_limit_unavailable':
        return 'The game service is temporarily unavailable. Please try again shortly.';
      case 'invalid_response':
        return 'The game service returned an invalid response. Please try again.';
      default:
        return fallback;
    }
  }
  return fallback;
}
