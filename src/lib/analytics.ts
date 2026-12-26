type AnalyticsEvent =
  | 'room_create_clicked'
  | 'room_join_clicked'
  | 'room_started_viewed'
  | 'match_completed_viewed'
  | 'match_technical_failure_viewed'
  | 'quota_error_viewed';

export function trackEvent(payload: {
  event: AnalyticsEvent;
  categoryId?: string;
  mode?: 'online' | 'same_device';
}): void {
  void fetch('/api/analytics/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Best-effort analytics only
  });
}
