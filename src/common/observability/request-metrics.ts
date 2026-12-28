import type { NextFunction, Request, Response } from 'express';

/** Which side of the platform a request came from. */
export type TrafficArea = 'app' | 'partner' | 'admin';

interface Sample {
  at: number;
  ms: number;
  status: number;
  area: TrafficArea;
}

const WINDOW_MS = 60_000;
const KEEP_MS = 15 * 60_000;
const MAX_SAMPLES = 20_000;

/** "/api/v1/partner/me" → "partner". Anything that isn't a portal is the patient app. */
export function areaOf(url: string): TrafficArea {
  const first = /^(?:\/api\/v\d+)?\/([^/?]+)/.exec(url)?.[1];
  return first === 'partner' || first === 'admin' ? first : 'app';
}

/** Rolling view of API traffic over the last minutes: volume, latency and server errors. */
export class RequestMetrics {
  private samples: Sample[] = [];

  record(
    ms: number,
    status: number,
    area: TrafficArea = 'app',
    at = Date.now(),
  ): void {
    this.samples.push({ at, ms, status, area });
    if (this.samples.length > MAX_SAMPLES) this.samples.splice(0, 1_000);
  }

  /** The last minute of all traffic, or of one area over up to 15 minutes. */
  snapshot({
    area,
    windowMs = WINDOW_MS,
    now = Date.now(),
  }: { area?: TrafficArea; windowMs?: number; now?: number } = {}) {
    const old = this.samples.findIndex((s) => s.at >= now - KEEP_MS);
    if (old) this.samples = old < 0 ? [] : this.samples.slice(old);

    const seen = this.samples.filter(
      (s) => s.at >= now - windowMs && (!area || s.area === area),
    );
    const n = seen.length;
    const sorted = seen.map((s) => s.ms).sort((a, b) => a - b);
    const errors = seen.filter((s) => s.status >= 500).length;
    return {
      count: n,
      perMinute: Math.round(n / (windowMs / 60_000)),
      p95Ms: n ? Math.round(sorted[Math.min(n - 1, Math.floor(n * 0.95))]) : 0,
      errorRate: n ? errors / n : 0,
      errors,
    };
  }
}

export const requestMetrics = new RequestMetrics();

export function requestMetricsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const start = process.hrtime.bigint();
  const area = areaOf(req.originalUrl);
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    requestMetrics.record(ms, res.statusCode, area);
  });
  next();
}
