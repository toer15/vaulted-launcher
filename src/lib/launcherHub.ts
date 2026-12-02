import { SEASON_CATALOGUE, seasonForMajor } from './seasons'
import { isBannedOnlineProvider } from './onlinePolicy'
import type {
  Accent,
  Build,
  GlobalBackend,
  ProviderLiveStatus,
  SeasonInfo,
} from '../types'
import type { ProviderLauncherDetection, ProviderRuntimeProgress } from './launch'

export type HubLauncherStatus = 'ONLINE' | 'DISCORD' | 'VERIFIED' | 'COMMUNITY'

type RuntimeMetadata = NonNullable<GlobalBackend['runtime']> & {
  version?: string
  downloadUrl?: string
  versionUrl?: string
  installerName?: string
  installedExecutables?: string[]
}

export interface HubLauncherRuntime {
  label: string
  version?: string
  downloadUrl?: string
  versionUrl?: string
  installerName?: string
  installedExecutables?: string[]
}

export interface HubLauncher {
  key: string
  providerIds: string[]
  primaryProviderId: string
  runtimeProviderId: string | null
  launcherProviderId: string | null
  name: string
  label: string
  tagline: string
  seasonIds: string[]
  season: SeasonInfo
  seasonTag: string
  supportLine: string
  routeLabel: string
  status: HubLauncherStatus
  safetyLabel: 'Safety Verified' | 'Community Launcher' | 'Community Project'
  installed: boolean
  progress: ProviderRuntimeProgress | null
  discordUrl: string | null
  importable: boolean
  website: string | null
  runtime: HubLauncherRuntime | null
  launcherLabel: string | null
  live: ProviderLiveStatus | null
  accent: Accent
  glyph: string
}

/** Tie-breaker for cards that share a season; the hub itself is chronological. */
const GROUP_ORDER = [
  'era',
  'omen-official',
  'retrac-official',
  'eon',
  'neo',
  'hestia-official',
  'ezfn',
  'stellar',
  'hydro',
  'eclipse-official',
  'interloop',
  'sunset',
  'vex-official',
  'vynx-official',
  'rewind-official',
  'arc',
  'reef',
  'legacy-mp',
  'horizon',
  'chapter-og',
  'evo',
  'venom',
  'slurp',
  'arena',
]

const GROUP_ALIASES: Record<string, string> = {
  era: 'era',
  'era-official': 'era',
  'era-season-1': 'era',
  'omen-official': 'omen-official',
  omen: 'omen-official',
  'retrac-official': 'retrac-official',
  retrac: 'retrac-official',
  eon: 'eon',
  neo: 'neo',
  'hestia-official': 'hestia-official',
  hestia: 'hestia-official',
  ezfn: 'ezfn',
  stellar: 'stellar',
  hydro: 'hydro',
  'eclipse-official': 'eclipse-official',
  interloop: 'interloop',
  sunset: 'sunset',
  'vex-official': 'vex-official',
  'vynx-official': 'vynx-official',
  'rewind-official': 'rewind-official',
  arc: 'arc',
  reef: 'reef',
  'legacy-mp': 'legacy-mp',
  horizon: 'horizon',
  'chapter-og': 'chapter-og',
  evo: 'evo',
  venom: 'venom',
  slurp: 'slurp',
  arena: 'arena',
  crystal: 'crystal',
  meteor: 'meteor',
  fortmp: 'fortmp',
  butterfly: 'butterfly',
  carbon: 'carbon',
  erbium: 'erbium',
  nocturno: 'nocturno',
  'reboot-community': 'reboot-community',
  // Bundled local profiles are the same project as their hosted card. Fold
  // them into it instead of showing a duplicate launcher in the catalog.
  'ezfn-hybrid': 'ezfn',
}

const TAGLINES: Record<string, string> = {
  era: 'The definitive OG experience with a stable, polished client.',
  'omen-official': 'A lightweight, competitive OG launcher.',
  'retrac-official': 'Replay classic Chapter 2 and every build after it.',
  eon: 'A modern, feature-rich launcher for OG and Chapter 2.',
  neo: 'A fast, reliable launcher focused on OG seasons.',
  'hestia-official': 'A faithful classic launcher built for OG fans.',
  ezfn: 'OG Fortnite, rebuilt for instant hosted play.',
  stellar: 'A polished Chapter 2 Season 2 experience.',
  hydro: 'Dive into Chapter 2 Season 5 with a hosted launcher.',
  'eclipse-official': 'Chapter 2 Season 1, back online with a clean launcher.',
  interloop: 'A community launcher for classic Chapter 2 fights.',
  sunset: 'SunSet Studios keeps Chapter 1 Season 5 alive.',
  'vex-official': 'A focused Chapter 1 Season 7 community launcher.',
  'vynx-official': 'Chapter 2 Season 1 with a verified community route.',
  'rewind-official': 'Rewind brings Chapter 4 Season 2 back to the vault.',
  arc: 'A community-first OG Chapter 1 launcher.',
  reef: 'A small, dedicated Chapter 2 Season 1 community.',
  'legacy-mp': 'A classic Chapter 2 Season 1 lobby hub.',
  horizon: 'A community-run Chapter 2 Season 2 route.',
  'chapter-og': 'Chapter 2 Season 2, hosted with the original map and loot.',
  evo: 'Project EVO keeps a Chapter 2 Season 2 route online.',
  venom: 'A Discord community keeping Chapter 4 Season 4 alive.',
  slurp: 'A classic Chapter 2 Season 2 community hub.',
  arena: 'A competitive OG community launcher.',
  crystal: "The Flipped island returns on Crystal's Chapter 3 Season 1 server.",
  meteor: 'A compact UE5 remake of the original Season 3 island.',
  fortmp: 'OG Fortnite fights with a rotating build and anti-cheat.',
  butterfly: 'Portable community launcher for 100+ old Fortnite builds.',
  carbon: 'A community build library and launcher for Chapter 4 and beyond.',
  erbium: 'Open-source universal server tools for classic Fortnite builds.',
  nocturno: 'Preserving the earliest Save the World versions.',
  'reboot-community': 'Many seasons in one launcher, with player-hosted online servers.',
}

// Curated support badges match the verified hosted route shown by each
// project. The underlying provider seasons still drive filtering and routing.
// A card may need to avoid a precise build label when the project's public
// sources disagree. The season and route remain unchanged; only the label is
// made less specific than the shared season build.
const SEASON_TAG_OVERRIDES: Record<string, string> = {
  'chapter-og': 'Ch2 S2 · community build',
}

const SUPPORT_LINES: Record<string, string> = {
  era: 'Supports: Ch1 S6 · Rotating',
  'omen-official': 'Supports: Ch1 S3 · v3.6',
  'retrac-official': 'Supports: Ch2 S4 · v14.60',
  eon: 'Supports: Ch2 S7 · v17.50',
  neo: 'Supports: Ch1 SX · v10.40',
  'hestia-official': 'Supports: Ch1 S2 · v0.1.9',
  hydro: 'Supports: Ch2 S5 · v15.50',
  ezfn: 'Supports: Ch2 S2 · v12.41',
  stellar: 'Supports: Ch2 S2 · v12.41',
  crystal: 'Supports: Ch3 S1 · v19.01',
  meteor: 'Supports: Ch1 S3 · UE5',
  fortmp: 'Supports: Ch1 S7 · rotating',
  butterfly: 'Community build picker · Ch1 S3+',
  carbon: 'Community builds · Ch4 S1+',
  erbium: 'Universal server · Ch1 S3–Ch5',
  nocturno: 'Save the World · v1.8',
  'reboot-community': 'Many seasons · online servers',
}

const DISPLAY_NAMES: Record<string, string> = {
  era: 'Project Era',
  'omen-official': 'Project Omen',
  'retrac-official': 'Project Retrac',
  eon: 'Project Eon',
  neo: 'Project Neo',
  'hestia-official': 'Project Hestia',
  ezfn: 'EZFN',
  stellar: 'Stellar',
  hydro: 'Project Hydro',
  'eclipse-official': 'Project Eclipse',
  interloop: 'Project Interloop',
  sunset: 'Project SunSet',
  'vex-official': 'Project VEX',
  'vynx-official': 'Project VYNX',
  'rewind-official': 'Project Rewind',
  arc: 'Project ARC',
  reef: 'Project Reef',
  'legacy-mp': 'LegacyMP',
  horizon: 'Horizon',
  'chapter-og': 'Project Chapter OG',
  evo: 'Project EVO',
  venom: 'Project Venom',
  slurp: 'Project Slurp',
  arena: 'Project Arena',
  crystal: 'Project Flipped',
  meteor: 'Project Meteor',
  fortmp: 'FortMP',
  butterfly: 'Butterfly Launcher',
  carbon: 'Project Carbon',
  erbium: 'Erbium',
  nocturno: 'Project Nocturno',
  'reboot-community': 'Project Reboot',
}

const CARD_ACCENTS: Record<string, Accent> = {
  era: { from: '#a78bfa', to: '#6d28d9', glow: '#a855f7' },
  'omen-official': { from: '#fb7185', to: '#7c3aed', glow: '#f43f5e' },
  'retrac-official': { from: '#22d3ee', to: '#2563eb', glow: '#22d3ee' },
  eon: { from: '#fbbf24', to: '#b45309', glow: '#fbbf24' },
  neo: { from: '#f472b6', to: '#8b5cf6', glow: '#ec4899' },
  'hestia-official': { from: '#34d399', to: '#047857', glow: '#34d399' },
  ezfn: { from: '#22d3ee', to: '#4f46e5', glow: '#22d3ee' },
  stellar: { from: '#60a5fa', to: '#4338ca', glow: '#60a5fa' },
  hydro: { from: '#38bdf8', to: '#0369a1', glow: '#38bdf8' },
  'eclipse-official': { from: '#c084fc', to: '#4c1d95', glow: '#c084fc' },
  interloop: { from: '#2dd4bf', to: '#1d4ed8', glow: '#2dd4bf' },
  sunset: { from: '#fb923c', to: '#be123c', glow: '#fb923c' },
  'vex-official': { from: '#a3e635', to: '#15803d', glow: '#a3e635' },
  'vynx-official': { from: '#f472b6', to: '#6d28d9', glow: '#f472b6' },
  'rewind-official': { from: '#fb7185', to: '#6d28d9', glow: '#fb7185' },
  arc: { from: '#60a5fa', to: '#7c3aed', glow: '#60a5fa' },
  reef: { from: '#2dd4bf', to: '#0891b2', glow: '#2dd4bf' },
  'legacy-mp': { from: '#94a3b8', to: '#475569', glow: '#94a3b8' },
  horizon: { from: '#f59e0b', to: '#7c3aed', glow: '#f59e0b' },
  'chapter-og': { from: '#22d3ee', to: '#7c3aed', glow: '#22d3ee' },
  evo: { from: '#a3e635', to: '#0f766e', glow: '#a3e635' },
  venom: { from: '#e879f9', to: '#7c3aed', glow: '#e879f9' },
  slurp: { from: '#38bdf8', to: '#6366f1', glow: '#38bdf8' },
  arena: { from: '#f59e0b', to: '#b91c1c', glow: '#f59e0b' },
  crystal: { from: '#c084fc', to: '#7e22ce', glow: '#c084fc' },
  meteor: { from: '#fb923c', to: '#7c2d12', glow: '#fb923c' },
  fortmp: { from: '#fbbf24', to: '#b45309', glow: '#fbbf24' },
  butterfly: { from: '#f472b6', to: '#7e22ce', glow: '#f472b6' },
  carbon: { from: '#94a3b8', to: '#334155', glow: '#94a3b8' },
  erbium: { from: '#34d399', to: '#065f46', glow: '#34d399' },
  nocturno: { from: '#a78bfa', to: '#1e1b4b', glow: '#a78bfa' },
  'reboot-community': { from: '#60a5fa', to: '#1e3a8a', glow: '#60a5fa' },
}

function groupFor(provider: GlobalBackend): string {
  return GROUP_ALIASES[provider.id] ?? provider.id
}

function discordInvite(provider: GlobalBackend): string | null {
  const direct = provider.discordGate?.inviteUrl
  if (direct && /^https:\/\/discord(?:\.gg|\.com)\//i.test(direct)) return direct
  const launch = provider.launchUrl || ''
  if (/^https:\/\/discord(?:\.gg|\.com)\//i.test(launch)) return launch
  const invite = provider.population?.invite
  if (invite) {
    return /^https?:\/\//i.test(invite) ? invite : `https://discord.gg/${invite}`
  }
  return null
}

function seasonForSeasonId(id: string): SeasonInfo | null {
  const match = /^ch(\d{1,2})-s(\d{1,2})$/i.exec(id)
  if (match) {
    const chapter = Number(match[1])
    const season = Number(match[2])
    return (
      SEASON_CATALOGUE.find(
        (entry) => entry.season.chapter === chapter && entry.season.season === season,
      )?.season ?? null
    )
  }
  if (/^ch\d{1,2}-(?:mini|remix)/i.test(id)) {
    return SEASON_CATALOGUE.find((entry) => entry.season.artKey === id)?.season ?? null
  }
  return null
}

function seasonLabel(season: SeasonInfo): string {
  const number =
    season.season === 10 ? 'X' : season.season === 11 ? 'Mini 1' : String(season.season)
  return `Ch${season.chapter} S${number}`
}

function seasonTag(season: SeasonInfo, build: Build | null): string {
  if (!build?.version) return seasonLabel(season)
  const label = season.short.includes('MINI')
    ? `${seasonLabel(season)} · ${build.version}`
    : `${seasonLabel(season)} · ${build.version}`
  return label
}

/** Prefer a real game-player sample, then labelled community presence, over a bare health check. */
function liveCountScore(live: ProviderLiveStatus | null): number {
  if (!live) return 0
  // An online alias always outranks an offline one, even if the latter still
  // carries a stale player sample or its community presence.
  const people = livePeoplePopulation(live)
  if (live.online === true) {
    if (people?.source === 'players') return 8
    if (people?.source === 'community') return 7
    return 4
  }
  if (people?.source === 'players') return 3
  if (people?.source === 'community') return 2
  return 1
}

function statusFor(
  provider: GlobalBackend,
  live: ProviderLiveStatus | null = provider.live ?? null,
): HubLauncherStatus {
  if (
    live?.online === true &&
    (provider.runtime || provider.directLaunch === true || provider.mode === 'global_live')
  ) {
    return 'ONLINE'
  }
  if (provider.launchKind === 'discord' || provider.directLaunch === true) return 'DISCORD'
  if (provider.runtime || provider.launcher || provider.mode === 'global_live') return 'VERIFIED'
  return 'COMMUNITY'
}

/**
 * Collapse provider aliases (era / era-official / era-season-1) into one card,
 * then attach the real bundled season, install state and live download state.
 */
export function buildLauncherCards(
  providers: GlobalBackend[],
  builds: Build[],
  installed: Record<string, boolean>,
  detections: Record<string, ProviderLauncherDetection>,
  progress: Record<string, ProviderRuntimeProgress>,
): HubLauncher[] {
  const groups = new Map<string, GlobalBackend[]>()
  for (const provider of providers) {
    if (provider.id === 'legacy-official') continue
    if (isBannedOnlineProvider(provider.id)) continue
    const key = groupFor(provider)
    const entries = groups.get(key) ?? []
    entries.push(provider)
    groups.set(key, entries)
  }

  const buildById = new Map(builds.map((build) => [build.id, build]))
  const cards: HubLauncher[] = []

  for (const [key, members] of groups) {
    const runtimeOf = (provider: GlobalBackend) => provider.runtime as RuntimeMetadata | undefined
    const primary =
      members.find((provider) => provider.mode === 'global_live') ??
      members.find((provider) => runtimeOf(provider)?.downloadUrl) ??
      members[0]
    if (!primary) continue

    const seasonIds = [...new Set(members.flatMap((provider) => provider.supportedSeasons || []))]
    const seasonBuild =
      seasonIds.map((id) => buildById.get(id)).find((build): build is Build => Boolean(build)) ??
      builds.find((build) =>
        build.onlineProviders?.some((provider) => members.some((member) => member.id === provider.id)),
      ) ??
      null
    const fallbackSeason =
      (seasonIds.length > 0 ? seasonForSeasonId(seasonIds[0]) : null) ??
      seasonForSeasonId('ch1-s1') ??
      seasonForMajor(1)
    const season = seasonBuild?.season ?? fallbackSeason
    const runtimeProvider =
      members.find((provider) => runtimeOf(provider)?.downloadUrl) ??
      members.find((provider) => runtimeOf(provider))
    const launcherProvider = members.find((provider) => provider.launcher)
    const providerIds = members.map((provider) => provider.id)
    const installedNow =
      providerIds.some((id) => installed[id] === true || detections[id]?.installed === true)
    const downloadProgress =
      members
        .map((provider) => progress[provider.id])
        .find((entry): entry is ProviderRuntimeProgress => Boolean(entry && entry.phase !== 'done')) ??
      null
    const live =
      members
        .map((provider) => provider.live)
        .filter((entry): entry is ProviderLiveStatus => Boolean(entry))
        .sort((left, right) => liveCountScore(right) - liveCountScore(left))[0] ??
      null
    const hasRuntime = members.some((provider) => Boolean(runtimeOf(provider)))
    const hasHosted = members.some((provider) => provider.mode === 'global_live')
    const liveCapable =
      hasRuntime || hasHosted || members.some((provider) => provider.directLaunch === true)
    const runtimeMetadata = runtimeProvider ? runtimeOf(runtimeProvider) : undefined
    const runtime = runtimeMetadata
      ? {
          label: runtimeMetadata.label || `${primary.label} Launcher`,
          version: runtimeMetadata.version,
          downloadUrl: runtimeMetadata.downloadUrl,
          versionUrl: runtimeMetadata.versionUrl,
          installerName: runtimeMetadata.installerName,
          installedExecutables: runtimeMetadata.installedExecutables,
        }
      : null
    const launcherLabel = launcherProvider?.launcher?.label ?? runtime?.label ?? null
    const discordUrl =
      members.map(discordInvite).find(Boolean) ??
      null
    const importable = members.some(
      (provider) => provider.discordGate?.communityVerified === true,
    )
    const displayName = DISPLAY_NAMES[key] ?? (primary.name || primary.label)
    const siblings = Math.max(0, seasonIds.length - 1)
    const displaySeasonTag = SEASON_TAG_OVERRIDES[key] ?? seasonTag(season, seasonBuild)

    cards.push({
      key,
      providerIds,
      primaryProviderId: primary.id,
      runtimeProviderId: runtimeProvider?.id ?? null,
      launcherProviderId: launcherProvider?.id ?? null,
      name: displayName,
      label: primary.label,
      tagline: TAGLINES[key] ?? `${displayName} keeps a classic Fortnite season online.`,
      seasonIds,
      season,
      seasonTag: displaySeasonTag,
      supportLine:
        SUPPORT_LINES[key] ??
        (seasonIds.length > 0
          ? `Supports: ${displaySeasonTag}${siblings > 0 ? ` · +${siblings}` : ''}`
          : 'Verified launcher'),
      routeLabel:
        hasRuntime || hasHosted
          ? 'Hosted launcher route'
          : members.some((provider) => Boolean(provider.launcher))
            ? 'Community launcher · detected after install'
            : 'Community project · link only',
      status: statusFor(primary, liveCapable ? live : null),
      safetyLabel: hasRuntime || hasHosted
        ? 'Safety Verified'
        : members.some((provider) => Boolean(provider.launcher))
          ? 'Community Launcher'
          : 'Community Project',
      installed: installedNow,
      progress: downloadProgress,
      discordUrl,
      importable,
      website: primary.website ?? null,
      runtime,
      launcherLabel,
      live,
      accent: CARD_ACCENTS[key] ?? season.accent,
      glyph: displayName
        .replace(/^Project\s+/i, '')
        .slice(0, 1)
        .toUpperCase(),
    })
  }

  const order = new Map(GROUP_ORDER.map((id, index) => [id, index]))
  return cards.sort((left, right) => {
    // The hub is ordered by the season each launcher represents, oldest first.
    // The curated order only breaks a tie between two projects on one season.
    return (
      left.season.chapter - right.season.chapter ||
      left.season.season - right.season.season ||
      (order.get(left.key) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(right.key) ?? Number.MAX_SAFE_INTEGER) ||
      left.name.localeCompare(right.name)
    )
  })
}

export interface LivePeopleSample {
  count: number
  source: 'players' | 'community'
}

/** The best positive population sample a provider (or alias group) reports. */
export function livePeoplePopulation(live: ProviderLiveStatus | null): LivePeopleSample | null {
  if (!live) return null
  if (typeof live.players === 'number' && live.players > 0) {
    return { count: live.players, source: 'players' }
  }
  if (typeof live.communityPlayers === 'number' && live.communityPlayers > 0) {
    return { count: live.communityPlayers, source: 'community' }
  }
  return null
}

/**
 * The population the online tab qualifies and sorts on. Cards may still show
 * labelled community presence for an offline server; this helper deliberately
 * returns zero there because that launcher is not online.
 */
export function launcherOnlinePopulation(launcher: HubLauncher): number {
  const live = launcher.live
  if (live?.online !== true) return 0
  return livePeoplePopulation(live)?.count ?? 0
}

/** Every launcher that currently has people playing or active in its community. */
export function launcherHasPeopleOnline(launcher: HubLauncher): boolean {
  return launcherOnlinePopulation(launcher) > 0
}

/**
 * In-game players across launchers that are actually online. An offline
 * launcher's cached population is never added to a live total, even when the
 * stale sample still carries a positive count.
 */
export function livePlayerTotal(launchers: HubLauncher[]): number {
  let total = 0
  for (const launcher of launchers) {
    if (launcher.live?.online !== true) continue
    const players = launcher.live.players
    if (typeof players === 'number' && Number.isFinite(players) && players > 0) {
      total += Math.floor(players)
    }
  }
  return total
}

export function launcherSeasonLabel(id: string): string {
  return seasonForSeasonId(id)?.label ?? id
}

export function launcherFilterMatch(
  launcher: HubLauncher,
  filter: 'all' | 'og' | 'chapter2' | 'modern' | 'installed' | 'direct' | 'discord',
): boolean {
  if (filter === 'installed') return launcher.installed
  if (filter === 'direct') {
    return Boolean(launcher.runtime?.downloadUrl || launcher.runtime?.versionUrl)
  }
  if (filter === 'discord') return Boolean(launcher.discordUrl)
  if (filter === 'og') return launcher.season.chapter === 1
  if (filter === 'chapter2') return launcher.season.chapter === 2
  if (filter === 'modern') return launcher.season.chapter >= 3
  return true
}
