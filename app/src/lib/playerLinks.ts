/**
 * Build a routed player profile URL that preserves fallback display metadata
 * in query params for entries where a numeric EntitySport player ID is unavailable.
 */
export function buildPlayerProfilePath(
  playerId?: number | string | null,
  playerName?: string | null,
  teamName?: string | null
): string {
  const rawId = playerId !== undefined && playerId !== null ? String(playerId).trim() : '';
  const hasValidId = rawId !== '' && rawId !== '0';
  const basePath = hasValidId ? `/player/${encodeURIComponent(rawId)}` : '/player';

  const params = new URLSearchParams();
  const cleanName = (playerName || '').trim();
  const cleanTeam = (teamName || '').trim();
  if (cleanName) params.set('name', cleanName);
  if (cleanTeam) params.set('team', cleanTeam);

  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}
