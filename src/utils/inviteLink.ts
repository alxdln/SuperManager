export function normalizeInviteCode(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  try {
    if (trimmed.includes('code=')) {
      const parsed = new URL(
        trimmed.startsWith('http')
          ? trimmed
          : `https://dummy.local/?${trimmed.split('?').pop() || trimmed}`
      );
      const param = parsed.searchParams.get('code');
      if (param && param.trim()) {
        return param.trim().toUpperCase();
      }
    }
  } catch {
    // Continuam cu normalizarea directa
  }
  return trimmed.toUpperCase();
}

export function extractInviteCodeFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const code = normalizeInviteCode(params.get('code'));
    return code || null;
  } catch {
    return null;
  }
}

export function buildLeagueInviteLink(
  code: string,
  locationObj?: { origin: string; pathname: string }
): string {
  const cleanCode = normalizeInviteCode(code);
  if (!cleanCode) return '';

  const loc =
    locationObj ||
    (typeof window !== 'undefined' && window.location
      ? { origin: window.location.origin, pathname: window.location.pathname }
      : { origin: '', pathname: '/' });

  return `${loc.origin}${loc.pathname}?code=${encodeURIComponent(cleanCode)}`;
}

export function stripInviteCodeFromUrl(href: string): string {
  try {
    const url = new URL(href);
    url.searchParams.delete('code');
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return href;
  }
}
