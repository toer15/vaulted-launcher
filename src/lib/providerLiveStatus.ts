import type { ProviderLiveStatus } from '../types'

/**
 * Normalize the untrusted main-process status map for the renderer.
 *
 * In-game `players` remain gated on `online`; Discord presence does not. A
 * discovery-only project can be offline as a game server while its community
 * still has a live public presence count, and that count must survive the
 * bridge without ever being treated as players or as proof the server is up.
 */
export function normalizeProviderLiveStatuses(
  result: unknown,
): Record<string, ProviderLiveStatus> {
  if (!result || typeof result !== 'object') return {}
  const statuses: Record<string, ProviderLiveStatus> = {}
  for (const [providerId, value] of Object.entries(result)) {
    const raw = value as Partial<ProviderLiveStatus>
    if (!providerId || typeof raw !== 'object' || raw === null) continue
    const online = raw.online === true
    const players = raw.players === null ? Number.NaN : Number(raw.players)
    const communityPlayers =
      raw.communityPlayers === null ? Number.NaN : Number(raw.communityPlayers)
    const hasPlayers = online && Number.isFinite(players) && players >= 0
    const hasCommunityPlayers = Number.isFinite(communityPlayers) && communityPlayers >= 0
    const servers = Number(raw.servers)
    const pingMs = Number(raw.pingMs)
    const populationSource =
      raw.populationSource === 'provider' ||
      raw.populationSource === 'discord' ||
      raw.populationSource === 'directory'
        ? raw.populationSource
        : undefined
    statuses[providerId] = {
      providerId,
      online,
      players: hasPlayers ? Math.floor(players) : undefined,
      communityPlayers: hasCommunityPlayers ? Math.floor(communityPlayers) : undefined,
      populationSource: hasPlayers || hasCommunityPlayers ? populationSource : undefined,
      populationLabel:
        typeof raw.populationLabel === 'string' && raw.populationLabel.trim()
          ? raw.populationLabel.trim().slice(0, 32)
          : undefined,
      populationExpected: raw.populationExpected === true ? true : undefined,
      populationMissing: raw.populationMissing === true ? true : undefined,
      servers: online
        ? Number.isFinite(servers) && servers > 0
          ? Math.floor(servers)
          : 1
        : 0,
      pingMs: Number.isFinite(pingMs) && pingMs >= 0 ? Math.round(pingMs) : undefined,
      liveSeasonId:
        typeof raw.liveSeasonId === 'string' && /^ch\d{1,2}-s\d{1,2}$/.test(raw.liveSeasonId)
          ? raw.liveSeasonId
          : undefined,
      reason:
        typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim().slice(0, 240) : undefined,
      checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : new Date().toISOString(),
    }
  }
  return statuses
}
