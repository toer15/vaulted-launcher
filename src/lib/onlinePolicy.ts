/**
 * Providers that may never be used as a season's online route.
 *
 * Project Reboot runs its own launcher, local backend and player-hosted server
 * browser outside VAULTED. VAULTED does not start that backend or launch the
 * project, so Reboot stays out of season routes even though its players can
 * join hosted game servers through Reboot itself.
 */
export const BANNED_ONLINE_PROVIDER_IDS = ['reboot-official', 'reboot', 'echo'] as const

const BANNED_ONLINE_PROVIDERS = new Set<string>(BANNED_ONLINE_PROVIDER_IDS)

export function isBannedOnlineProvider(id: unknown): boolean {
  return typeof id === 'string' && BANNED_ONLINE_PROVIDERS.has(id.trim().toLowerCase())
}
