import type { GlobalBackend } from '../types'

export type SeasonInstallRoute = 'archive' | 'launcher' | 'provider' | 'none'

export interface SeasonInstallSource {
  downloadUrl?: string
  providerBuild?: { buildId?: string } | null
}

/**
 * Who installs this exact season build.
 *
 * An official launcher with runtime metadata can fetch its live build itself.
 * A Discord community advertises the build it runs but only distributes it as
 * a file, a direct-launch route has no launcher download API, and a rotating
 * launcher that is live on another season no longer carries this one. Those
 * install VAULTED's exact verified archive and then hand the folder back to
 * the community launcher for Play. EZFN and Stellar publish their exact build
 * as a launcher archive, not as a VAULTED manifest, so they take the same
 * verified-build download and then launch through their native online client.
 * A local or self-hosted route is never a valid destination and never reaches
 * this decision.
 */
export function seasonInstallRoute(
  provider: GlobalBackend | null | undefined,
  seasonId: string,
  source: SeasonInstallSource | null | undefined,
): SeasonInstallRoute {
  // Until live status confirms the launcher is on this season, do not assume a
  // rotating launcher still carries an older build. The archive is exact.
  // The clarified rule permits archives only for verified hosted communities.
  // An unverified Discord row must never become an install route by accident.
  if (provider?.directLaunch === true && provider.communityVerified !== true) {
    return 'none'
  }
  // A rotating provider only owns the season it is live on. If that season is
  // known and different, or cannot be confirmed at all, do not download a
  // build the launcher cannot consume; leave the card on Add Build instead.
  const liveSeasonId = provider?.live?.liveSeasonId
  if (provider?.liveSeason && liveSeasonId !== seasonId) return 'none'
  const launcherOwnsBuild = Boolean(
    provider && provider.directLaunch !== true && provider.runtime,
  )
  if (source?.downloadUrl && !launcherOwnsBuild) return 'archive'
  if (source?.providerBuild) return 'provider'
  const hasLauncher = Boolean(
    provider &&
      provider.directLaunch !== true &&
      (provider.mode === 'external' ||
        provider.external === true ||
        provider.runtime ||
        provider.launcher),
  )
  return hasLauncher ? 'launcher' : 'none'
}
