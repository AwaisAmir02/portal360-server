/** Parses strings like 15m, 7d, 24h, 3600 (seconds) into seconds for Redis TTL. */
export function parseDurationToSeconds(input: string): number {
  const trimmed = input.trim();
  const asNum = Number(trimmed);
  if (!Number.isNaN(asNum) && asNum > 0 && /^\d+$/.test(trimmed)) {
    return asNum;
  }
  const m = trimmed.match(/^(\d+)\s*(ms|s|m|h|d|w)$/i);
  if (!m) {
    return 7 * 24 * 60 * 60;
  }
  const n = parseInt(m[1], 10);
  const u = m[2].toLowerCase();
  const mult: Record<string, number> = {
    ms: 0.001,
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
    w: 604800,
  };
  const sec = Math.ceil(n * (mult[u] ?? 60));
  return Math.max(1, sec);
}
