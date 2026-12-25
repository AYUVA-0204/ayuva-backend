import { ConflictException } from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { dayKey, dayStart } from '../hospital/clock';

const DAY = 86_400_000;

/**
 * Creates a record with today's next number, e.g. BR-261225-0004. Two people
 * saving at once collide on the unique index and the later one takes the next
 * number. `create` gets the number to save under.
 */
export async function withNextNo<T>(
  model: Model<any>,
  providerId: Types.ObjectId,
  prefix: string,
  create: (no: string) => Promise<T>,
): Promise<T> {
  const now = new Date();
  const start = dayStart(now);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const count = await model.countDocuments({
      providerId,
      createdAt: { $gte: start, $lt: new Date(start.getTime() + DAY) },
    });
    const no = `${prefix}-${dayKey(now)}-${String(count + 1 + attempt).padStart(4, '0')}`;
    try {
      return await create(no);
    } catch (err) {
      if (!isDuplicate(err, no)) throw err;
    }
  }
  throw new ConflictException('Too many at once — try again');
}

/** A duplicate-key error, optionally only for the given value. */
export function isDuplicate(err: unknown, value?: string): boolean {
  const e = err as { code?: number; keyValue?: Record<string, unknown> };
  if (e?.code !== 11000) return false;
  return !value || Object.values(e.keyValue ?? {}).includes(value);
}
