import { areaOf, RequestMetrics } from './request-metrics';

const NOW = 1_800_000_000_000;
const MIN = 60_000;

describe('request metrics', () => {
  it('tells the portals from the patient app', () => {
    expect(areaOf('/api/v1/partner/me')).toBe('partner');
    expect(areaOf('/api/v1/admin/live?x=1')).toBe('admin');
    expect(areaOf('/api/v1/records')).toBe('app');
    expect(areaOf('/api/v1/partnership')).toBe('app');
    expect(areaOf('/health')).toBe('app');
  });

  it('measures one area over its own window', () => {
    const m = new RequestMetrics();
    m.record(900, 200, 'partner', NOW - 20 * MIN);
    m.record(40, 200, 'partner', NOW - 10 * MIN);
    m.record(60, 500, 'partner', NOW - 1_000);
    m.record(5, 200, 'app', NOW - 1_000);

    expect(m.snapshot({ now: NOW })).toMatchObject({ count: 2, perMinute: 2 });
    expect(
      m.snapshot({ now: NOW, area: 'partner', windowMs: 15 * MIN }),
    ).toMatchObject({ count: 2, p95Ms: 60, errorRate: 0.5 });
  });

  it('has nothing to say about a quiet minute', () => {
    const m = new RequestMetrics();
    m.record(40, 200, 'app', NOW - 30 * MIN);
    expect(m.snapshot({ now: NOW })).toMatchObject({ count: 0, p95Ms: 0 });
  });
});
