const TIMEOUT_MS = 1_000;

/** Resolves to the elapsed ms, or null when the call fails or takes too long. */
export async function timed(
  call: () => Promise<unknown>,
): Promise<number | null> {
  const start = process.hrtime.bigint();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      call(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
      }),
    ]);
    return Math.max(
      1,
      Math.round(Number(process.hrtime.bigint() - start) / 1e6),
    );
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
