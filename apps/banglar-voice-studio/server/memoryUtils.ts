export function getBdtTimestamp(date = new Date()): string {
  const bdtMs = date.getTime() + 6 * 60 * 60 * 1000;
  const bdt = new Date(bdtMs);
  return `${bdt.toISOString().slice(0, 19)}+06:00`;
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  const va = BigInt('0x' + a);
  const vb = BigInt('0x' + b);
  let diff = va ^ vb;
  let dist = 0;
  while (diff > 0n) {
    dist += Number(diff & 1n);
    diff >>= 1n;
  }
  return dist;
}

export function tokenizeForDedup(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2),
  );
}

export function computeJaccardOverlap(a: string, b: string): number {
  const setA = tokenizeForDedup(a);
  const setB = tokenizeForDedup(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const tok of setA) {
    if (setB.has(tok)) overlap++;
  }
  return overlap / Math.max(1, setA.size + setB.size - overlap);
}
