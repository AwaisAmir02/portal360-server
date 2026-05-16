/** Extract bare email addresses from RFC-style header values (e.g. `Name <a@b.com>`). */
export function parseEmailAddresses(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angle = trimmed.match(/<([^>]+)>/);
    const email = (angle?.[1] ?? trimmed).trim().toLowerCase();
    if (!email.includes('@')) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

export function parseEmailAddressList(values: string[] | null | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values ?? []) {
    for (const email of parseEmailAddresses(value)) {
      if (!seen.has(email)) {
        seen.add(email);
        out.push(email);
      }
    }
  }
  return out;
}
