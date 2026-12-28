const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

const initials = (s: string) =>
  s
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .toLowerCase();

/**
 * The ways a test may be written: "Complete Blood Count (CBC)" is also "CBC".
 * Other brackets stay part of the name, so "CT scan (chest)" and "X-ray
 * (chest)" never match.
 */
export function testKeys(names: (string | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    if (!name?.trim()) continue;
    out.add(plain(name));
    const [, before, inside] = /^([^()]+)\(([^()]+)\)\s*$/.exec(name) ?? [];
    if (!before) continue;
    if (
      initials(before) === plain(inside) ||
      initials(inside) === plain(before)
    ) {
      out.add(plain(before));
      out.add(plain(inside));
    }
  }
  out.delete('');
  return out;
}

export const sameTest = (a: Set<string>, b: Set<string>) =>
  [...a].some((k) => b.has(k));
