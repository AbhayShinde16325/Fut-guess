type PerformanceMetricName =
  | 'start_to_image_visible_ms'
  | 'guess_to_state_visible_ms'
  | 'image_load_ms'
  | 'image_load_failure'
  | 'LCP'
  | 'CLS'
  | 'INP';

type RouteName = 'home' | 'play' | 'practice' | 'room' | 'other';
type DeviceType = 'mobile' | 'desktop';
type Measurement = { name: PerformanceMetricName; value: number; route: RouteName; device: DeviceType };

const sampled = Math.random() < 0.1;
const measurements: Measurement[] = [];
let flushTimer: number | undefined;
let initialized = false;

function routeName(): RouteName {
  const path = window.location.pathname;
  if (path === '/') return 'home';
  if (path === '/play') return 'play';
  if (path === '/practice') return 'practice';
  if (/^\/room\/[^/]+$/i.test(path)) return 'room';
  return 'other';
}

function deviceType(): DeviceType {
  return window.matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop';
}

function flush(): void {
  if (flushTimer !== undefined) window.clearTimeout(flushTimer);
  flushTimer = undefined;
  if (!sampled || measurements.length === 0) return;

  const context = measurements[0]!;
  const batch: Measurement[] = [];
  for (let index = measurements.length - 1; index >= 0 && batch.length < 16; index -= 1) {
    const metric = measurements[index]!;
    if (metric.route === context.route && metric.device === context.device) {
      batch.unshift(metric);
      measurements.splice(index, 1);
    }
  }
  const body = JSON.stringify({
    event: 'performance_sample',
    route: context.route,
    device: context.device,
    measurements: batch.map(({ name, value }) => ({ name, value })),
  });
  const payload = new Blob([body], { type: 'application/json' });
  if (navigator.sendBeacon?.('/api/analytics/event', payload)) {
    if (measurements.length && flushTimer === undefined) flushTimer = window.setTimeout(flush, 15_000);
    return;
  }
  void fetch('/api/analytics/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {});
  if (measurements.length && flushTimer === undefined) flushTimer = window.setTimeout(flush, 15_000);
}

export function recordPerformanceMetric(name: PerformanceMetricName, value: number, route = routeName()): void {
  if (!sampled || !Number.isFinite(value) || value < 0) return;
  measurements.push({ name, value: Math.min(value, 60_000), route, device: deviceType() });
  if (measurements.length >= 16) {
    flush();
  } else if (flushTimer === undefined) {
    flushTimer = window.setTimeout(flush, 15_000);
  }
}

export function initPerformanceMonitoring(): void {
  if (initialized || !sampled || typeof window === 'undefined') return;
  initialized = true;
  const vitalsRoute = routeName();
  void import('web-vitals').then(({ onCLS, onINP, onLCP }) => {
    onLCP((metric) => recordPerformanceMetric('LCP', metric.value, vitalsRoute));
    onCLS((metric) => recordPerformanceMetric('CLS', metric.value, vitalsRoute));
    onINP((metric) => recordPerformanceMetric('INP', metric.value, vitalsRoute));
    window.addEventListener('pagehide', flush);
  }).catch(() => {
    // Performance reporting must never affect gameplay.
  });
}

