import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { ActiveBuildCard } from './components/ActiveBuildCard'
import { AutoFixView, type AutoFixEntryView } from './components/AutoFixView'
import { HubCommunityView } from './components/HubCommunityView'
import { HubDownloadsView } from './components/HubDownloadsView'
import { HubHome } from './components/HubHome'
import { HubLaunchersView } from './components/HubLaunchersView'
import { HubLibraryView } from './components/HubLibraryView'
import { HubSidebar } from './components/HubSidebar'
import { HubTitleBar } from './components/HubTitleBar'
import { AddBuildDialog } from './components/AddBuildDialog'
import { CommunityLauncherPanel } from './components/CommunityLauncherPanel'
import { ConnectAccountModal } from './components/ConnectAccountModal'
import { LauncherSignInModal } from './components/LauncherSignInModal'
import { SignInModal } from './components/SignInModal'
import { BuildDrawer } from './components/BuildDrawer'
import { FriendsView } from './components/FriendsView'
import { ItemShopView } from './components/ItemShopView'
import { LibraryRail } from './components/LibraryRail'
import { SettingsView } from './components/SettingsView'
import { ToastStack } from './components/Toast'
import { TopBar } from './components/TopBar'
import { artKeyFor } from './lib/art'
import {
  repairAutoFix,
  scanAutoFix,
  subscribeAutoFixProgress,
  type AutoFixTarget,
} from './lib/autoFix'
import { fetchFriends, type LobbyInfo } from './lib/friends'
import {
  mergeLobbies,
  ONLINE_UNAVAILABLE_MESSAGE,
  onlineIsPlayable,
  playModesForBuilds,
  providerCanAutoRoute,
  routeExternalServer,
  seasonLabelForId,
  isLocalEngine,
  isRemoteServer,
} from './lib/playMode'
import {
  clearOnlineLobby,
  publishOnlineLobby,
  subscribeOnlineService,
  type OnlineStatus,
} from './lib/onlineService'
import { LaunchAttemptTracker } from './lib/joinFallback'
import {
  canDownloadBuilds,
  cancelDownload,
  checkInstalledBuilds,
  checkLauncherAuth,
  cleanupBuildStorage,
  closeBuildProcess,
  deleteBuild,
  deleteLauncherLibraryBuild,
  adoptProviderLauncher,
  detectProviderLauncher,
  fetchCommunityLauncherStatus,
  fetchProviderRuntimeStatus,
  getBuildSize,
  hasNativeBridge,
  importCommunityLauncherFile,
  installProviderRuntime,
  installSeasonInLauncher,
  launchBuild,
  launchOnlineProvider,
  openAndTrackDiscordInvite,
  openBuildFolder,
  pauseDownload,
  pickCommunityLauncherFile,
  pickExistingBuildFolder,
  pickInstallDir,
  recordLauncherAccount,
  removeProviderLauncher,
  resolveBuildFolder,
  sameBuildVersion,
  scanInstalledBuilds,
  scanLauncherAccounts,
  scanLauncherLibraryBuilds,
  startDownload,
  syncProviderBuild,
  subscribeBuildExit,
  subscribeCommunityBuildLinked,
  subscribeCompanionGameStarted,
  subscribeCompanionGameTimeout,
  subscribeCompanionPlayAttention,
  subscribeDownloadProgress,
  subscribeJoinFailed,
  stopProviderLauncher,
  subscribeProviderLauncherExit,
  subscribeProviderRuntimeProgress,
  subscribeProviderSessionExpired,
  verifyBuildFiles,
  type CompanionDownloadResult,
  type LauncherAuthStatus,
  type LauncherLibraryBuild,
  type LauncherScanResult,
  type ProviderLauncherDetection,
  type ProviderRuntimeProgress,
  type ProviderRuntimeStatus,
} from './lib/launch'
import { clearSession as clearNetworkSession } from './lib/network'
import { isBannedOnlineProvider } from './lib/onlinePolicy'
import {
  clearSession,
  fetchActive,
  fetchCommunityDirectory,
  fetchManifest,
  fetchMe,
  fetchProviderLiveStatuses,
  loadSession,
  normalizeProviderId,
  saveSession,
  sendHeartbeat,
  signOut,
  type BuildManifest,
  type CommunityDirectoryEntry,
  type CommunityProviderStatus,
  type CommunityServer,
  type RiftSession,
} from './lib/network'
import { accentForChapter, buildFromPath, executableFor, folderNameOf } from './lib/seasons'
import { buildSeasonManifest, runtimeProfileFor } from './lib/manifest'
import {
  buildLauncherCards,
  launcherHasPeopleOnline,
  type HubLauncher,
} from './lib/launcherHub'
import type { HubView } from './lib/hubView'
import {
  applyProfilesToBuilds,
  emptyProfiles,
  loadProfiles,
  matchBuildFromFolder,
  persistProfiles,
  pickDefaultBuildsRoot,
  profileExecutableFor,
  profileProviderLabelFor,
  profileKeyForBuild,
  withDetectedBuilds,
  withInstalledBuild,
  withoutBuildProfile,
  type DetectedBuild,
  type ProfilesFile,
} from './lib/profiles'
import { seasonInstallRoute } from './lib/installRoute'
import { companionLaunchPayload, isCustomExecutable } from './lib/companionLaunch'
import { loadCloudSettings, persistCloudSettings, readLocalCloudSettings, type CloudSettings } from './lib/cloudSettings'
import { normalizeCloudUrl, resolveCloudSource, type CloudSourceMode } from './lib/cloudSource'
import {
  parseProviderAccountIssue,
  parseProviderBuildIssue,
  type ProviderBuildIssue,
} from './lib/providerErrors'
import defaultBuilds from './assets/builds.json'
import providerFixture from '../resources/providers/provider.json'
import { buildForSeason, ensureAllSeasons, seedBuilds, sortBuilds } from './lib/sampleBuilds'
import { loadState, saveState, uid } from './lib/storage'
import { useItemShop } from './lib/useItemShop'
import { inventoryItemsFor, SHOP_CATALOG } from './lib/shop'
import type {
  Account,
  Build,
  BuildExitInfo,
  BuildState,
  BuildVerifyReport,
  DownloadState,
  DiscordGate,
  GlobalBackend,
  LaunchPhase,
  ProviderAuthStatus,
  ProviderBuild,
  ProviderLiveStatus,
  SeasonDownloadMode,
  SeasonInfo,
  ToastMessage,
} from './types'

const PROFILE = { outfit: 'Renegade Raider', level: 87, cosmetics: 214 }
const APP_VERSION = __APP_VERSION__
// Browser previews have no preload bridge. Keep the real bundled catalog so the
// hub can be reviewed without inventing a parallel demo dataset; Electron still
// replaces it with the live runtime catalog as soon as IPC is available.
const PREVIEW_PROVIDERS = (providerFixture.providers as Array<Record<string, unknown>>).map(
  (provider) => ({
    ...provider,
    communityVerified: provider.communityVerified === true,
    discordGate: provider.discordGate
      ? {
          providerId: provider.id,
          communityVerified: provider.communityVerified === true,
          ...(provider.discordGate as Record<string, unknown>),
        }
      : undefined,
    supportedSeasons: Array.isArray(provider.seasons) ? provider.seasons : [],
  }),
) as unknown as GlobalBackend[]
const TOAST_TTL = 4200

function lobbyAddress(address: string): string {
  return String(address || '')
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .split('/')[0]
}

function lobbyTarget(address: string): { host: string; port: number } | null {
  const value = lobbyAddress(address)
  if (!value) return null
  const split = value.lastIndexOf(':')
  const host = (split > 0 ? value.slice(0, split) : value).replace(/^\[|\]$/g, '')
  const port = Number(split > 0 ? value.slice(split + 1) : '') || 7777
  return host ? { host, port } : null
}

const PROVIDER_BRAND_PATTERN = /\b(?:Project Era|EZFN Hybrid|EZFN|Stellar|Retrac|Reboot|Eon|Hydro|Interloop|Crystal|SunSet Studios|SunSet|ARC|Era)\b/gi

function nativeMessage(message: string): string {
  return message.replace(PROVIDER_BRAND_PATTERN, 'online service')
}

/** One sentence for the download toast about the season's other launcher. */
function updateProviderSet(
  current: Set<string>,
  providerIds: string[],
  active: boolean,
): Set<string> {
  const next = new Set(current)
  for (const providerId of providerIds) {
    if (!providerId) continue
    if (active) next.add(providerId)
    else next.delete(providerId)
  }
  return next
}

/** Installed seasons that belong to the launcher the player chose. */
function seasonsForLauncher(
  launcher: HubLauncher,
  builds: Build[],
  installed: Record<string, boolean>,
): Build[] {
  const providerIds = new Set(launcher.providerIds)
  return builds.filter((build) => {
    if (!installed[build.id] || build.placeholder) return false
    // A build remembers the launcher whose library supplied it. Respect that
    // exact owner so deleting launcher A never removes a shared season that
    // was actually downloaded through launcher B.
    if (build.launcherProviderId) return providerIds.has(build.launcherProviderId)
    const providers = build.onlineProviders ?? (build.onlineProvider ? [build.onlineProvider] : [])
    return providers.some((provider) => providerIds.has(provider.id))
  })
}

function companionDownloadNote(companion?: CompanionDownloadResult): string {
  if (!companion) return ''
  if (companion.visible === false) {
    return `${companion.label} could not open its launcher window. Press Play to try again; if it stays closed, open ${companion.label} from All Launchers.`
  }
  if (companion.signInRequired) {
    return `${companion.label} needs a one-time sign-in. Press Play to open it, sign in, and it can then download and play this season online.`
  }
  if (companion.started) {
    return `${companion.label} is open and starting its own prepare/download. Press Play if it needs a one-time sign-in.`
  }
  if (!companion.installed) {
    return companion.installSource === 'official'
      ? `${companion.label} could not be installed automatically — check the connection, then press Play Season to retry.`
      : `${companion.label} is not on this PC yet; install it from its Discord download channel and Play Season will pick it up automatically.`
  }
  if (companion.error) {
    return `${companion.label} is installed but could not start automatically — open it once, then press Play Season.`
  }
  return ''
}

const MANUAL_SERVERS_KEY = 'vaulted.manualServers.v1'

interface ManualServerRecord {
  host: string
  port: number
  name: string
  seasonId: string
  addedAt: number
  pingMs?: number
  /** last 10-second reachability probe; a failed probe removes the row */
  online?: boolean
  lastSeen?: number
}

function readManualServers(): Record<string, ManualServerRecord[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(MANUAL_SERVERS_KEY) || '{}') as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const result: Record<string, ManualServerRecord[]> = {}
    for (const [seasonId, entries] of Object.entries(raw as Record<string, unknown>)) {
      if (!/^ch\d{1,2}(?:-s\d{1,2}|-remix|-mini\d+)$/.test(seasonId) || !Array.isArray(entries)) continue
      const valid = entries
        .filter((entry): entry is ManualServerRecord => {
          if (!entry || typeof entry !== 'object') return false
          const candidate = entry as Partial<ManualServerRecord>
          return (
            typeof candidate.host === 'string' &&
            /^[A-Za-z0-9.-]{1,253}$/.test(candidate.host) &&
            Number.isInteger(candidate.port) &&
            (candidate.port ?? 0) > 0 &&
            (candidate.port ?? 0) <= 65535
          )
        })
        .slice(0, 50)
      if (valid.length > 0) result[seasonId] = valid
    }
    return result
  } catch {
    return {}
  }
}

function saveManualServers(value: Record<string, ManualServerRecord[]>): void {
  try {
    localStorage.setItem(MANUAL_SERVERS_KEY, JSON.stringify(value))
  } catch {
    /* storage disabled */
  }
}

function manualServerOptions(
  entries: Record<string, ManualServerRecord[]>,
): CommunityServer[] {
  const servers: CommunityServer[] = []
  for (const [seasonId, records] of Object.entries(entries)) {
    for (const record of records) {
      servers.push({
        id: `manual:${seasonId}:${record.host}:${record.port}`,
        name: record.name || record.host,
        username: 'saved',
        address: `${record.host}:${record.port}`,
        host: record.host,
        port: record.port,
        buildId: seasonId,
        seasonId,
        label: null,
        public: record.online !== false,
        updated: new Date(record.lastSeen ?? record.addedAt).toISOString(),
        freshForMs: 0,
        playersKnown: false,
        pingMs: record.pingMs,
        providerId: 'manual',
        providerLabel: 'Saved IP',
        source: 'manual',
        sourceLabel: 'Saved IP',
        external: true,
      })
    }
  }
  return servers
}

function relayServer(lobby: LobbyInfo): CommunityServer | null {
  const target = lobbyTarget(lobby.address)
  if (!target) return null
  return {
    ...lobby,
    id: `relay:${lobby.address}`,
    name: lobby.label || `${lobby.username || 'VAULTED'} lobby`,
    host: target.host,
    port: target.port,
    providerId: 'vaulted',
    providerLabel: 'VAULTED',
    source: 'vaulted-relay',
    sourceLabel: 'VAULTED Public',
    external: false,
  }
}

interface VerifyJob {
  id: string
  phase: 'running' | 'done'
  report?: BuildVerifyReport
  error?: string
  step?: 'game' | 'repair' | 'routing' | 'session' | 'done'
  label?: string
  progress?: number
}

/** Only VAULTED-managed downloads can be checked against the builds root. */
function isManagedBuild(build: Build, rootOverride?: string): boolean {
  if (/vaulted launcher[\\/]+builds[\\/]/i.test(build.path)) return true
  if (!rootOverride || !build.path) return false
  const target = build.path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  const root = rootOverride.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return Boolean(root) && (target === root || target.startsWith(`${root}\\`))
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'a moment'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

function initialsFor(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/[\s_.-]+/)
    .filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return (parts[0] || 'VA').slice(0, 2).toUpperCase()
}

/** Short actionable summary of a failed build verification. */
function verificationSummary(report: BuildVerifyReport): string {
  const groups: Array<[string, string[]]> = [
    ['Runtime', report.issues.runtime],
    ['Missing', report.issues.missing],
    ['Empty', report.issues.empty],
    ['Unreadable', report.issues.unreadable],
    ['Temp files', report.issues.temp],
    ['Corrupt', report.issues.corrupt],
  ]
  const first = groups.find(([, paths]) => paths.length > 0)
  return first
    ? `${report.issueCount} problem${report.issueCount === 1 ? '' : 's'} found. ${first[0]}: ${first[1][0]}`
    : 'Build health check failed.'
}

interface AccountPrompt {
  build: Build
  provider: GlobalBackend
  server?: {
    host: string
    port: number
    name?: string
    seasonId?: string | null
    fallback?: boolean
  }
}

interface LauncherSignInPrompt {
  providerId: string
  label: string
  seasonLabel: string
  verifiable: boolean
  signedIn: boolean | null
}

export default function App() {
  const [builds, setBuilds] = useState<Build[]>(() => {
    const persisted = loadState()
    return sortBuilds(persisted && persisted.builds.length > 0 ? ensureAllSeasons(persisted.builds) : seedBuilds())
  })
  const buildsRef = useRef<Build[]>(builds)
  buildsRef.current = builds
  const [activeId, setActiveId] = useState<string | null>(() => loadState()?.activeId ?? null)
  const [profiles, setProfiles] = useState<ProfilesFile>(() => emptyProfiles())
  const profilesRef = useRef<ProfilesFile>(profiles)
  profilesRef.current = profiles
  const [profilesLoaded, setProfilesLoaded] = useState(false)
  const [phase, setPhase] = useState<LaunchPhase>('idle')
  const [installed, setInstalled] = useState<Record<string, boolean>>({})
  // The real build inside each installed folder (Engine/Build/Build.version or
  // the client's FileVersion). A card that moved from 3.0 to 3.6 must not keep
  // launching the 3.0 folder just because the folder exists.
  const [buildVersions, setBuildVersions] = useState<Record<string, string>>({})
  const buildVersionCache = useRef(new Map<string, string>())
  const [diskSizes, setDiskSizes] = useState<Record<string, number>>({})
  const requestedDiskSizes = useRef(new Set<string>())
  const [downloads, setDownloads] = useState<Record<string, DownloadState>>({})
  const [runtimeStatuses, setRuntimeStatuses] = useState<Record<string, ProviderRuntimeStatus>>({})
  const runtimeInstallRef = useRef<string | null>(null)
  const [launcherDetections, setLauncherDetections] = useState<
    Record<string, ProviderLauncherDetection>
  >({})
  // A provider is "checking" only while its first probe is in flight. Storing
  // the completed answer lets the card suppress a false Install flash without
  // leaving a missing launcher stuck behind a spinner forever.
  const [launcherChecks, setLauncherChecks] = useState<Record<string, boolean>>({})
  const [runtimeProgress, setRuntimeProgress] = useState<Record<string, ProviderRuntimeProgress>>({})
  const [launcherImportBusy, setLauncherImportBusy] = useState<Record<string, boolean>>({})
  const [launcherImportError, setLauncherImportError] = useState<
    Record<string, string | null>
  >({})
  const pausedDownloadIds = useRef(new Set<string>())
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [hubRunningProviders, setHubRunningProviders] = useState<Set<string>>(
    () => new Set(),
  )
  const [hubClosingKey, setHubClosingKey] = useState<string | null>(null)
  const [hubDeletingKey, setHubDeletingKey] = useState<string | null>(null)
  const launcherProviderGroupsRef = useRef<Record<string, string[]>>({})
  const [runningId, setRunningId] = useState<string | null>(null)
  // A season can be owned by an external launcher rather than a game process
  // that VAULTED spawned. Keep that session visible so it can be stopped from
  // the same card and is cleared when the launcher or its game exits.
  const [externalLauncher, setExternalLauncher] = useState<{
    providerId: string
    buildId: string
    pid: number | null
  } | null>(null)
  const externalLauncherRef = useRef<typeof externalLauncher>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [view, setView] = useState<HubView>('home')
  const [hubImportLauncher, setHubImportLauncher] = useState<HubLauncher | null>(null)
  const [friendRequests, setFriendRequests] = useState(0)
  const [verifyJobs, setVerifyJobs] = useState<Record<string, VerifyJob>>({})
  // Auto-Fix runs outside the season card so one pass can cover every
  // downloaded season without changing its play route.
  const [autoFixEntries, setAutoFixEntries] = useState<Record<string, AutoFixEntryView>>({})
  const [autoFixScanning, setAutoFixScanning] = useState(false)
  const [autoFixScanLabel, setAutoFixScanLabel] = useState<string | null>(null)
  const [autoFixFixingAll, setAutoFixFixingAll] = useState(false)
  const autoFixBusyRef = useRef(false)
  const autoFixScannedRef = useRef(false)
  const launchHealthChecked = useRef<Set<string>>(new Set())
  const [launchFailure, setLaunchFailure] = useState<{
    id: string
    message: string
    local?: boolean
    verificationUrl?: string
    providerId?: string
    /** Era's game-file integrity rejection, including its live build version */
    buildIssue?: ProviderBuildIssue
  } | null>(null)
  const [launchStage, setLaunchStage] = useState<string | null>(null)
  const localSessionRef = useRef<string | null>(null)
  // Play can await a fresh directory scan; this prevents a double-click from
  // starting a second launch while the first scan is still in flight.
  const communityDiscoveryInFlight = useRef(false)
  const verificationPromises = useRef(new Map<string, Promise<VerifyJob | null>>())
  const autoVerifiedIds = useRef(new Set<string>())
  // Assigned after startBuild is defined; the one-click live-build repair
  // finishes in an effect once its download state has cleared.
  const startBuildRef = useRef<
    | ((
        build: Build,
        join?: { host: string; port: number },
        options?: { promptOnEmpty?: boolean; forceProviderId?: string },
      ) => Promise<void>)
    | null
  >(null)
  const pendingProviderLaunchRef = useRef<{
    build: Build
    forceProviderId?: string
  } | null>(null)
  // Assigned after the verifier is defined; startBuild needs the preflight but
  // is declared earlier in the component, so it reads through this ref.
  const runBuildVerificationRef = useRef<
    ((build: Build, options?: { automatic?: boolean }) => Promise<VerifyJob | null>) | null
  >(null)

  const [session, setSession] = useState<RiftSession | null>(() => loadSession())
  const providerOnly = Boolean(session?.providerOnly)
  const [manifest, setManifest] = useState<BuildManifest | null>(() => defaultBuilds as BuildManifest)
  const [sourcesStatus, setSourcesStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [sourcesError, setSourcesError] = useState<string | null>(null)
  const [activeCounts, setActiveCounts] = useState<Record<string, number>>({})
  const [onlineLobbies, setOnlineLobbies] = useState<LobbyInfo[]>([])
  const [communityServers, setCommunityServers] = useState<CommunityServer[]>([])
  const [providerCatalog, setProviderCatalog] = useState<GlobalBackend[]>(() =>
    hasNativeBridge() ? [] : PREVIEW_PROVIDERS,
  )
  const [providerLiveStatus, setProviderLiveStatus] = useState<Record<string, ProviderLiveStatus>>({})
  const [providerLiveChecked, setProviderLiveChecked] = useState(false)
  const [providerLiveError, setProviderLiveError] = useState(false)
  const [communityStatuses, setCommunityStatuses] = useState<CommunityProviderStatus[]>([])
  const [providerBuilds, setProviderBuilds] = useState<Record<string, ProviderBuild[]>>({})
  const [manualServers, setManualServers] = useState<Record<string, ManualServerRecord[]>>(() =>
    readManualServers(),
  )
  // OAuth sessions are encrypted on disk by Electron main; the renderer only
  // receives a signed-in flag and display name.
  const [providerAuthStatus, setProviderAuthStatus] = useState<Record<string, ProviderAuthStatus>>({})
  const providerAuthRef = useRef<Record<string, ProviderAuthStatus>>({})
  providerAuthRef.current = providerAuthStatus
  const [signInOpen, setSignInOpen] = useState(false)
  // A hosted season that needs an account link opens this native prompt before
  // Play. The actual sign-in page stays in VAULTED's own secure BrowserWindow.
  const [accountPrompt, setAccountPrompt] = useState<AccountPrompt | null>(null)
  const [accountBusy, setAccountBusy] = useState(false)
  const [accountError, setAccountError] = useState<string | null>(null)
  const accountPromptRef = useRef(false)
  // The season's own launcher owns its account. This popup opens that
  // launcher, waits for sign-in, then resumes the same season download.
  const [launcherSignIn, setLauncherSignIn] = useState<LauncherSignInPrompt | null>(null)
  const [launcherSignInBusy, setLauncherSignInBusy] = useState(false)
  const [launcherSignInOpened, setLauncherSignInOpened] = useState(false)
  const [launcherSignInError, setLauncherSignInError] = useState<string | null>(null)
  /** one completion path closes the launcher once, even if poll and continue race */
  const launcherSignInCompletingRef = useRef(false)
  const launcherConfirmedRef = useRef<Set<string>>(new Set())
  const [launcherConfirmedIds, setLauncherConfirmedIds] = useState<string[]>([])
  const [launcherAuthStatuses, setLauncherAuthStatuses] = useState<
    Record<string, LauncherAuthStatus | null>
  >({})
  const [launcherAuthChecked, setLauncherAuthChecked] = useState<string[]>([])
  const [launcherScan, setLauncherScan] = useState<LauncherScanResult | null>(null)
  const [launcherScanBusy, setLauncherScanBusy] = useState(false)
  const launcherScanRequestedRef = useRef(false)
  // Holds the Play that opened the account prompt until the provider session
  // has rendered into app state. The resume then re-enters startBuild instead
  // of bypassing VAULTED's sign-in and managed-build preflight gates.
  const accountResumeRef = useRef<AccountPrompt | null>(null)
  // Directory rows and status-only rows report different servers, so their
  // players are summed per provider. A real directory count wins over the
  // public Discord fallback, which is never treated as in-game population.
  const directoryProviderPopulations = useMemo(() => {
    const totals = new Map<string, number>()
    for (const status of communityStatuses) {
      if (status.online === false || status.players === undefined) continue
      const providerId = normalizeProviderId(status.providerId)
      if (!providerId) continue
      totals.set(providerId, (totals.get(providerId) ?? 0) + status.players)
    }
    for (const server of communityServers) {
      if (server.playersKnown === false || server.players === undefined) continue
      const providerId = normalizeProviderId(server.providerId)
      if (!providerId) continue
      totals.set(providerId, (totals.get(providerId) ?? 0) + server.players)
    }
    return totals
  }, [communityServers, communityStatuses])
  const providerLiveStatusWithDirectories = useMemo(() => {
    if (directoryProviderPopulations.size === 0) return providerLiveStatus
    const next = { ...providerLiveStatus }
    for (const [providerId, players] of directoryProviderPopulations) {
      const current = next[providerId]
      if (!current?.online || players <= 0) continue
      next[providerId] = {
        ...current,
        players,
        communityPlayers: undefined,
        populationSource: 'directory',
        populationLabel: undefined,
      }
    }
    return next
  }, [directoryProviderPopulations, providerLiveStatus])
  const seasonProviders = useMemo(
    () =>
      providerCatalog.map((provider) => {
        const live = providerLiveStatusWithDirectories[provider.id]
        // A project that hosts one season at a time publishes the season it is
        // hosting right now. Narrow that provider to the reported season so the
        // cards it no longer hosts stay locked instead of advertising it.
        const supportedSeasons =
          live?.online === true && live.liveSeasonId
            ? provider.supportedSeasons.includes(live.liveSeasonId)
              ? [live.liveSeasonId]
              : []
            : provider.supportedSeasons
        return { ...provider, supportedSeasons, live }
      }),
    [providerCatalog, providerLiveStatusWithDirectories],
  )
  const nativeProviders = useMemo(
    () => seasonProviders.filter((provider) => provider.mode !== 'external'),
    [seasonProviders],
  )
  const verifiedOAuthProviders = useMemo(
    () =>
      providerCatalog
        .filter(
          (provider) => provider.global && provider.auth !== 'none' && provider.mode === 'global_live',
        )
        .map((provider) => {
          const discovered =
            provider.dynamicSeasons && providerAuthStatus[provider.id]?.signedIn
              ? providerBuilds[provider.id] ?? []
              : []
          const supportedSeasons = Array.from(
            new Set([...provider.supportedSeasons, ...discovered.map((build) => build.seasonId)]),
          )
          return { ...provider, supportedSeasons, live: providerLiveStatusWithDirectories[provider.id] }
        }),
    [providerAuthStatus, providerBuilds, providerCatalog, providerLiveStatusWithDirectories],
  )
  // Auto may use a hosted provider's dynamically discovered seasons, but a
  // bundled local launcher must stay behind every remote route. The provider
  // catalog can list both, so de-duplicate by id and let selection rank them.
  const autoGlobalProviders = useMemo(() => {
    const byId = new Map<string, GlobalBackend>()
    for (const provider of nativeProviders) byId.set(provider.id, provider)
    for (const provider of verifiedOAuthProviders) byId.set(provider.id, provider)
    // Active external projects are real remote destinations through their
    // official launcher. They rank after hosted native backends and exact live
    // servers, but before a bundled local lobby.
    for (const provider of seasonProviders) {
      if (provider.mode === 'external') byId.set(provider.id, provider)
    }
    return [...byId.values()]
  }, [nativeProviders, seasonProviders, verifiedOAuthProviders])
  const providerVerified = useMemo(
    () => verifiedOAuthProviders.some((provider) => providerAuthStatus[provider.id]?.signedIn),
    [providerAuthStatus, verifiedOAuthProviders],
  )
  const signedIn = Boolean(session) || providerVerified
  // Per-season manual choice from the hero server dropdown. A missing entry
  // means the external router's automatic best live server.
  const [serverSelections, setServerSelections] = useState<Record<string, string>>({})
  const [communityDirectories, setCommunityDirectories] = useState<CommunityDirectoryEntry[]>([])
  const [onlineStatus, setOnlineStatus] = useState<OnlineStatus>('checking')
  const [lanIp, setLanIp] = useState<string | null>(null)
  const [buildsRoot, setBuildsRoot] = useState<string | null>(null)
  const [cloudSettings, setCloudSettings] = useState<CloudSettings>(() => readLocalCloudSettings())
  const onlineServiceUrlRef = useRef(cloudSettings.onlineServiceUrl)
  onlineServiceUrlRef.current = cloudSettings.onlineServiceUrl
  const [cloudLoaded, setCloudLoaded] = useState(false)
  const manualServersRef = useRef(manualServers)
  manualServersRef.current = manualServers
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'syncing' | 'connected' | 'error'>('idle')
  const [cloudError, setCloudError] = useState<string | null>(null)
  const [cloudMode, setCloudMode] = useState<CloudSourceMode | null>(null)
  const [cloudCount, setCloudCount] = useState(0)
  const cloudSyncGeneration = useRef(0)
  const [scanning, setScanning] = useState(false)
  const autoScanned = useRef(false)
  const scannedRoot = useRef('')
  const [launchAttempts] = useState(() => new LaunchAttemptTracker())
  const [hostedLobby, setHostedLobby] = useState<{
    address: string
    port: number
    buildId: string
    label: string
    public: boolean
    seasonId?: string | null
    /** live players currently connected, including spawned bots */
    players?: number
    /** false for a private host that should not be published */
    publish?: boolean
  } | null>(null)
  // Link/build overlays are card-scoped in intent, even though they live at
  // the app root. Close them when the selected card, view, or library changes
  // so they cannot linger over a different build.
  useEffect(() => {
    setDialogOpen(false)
  }, [activeId, view])

  useEffect(() => {
    if (drawerOpen) setDialogOpen(false)
  }, [drawerOpen])

  // settings.json owns the cloud URL and install root. Loading it before the
  // first source sync is what makes the connection reconnect on every launch.
  useEffect(() => {
    let cancelled = false
    void loadCloudSettings()
      .then((settings) => {
        if (cancelled) return
        setCloudSettings(settings)
        if (settings.defaultInstallDir) setBuildsRoot(settings.defaultInstallDir)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCloudLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // The first run writes the effective download folder into profiles.json so
  // both top-level defaults exist even before the player opens Settings.
  useEffect(() => {
    if (!profilesLoaded || profiles.defaultBuildsRoot || !buildsRoot) return
    const next = { ...profiles, defaultBuildsRoot: buildsRoot }
    profilesRef.current = next
    setProfiles(next)
    void persistProfiles(next).catch(() => {})
  }, [buildsRoot, profiles, profilesLoaded])

  const native = useMemo(() => hasNativeBridge(), [])

  // The hub is a launcher-first surface. It keeps every real provider identity
  // but folds aliases (era, era-official, era-season-1) into one card.
  const hubInstalled = useMemo(() => {
    const next: Record<string, boolean> = {}
    for (const [providerId, detection] of Object.entries(launcherDetections)) {
      if (detection.installed) next[providerId] = true
    }
    for (const [providerId, status] of Object.entries(runtimeStatuses)) {
      if (status.installed) next[providerId] = true
    }
    return next
  }, [launcherDetections, runtimeStatuses])
  const launcherCards = useMemo(
    () =>
      buildLauncherCards(
        seasonProviders,
        builds,
        hubInstalled,
        launcherDetections,
        runtimeProgress,
      ),
    [builds, hubInstalled, launcherDetections, runtimeProgress, seasonProviders],
  )
  // Main reports a launcher exit under whichever alias it tracked. Keep every
  // alias in a card tied to that card so an exit clears the whole red button.
  useEffect(() => {
    const groups: Record<string, string[]> = {}
    for (const launcher of launcherCards) {
      const ids = [...new Set([...launcher.providerIds, launcher.primaryProviderId])]
      for (const providerId of ids) groups[providerId] = ids
    }
    launcherProviderGroupsRef.current = groups
  }, [launcherCards])
  const launcherProviderIds = useMemo(
    () => Array.from(new Set(launcherCards.flatMap((launcher) => launcher.providerIds))),
    [launcherCards],
  )
  const launcherProviderKey = launcherProviderIds.join('|')
  const onlineLauncherCount = launcherCards.filter(launcherHasPeopleOnline).length
  const hubImportGate = useMemo(() => {
    if (!hubImportLauncher) return null
    const provider =
      providerCatalog.find(
        (entry) => hubImportLauncher.providerIds.includes(entry.id) && entry.discordGate,
      ) ??
      providerCatalog.find((entry) => entry.id === hubImportLauncher.launcherProviderId)
    return provider?.discordGate ?? null
  }, [hubImportLauncher, providerCatalog])
  const activeHubDownloads = Object.values(runtimeProgress).filter(
    (progress) =>
      progress.phase === 'downloading' ||
      progress.phase === 'dlls' ||
      progress.phase === 'installing',
  ).length
  const busyHubProviderIds = useMemo(() => {
    const ids = new Set<string>()
    for (const progress of Object.values(runtimeProgress)) {
      if (
        progress.phase === 'downloading' ||
        progress.phase === 'dlls' ||
        progress.phase === 'installing'
      ) {
        ids.add(progress.providerId)
      }
    }
    for (const [providerId, busy] of Object.entries(launcherImportBusy)) {
      if (busy) ids.add(providerId)
    }
    return ids
  }, [launcherImportBusy, runtimeProgress])

  // Detect existing launchers once as the hub loads. Detection is a read-only
  // status probe; it never runs or installs anything. A provider whose detector
  // is unavailable in the browser preview stays uninstalled instead of flashing
  // a false "Installed" badge.
  // Launchers opened from the hub are tracked by main. Sync that state after a
  // reload so a launcher that is still open gets its red Close Launcher button
  // immediately instead of looking stopped.
  useEffect(() => {
    if (!native || !window.arc?.providerLauncherStatus) return
    let cancelled = false
    void window.arc
      .providerLauncherStatus()
      .then((rows) => {
        if (cancelled || !Array.isArray(rows)) return
        setHubRunningProviders(new Set(rows.map((row) => row.providerId)))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [native])

  useEffect(() => {
    if (!native) return
    let cancelled = false
    for (const providerId of launcherProviderIds) {
      void detectProviderLauncher(providerId)
        .then((detection) => {
          if (cancelled || !detection) return
          setLauncherDetections((prev) =>
            prev[providerId] ? prev : { ...prev, [providerId]: detection },
          )
          setLauncherChecks((prev) => ({ ...prev, [providerId]: false }))
        })
        .catch(() => {
          if (cancelled) return
          setLauncherChecks((prev) => ({ ...prev, [providerId]: false }))
        })
    }
    return () => {
      cancelled = true
    }
  }, [launcherProviderKey, native])

  // profiles.json owns the global executable/builds root and the season folders
  // detected on disk. Load it once before the startup scan so already-installed
  // cards are Play-ready on the first render after boot.
  useEffect(() => {
    let cancelled = false
    void loadProfiles()
      .then((loaded) => {
        if (cancelled) return
        profilesRef.current = loaded
        setProfiles(loaded)
      })
      .catch(() => {
        /* localStorage keeps the preview working */
      })
      .finally(() => {
        if (!cancelled) setProfilesLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!profilesLoaded) return
    const applied = applyProfilesToBuilds(buildsRef.current, profiles)
    if (applied.changed) {
      buildsRef.current = applied.builds
      setBuilds(applied.builds)
    }
  }, [profiles, profilesLoaded])

  useEffect(() => {
    if (!native) return
    let cancelled = false
    void window.arc
      ?.lanIp?.()
      .then((value) => {
        if (!cancelled) setLanIp(value || null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [native])
  const shop = useItemShop({
    builds,
    installed,
    activeId,
    runningId,
    accountId: session?.user.id,
    username: session?.user.username,
    token: providerOnly ? undefined : session?.token,
  })

  // Every card is driven by the same normalised manifest: id, chapter/season,
  // version, size, one-click URL, runtime profile and resolved install folder.
  const seasonManifest = useMemo(
    () => buildSeasonManifest(manifest, buildsRoot),
    [manifest, buildsRoot],
  )

  // A not-yet-downloaded card follows the configured install root. Existing
  // installs on disk keep their real folder.
  useEffect(() => {
    if (!buildsRoot) return
    setBuilds((prev) => {
      let changed = false
      const next = prev.map((build) => {
        if (!build.placeholder) return build
        const key = artKeyFor(build.season)
        const entry = key ? seasonManifest[key] : null
        if (!entry || build.path === entry.defaultInstallDir) return build
        changed = true
        return {
          ...build,
          path: entry.defaultInstallDir,
          executable: executableFor(entry.defaultInstallDir),
          folderName: 'Not downloaded',
        }
      })
      return changed ? next : prev
    })
  }, [buildsRoot, seasonManifest])

  // The bundled manifest is the source of truth for pre-mapped community
  // seasons. Attach the provider to every card so both the hero and sidebar
  // render an online status before any account, relay, or local build is configured.
  useEffect(() => {
    setBuilds((prev) => {
      let changed = false
      const next = prev.map((build) => {
        // Extra cards such as the 14.60 handoff share a catalogue season with
        // the archive card, so their own manifest id wins over the art key.
        const key = seasonManifest[build.id] ? build.id : artKeyFor(build.season)
        const entry = key ? seasonManifest[key] : undefined
        const provider = entry?.onlineProvider
        const providers = entry?.onlineProviders ?? (provider ? [provider] : undefined)
        const current = build.onlineProvider
        const currentIds = (build.onlineProviders ?? (current ? [current] : [])).map((item) => item.id).join('|')
        const nextIds = (providers ?? (provider ? [provider] : [])).map((item) => item.id).join('|')
        const archived = entry?.archived === true
        const onlineUnavailableMessage = entry?.onlineUnavailableMessage
        const archiveInstallable = entry?.archiveInstallable === true
        if (
          (current?.id ?? null) === (provider?.id ?? null) &&
          currentIds === nextIds &&
          (build.archived === true) === archived &&
          (build.onlineUnavailableMessage ?? null) === (onlineUnavailableMessage ?? null) &&
          (build.archiveInstallable === true) === archiveInstallable
        ) {
          return build
        }
        changed = true
        return {
          ...build,
          onlineProvider: provider,
          onlineProviders: providers,
          onlineUnavailableMessage,
          archiveInstallable,
          archived,
        }
      })
      return changed ? next : prev
    })
  }, [seasonManifest])

  // Attach the Discord community gate from the trusted provider catalog. The
  // manifest keeps the working primary engine; this is additional metadata for
  // the card badge and the pre-launch unlock prompt.
  useEffect(() => {
    if (providerCatalog.length === 0) return
    const gateByProvider = new Map(
      providerCatalog
        .filter((provider) => provider.discordGate)
        .map((provider) => [provider.id, provider.discordGate!] as const),
    )
    setBuilds((prev) => {
      let changed = false
      const next = prev.map((build) => {
        const gates = Array.from(
          new Map(
            (build.onlineProviders ?? (build.onlineProvider ? [build.onlineProvider] : []))
              .map((provider) => gateByProvider.get(provider.id))
              .filter((gate): gate is DiscordGate => Boolean(gate))
              .map((gate) => [gate.providerId, gate] as const),
          ).values(),
        )
        // A saved gate array from an older build may not carry the verified
        // flag. Compare the whole signature so the catalog refresh replaces it.
        const gateKey = (gate: DiscordGate) =>
          `${gate.providerId}|${gate.inviteUrl}|${gate.communityVerified === true}`
        const current = (build.discordGates ?? []).map(gateKey).join('|')
        const nextIds = gates.map(gateKey).join('|')
        if (current === nextIds) return build
        changed = true
        return { ...build, discordGates: gates }
      })
      return changed ? next : prev
    })
  }, [providerCatalog])

  const sourceKeys = useMemo(() => new Set(Object.keys(seasonManifest)), [seasonManifest])
  const onlineSeasonCount = useMemo(() => {
    const seasons = new Set<string>()
    for (const provider of seasonProviders) {
      if (provider.live?.online !== true) continue
      // A responding local lobby engine is not an online season.
      if (isLocalEngine(provider)) continue
      for (const season of provider.supportedSeasons) seasons.add(season)
    }
    return seasons.size
  }, [seasonProviders])
  const readySeasonCount = useMemo(
    () => builds.filter((build) => installed[build.id] === true).length,
    [builds, installed],
  )

  const sourceSizes = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(seasonManifest)
          .filter(([, source]) => source.sizeBytes > 0)
          .map(([key, source]) => [key, source.sizeBytes]),
      ) as Record<string, number>,
    [seasonManifest],
  )

  const activeBuild = useMemo(
    () => builds.find((build) => build.id === activeId) ?? builds[0] ?? null,
    [builds, activeId],
  )
  const activeVerifyJob = activeBuild ? (verifyJobs[activeBuild.id] ?? null) : null
  const activeLaunchFailure = launchFailure?.id === activeBuild?.id ? launchFailure.message : null
  const activeLaunchFailureLocal = launchFailure?.id === activeBuild?.id && launchFailure.local === true
  const activeLaunchVerificationUrl =
    launchFailure?.id === activeBuild?.id ? launchFailure.verificationUrl ?? null : null
  const activeBuildIssue =
    launchFailure?.id === activeBuild?.id ? launchFailure.buildIssue ?? null : null

  const providerIdentity = useMemo(() => {
    const providersSignedIn = verifiedOAuthProviders.filter(
      (provider) => providerAuthStatus[provider.id]?.signedIn,
    )
    const preferred =
      providersSignedIn.find((provider) => provider.id === activeBuild?.onlineProvider?.id) ??
      providersSignedIn[0]
    if (!preferred) return null
    const status = providerAuthStatus[preferred.id]
    return {
      id: preferred.id,
      label: preferred.label,
      displayName: status?.displayName || null,
      avatarUrl: status?.avatarUrl || null,
    }
  }, [activeBuild?.onlineProvider?.id, providerAuthStatus, verifiedOAuthProviders])

  const account: Account = useMemo(() => {
    const username = providerIdentity?.displayName || session?.user.username || 'player'
    const equippedOutfit = shop.equipped.outfit
      ? SHOP_CATALOG.find((item) => item.id === shop.equipped.outfit)
      : null
    return {
      username,
      initials: initialsFor(username),
      outfit: equippedOutfit?.name ?? PROFILE.outfit,
      level: PROFILE.level,
      cosmetics: PROFILE.cosmetics + shop.owned.length,
      avatarUrl: providerIdentity?.avatarUrl || session?.user.avatarUrl || null,
      providerLabel: providerIdentity?.label || session?.user.providerLabel || null,
      providerOnly,
    }
  }, [providerIdentity, providerOnly, session, shop.equipped.outfit, shop.owned.length])

  const activeKey = activeBuild ? artKeyFor(activeBuild.season) : null

  // The featured hero and every sidebar card read the same live map. It covers
  // all 43 seasons, including builds that have not been downloaded yet.
  // Public directory results and relay echoes describe the same host often;
  // merge them by address so the card keeps the fullest count and lowest ping.
  const manualLobbies = useMemo(() => manualServerOptions(manualServers), [manualServers])
  const relayLobbies = useMemo(
    () => onlineLobbies.map(relayServer).filter((server): server is CommunityServer => Boolean(server)),
    [onlineLobbies],
  )
  const serverCatalog = useMemo(
    () => mergeLobbies([...communityServers, ...relayLobbies, ...manualLobbies]) as CommunityServer[],
    [communityServers, manualLobbies, relayLobbies],
  )
  const discoverableLobbies = useMemo(
    () => mergeLobbies([...serverCatalog, ...onlineLobbies]),
    [onlineLobbies, serverCatalog],
  )

  const playModes = useMemo(
    () =>
      playModesForBuilds(
        builds,
        discoverableLobbies,
        hostedLobby,
        lanIp,
        account.username,
        communityStatuses,
        communityDirectories,
        seasonProviders,
      ),
    [
      account.username,
      builds,
      communityDirectories,
      communityStatuses,
      discoverableLobbies,
      hostedLobby,
      lanIp,
      seasonProviders,
    ],
  )
  const activePlayMode = activeBuild ? playModes[activeBuild.id] : undefined
  // Installed-but-wrong-build: the folder exists, so every installed check
  // passes, yet its own markers say another Fortnite version than the card.
  const activeInstalledVersion = activeBuild ? buildVersions[activeBuild.id] ?? '' : ''
  const activeVersionMismatch = Boolean(
    activeBuild &&
      installed[activeBuild.id] &&
      activeInstalledVersion &&
      !sameBuildVersion(activeInstalledVersion, activeBuild.version),
  )

  // The hero dropdown and Play read one route: exact-season relay/manual rows
  // first, then external directories. A different-season external server is
  // only a fallback when no global backend or exact lobby is available.
  const activeServerRoute = useMemo(
    () => (activeBuild ? routeExternalServer(activeBuild, serverCatalog) : null),
    [activeBuild, serverCatalog],
  )
  const activeGlobalBackends = useMemo(() => {
    if (!activeKey) return []
    return autoGlobalProviders.filter((provider) => provider.supportedSeasons.includes(activeKey))
  }, [activeKey, autoGlobalProviders])
  const selectedServerValue = activeBuild ? serverSelections[activeBuild.id] : undefined
  const healthyAutoProviders = activeGlobalBackends
    .filter(
      (provider) =>
        providerCanAutoRoute(provider, provider.live, activeServerRoute?.exactServer) &&
        (provider.auth === 'none' ||
          provider.auth === 'oauth' ||
          provider.auth === 'deeplink' ||
          provider.auth === 'embedded_web'),
    )
    .sort((left, right) => Number(isLocalEngine(left)) - Number(isLocalEngine(right)))
  const autoGlobalBackend =
    activeBuild && !selectedServerValue && !isRemoteServer(activeServerRoute?.exactServer)
      ? (() => {
          const remote = healthyAutoProviders.filter((provider) => !isLocalEngine(provider))
          const mappedId = activeBuild.onlineProvider?.id
          // A season keeps its own mapped route first: a local profile when the
          // card is explicitly mapped to one (EZFN Hybrid), otherwise the real
          // online project that hosts the season (Project Reboot, Echo, ARC,
          // …). Only then does Auto fall back to any healthy remote backend.
          // An explicit server choice still bypasses this branch.
          const mappedLocal = healthyAutoProviders.find(
            (provider) => provider.id === mappedId && isLocalEngine(provider),
          )
          return (
            mappedLocal ??
            remote.find((provider) => provider.id === mappedId) ??
            remote[0] ??
            healthyAutoProviders.find((provider) => provider.id === mappedId) ??
            healthyAutoProviders[0] ??
            null
          )
        })()
      : null

  /**
   * Whether this provider can route this card live right now. A rotating
   * project publishes only its current season; if that season is unknown or
   * different, its live route must stay locked. This is the Play check, not the
   * install check: a launcher can still install an older season it supports.
   */
  const providerSupportsBuild = useCallback(
    (provider: GlobalBackend, build: Build): boolean => {
      const key = artKeyFor(build.season) ?? build.id
      if (!key || !provider.supportedSeasons.includes(key)) return false
      if (provider.liveSeason && provider.live?.liveSeasonId !== key) return false
      return true
    },
    [],
  )

  /**
   * A rotating project only carries the season it is live on right now. Its
   * launcher cannot supply a different historical build, so Download Season
   * must not offer an archive that would dead-end in that launcher.
   */
  const providerOffersBuild = useCallback(
    (provider: GlobalBackend, build: Build): boolean => {
      const key = artKeyFor(build.season) ?? build.id
      if (!key || !provider.supportedSeasons.includes(key)) return false
      if (provider.liveSeason && provider.live?.liveSeasonId !== key) return false
      return true
    },
    [],
  )

  /**
   * The launcher that owns this season's download. A provider with launcher or
   * runtime metadata wins; otherwise the season's external Discord community is
   * used. This only chooses the launcher; the route decides whether that
   * launcher can supply the build or the exact archive is needed.
   */
  const launcherProviderForBuild = useCallback(
    (build: Build): GlobalBackend | null => {
      const ids = [
        build.onlineProvider?.id,
        ...(build.onlineProviders ?? []).map((provider) => provider.id),
      ].filter((id): id is string => Boolean(id))
      const candidates: GlobalBackend[] = []
      for (const id of ids) {
        // Use the live-merged list so a rotating launcher (Era) only owns the
        // season it currently hosts. Its older seasons install the exact
        // archive from the community route instead.
        const provider = seasonProviders.find((entry) => entry.id === id)
        if (!provider || candidates.some((entry) => entry.id === provider.id)) continue
        if (!providerOffersBuild(provider, build)) continue
        candidates.push(provider)
      }
      const primary = candidates[0]
      // A native backend (EZFN/Stellar) owns its exact build and signs in through
      // its own client. Do not hand its Download button to a different project's
      // launcher just because that alternate happens to ship an installer.
      if (primary && primary.mode !== 'external' && primary.external !== true) return null
      if (primary && (primary.mode === 'external' || primary.external === true)) {
        // An unverified Discord primary has a verified alternate for the same
        // season (BlueOG -> Origins). Use the verified community's launcher so
        // Download Season never hands bytes to an unverified route.
        if (primary.directLaunch === true && primary.communityVerified !== true) {
          const verified = candidates.find(
            (provider) =>
              (provider.mode === 'external' || provider.external === true) &&
              provider.directLaunch === true &&
              provider.communityVerified === true,
          )
          if (verified) return verified
        }
        // The season's own online community owns its build. A rotating
        // third-party launcher must never hijack another community's season.
        return primary
      }
      return (
        candidates.find(
          (provider) =>
            (provider.mode === 'external' || provider.external === true) &&
            provider.directLaunch !== true &&
            Boolean(provider.runtime || provider.launcher),
        ) ??
        candidates.find(
          (provider) => provider.mode === 'external' || provider.external === true,
        ) ??
        null
      )
    },
    [seasonProviders, providerOffersBuild],
  )

  /**
   * Native providers (EZFN, Stellar) publish their exact build as an official
   * archive, not as a VAULTED build manifest. They have no companion executable
   * to open, so the launcher helper above intentionally skips them; this helper
   * keeps their Download Season enabled and binds it to their online client.
   */
  const nativeProviderForBuild = useCallback(
    (build: Build): GlobalBackend | null => {
      const key = artKeyFor(build.season) ?? build.id
      if (!key) return null
      const ids = [
        build.onlineProvider?.id,
        ...(build.onlineProviders ?? []).map((provider) => provider.id),
      ].filter((id): id is string => Boolean(id))
      for (const id of ids) {
        const provider = seasonProviders.find((entry) => entry.id === id)
        if (!provider) continue
        if (provider.external === true || provider.mode === 'external') continue
        if (provider.directLaunch === true || provider.auth === 'none') continue
        if (!provider.supportedSeasons.includes(key)) continue
        return provider
      }
      return null
    },
    [seasonProviders],
  )

  /** The provider that owns this card's Download Season action. */
  const installProviderForBuild = useCallback(
    (build: Build): GlobalBackend | null =>
      launcherProviderForBuild(build) ?? nativeProviderForBuild(build),
    [launcherProviderForBuild, nativeProviderForBuild],
  )

  /**
   * What the missing-season button can actually do. Every hosted season has a
   * wired launcher or native downloader and installs its exact archive when
   * that launcher cannot supply the build; an unsourced season uses Add Build.
   */
  const downloadModeForBuild = useCallback(
    (build: Build): SeasonDownloadMode => {
      const installProvider = installProviderForBuild(build)
      if (installProvider) {
        // A companion launcher installs and owns the build. A native global
        // backend (EZFN/Stellar) has no companion executable: its download is
        // the official archive, so Play must not re-enter a launcher route.
        return installProvider.runtime || installProvider.launcher ? 'launcher' : 'archive'
      }
      const providerIds = [
        build.onlineProvider?.id,
        ...(build.onlineProviders ?? []).map((provider) => provider.id),
      ].filter((id): id is string => Boolean(id))
      const gateIds = new Set((build.discordGates ?? []).map((gate) => gate.providerId))
      for (const id of providerIds) {
        if (!seasonProviders.some((entry) => entry.id === id) && gateIds.has(id)) {
          return 'discord'
        }
      }
      // Season 1 keeps its verified archive installable while Play stays
      // offline. The archive is the only action; there is no provider/login
      // route and no local server.
      const key = artKeyFor(build.season) ?? build.id
      if (build.archiveInstallable === true && seasonManifest[key]?.downloadUrl) {
        return 'archive'
      }
      return 'none'
    },
    [installProviderForBuild, seasonManifest, seasonProviders],
  )
  const activeDownloadMode: SeasonDownloadMode = activeBuild
    ? downloadModeForBuild(activeBuild)
    : 'none'

  // One selected external provider owns the whole companion flow. This must be
  // the provider autoGlobalBackend chose, not an arbitrary catalog match for the
  // season: several seasons have more than one Discord community and each has
  // its own invite, launcher and installer.
  const activeCompanionProvider = useMemo(() => {
    const build = activeBuild
    if (!build) return null
    // An archive-only offline season has no companion launcher or sign-in
    // route, even if a saved profile still names the historical provider.
    if (build.archiveInstallable === true) return null
    // A missing season is bound to the launcher that will install it, so the
    // card's Step 1 and the Download button describe the same launcher.
    if (!installed[build.id]) {
      const downloadProvider = launcherProviderForBuild(build)
      if (downloadProvider) return downloadProvider
    }
    // An installed season stays with the launcher that supplied its folder;
    // Play must reopen that launcher, not another season route.
    if (build.launcherProviderId) {
      const supplied = seasonProviders.find((entry) => entry.id === build.launcherProviderId)
      if (supplied && (supplied.mode === 'external' || supplied.external === true)) {
        return supplied
      }
    }
    if (autoGlobalBackend && (autoGlobalBackend.external || autoGlobalBackend.mode === 'external')) {
      return autoGlobalBackend
    }
    const buildProviderId = build.onlineProvider?.id ?? null
    if (!buildProviderId) return null
    const matched = seasonProviders.find((provider) => provider.id === buildProviderId) ?? null
    return matched && providerSupportsBuild(matched, build) ? matched : null
  }, [
    activeBuild,
    autoGlobalBackend,
    installed,
    launcherProviderForBuild,
    providerSupportsBuild,
    seasonProviders,
  ])
  const activeCompanionProviderId = activeCompanionProvider?.id ?? null

  const activeRuntime = useMemo(() => {
    const providerId = activeCompanionProviderId
    if (!providerId) return null
    const declared = activeCompanionProvider?.runtime ?? null
    const status = runtimeStatuses[providerId]
    const progress = runtimeProgress[providerId]
    if (!declared && !status) return null
    return {
      providerId,
      required: true,
      label: status?.label || declared?.label || 'Companion Launcher',
      installed: status?.installed === true,
      phase:
        progress && progress.phase !== 'done' ? progress.phase : undefined,
      percent: progress?.percent ?? null,
      error: progress?.phase === 'error' ? progress.error || 'The runtime install failed.' : null,
    }
  }, [activeCompanionProvider, activeCompanionProviderId, runtimeProgress, runtimeStatuses])

  const activeLauncher = useMemo(() => {
    const providerId = activeCompanionProviderId
    if (!providerId) return null
    const declared = activeCompanionProvider?.launcher ?? null
    const detection = launcherDetections[providerId]
    if (!declared && !detection) return null
    return {
      providerId,
      label: detection?.label || declared?.label || 'Community Launcher',
      installed: detection?.installed === true,
    }
  }, [activeCompanionProvider, activeCompanionProviderId, launcherDetections])

  const activeLauncherCandidate = Boolean(
    activeCompanionProvider &&
      activeCompanionProvider.directLaunch !== true &&
      (activeCompanionProvider.runtime || activeCompanionProvider.launcher),
  )
  const activeLauncherAuth = activeCompanionProviderId
    ? launcherAuthStatuses[activeCompanionProviderId]
    : null
  const launcherAuthPending = Boolean(
    activeLauncherCandidate &&
      activeCompanionProviderId &&
      !launcherAuthChecked.includes(activeCompanionProviderId),
  )
  const launcherSignInLabel =
    activeLauncherAuth?.label ||
    activeLauncher?.label ||
    activeRuntime?.label ||
    activeCompanionProvider?.label ||
    'Launcher'
  // A launcher that is not on this PC cannot be signed into. Its Download
  // button must go to the one-time import, then the launcher owns sign-in.
  const launcherPresent =
    activeRuntime?.installed === true || activeLauncher?.installed === true
  const launcherSignInRequired = Boolean(
    activeBuild &&
      !installed[activeBuild.id] &&
      activeLauncherCandidate &&
      launcherPresent &&
      (launcherAuthPending ||
        (activeLauncherAuth?.hasLauncher === true &&
          activeLauncherAuth.signedIn !== true &&
          !(activeCompanionProviderId && launcherConfirmedIds.includes(activeCompanionProviderId)) &&
          !(activeCompanionProviderId && launcherConfirmedRef.current.has(activeCompanionProviderId)))),
  )
  const launcherSigningIn = Boolean(
    launcherSignIn &&
      launcherSignIn.providerId === activeCompanionProviderId &&
      (launcherSignInBusy || launcherSignInOpened),
  )
  // Which launcher this PC is signed into, so the card can show the registered
  // account instead of silently reverting to the download button.
  const launcherAccountLabel =
    activeLauncherCandidate &&
    activeCompanionProviderId &&
    (activeLauncherAuth?.signedIn === true ||
      launcherConfirmedIds.includes(activeCompanionProviderId))
      ? launcherSignInLabel
      : null

  // Bind the card to the selected companion's gate. Never fall back to another
  // community's gate just because it appears first on the build.
  const activeDiscordGate =
    activeCompanionProvider?.discordGate ??
    activeBuild?.discordGates?.find((gate) => gate.providerId === activeCompanionProviderId) ??
    null

  // The card offers the generic account connection for any hosted backend
  // that needs an account. Local `auth: "none"` engines never show it, and a
  // signed-in provider hides it automatically.
  const activeAccountBackend = useMemo(() => {
    const matched = activeBuild?.onlineProvider?.id
      ? nativeProviders.find((provider) => provider.id === activeBuild.onlineProvider?.id)
      : null
    const provider = matched ?? autoGlobalBackend
    return provider && provider.auth !== 'none' ? provider : null
  }, [activeBuild?.onlineProvider?.id, autoGlobalBackend, nativeProviders])
  const activeAccountSignedIn = Boolean(
    activeAccountBackend &&
      (providerAuthStatus[activeAccountBackend.id]?.signedIn ||
        normalizeProviderId(session?.user.providerId) === activeAccountBackend.id),
  )
  // validate a cached session once; a 401 sends the user back to the gate
  useEffect(() => {
    // A native provider session is authenticated by Electron's encrypted store;
    // the relay API has no account token to validate for it.
    if (!session || providerOnly) return
    let cancelled = false
    void fetchMe(session.token)
      .then((user) => {
        if (!cancelled) setSession((current) => (current ? { ...current, user } : current))
      })
      .catch((error: unknown) => {
        if (!cancelled && (error as { status?: number }).status === 401) {
          clearSession()
          setSession(null)
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const applyExtraSeasons = useCallback((next: BuildManifest) => {
    const extras = Object.entries(next.seasons)
      .filter(([, source]) => Boolean(source.chapter && source.season && source.label))
      .map(([key, source]) => {
        const chapter = Number(source.chapter)
        const season: SeasonInfo = {
          chapter,
          season: Number(source.season),
          label: String(source.label),
          short: source.short ?? `CH${chapter} · S${source.season}`,
          era: source.era ?? 'Added from the live season feed',
          accent: accentForChapter(chapter),
          known: true,
          artKey: source.artKey ?? `ch${chapter}-s${source.season}`,
        }
        return { key, season, version: source.buildVersion || source.version || '' }
      })

    if (extras.length === 0) return

    setBuilds((prev) => {
      const present = new Set(prev.map((build) => build.id))
      // One card per chapter/season: a manifest alias must never create a
      // second card beside the build already in the library.
      const presentSeasons = new Set(
        prev
          .filter((build) => build.season?.known)
          .map((build) => `${build.season.chapter}:${build.season.season}`),
      )
      const additions = extras
        .filter(
          (entry) =>
            !present.has(entry.key) &&
            !presentSeasons.has(`${entry.season.chapter}:${entry.season.season}`),
        )
        .map((entry) => buildForSeason(entry.season, entry.version, entry.key, entry.key, entry.key))
      return additions.length > 0 ? sortBuilds([...prev, ...additions]) : prev
    })
  }, [])

  const refreshSources = useCallback(
    async (settingsOverride?: CloudSettings) => {
      const settings = settingsOverride ?? cloudSettings
      const cloudUrl = settings.cloudSourceUrl.trim()
      const generation = (cloudSyncGeneration.current += 1)
      setSourcesStatus('loading')
      setSourcesError(null)
      if (cloudUrl) {
        setCloudStatus('syncing')
        setCloudError(null)
      }

      try {
        let next: BuildManifest
        if (cloudUrl) {
          const resolved = await resolveCloudSource(cloudUrl)
          if (generation !== cloudSyncGeneration.current) return null
          next = resolved.manifest
          setCloudMode(resolved.mode)
          setCloudCount(resolved.count)
        } else {
          // No cloud source saved: the existing online feed and bundled manifest
          // remain the fallback for a fresh install.
          next = await fetchManifest()
          setCloudMode(null)
          setCloudCount(0)
          setCloudStatus('idle')
          setCloudError(null)
        }

        if (generation !== cloudSyncGeneration.current) return null

        // The bundled manifest carries archive sizes for offline/first-run use;
        // an older feed without them must not erase the GB labels.
        const bundled = defaultBuilds as BuildManifest
        const withSizes: BuildManifest = {
          ...next,
          seasons: Object.fromEntries(
            Object.entries(next.seasons).map(([key, source]) => {
              const bundledSeason = bundled.seasons[key]
              const withSize =
                source.sizeBytes || source.sizeGB || !bundledSeason?.sizeBytes
                  ? source
                  : { ...source, sizeBytes: bundledSeason.sizeBytes }
              return [
                key,
                {
                  ...withSize,
                  // A live feed cached before the offline-only season was added
                  // must not erase the bundled archive flag or its explanation.
                  ...(bundledSeason?.archiveInstallable === true
                    ? { archiveInstallable: true }
                    : {}),
                  ...(!withSize.onlineUnavailableMessage && bundledSeason?.onlineUnavailableMessage
                    ? { onlineUnavailableMessage: bundledSeason.onlineUnavailableMessage }
                    : {}),
                },
              ]
            }),
          ),
        }
        setManifest(withSizes)
        applyExtraSeasons(withSizes)
        setSourcesStatus('ready')
        if (cloudUrl) setCloudStatus('connected')
        return next
      } catch (error) {
        if (generation !== cloudSyncGeneration.current) return null
        const message = error instanceof Error ? error.message : 'Could not read the build source manifest.'
        setSourcesStatus('error')
        setSourcesError(message)
        if (cloudUrl) {
          setCloudStatus('error')
          setCloudError(message)
        }
        return null
      }
    },
    [applyExtraSeasons, cloudSettings],
  )

  // Auto-sync on startup and whenever the persisted cloud source changes.
  useEffect(() => {
    if (!cloudLoaded) return
    void refreshSources()
  }, [cloudLoaded, refreshSources])

  // Auto-connect to the configured matchmaking service on startup. HTTP(S)
  // endpoints are polled; ws:// services push their lobby list over the socket.
  const onlineToken = session && !providerOnly ? session.token : null

  useEffect(() => {
    if (!window.arc?.providerCatalog) return
    let cancelled = false
    void window.arc
      .providerCatalog()
      .then((providers) => {
        if (!cancelled && Array.isArray(providers)) setProviderCatalog(providers)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const refreshProviderAuthStatus = useCallback(async () => {
    if (!window.arc?.providerAuth?.status) return
    try {
      const statuses = await window.arc.providerAuth.status()
      if (!statuses || typeof statuses !== 'object') return
      providerAuthRef.current = statuses
      setProviderAuthStatus(statuses)
    } catch {
      /* the sign-in button will report a real error if authentication is unavailable */
    }
  }, [])

  const refreshProviderLiveStatus = useCallback(async () => {
    if (!window.arc?.providerLiveStatus) {
      // Browser previews have no live-status bridge. Do not leave the online
      // tab checking forever; say the status is unavailable.
      setProviderLiveChecked(true)
      setProviderLiveError(true)
      return
    }
    try {
      setProviderLiveStatus(await fetchProviderLiveStatuses())
      setProviderLiveChecked(true)
      setProviderLiveError(false)
    } catch {
      // Keep the last good backend sample, but never leave the online tab in
      // an endless "checking" state when the status IPC itself is unavailable.
      setProviderLiveChecked(true)
      setProviderLiveError(true)
    }
  }, [])

  // Backend health/population is refreshed while VAULTED is open. The server
  // dropdown and hero badge read this map; a selected change refreshes it below.
  useEffect(() => {
    if (!window.arc?.providerLiveStatus) return
    let cancelled = false
    let timer = 0
    const poll = async () => {
      await refreshProviderLiveStatus()
      if (!cancelled) timer = window.setTimeout(() => void poll(), 10_000)
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [refreshProviderLiveStatus])

  useEffect(() => {
    void refreshProviderAuthStatus()
  }, [refreshProviderAuthStatus])

  // Era publishes its live build list per account. Merge those season keys
  // into the catalog only after the provider is signed in; the renderer never
  // gets the token, manifest or any provider URL.
  const dynamicProviderIds = useMemo(
    () =>
      providerCatalog
        .filter((provider) => provider.dynamicSeasons && provider.auth === 'oauth' && provider.mode === 'global_live')
        .map((provider) => provider.id),
    [providerCatalog],
  )
  const signedDynamicProviderKey = dynamicProviderIds
    .filter((providerId) => providerAuthStatus[providerId]?.signedIn)
    .join('|')
  useEffect(() => {
    if (!signedDynamicProviderKey) {
      setProviderBuilds({})
      return
    }
    if (!window.arc?.providerBuilds) return
    let cancelled = false
    const providerIds = signedDynamicProviderKey.split('|')
    void Promise.all(
      providerIds.map(async (providerId) => {
        try {
          const builds = await window.arc!.providerBuilds!(providerId)
          return [providerId, Array.isArray(builds) ? builds : []] as const
        } catch {
          return [providerId, []] as const
        }
      }),
    ).then((entries) => {
      if (!cancelled) setProviderBuilds(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [signedDynamicProviderKey])

  // Switching seasons or a dropdown row is a user-visible selection change:
  // refresh immediately instead of waiting for the next 10-second tick.
  useEffect(() => {
    void refreshProviderLiveStatus()
  }, [activeKey, selectedServerValue, refreshProviderLiveStatus])

  // Saved custom IPs are not directories; probe them on the same 10-second
  // cadence so an offline row disappears and a live row keeps a fresh ping.
  useEffect(() => {
    if (!native || !window.arc?.probeServer) return
    let cancelled = false
    let timer = 0
    const poll = async () => {
      const targets = new Map<string, ManualServerRecord>()
      for (const records of Object.values(manualServersRef.current)) {
        for (const record of records) {
          targets.set(`${record.host.toLowerCase()}:${record.port}`, record)
        }
      }
      if (targets.size > 0) {
        const probes = await Promise.all(
          [...targets.values()].map(async (record) => {
            try {
              const result = await window.arc!.probeServer!({ host: record.host, port: record.port })
              return [
                `${record.host.toLowerCase()}:${record.port}`,
                { online: result?.reachable === true, pingMs: result?.pingMs },
              ] as const
            } catch {
              return [`${record.host.toLowerCase()}:${record.port}`, { online: false, pingMs: undefined }] as const
            }
          }),
        )
        if (!cancelled) {
          const byAddress = new Map(probes)
          setManualServers((prev) => {
            let changed = false
            const next: Record<string, ManualServerRecord[]> = {}
            for (const [seasonId, records] of Object.entries(prev)) {
              next[seasonId] = records.map((record) => {
                const probe = byAddress.get(`${record.host.toLowerCase()}:${record.port}`)
                if (!probe) return record
                const online = probe.online
                const pingMs = probe.pingMs
                if (record.online === online && record.pingMs === pingMs) return record
                changed = true
                return {
                  ...record,
                  online,
                  pingMs,
                  ...(online ? { lastSeen: Date.now() } : {}),
                }
              })
            }
            return changed ? next : prev
          })
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 10_000)
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [native])

  // A provider login applies to every catalog season mapped to that provider.
  // Main broadcasts the provider-wide status so no other season asks again.
  useEffect(() => {
    const subscribe = window.arc?.providerAuth?.onProviderAuthChanged
    if (!subscribe) return
    return subscribe((status) => {
      const providerId = normalizeProviderId(status?.providerId)
      if (!providerId) return
      const next = {
        ...providerAuthRef.current,
        [providerId]: { ...status, providerId },
      }
      providerAuthRef.current = next
      setProviderAuthStatus(next)
    })
  }, [])

  useEffect(() => {
    saveManualServers(manualServers)
  }, [manualServers])

  useEffect(() => {
    if (!onlineToken) {
      setOnlineLobbies([])
      setOnlineStatus('offline')
      return
    }
    const endpoint = cloudSettings.onlineServiceUrl.trim()
    if (!endpoint) {
      setOnlineLobbies([])
      setOnlineStatus('offline')
      return
    }
    setOnlineStatus('checking')
    setOnlineLobbies([])
    return subscribeOnlineService(endpoint, (update) => {
      setOnlineLobbies(update.lobbies)
      setOnlineStatus(update.connected ? 'connected' : 'offline')
    })
  }, [cloudSettings.onlineServiceUrl, onlineToken])

  // Public community directories are queried in the main process (no CORS or
  // mixed-content restriction) so every card can show live lobby and player
  // counts even when a provider has no VAULTED relay presence.
  useEffect(() => {
    let cancelled = false
    let timer = 0
    const poll = async () => {
      // Refresh every 10 seconds and bypass the failure cooldown so the counts
      // on every card are the directories' current populations, not a cache.
      // Public endpoints are polled even without a VAULTED token; the relay
      // endpoint simply skips account auth when no token exists.
      const directory = await fetchCommunityDirectory({ token: onlineToken, force: true })
      if (!cancelled) {
        setCommunityServers(directory.servers)
        setCommunityStatuses(directory.statuses)
        setCommunityDirectories(directory.directories)
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 10_000)
    }
    void poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [onlineToken, activeKey, selectedServerValue])

  // heartbeat the season being viewed, then show live counts
  useEffect(() => {
    if (!session || providerOnly) return
    let cancelled = false

    const poll = async () => {
      try {
        if (activeKey) await sendHeartbeat(session.token, [activeKey])
        const result = await fetchActive()
        if (!cancelled) setActiveCounts(result.counts)
      } catch {
        /* offline — keep the last counts we had */
      }
    }

    void poll()
    const timer = window.setInterval(poll, 45_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [session, activeKey])

  // keep activeId pointing at a real build as the library changes
  useEffect(() => {
    if (builds.length === 0) {
      if (activeId !== null) setActiveId(null)
      return
    }
    if (!builds.some((build) => build.id === activeId)) setActiveId(builds[0].id)
  }, [builds, activeId])

  useEffect(() => {
    saveState({ builds, activeId })
  }, [builds, activeId])

  // ask the main process which builds actually exist on disk
  useEffect(() => {
    if (!native) return
    let cancelled = false

    void checkInstalledBuilds(builds).then((result) => {
      if (!cancelled) setInstalled((prev) => ({ ...prev, ...result }))
    })

    return () => {
      cancelled = true
    }
  }, [builds, native, buildsRoot])

  // An install, repair or removal changes what a folder holds, so the version
  // cache starts fresh with every installed-map update.
  useEffect(() => {
    buildVersionCache.current.clear()
  }, [installed])

  const detectInstalledVersion = useCallback(
    async (build: Build): Promise<string> => {
      if (!build?.path || installed[build.id] !== true) return ''
      if (typeof window === 'undefined' || typeof window.arc?.detectBuildVersion !== 'function') {
        return ''
      }
      const cached = buildVersionCache.current.get(build.path)
      if (cached !== undefined) return cached
      try {
        const result = await window.arc.detectBuildVersion(build.path)
        const version = String(result?.version || '')
        buildVersionCache.current.set(build.path, version)
        if (version) {
          setBuildVersions((prev) =>
            prev[build.id] === version ? prev : { ...prev, [build.id]: version },
          )
        }
        return version
      } catch {
        buildVersionCache.current.set(build.path, '')
        return ''
      }
    },
    [installed],
  )

  // The hero reads the folder's real version as soon as the card is installed.
  useEffect(() => {
    if (!activeBuild || installed[activeBuild.id] !== true) return
    void detectInstalledVersion(activeBuild)
  }, [activeBuild, detectInstalledVersion, installed])

  // Detected install sizes are read on demand and cached by path. Walking a
  // 20 GB build can take a moment, so the active card is measured first and
  // the sidebar fills in as each folder finishes.
  useEffect(() => {
    if (!native || !window.arc?.buildSize) return
    const pending = builds
      .filter((build) => installed[build.id] === true && build.path)
      .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))

    const load = async () => {
      for (const build of pending) {
        if (requestedDiskSizes.current.has(build.path)) continue
        requestedDiskSizes.current.add(build.path)
        const bytes = await getBuildSize(build.path)
        if (bytes === null) {
          requestedDiskSizes.current.delete(build.path)
          continue
        }
        setDiskSizes((prev) => (prev[build.path] === bytes ? prev : { ...prev, [build.path]: bytes }))
      }
    }

    void load()
  }, [activeId, builds, installed, native])

  // A download interrupted by a crash, quit, or network stop leaves its .part
  // plus progress metadata on disk. Surface it as a Continue download action
  // instead of making the user start the whole archive again.
  useEffect(() => {
    if (!native || !window.arc?.listInterruptedDownloads) return
    let cancelled = false
    const load = () => {
      void window.arc!
        .listInterruptedDownloads!()
        .then((items) => {
          if (cancelled) return
          setDownloads((prev) => {
            const next = { ...prev }
            const byId = new Map(builds.map((build) => [build.id, build]))
            const byKey = new Map(builds.map((build) => [artKeyFor(build.season) ?? build.id, build]))
            for (const item of items) {
              if (!item?.id) continue
              // Build ids can be regenerated; the season folder key is stable.
              const build = byId.get(item.id) ?? (item.key ? byKey.get(item.key) : undefined)
              if (!build || next[build.id]?.phase === 'downloading') continue
              next[build.id] = {
                percent: item.percent,
                etaSeconds: null,
                phase: 'paused',
                received: item.received,
                total: item.total,
                url: item.url,
                sha256: item.sha256,
              }
            }
            return next
          })
        })
        .catch(() => {
          /* interrupted-download discovery is best effort */
        })
    }
    load()
    // The first render can win the race with the native bridge on a cold
    // start; one quiet retry makes the Continue button reliable.
    const retry = window.setTimeout(load, 1200)

    return () => {
      cancelled = true
      window.clearTimeout(retry)
    }
  }, [builds, native, buildsRoot])

  // download progress + game exit events from the main process
  useEffect(() => {
    if (!native) return

    const offProgress = subscribeDownloadProgress((progress) => {
      setDownloads((prev) => ({
        ...prev,
        [progress.id]: {
          ...prev[progress.id],
          percent: progress.percent,
          etaSeconds: progress.etaSeconds ?? null,
          speedBytesPerSecond: progress.bytesPerSecond ?? null,
          url: progress.url ?? prev[progress.id]?.url,
          phase: progress.phase,
          received: progress.received,
          total: progress.total,
        },
      }))
    })

    const offExit = subscribeBuildExit((exit: BuildExitInfo) => {
      const { id } = exit
      // A launcher-started game can outlive the card's exact build id (Omen's
      // oAC client and a junctioned folder are two common mismatches). The
      // provider id is stable, so use it to end that session instead of
      // leaving the card on Running forever after the game window closes.
      const launcherSession = externalLauncherRef.current
      if (exit.companion && exit.providerId && launcherSession?.providerId === exit.providerId) {
        setRunningId((current) => (current === launcherSession.buildId ? null : current))
        setExternalLauncher(null)
        setLaunchStage(null)
        setPhase('idle')
        setLaunchFailure(null)
        return
      }
      const wasLocalSession = localSessionRef.current === id
      if (wasLocalSession) localSessionRef.current = null
      setRunningId((current) => (current === id ? null : current))
      setLaunchStage(null)

      // A zero-code client exit is a normal close (including the window-close
      // guard), not a failed launch. Only surface unexpected crashes.
      if (exit.expected || exit.reason === 'client-closed') {
        setPhase((current) => (current === 'running' || current === 'launching' ? 'idle' : current))
        setLaunchFailure((current) => (current?.id === id ? null : current))
        return
      }

      if (wasLocalSession) {
        // The host was ready and the player client still exited before a match.
        // Keep the retry path, but do not surface a raw crash log or imply that
        // the player needs to debug their install.
        setLaunchFailure({
          id,
          local: true,
          message: 'This build closed before its local match started. Try again, or choose another installed build.',
        })
        setPhase('error')
        return
      }

      const detail = [`Fortnite closed after ${formatDuration(exit.durationMs)}.`]
      if (exit.reason === 'injector-failed' && exit.code) {
        detail.push(`The injector exited with code ${exit.code}.`)
      }
      if (exit.log) {
        detail.push(`Last client log:\n${exit.log}`)
      } else {
        detail.push(
          'No client log was written before it closed. The build may have crashed during startup; run Verify files to check the install.',
        )
      }
      setLaunchFailure({ id, message: detail.join('\n\n') })
      setPhase('error')
    })

    const offStatus = window.arc?.onLaunchStatus?.(({ message }) => {
      setLaunchStage(message)
    })

    return () => {
      offProgress()
      offExit()
      offStatus?.()
    }
  }, [native])

  useEffect(() => {
    externalLauncherRef.current = externalLauncher
  }, [externalLauncher])

  useEffect(() => {
    if (!native) return
    return subscribeProviderLauncherExit((payload) => {
      const aliases = launcherProviderGroupsRef.current[payload.providerId] ?? [
        payload.providerId,
      ]
      setHubRunningProviders((prev) => updateProviderSet(prev, aliases, false))
      const active = externalLauncherRef.current
      if (!active || active.providerId !== payload.providerId) return
      setExternalLauncher(null)
      setRunningId((current) => (current === active.buildId ? null : current))
      setLaunchStage(null)
      if (payload.reason === 'launcher-exited') {
        // It closed on its own before Fortnite started, so there is no game to
        // return to: a retry must open it again instead of hanging on Starting.
        setPhase('error')
        setLaunchFailure({
          id: active.buildId,
          message:
            'The community launcher closed before Fortnite started. Press Play Season to open it again.',
        })
        return
      }
      setPhase((current) => (current === 'running' ? 'idle' : current))
    })
  }, [native])

  const activeRuntimeProviderId = activeCompanionProviderId

  // Read the season launcher's own account before showing Download Season.
  // The card shows "Sign in" in the download button's place, and flips back to
  // Download Season as soon as this check (or the sign-in popup) confirms it.
  useEffect(() => {
    if (!native || !activeCompanionProviderId || !activeLauncherCandidate) return
    const providerId = activeCompanionProviderId
    let cancelled = false
    void checkLauncherAuth(providerId)
      .then((status) => {
        if (!cancelled) {
          setLauncherAuthStatuses((prev) => ({ ...prev, [providerId]: status ?? null }))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLauncherAuthStatuses((prev) => ({ ...prev, [providerId]: null }))
        }
      })
      .finally(() => {
        if (cancelled) return
        setLauncherAuthChecked((prev) =>
          prev.includes(providerId) ? prev : [...prev, providerId],
        )
      })
    return () => {
      cancelled = true
    }
  }, [activeCompanionProviderId, activeLauncherCandidate, native])

  /**
   * Settings' one-click scan. Main reads every launcher's saved session and
   * records the accounts that are signed in; the renderer updates each
   * provider's gate immediately so matching season cards unlock without
   * another visit to their sign-in popup.
   */
  const verifyLaunchers = useCallback(async () => {
    if (launcherScanBusy) return
    setLauncherScanBusy(true)
    try {
      const result = await scanLauncherAccounts()
      if (!result) return
      setLauncherScan(result)
      const nextStatuses: Record<string, LauncherAuthStatus> = {}
      const checked: string[] = []
      const confirmed: string[] = []
      for (const entry of result.launchers) {
        for (const id of [entry.providerId, ...entry.aliases]) {
          nextStatuses[id] = {
            providerId: id,
            label: entry.label,
            hasLauncher: entry.installed || entry.signedIn,
            signedIn: entry.signedIn,
            verifiable: entry.verifiable,
            recorded: entry.signedIn,
            source: entry.source,
          }
          checked.push(id)
          if (entry.signedIn) confirmed.push(id)
        }
      }
      setLauncherAuthStatuses((prev) => ({ ...prev, ...nextStatuses }))
      setLauncherAuthChecked((prev) => [...new Set([...prev, ...checked])])
      setLauncherConfirmedIds((prev) => [...new Set([...prev, ...confirmed])])
      for (const id of confirmed) launcherConfirmedRef.current.add(id)
    } catch {
      /* Settings keeps the previous list when a scan cannot be read */
    } finally {
      setLauncherScanBusy(false)
    }
  }, [launcherScanBusy])

  // Populate the Settings section the first time it opens; the Verify button
  // re-runs the same scan on demand.
  useEffect(() => {
    if (view !== 'settings' || !native || launcherScanRequestedRef.current) return
    launcherScanRequestedRef.current = true
    void verifyLaunchers()
  }, [native, verifyLaunchers, view])

  // The season card needs the companion launcher state before it can enable
  // Download Season. Main owns the installer and returns only safe metadata.
  useEffect(() => {
    if (!native || !activeRuntimeProviderId) return
    let cancelled = false
    void fetchProviderRuntimeStatus(activeRuntimeProviderId)
      .then((status) => {
        if (cancelled) return
        setRuntimeStatuses((prev) => {
          const next = { ...prev }
          if (status) next[status.providerId] = status
          else delete next[activeRuntimeProviderId]
          return next
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeRuntimeProviderId, native])

  // Discord-only communities do not expose a public installer. Detect a
  // launcher that the player already installed, and re-check when they return
  // from Discord/Explorer so the big card unlocks without another restart.
  useEffect(() => {
    if (!native || !activeRuntimeProviderId) return
    let cancelled = false
    const check = () => {
      setLauncherChecks((prev) => ({ ...prev, [activeRuntimeProviderId]: true }))
      void detectProviderLauncher(activeRuntimeProviderId)
        .then((status) => {
          if (cancelled) return
          setLauncherDetections((prev) => {
            const next = { ...prev }
            if (status) next[status.providerId] = status
            else delete next[activeRuntimeProviderId]
            return next
          })
        })
        .catch(() => {})
        .finally(() => {
          if (cancelled) return
          setLauncherChecks((prev) => ({ ...prev, [activeRuntimeProviderId]: false }))
        })
    }
    check()
    const onFocus = () => check()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
    }
  }, [activeRuntimeProviderId, native])

  useEffect(() => {
    if (!native) return
    return subscribeProviderRuntimeProgress((progress) => {
      setRuntimeProgress((prev) => ({ ...prev, [progress.providerId]: progress }))
      if (progress.phase !== 'done') return
      setRuntimeStatuses((prev) => {
        const current = prev[progress.providerId]
        return {
          ...prev,
          [progress.providerId]: {
            providerId: progress.providerId,
            required: true,
            label: progress.label || current?.label || 'Companion Launcher',
            installed: true,
          },
        }
      })
    })
  }, [native])

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = uid()
    setToasts((prev) => {
      // Double-clicks and repeated Play retries can produce the same failure
      // several times in one pass. Keep one visible copy instead of stacking
      // identical panels on the right side.
      const duplicate = prev.some(
        (item) =>
          item.tone === toast.tone &&
          item.title === toast.title &&
          (item.description ?? '') === (toast.description ?? ''),
      )
      return duplicate ? prev : [...prev, { ...toast, id }]
    })
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, toast.ttlMs ?? TOAST_TTL)
  }, [])

  // A companion launcher starts its own game after VAULTED presses Play. The
  // card stays on "Starting…" until main observes the real client process, so
  // a launcher window alone is never reported as a running Fortnite session.
  useEffect(() => {
    if (!native) return
    const offStarted = subscribeCompanionGameStarted((payload) => {
      const active = externalLauncherRef.current
      if (!active || active.providerId !== payload.providerId) return
      setRunningId(active.buildId)
      setHostedLobby(null)
      setPhase('running')
      setLaunchStage(null)
      setLaunchFailure((current) => (current?.id === active.buildId ? null : current))
      pushToast({
        tone: 'success',
        title: 'Fortnite is running',
        description: 'Fortnite is running. Have fun.',
      })
    })
    const offTimeout = subscribeCompanionGameTimeout((payload) => {
      const active = externalLauncherRef.current
      if (!active || active.providerId !== payload.providerId) return
      setExternalLauncher(null)
      setRunningId((current) => (current === active.buildId ? null : current))
      setPhase('error')
      setLaunchStage(null)
      setLaunchFailure({ id: active.buildId, message: payload.message })
      pushToast({ tone: 'error', title: 'Fortnite did not start', description: payload.message })
    })
    const offAttention = subscribeCompanionPlayAttention((payload) => {
      const active = externalLauncherRef.current
      if (!active || active.providerId !== payload.providerId) return
      // An account gate is the only case where main puts the launcher on
      // screen. Stop the card from claiming it is still starting and report
      // either that sign-in or a hidden setup issue needs the player.
      setPhase('idle')
      setLaunchStage(null)
      setLaunchFailure({ id: active.buildId, message: payload.message })
      pushToast({
        tone: 'info',
        title: 'Launcher needs attention',
        description: payload.message,
        ttlMs: 20_000,
      })
    })
    const offLinked = subscribeCommunityBuildLinked((payload) => {
      const active = externalLauncherRef.current
      if (!active || active.providerId !== payload.providerId) return
      if (!payload.linked) {
        if (payload.supported && payload.reason === 'not-signed-in') {
          setLaunchStage('Sign in to the community launcher, then press Play…')
        }
        return
      }
      setLaunchStage('Build added to the launcher. Press Play there…')
      pushToast({
        tone: 'success',
        title: payload.already ? 'Build already in the launcher' : 'Build added to the launcher',
        description: `VAULTED handed this downloaded build to the community launcher${
          payload.title ? ` (${payload.title})` : ''
        }. Press Play in it; the launcher stays open when Fortnite starts.`,
        ttlMs: 12_000,
      })
    })
    return () => {
      offStarted()
      offTimeout()
      offAttention()
      offLinked()
    }
  }, [native, pushToast])

  // Older VAULTED versions kept the downloaded archive and a second complete
  // client tree beside the active install. Reclaim that space once at startup;
  // main only removes data when a complete selected client still exists.
  const cleanupRequested = useRef(false)
  useEffect(() => {
    if (!native || !profilesLoaded || cleanupRequested.current) return
    cleanupRequested.current = true
    void cleanupBuildStorage()
      .then(async (result) => {
        if (!result || result.freedBytes <= 0) return
        requestedDiskSizes.current.clear()
        for (const folder of result.folders) {
          const size = await getBuildSize(folder).catch(() => null)
          if (size != null) setDiskSizes((prev) => ({ ...prev, [folder]: size }))
        }
        const gigabytes = result.freedBytes / 1024 ** 3
        const amount =
          gigabytes >= 1
            ? `${gigabytes.toFixed(1)} GB`
            : `${Math.max(1, Math.round(result.freedBytes / 1024 ** 2))} MB`
        pushToast({
          tone: 'info',
          title: `Reclaimed ${amount} of disk space`,
          description: 'Removed duplicate build copies and downloaded archives that were already extracted.',
        })
      })
      .catch(() => {
        /* cleanup is best-effort and never blocks startup */
      })
  }, [native, profilesLoaded, pushToast])

  /** Step 1 of the season unlock: official companion-launcher install. */
  const handleInstallRuntime = useCallback(async () => {
    const providerId = activeCompanionProviderId
    if (!providerId) return
    // State updates are asynchronous, so two rapid clicks can otherwise start
    // two IPC installs before the runtimeBusy prop renders.
    if (runtimeInstallRef.current) return
    const current = runtimeProgress[providerId]
    if (
      current?.phase === 'downloading' ||
      current?.phase === 'dlls' ||
      current?.phase === 'installing'
    ) {
      return
    }
    runtimeInstallRef.current = providerId
    setRuntimeProgress((prev) => ({
      ...prev,
      [providerId]: {
        providerId,
        phase: 'downloading',
        percent: 0,
        received: 0,
        total: 0,
        etaSeconds: null,
        bytesPerSecond: null,
      },
    }))
    try {
      const result = await installProviderRuntime(providerId)
      if (!result.installed) {
        throw new Error(
          `${result.label} installed but its executable could not be found. Try again or install it from the official page.`,
        )
      }
      setRuntimeStatuses((prev) => ({
        ...prev,
        [providerId]: {
          providerId,
          required: true,
          label: result.label,
          installed: true,
        },
      }))
      // The launcher is installed now. Put the player on All Launchers, where
      // its green Start button is waiting, instead of leaving them in a season
      // setup modal after the download finishes.
      setView('launchers')
      pushToast({
        tone: 'success',
        title: `${result.label} ${result.version} installed`,
        description:
          activeBuild && !activeBuild.placeholder
            ? 'The official launcher is installed — open it from All Launchers, then Play Season.'
            : result.dlls && result.dlls.length > 0
              ? `Required DLLs (${result.dlls.join(', ')}) are staged — open it from All Launchers.`
              : 'The official launcher is installed — open it from All Launchers.',
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The runtime install failed.'
      setRuntimeProgress((prev) => ({
        ...prev,
        [providerId]: {
          ...(prev[providerId] || {
            providerId,
            percent: null,
            received: 0,
            total: 0,
            etaSeconds: null,
            bytesPerSecond: null,
          }),
          phase: 'error',
          error: message,
        },
      }))
      pushToast({ tone: 'error', title: 'Runtime install failed', description: message })
    } finally {
      runtimeInstallRef.current = null
    }
  }, [activeCompanionProviderId, pushToast, runtimeProgress])

  // Hub contract: picking a launcher-backed season prepares its real launcher
  // right away. Main reports the installed state safely; a missing launcher is
  // downloaded (with retries), installed and its DLLs staged by the same
  // handler the card's Install button uses, so the player never has to find or
  // download the project's launcher themselves.
  const autoRuntimePrep = useRef<Set<string>>(new Set())
  const activeRuntimeStatus = activeCompanionProviderId
    ? runtimeStatuses[activeCompanionProviderId]
    : undefined
  useEffect(() => {
    if (!native || !activeCompanionProviderId) return
    if (!activeRuntime?.required || activeRuntime.installed) return
    // Wait for main's installed-state probe so an already-installed launcher is
    // never downloaded again just because a card was selected.
    if (!activeRuntimeStatus || activeRuntimeStatus.installed) return
    if (autoRuntimePrep.current.has(activeCompanionProviderId)) return
    autoRuntimePrep.current.add(activeCompanionProviderId)
    void handleInstallRuntime()
  }, [
    activeCompanionProviderId,
    activeRuntime,
    activeRuntimeStatus,
    handleInstallRuntime,
    native,
  ])

  // The in-session heartbeat could not keep the account session alive. Tell the
  // player right away instead of letting locker saves and matchmaking tickets
  // fail silently later in the match.
  useEffect(() => {
    if (!native) return
    return subscribeProviderSessionExpired((payload) => {
      if (!payload?.providerId) return
      setProviderAuthStatus((prev) => {
        const current = prev[payload.providerId]
        if (!current) return prev
        return { ...prev, [payload.providerId]: { ...current, signedIn: false } }
      })
      pushToast({
        tone: 'error',
        title: `${payload.label || 'Online account'} session expired`,
        description:
          payload.message ||
          'Reconnect the account so locker saves and matchmaking keep working.',
      })
    })
  }, [native, pushToast])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const saveProfilesState = useCallback(
    async (next: ProfilesFile) => {
      const previous = profilesRef.current
      profilesRef.current = next
      setProfiles(next)
      try {
        const saved = await persistProfiles(next)
        profilesRef.current = saved
        setProfiles(saved)
        return saved
      } catch (error) {
        // Do not leave the UI showing a root/install that was never written.
        // Skip the rollback if a newer write already replaced this one; that
        // write owns the current state.
        if (profilesRef.current === next) {
          profilesRef.current = previous
          setProfiles(previous)
        }
        const message = error instanceof Error ? error.message : 'Could not save profiles.json.'
        pushToast({ tone: 'error', title: 'Could not save build profiles', description: message })
        throw error
      }
    },
    [pushToast],
  )

  const rememberInstalledBuild = useCallback(
    (
      build: Build,
      folder = build.path,
      launcherProviderId?: string,
      clearLauncher = false,
    ): Promise<boolean> => {
      if (!folder) return Promise.resolve(false)
      return saveProfilesState(
        withInstalledBuild(profilesRef.current, build, folder, {
          launcherProviderId,
          clearLauncher,
        }),
      )
        .then(() => true)
        .catch(() => false)
    },
    [saveProfilesState],
  )

  const forgetBuildProfile = useCallback(
    async (build: Build): Promise<boolean> => {
      const next = withoutBuildProfile(profilesRef.current, build)
      if (next === profilesRef.current) return true
      try {
        await saveProfilesState(next)
        return true
      } catch {
        // saveProfilesState already reported the write failure.
        return false
      }
    },
    [saveProfilesState],
  )

  /** Merges scan results into profiles.json and the 43 season cards at once. */
  const applyDetectedFolders = useCallback(
    async (
      entries: Array<string | LauncherLibraryBuild>,
    ): Promise<{ detections: DetectedBuild[]; saved: boolean }> => {
      const best = new Map<string, DetectedBuild>()
      for (const entry of entries) {
        const folder = typeof entry === 'string' ? entry : entry?.folder
        if (!folder) continue
        const launcherProviderId =
          typeof entry === 'string' ? '' : String(entry?.providerId || '').trim()
        const match = matchBuildFromFolder(folder, buildsRef.current, seasonManifest)
        if (!match) continue
        // Keep the launcher that supplied this exact folder with the season. A
        // build downloaded in Era must reopen Era, not the season's primary
        // Omen route. The previously associated launcher wins a tie so a scan
        // of the other launchers can never steal an existing install.
        const knownLauncher = profilesRef.current.builds[match.key]?.launcherProviderId || ''
        const detection: DetectedBuild = launcherProviderId
          ? { ...match, launcherProviderId }
          : match
        const current = best.get(match.key)
        const isKnown = (candidate: DetectedBuild) =>
          Boolean(candidate.launcherProviderId) &&
          candidate.launcherProviderId === knownLauncher
        if (
          !current ||
          detection.score > current.score ||
          (detection.score === current.score &&
            (isKnown(detection) !== isKnown(current)
              ? isKnown(detection)
              : detection.folder.length < current.folder.length))
        ) {
          best.set(match.key, detection)
        }
      }
      if (best.size === 0) return { detections: [], saved: true }

      const detections = [...best.values()]
      const nextProfiles = withDetectedBuilds(profilesRef.current, detections)
      // A scan is only "saved to profiles.json" after the write actually
      // returns. The UI must not claim persistence for a rejected save.
      let saved = false
      try {
        await saveProfilesState(nextProfiles)
        saved = true
      } catch {
        saved = false
      }

      const byKey = new Map(detections.map((detection) => [detection.key, detection]))
      let changed = false
      const nextBuilds = buildsRef.current.map((build) => {
        const detection = byKey.get(profileKeyForBuild(build))
        if (!detection) return build
        const profile = nextProfiles.builds[detection.key]
        const executable =
          profile?.executablePath || nextProfiles.defaultExecutablePath || executableFor(detection.folder)
        const providerLabel = profileProviderLabelFor(detection.build, nextProfiles)
        const version = detection.version || build.version
        const folderName = folderNameOf(detection.folder)
        // profiles.json already resolved which launcher owns this folder; a
        // scan of the same project's other catalog entry must not steal it.
        const launcherProviderId =
          profile?.launcherProviderId || detection.launcherProviderId || ''
        if (
          build.path === detection.folder &&
          build.executable === executable &&
          (build.providerLabel ?? '') === providerLabel &&
          (build.launcherProviderId ?? '') === launcherProviderId &&
          !build.placeholder &&
          build.version === version &&
          build.folderName === folderName
        ) {
          return build
        }
        changed = true
        return {
          ...build,
          path: detection.folder,
          executable,
          providerLabel,
          launcherProviderId: launcherProviderId || undefined,
          placeholder: false,
          version,
          folderName,
        }
      })

      if (changed) {
        buildsRef.current = nextBuilds
        setBuilds(nextBuilds)
      }
      setInstalled((prev) => {
        let changedInstalled = false
        const next = { ...prev }
        for (const detection of detections) {
          if (next[detection.build.id] !== true) {
            next[detection.build.id] = true
            changedInstalled = true
          }
        }
        return changedInstalled ? next : prev
      })

      return { detections, saved }
    },
    [saveProfilesState, seasonManifest],
  )

  // A season downloaded directly in a companion launcher is a real install,
  // even when VAULTED did not create the folder. Merge each launcher's verified
  // library on startup, then refresh when VAULTED regains focus after the
  // player downloads a season in that launcher. Play appears without forcing a
  // VAULTED restart and without trusting a stale or half-written entry.
  useEffect(() => {
    if (!native) return
    let cancelled = false
    const syncLauncherLibraries = () => {
      void scanLauncherLibraryBuilds().then((launcherBuilds) => {
        if (cancelled || launcherBuilds.length === 0) return
        void applyDetectedFolders(launcherBuilds).catch(() => {})
      })
    }
    syncLauncherLibraries()
    const onFocus = () => {
      if (!document.hidden) syncLauncherLibraries()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
    }
  }, [applyDetectedFolders, native])

  const scanExistingBuilds = useCallback(
    async (options: { quiet?: boolean; rootOverride?: string } = {}) => {
      if (!native) {
        if (!options.quiet) {
          pushToast({
            tone: 'error',
            title: 'Scanning needs the desktop app',
            description: 'Run "npm run app".',
          })
        }
        return { count: 0, saved: false }
      }

      setScanning(true)
      try {
        const override = options.rootOverride?.trim()
        const roots = override
          ? [override]
          : Array.from(
              new Set(
                [
                  profilesRef.current.defaultBuildsRoot || buildsRoot || '',
                  buildsRoot || '',
                  ...Object.values(seasonManifest).map((entry) => entry.defaultInstallDir),
                ]
                  .map((root) => root.trim())
                  .filter(Boolean),
              ),
            )
        const folders = await scanInstalledBuilds(roots)
        const { detections, saved } = await applyDetectedFolders(folders)

        if (!options.quiet) {
          if (detections.length === 0) {
            pushToast({
              tone: 'info',
              title: 'No installed builds found',
              description: override
                ? `No season build folders matched inside ${override}.`
                : 'Checked the builds root, the 43 manifest install folders, and the usual Downloads/Fortnite folders.',
            })
          } else if (saved) {
            pushToast({
              tone: 'success',
              title: 'Existing builds are ready',
              description: `${detections.length} season${detections.length === 1 ? '' : 's'} detected and saved to profiles.json.`,
            })
          }
          // A failed profiles write already produced its own error toast. The
          // builds are still usable for this session, so no success is claimed.
        }
        return { count: detections.length, saved }
      } finally {
        setScanning(false)
      }
    },
    [applyDetectedFolders, buildsRoot, native, pushToast, seasonManifest],
  )

  const handlePickDefaultBuildsRoot = useCallback(async () => {
    let picked: string | null
    try {
      picked = await pickDefaultBuildsRoot()
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Could not open the folder picker',
        description: error instanceof Error ? error.message : 'Unknown error.',
      })
      return null
    }
    if (!picked) return null

    try {
      await saveProfilesState({ ...profilesRef.current, defaultBuildsRoot: picked })
      return picked
    } catch {
      return null
    }
  }, [pushToast, saveProfilesState])

  const handlePickCloudInstallDir = useCallback(async () => {
    try {
      return await pickInstallDir()
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Could not open the folder picker',
        description: error instanceof Error ? error.message : 'Unknown error.',
      })
      return null
    }
  }, [pushToast])

  const handleConnectCloud = useCallback(
    async (rawUrl: string, installDir: string) => {
      setCloudStatus('syncing')
      setCloudError(null)
      try {
        const normalized = normalizeCloudUrl(rawUrl)
        // Validate before replacing a working saved source. The effect below
        // performs the final sync with the persisted settings.
        await resolveCloudSource(normalized)
        const saved = await persistCloudSettings({
          cloudSourceUrl: normalized,
          onlineServiceUrl: cloudSettings.onlineServiceUrl,
          defaultInstallDir: installDir,
          hostPublicLobby: cloudSettings.hostPublicLobby,
        })
        setCloudSettings(saved)
        setBuildsRoot(saved.defaultInstallDir)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not connect to that cloud source.'
        setCloudStatus('error')
        setCloudError(message)
        setSourcesError(message)
        pushToast({ tone: 'error', title: 'Cloud connection failed', description: message })
      }
    },
    [cloudSettings, pushToast],
  )

  const handleResetCloud = useCallback(async () => {
    setCloudStatus('syncing')
    setCloudError(null)
    try {
      const saved = await persistCloudSettings({
        cloudSourceUrl: '',
        onlineServiceUrl: cloudSettings.onlineServiceUrl,
        defaultInstallDir: '',
        hostPublicLobby: cloudSettings.hostPublicLobby,
      })
      setCloudSettings(saved)
      setBuildsRoot(saved.defaultInstallDir)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not reset the cloud source.'
      setCloudStatus('error')
      setCloudError(message)
      pushToast({ tone: 'error', title: 'Cloud reset failed', description: message })
    }
  }, [cloudSettings, pushToast])

  const handleSelect = useCallback((id: string) => {
    setActiveId(id)
    setPhase('idle')
  }, [])

  const handleAdd = useCallback(
    async (rawPath: string) => {
      if (!native) {
        pushToast({
          tone: 'error',
          title: 'Adding builds needs the desktop app',
          description: 'Run "npm run app" so VAULTED can verify the real Fortnite client.',
        })
        return
      }
      const typed = rawPath.trim().replace(/^["']|["']$/g, '')
      if (!typed) {
        pushToast({
          tone: 'error',
          title: 'No build folder was given',
          description: 'Choose the folder that contains FortniteClient-Win64-Shipping.exe.',
        })
        return
      }

      // The desktop app verifies the real client before anything is added. A
      // typed path that does not exist, or points at a folder without the
      // client, is an error; it must never show up as an installed build.
      let folder = typed
      let executable = ''
      if (native) {
        const resolved = await resolveBuildFolder(typed)
        if (!resolved.ok) {
          pushToast({
            tone: 'error',
            title: 'No Fortnite client in that folder',
            description: resolved.error,
          })
          return
        }
        folder = resolved.folder
        executable = resolved.executable
      }

      const duplicate = buildsRef.current.find(
        (build) => build.path && build.path.toLowerCase() === folder.toLowerCase(),
      )
      if (duplicate) {
        setActiveId(duplicate.id)
        pushToast({
          tone: 'info',
          title: 'Already in your library',
          description: `${duplicate.season.label} · v${duplicate.version}`,
        })
        return
      }

      const parsed = buildFromPath(folder, uid())
      const build: Build = executable ? { ...parsed, executable } : parsed

      if (!build.season.known) {
        pushToast({
          tone: 'error',
          title: 'Could not identify that build',
          description: 'The folder name does not contain a Fortnite version VAULTED recognises.',
        })
        return
      }

      // a season already listed in the library: link the folder to that slot
      const slot = buildsRef.current.find(
        (item) =>
          item.placeholder &&
          item.season.known &&
          item.season.chapter === build.season.chapter &&
          item.season.season === build.season.season,
      )

      if (slot) {
        const linked = { ...build, id: slot.id, addedAt: slot.addedAt }
        const saved = await rememberInstalledBuild(linked, folder)
        // Do not make the card look installed until the write actually landed;
        // saveProfilesState already reported the write error.
        if (!saved) return
        setBuilds((prev) =>
          prev.map((item) => (item.id === slot.id ? linked : item)),
        )
        setInstalled((prev) => ({ ...prev, [slot.id]: true }))
        setActiveId(slot.id)
        setPhase('idle')
        pushToast({
          tone: 'success',
          title: 'Build linked',
          description: `${build.season.label} · v${build.version}`,
        })
        return
      }

      const saved = await rememberInstalledBuild(build, folder)
      // saveProfilesState already reported the write error.
      if (!saved) return
      setBuilds((prev) => sortBuilds([...prev, build]))
      setInstalled((prev) => ({ ...prev, [build.id]: true }))
      setActiveId(build.id)
      setPhase('idle')
      pushToast({
        tone: 'success',
        title: 'Build added',
        description: build.season.known
          ? `${build.season.label} · v${build.version}`
          : `v${build.version} — no chapter mapping yet`,
      })
    },
    [native, pushToast, rememberInstalledBuild],
  )

  // The only manual step left: point a card at a build already on disk.
  const handleLinkExistingFolder = useCallback(async () => {
    try {
      const picked = await pickExistingBuildFolder()
      if (!picked) return
      if (!picked.ok) {
        pushToast({
          tone: 'error',
          title: 'No Fortnite client in that folder',
          description: picked.error,
        })
        return
      }

      const folder = picked.folder
      const duplicate = buildsRef.current.find(
        (build) => build.path && build.path.toLowerCase() === folder.toLowerCase(),
      )
      if (duplicate) {
        setActiveId(duplicate.id)
        pushToast({
          tone: 'info',
          title: 'Already linked',
          description: `${duplicate.season.label} is already using that folder.`,
        })
        return
      }

      // Match the picked folder to the existing 43-season card first. The
      // path parser is a fallback for builds with an unusual folder name.
      const detected = matchBuildFromFolder(folder, buildsRef.current, seasonManifest)
      const parsed = buildFromPath(folder, uid())
      const match =
        detected?.build ??
        buildsRef.current.find(
          (build) =>
            build.season.known &&
            parsed.season.known &&
            build.season.chapter === parsed.season.chapter &&
            build.season.season === parsed.season.season,
        )
      if (!match && !parsed.season.known) {
        pushToast({
          tone: 'error',
          title: 'Could not identify that build',
          description: 'The folder name does not contain a Fortnite version VAULTED recognises.',
        })
        return
      }

      const base = match ?? parsed
      const linked: Build = {
        ...base,
        id: base.id,
        path: folder,
        executable: picked.executable,
        placeholder: false,
        folderName: folderNameOf(folder),
        version: detected?.version || parsed.version || base.version,
      }

      const saved = await rememberInstalledBuild(linked, folder)
      // The folder is a real install, but the success claim includes linking it
      // to this card. That link only persists after profiles.json is written.
      if (!saved) return
      if (match) {
        setBuilds((prev) =>
          prev.map((item) =>
            item.id === match.id ? { ...linked, addedAt: item.addedAt } : item,
          ),
        )
      } else {
        setBuilds((prev) => sortBuilds([...prev, linked]))
      }
      setInstalled((prev) => ({ ...prev, [linked.id]: true }))
      requestedDiskSizes.current.delete(folder)
      setActiveId(linked.id)
      setPhase('idle')
      pushToast({
        tone: 'success',
        title: 'Existing folder linked',
        description: `${linked.season.label} is installed and ready to play.`,
      })
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Could not open the folder picker',
        description: error instanceof Error ? error.message : 'Unknown error.',
      })
    }
  }, [pushToast, rememberInstalledBuild, seasonManifest])

  /**
   * Install a season from its exact verified archive. Discord communities
   * advertise the build they run but distribute it as a file, not through a
   * launcher API VAULTED can drive. This is the download those seasons need:
   * the same archive the community links, fetched and verified by VAULTED.
   * The companion launcher is started afterwards for its own sign-in and Play
   * handoff, so the installed folder still belongs to that launcher.
   */
  const beginDownload = useCallback(
    async (
      build: Build,
      url: string,
      sha256?: string,
      fallbackUrl?: string,
      options: {
        repair?: boolean
        launchAfter?: boolean
        forceProviderId?: string
        preferredFolder?: string
        buildVersion?: string
        providerId?: string
        seasonId?: string
        buildId?: string
        validateProvider?: boolean
      } = {},
    ) => {
      const key = artKeyFor(build.season) ?? build.id
      pendingProviderLaunchRef.current = null
      pausedDownloadIds.current.delete(build.id)
      autoVerifiedIds.current.delete(build.id)
      setVerifyJobs((prev) => {
        const next = { ...prev }
        delete next[build.id]
        return next
      })
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      setDownloads((prev) => ({
        ...prev,
        [build.id]: {
          ...prev[build.id],
          percent: prev[build.id]?.percent ?? 0,
          phase: 'downloading',
          etaSeconds: null,
          speedBytesPerSecond: null,
          url,
          fallbackUrl,
          sha256: sha256 ?? null,
          providerBuild: undefined,
          repair: options.repair === true,
          launchAfter: options.launchAfter === true,
          forceProviderId: options.forceProviderId,
          preferredFolder: options.preferredFolder,
          buildVersion: options.buildVersion,
          providerId: options.providerId,
          seasonId: options.seasonId,
          buildId: options.buildId,
          validateProvider: options.validateProvider,
        },
      }))
      setPhase('idle')
      if (options.launchAfter) setLaunchStage(`Updating ${build.season.label} to the live build…`)

      try {
        const result = await startDownload(build.id, key, url, sha256, fallbackUrl, {
          repair: options.repair,
          preferredFolder: options.preferredFolder,
          providerId: options.providerId,
          seasonId: options.seasonId,
          buildId: options.buildId,
          validateProvider: options.validateProvider,
        })

        if (result.executable) {
          const executable = result.executable
          const parsed = buildFromPath(result.folder, build.id)
          // An archive-only season has no companion launcher. Do not persist a
          // historical provider id from an older profile: it would reattach a
          // dead launcher/login step after a fresh archive install.
          const launcherProviderId = build.archiveInstallable
            ? undefined
            : options.providerId || build.launcherProviderId
          const clearHistoricalLauncher = build.archiveInstallable === true
          const downloaded: Build = {
            ...build,
            executable,
            path: result.folder,
            folderName: parsed.folderName,
            version:
              options.buildVersion ??
              (parsed.version !== 'unknown' ? parsed.version : build.version),
            season: parsed.season.known ? parsed.season : build.season,
            placeholder: false,
            launcherProviderId: launcherProviderId || undefined,
          }
          const saved = await rememberInstalledBuild(
            downloaded,
            result.folder,
            launcherProviderId,
            clearHistoricalLauncher,
          )
          const companionNote = companionDownloadNote(result.companion)
          if (!saved) {
            setLaunchStage(null)
            return
          }
          if (result.runtimeInstalled && options.providerId) {
            setRuntimeStatuses((prev) => ({
              ...prev,
              [options.providerId!]: {
                providerId: options.providerId!,
                required: true,
                label: prev[options.providerId!]?.label || 'Companion Launcher',
                installed: true,
              },
            }))
          }
          setBuilds((prev) =>
            prev.map((item) =>
              item.id === build.id ? { ...downloaded, addedAt: item.addedAt } : item,
            ),
          )
          setInstalled((prev) => ({ ...prev, [build.id]: true }))
          requestedDiskSizes.current.delete(result.folder)
          if (options.launchAfter && !result.runtimeError) {
            pendingProviderLaunchRef.current = {
              build: downloaded,
              forceProviderId: options.forceProviderId,
            }
          }
          if (result.runtimeError) {
            pushToast({
              tone: 'info',
              title: 'Build downloaded — runtime needs attention',
              description: [result.runtimeError, companionNote].filter(Boolean).join(' '),
            })
          } else {
            pushToast({
              tone: 'success',
              title: options.launchAfter
                ? `Updated to the live ${downloaded.version} build`
                : build.archiveInstallable
                  ? 'Archive installed'
                  : 'Download complete',
              description: options.launchAfter
                ? `${build.season.label} now matches the live build — signing in and launching…`
                : build.archiveInstallable
                  ? `${build.season.label} is installed. Online play stays unavailable until a live server is listed; there is no Play action for this archive.`
                  : result.runtimeVersion
                    ? `${build.season.label} and its official launcher ${result.runtimeVersion} are ready — press Play.`
                    : `${build.season.label} is ready — press Play.`,
            })
            if (companionNote) {
              pushToast({
                tone: 'info',
                title: 'Companion launcher preparing',
                description: companionNote,
                ttlMs: 20_000,
              })
            }
          }
        } else {
          setInstalled((prev) => ({ ...prev, [build.id]: false }))
          pushToast({
            tone: 'info',
            title: 'Download finished — files kept',
            description:
              result.reason === 'mobile'
                ? `This source contains a mobile build (iOS/Android), not a Windows client. The download was kept at ${result.filePath}.`
                : `The archive was downloaded and unpacked, but no Windows client was found. Nothing was deleted — the files are in ${result.folder}.`,
          })
        }
      } catch (error) {
        setLaunchStage(null)
        if (pausedDownloadIds.current.has(build.id)) {
          return
        }
        const message = nativeMessage(
          error instanceof Error ? error.message : 'The build could not be downloaded.',
        )
        if (/abort|cancel/i.test(message)) {
          pushToast({ tone: 'info', title: 'Download cancelled', description: build.season.label })
        } else {
          pushToast({ tone: 'error', title: 'Download failed', description: message })
        }
      } finally {
        const paused = pausedDownloadIds.current.delete(build.id)
        setDownloads((prev) => {
          const next = { ...prev }
          if (paused && next[build.id]) {
            next[build.id] = { ...next[build.id], phase: 'paused', etaSeconds: null }
          } else {
            delete next[build.id]
          }
          return next
        })
      }
    },
    [pushToast, rememberInstalledBuild],
  )

  const beginProviderSync = useCallback(
    async (
      build: Build,
      options: {
        providerId?: string
        seasonId?: string
        buildId?: string
        launchAfter?: boolean
        /** full Verify repair: keep the verify card instead of download toasts */
        quiet?: boolean
      } = {},
    ): Promise<Build | null> => {
      const providerId = options.providerId || build.onlineProvider?.id
      const seasonId = options.seasonId || artKeyFor(build.season) || build.id
      const key = artKeyFor(build.season) ?? build.id
      if (!providerId) {
        pushToast({
          tone: 'error',
          title: 'No online build for this season',
          description: 'VAULTED has no downloadable online build mapped to this card.',
        })
        return null
      }
      if (!window.arc?.syncProviderBuild) {
        pushToast({
          tone: 'error',
          title: 'Build updates need the desktop app',
          description: 'Run "npm run app".',
        })
        return null
      }

      pausedDownloadIds.current.delete(build.id)
      autoVerifiedIds.current.delete(build.id)
      pendingProviderLaunchRef.current = null
      setVerifyJobs((prev) => {
        const next = { ...prev }
        delete next[build.id]
        return next
      })
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      setDownloads((prev) => ({
        ...prev,
        [build.id]: {
          ...prev[build.id],
          percent: prev[build.id]?.percent ?? 0,
          phase: 'downloading',
          etaSeconds: null,
          speedBytesPerSecond: null,
          url: undefined,
          fallbackUrl: undefined,
          sha256: null,
          providerBuild: {
            providerId,
            seasonId,
            ...(options.buildId ? { buildId: options.buildId } : {}),
          },
        },
      }))
      setPhase('idle')
      if (!options.quiet) setLaunchStage(`Updating ${build.season.label} to the live build…`)

      try {
        const result = await syncProviderBuild({
          id: build.id,
          key,
          providerId,
          seasonId,
          ...(options.buildId ? { buildId: options.buildId } : {}),
        })
        const synced: Build = {
          ...build,
          executable: result.executable,
          path: result.folder,
          folderName: result.buildName || build.folderName,
          version: result.buildVersion || build.version,
          placeholder: false,
        }
        const saved = await rememberInstalledBuild(synced, result.folder)
        if (!saved) {
          if (!options.quiet) setLaunchStage(null)
          return null
        }
        setBuilds((prev) =>
          prev.map((item) =>
            item.id === build.id ? { ...synced, addedAt: item.addedAt } : item,
          ),
        )
        setInstalled((prev) => ({ ...prev, [build.id]: true }))
        requestedDiskSizes.current.delete(result.folder)
        setDiskSizes((prev) => ({ ...prev, [result.folder]: result.totalBytes }))
        setActiveId(build.id)
        if (!options.quiet) {
          pushToast({
            tone: 'success',
            title: result.buildVersion
              ? `Updated to the live ${result.buildVersion} build`
              : 'Live build updated',
            description: [
              `${build.season.label} is up to date — ${options.launchAfter ? 'launching…' : 'ready to play.'}`,
              companionDownloadNote(result.companion),
            ]
              .filter(Boolean)
              .join(' '),
          })
        }
        if (options.launchAfter) {
          pendingProviderLaunchRef.current = { build: synced, forceProviderId: providerId }
        } else if (!options.quiet) {
          setLaunchStage(null)
        }
        return synced
      } catch (error) {
        if (!options.quiet) setLaunchStage(null)
        if (pausedDownloadIds.current.has(build.id)) return null
        const message = nativeMessage(error instanceof Error ? error.message : 'The live build could not be downloaded.')
        if (!options.quiet) {
          if (/abort|cancel/i.test(message)) {
            pushToast({ tone: 'info', title: 'Update cancelled', description: build.season.label })
          } else {
            pushToast({ tone: 'error', title: 'Live build update failed', description: message })
          }
          return null
        }
        throw error
      } finally {
        const paused = pausedDownloadIds.current.delete(build.id)
        setDownloads((prev) => {
          const next = { ...prev }
          if (paused && next[build.id]) {
            next[build.id] = { ...next[build.id], phase: 'paused', etaSeconds: null }
          } else {
            delete next[build.id]
          }
          return next
        })
      }
    },
    [pushToast, rememberInstalledBuild],
  )

  /**
   * A season install is owned by its wired launcher: open its own download
   * window, then adopt the exact folder that launcher installs. VAULTED never
   * fetches the build itself.
   */
  const beginLauncherInstall = useCallback(
    async (
      build: Build,
      providerId: string,
      options: { launchAfter?: boolean } = {},
    ) => {
      const key = artKeyFor(build.season) ?? build.id
      const source = seasonManifest[key]
      const provider = providerCatalog.find((entry) => entry.id === providerId)
      if (!provider || !providerOffersBuild(provider, build)) {
        setDialogOpen(true)
        pushToast({
          tone: 'info',
          title: 'Add an existing build',
          description: `${provider?.label || 'This launcher'} does not currently offer ${build.season.label}. Pick a build folder you downloaded elsewhere.`,
          ttlMs: 20_000,
        })
        return
      }
      if (!window.arc?.launcherInstall) {
        pushToast({
          tone: 'error',
          title: 'Launcher installs need the desktop app',
          description: 'Run "npm run app".',
        })
        return
      }
      pendingProviderLaunchRef.current = null
      pausedDownloadIds.current.delete(build.id)
      setVerifyJobs((prev) => {
        const next = { ...prev }
        delete next[build.id]
        return next
      })
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      setDownloads((prev) => ({
        ...prev,
        [build.id]: {
          percent: null,
          phase: 'launcher',
          etaSeconds: null,
          speedBytesPerSecond: null,
          url: 'launcher',
          providerId,
          seasonId: key,
        },
      }))
      setPhase('idle')
      try {
        const result = await installSeasonInLauncher({
          id: build.id,
          key,
          providerId,
          seasonId: key,
          version: source?.buildVersion || build.version,
          sizeBytes: source?.sizeBytes,
        })
        if (result.executable) {
          // A launcher can ignore the selected season and download its own
          // current build. Never adopt that folder as this card: check the real
          // client version before marking the season installed.
          const expectedVersion = source?.buildVersion || build.version
          // The handoff returns the version it adopted from the launcher's own
          // library; only probe the folder when it could not report one.
          let detectedVersion = result.buildVersion || ''
          if (!detectedVersion && typeof window.arc?.detectBuildVersion === 'function') {
            try {
              detectedVersion = String(
                (await window.arc.detectBuildVersion(result.folder))?.version || '',
              )
            } catch {
              detectedVersion = ''
            }
          }
          if (
            detectedVersion &&
            expectedVersion &&
            !sameBuildVersion(detectedVersion, expectedVersion)
          ) {
            setLaunchStage(null)
            pushToast({
              tone: 'error',
              title: 'Wrong build downloaded',
              description: `${result.label} installed Fortnite ${detectedVersion}, but ${build.season.label} needs ${expectedVersion}. Nothing was linked; add the correct build folder with Add existing build.`,
              ttlMs: 30_000,
            })
            return
          }
          const parsed = buildFromPath(result.folder, build.id)
          const downloaded: Build = {
            ...build,
            executable: result.executable,
            path: result.folder,
            folderName: parsed.folderName,
            version:
              result.buildVersion ||
              source?.buildVersion ||
              (parsed.version !== 'unknown' ? parsed.version : build.version),
            season: parsed.season.known ? parsed.season : build.season,
            placeholder: false,
            // Play must reopen the launcher whose library supplied this exact
            // folder, not whichever provider is merely first for the season.
            launcherProviderId: providerId,
          }
          const saved = await rememberInstalledBuild(downloaded, result.folder, providerId)
          if (!saved) {
            setLaunchStage(null)
            return
          }
          setBuilds((prev) =>
            prev.map((item) =>
              item.id === build.id ? { ...downloaded, addedAt: item.addedAt } : item,
            ),
          )
          setInstalled((prev) => ({ ...prev, [build.id]: true }))
          requestedDiskSizes.current.delete(result.folder)
          setActiveId(build.id)
          pushToast({
            tone: 'success',
            title: 'Launcher download complete',
            description: `${build.season.label} was downloaded by ${result.label} and is ready to play.`,
          })
          if (options.launchAfter) {
            pendingProviderLaunchRef.current = { build: downloaded, forceProviderId: providerId }
          }
          return
        }
        if (result.signInRequired) {
          pushToast({
            tone: 'info',
            title: `Sign in to ${result.label}`,
            description: `Finish the sign-in in ${result.label}, then press Download Season again.`,
          })
          return
        }
        pushToast({
          tone: 'info',
          title: `${result.label} opened`,
          description: `Download ${build.season.label} in ${result.label}. VAULTED is watching that launcher's library and adopts the exact build when the download finishes.`,
          ttlMs: 30_000,
        })
      } catch (error) {
        const message = nativeMessage(
          error instanceof Error ? error.message : 'The launcher could not start the download.',
        )
        pushToast({ tone: 'error', title: 'Launcher download failed', description: message })
      } finally {
        setDownloads((prev) => {
          const next = { ...prev }
          delete next[build.id]
          return next
        })
      }
      }, [providerCatalog, providerOffersBuild, pushToast, rememberInstalledBuild, seasonManifest],
  )

  const requestDownload = useCallback(
    (
      build: Build,
      options: {
        launchAfter?: boolean
        explicit?: boolean
        providerId?: string
        /** archive = the exact season build; launcher = the launcher's own picker */
        mode: 'archive' | 'launcher'
        repair?: boolean
      },
    ) => {
      const launchAfter = options.launchAfter === true
      if (!canDownloadBuilds()) {
        pushToast({ tone: 'error', title: 'Downloads need the desktop app', description: 'Run "npm run app".' })
        return
      }
      // A season build is 6–30 GB. Only the explicit Install Season button may
      // start one: selecting a card, pressing Start or resuming a launch must
      // never pull gigabytes on its own.
      if (options.explicit !== true && !installed[build.id] && !downloads[build.id]) {
        pushToast({
          tone: 'info',
          title: 'Install Season first',
          description: `Press Install Season to download ${build.season.label}.`,
        })
        return
      }
      // A launch-after-download may only start for a season whose route has
      // passed live verification. Repairs without a launch stay allowed, but a
      // Discord invite or dead launcher must never fetch a 10–30 GB build.
      if (launchAfter && !onlineIsPlayable(playModes[build.id])) {
        pushToast({
          tone: 'info',
          title: 'Online not available yet',
          description: ONLINE_UNAVAILABLE_MESSAGE,
        })
        return
      }

      // Continue must use the source that produced the bytes already on disk,
      // even when the manifest has since changed.
      const paused = downloads[build.id]?.phase === 'paused' ? downloads[build.id] : null
      if (paused?.providerBuild) {
        void beginProviderSync(build, { ...paused.providerBuild, launchAfter })
        return
      }
      if (paused?.url) {
        void beginDownload(build, paused.url, paused.sha256 ?? undefined, paused.fallbackUrl, {
          repair: paused.repair,
          launchAfter: launchAfter || paused.launchAfter === true,
          forceProviderId: paused.forceProviderId,
          preferredFolder: paused.preferredFolder,
          buildVersion: paused.buildVersion,
          providerId: paused.providerId,
          seasonId: paused.seasonId,
          buildId: paused.buildId,
          validateProvider: paused.validateProvider,
        })
        return
      }
      const key = artKeyFor(build.season)
      if (!key) {
        pushToast({
          tone: 'error',
          title: 'No chapter mapping',
          description: 'VAULTED cannot tell which season this build is.',
        })
        return
      }

      const providerId = options.providerId || build.onlineProvider?.id || ''
      const source = seasonManifest[key]

      // A Discord community advertises the exact build it runs but distributes
      // it as a file, not through a launcher API. A rotating launcher also only
      // carries its live season. Both install from the exact verified archive
      // the card names; main starts the companion launcher after the unpack so
      // Play still hands the folder to the community that owns it.
      if (options.mode !== 'launcher' && source?.downloadUrl) {
        void beginDownload(build, source.downloadUrl, source.sha256, source.fallbackDownloadUrl, {
          repair: options.repair === true || Boolean(source.providerBuild),
          launchAfter,
          preferredFolder: source.providerBuild ? source.buildVersion || undefined : undefined,
          buildVersion: source.buildVersion || undefined,
          providerId: providerId || source.providerBuild?.providerId,
          seasonId: source.providerBuild?.seasonId || key,
          buildId: source.providerBuild?.buildId,
          validateProvider: Boolean(source.providerBuild?.buildId),
        })
        return
      }
      if (source?.providerBuild) {
        void beginProviderSync(build, { ...source.providerBuild, launchAfter })
        return
      }

      // A launcher with an official installer owns its live build's download;
      // its own window handles the account and exact build picker.
      const provider = providerCatalog.find((entry) => entry.id === providerId)
      if (!providerId || !provider) {
        pushToast({
          tone: 'error',
          title: 'No source for this season',
          description: `${build.season.label} has no launcher or archive source configured.`,
        })
        return
      }
      void beginLauncherInstall(build, providerId, { launchAfter })
    },
    [
      beginDownload,
      beginLauncherInstall,
      beginProviderSync,
      downloads,
      installed,
      playModes,
      providerCatalog,
      pushToast,
      seasonManifest,
    ],
  )

  /**
   * Discord communities distribute their launcher through the community. When
   * VAULTED has no official installer for it, the player imports that launcher
   * once; the launcher then owns this season's download.
   */
  const ensureSeasonLauncher = useCallback(
    async (provider: GlobalBackend, build: Build): Promise<boolean> => {
      const isCommunityLauncher =
        (provider.mode === 'external' || provider.external === true) &&
        !provider.runtime
      if (!isCommunityLauncher) return true
      // The validated detector owns identity, not the raw imported record. A
      // wrong .exe from an earlier import must not let Step 1 fast-path past
      // the launcher-name check.
      const detected = await detectProviderLauncher(provider.id)
      if (detected?.installed) {
        // A launcher already installed at its documented path may have no
        // VAULTED record yet. Adopt it now so Step 1 and Play use the same
        // scanned executable.
        await adoptProviderLauncher(provider.id).catch(() => false)
        return true
      }
      pushToast({
        tone: 'info',
        title: `Add ${provider.label} once`,
        description: `Select the ${provider.label} launcher you downloaded from its Discord. VAULTED scans it, then it downloads ${build.season.label}.`,
        ttlMs: 30_000,
      })
      const file = await pickCommunityLauncherFile()
      if (!file) return false
      pushToast({
        tone: 'info',
        title: `Verifying ${provider.label}…`,
        description: 'Windows Defender scans the launcher before VAULTED will use it.',
        ttlMs: 30_000,
      })
      const imported = await importCommunityLauncherFile(provider.id, file)
      if (!imported?.ok) {
        throw new Error(`${provider.label} could not be imported.`)
      }
      // An import is not Step 1 until the validated detector can identify the
      // executable. This also rejects a wrong .exe selected from the picker.
      const confirmed = await detectProviderLauncher(provider.id)
      if (!confirmed?.installed) {
        throw new Error(
          `${provider.label} was imported but could not be verified. Select its launcher .exe and try again.`,
        )
      }
      await adoptProviderLauncher(provider.id).catch(() => false)
      return true
    },
    [pushToast],
  )

  // A pinned season route such as era-season-1 is still served by its
  // project's official launcher runtime (era-official). Resolve that runtime so
  // Step 1 can install the real launcher instead of asking for an arbitrary
  // imported executable.
  const launcherRuntimeProvider = useMemo(() => {
    const provider = activeCompanionProvider
    if (!provider) return null
    if (provider.runtime) {
      return { id: provider.id, label: provider.runtime.label || provider.label }
    }
    const base = provider.id.replace(/-season-\d+$/, '')
    if (base === provider.id) return null
    const official = seasonProviders.find(
      (entry) => entry.id === `${base}-official` && Boolean(entry.runtime),
    )
    return official
      ? { id: official.id, label: official.runtime?.label || official.label }
      : null
  }, [activeCompanionProvider, seasonProviders])

  /**
   * Step 1 for a community launcher: detect or import the launcher that owns
   * this season. Runtime-backed providers use the official installer above;
   * this path is for launchers distributed through their Discord.
   */
  const handleInstallLauncher = useCallback(async () => {
    if (activeRuntime?.required) {
      await handleInstallRuntime()
      return
    }
    const provider = activeCompanionProvider
    const build = activeBuild
    if (!provider || !build || launcherImportBusy[provider.id] === true) return
    setLauncherImportBusy((prev) => ({ ...prev, [provider.id]: true }))
    setLauncherImportError((prev) => ({ ...prev, [provider.id]: null }))
    try {
      if (launcherRuntimeProvider) {
        const result = await installProviderRuntime(launcherRuntimeProvider.id)
        if (!result.installed) {
          throw new Error(
            `${result.label || launcherRuntimeProvider.label} installed but its executable could not be found.`,
          )
        }
      } else {
        const ready = await ensureSeasonLauncher(provider, build)
        if (!ready) return
      }
      const detected = await detectProviderLauncher(provider.id)
      if (!detected?.installed) {
        throw new Error(
          `${launcherRuntimeProvider?.label || provider.label || 'Launcher'} was installed but could not be detected. Select its launcher .exe and try again.`,
        )
      }
      setLauncherDetections((prev) => ({ ...prev, [provider.id]: detected }))
      // Same destination as an official install: the downloaded launcher must
      // be visible on All Launchers, ready for its green Start button.
      setView('launchers')
      pushToast({
        tone: 'success',
        title: `${launcherRuntimeProvider?.label || provider.label || 'Launcher'} installed`,
        description:
          !build.placeholder
            ? 'Open it from All Launchers, then Play Season.'
            : `Open it from All Launchers, then install ${build.season.label}.`,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The launcher could not be installed.'
      setLauncherImportError((prev) => ({ ...prev, [provider.id]: message }))
      pushToast({ tone: 'error', title: 'Launcher install failed', description: message })
    } finally {
      setLauncherImportBusy((prev) => ({ ...prev, [provider.id]: false }))
    }
  }, [
    activeBuild,
    activeCompanionProvider,
    activeRuntime,
    ensureSeasonLauncher,
    handleInstallRuntime,
    launcherImportBusy,
    launcherRuntimeProvider,
    pushToast,
  ])

  /**
   * Hub install path. Only official runtime metadata is allowed to start an
   * installer download; Discord-distributed launchers use their community
   * route instead of guessing at an executable. The native runtime keeps its
   * own Defender scan and zero-local-server guard.
   */
  const handleHubInstall = useCallback(
    async (launcher: HubLauncher) => {
      const providerId = launcher.runtimeProviderId || launcher.providerIds[0]
      const provider = providerCatalog.find((entry) =>
        launcher.providerIds.includes(entry.id),
      )
      if (!providerId || (!launcher.runtime?.downloadUrl && !launcher.runtime?.versionUrl)) {
        if (launcher.discordUrl) {
          // Same tracked hand-off as the explicit Join Discord button: the card
          // turns grey, then green, then keeps the way back to the server.
          const opened = await openAndTrackDiscordInvite(launcher.discordUrl)
          if (opened) {
            pushToast({
              tone: 'info',
              title: `${launcher.name} Discord opened`,
              description: 'Join the community for its launcher download and setup help.',
            })
            return
          }
        }
        pushToast({
          tone: 'error',
          title: 'No official installer for this launcher',
          description: launcher.launcherProviderId
            ? 'Use its community Discord to install the launcher, then VAULTED will detect it.'
            : 'Use its community Discord for download, setup, and support.',
        })
        return
      }
      if (!native) {
        pushToast({
          tone: 'info',
          title: 'Installer downloads need the desktop app',
          description: 'Open VAULTED on Windows to scan and install this launcher safely.',
        })
        return
      }
      if (runtimeInstallRef.current) {
        pushToast({
          tone: 'info',
          title: 'A launcher is already installing',
          description: 'Let the current verified installer finish before starting another.',
        })
        return
      }

      runtimeInstallRef.current = providerId
      setRuntimeProgress((prev) => ({
        ...prev,
        [providerId]: {
          providerId,
          label: launcher.runtime?.label || provider?.label || launcher.name,
          phase: 'downloading',
          percent: 0,
          received: 0,
          total: 0,
          etaSeconds: null,
          bytesPerSecond: null,
        },
      }))
      setLauncherImportError((prev) => ({ ...prev, [providerId]: null }))
      try {
        const result = await installProviderRuntime(providerId)
        if (!result?.installed) {
          throw new Error(
            result?.label
              ? `${result.label} installed but its launcher could not be found.`
              : `${launcher.name} installed but its launcher could not be found.`,
          )
        }
        // The installer result already means main found the executable. Confirm
        // it through the same detector the cards use before publishing any
        // installed/success state, so a failed verification can never look like
        // a finished install.
        const detection = await detectProviderLauncher(providerId).catch(() => null)
        const runtimeStatus = detection?.installed
          ? null
          : await fetchProviderRuntimeStatus(providerId).catch(() => null)
        if (!detection?.installed && runtimeStatus?.installed !== true) {
          throw new Error(
            `${launcher.name} was installed, but VAULTED could not verify its launcher executable. Open it once, then press Install again.`,
          )
        }
        setRuntimeStatuses((prev) => ({
          ...prev,
          [providerId]: {
            providerId,
            required: true,
            label: result.label || launcher.runtime?.label || launcher.name,
            installed: true,
          },
        }))
        setLauncherDetections((prev) => ({
          ...prev,
          [providerId]: detection ?? {
            providerId,
            label: result.label || launcher.name,
            installed: true,
          },
        }))
        setRuntimeProgress((prev) => {
          const next = { ...prev }
          delete next[providerId]
          return next
        })
        // The launcher is now installed. Put the player on All Launchers so
        // the card is visibly there with its green Start Launcher button,
        // instead of leaving them on Downloads after the install finishes.
        setView('launchers')
        pushToast({
          tone: 'success',
          title: `${launcher.name} installed`,
          description: 'Verified, scanned, and ready to open from All Launchers.',
        })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'The launcher could not be installed.'
        setRuntimeProgress((prev) => ({
          ...prev,
          [providerId]: {
            providerId,
            label: launcher.runtime?.label || launcher.name,
            phase: 'error',
            percent: null,
            received: 0,
            total: 0,
            etaSeconds: null,
            bytesPerSecond: null,
            error: message,
          },
        }))
        setLauncherImportError((prev) => ({ ...prev, [providerId]: message }))
        pushToast({ tone: 'error', title: `${launcher.name} install failed`, description: message })
      } finally {
        runtimeInstallRef.current = null
      }
    },
    [native, providerCatalog, pushToast],
  )

  const handleHubOpen = useCallback(
    async (launcher: HubLauncher) => {
      if (!window.arc?.openProviderLauncher) {
        pushToast({
          tone: 'error',
          title: 'Open Launcher needs the desktop app',
          description: 'Run VAULTED on Windows to launch your installed launchers.',
        })
        return
      }
      const providerId =
        launcher.providerIds.find(
          (id) => launcherDetections[id]?.installed || runtimeStatuses[id]?.installed,
        ) ||
        launcher.launcherProviderId ||
        launcher.runtimeProviderId ||
        launcher.primaryProviderId
      try {
        const result = await window.arc.openProviderLauncher(providerId, {
          name: launcher.name,
          signInOnly: true,
        })
        if (!result?.opened) {
          throw new Error(result?.error || `${launcher.name} could not be opened.`)
        }
        if (result.visible === false) {
          throw new Error(
            result.error || `${launcher.name} is running but its window could not be shown.`,
          )
        }
        setHubRunningProviders((prev) =>
          updateProviderSet(
            prev,
            [providerId, ...launcher.providerIds, launcher.primaryProviderId],
            true,
          ),
        )
        pushToast({
          tone: 'success',
          title: `${launcher.name} opened`,
          description: 'Your launcher is in front of you. Use Close Launcher here when you are done.',
        })
      } catch (error) {
        pushToast({
          tone: 'error',
          title: `${launcher.name} could not open`,
          description:
            error instanceof Error ? error.message : 'Try opening the launcher manually.',
        })
      }
    },
    [launcherDetections, pushToast, runtimeStatuses],
  )

  const handleHubClose = useCallback(
    async (launcher: HubLauncher) => {
      if (!window.arc?.stopProviderLauncher) {
        pushToast({
          tone: 'error',
          title: 'Close Launcher needs the desktop app',
          description: 'Run VAULTED on Windows to close your launchers.',
        })
        return
      }
      if (hubClosingKey) return
      setHubClosingKey(launcher.key)
      const providerIds = [
        ...new Set([...launcher.providerIds, launcher.primaryProviderId]),
      ]
      let stopped = false
      let failures = 0
      try {
        for (const providerId of providerIds) {
          try {
            const result = await stopProviderLauncher(providerId)
            if (result.stopped) stopped = true
            else if (result.survivors > 0) failures += 1
          } catch {
            failures += 1
          }
        }
        if (failures > 0) {
          throw new Error('The launcher process is still running and could not be closed.')
        }
        setHubRunningProviders((prev) => updateProviderSet(prev, providerIds, false))
        pushToast({
          tone: stopped ? 'success' : 'info',
          title: stopped ? `${launcher.name} closed` : `${launcher.name} is already closed`,
          description: stopped
            ? 'The launcher was closed. Your downloaded seasons are still on this PC.'
            : 'VAULTED found no running launcher process to close.',
        })
      } catch (error) {
        pushToast({
          tone: 'error',
          title: `${launcher.name} could not close`,
          description:
            error instanceof Error ? error.message : 'Close the launcher from Windows and try again.',
        })
      } finally {
        setHubClosingKey((current) => (current === launcher.key ? null : current))
      }
    },
    [hubClosingKey, pushToast],
  )

  const handleHubImport = useCallback(
    (launcher: HubLauncher) => {
      if (!native) {
        pushToast({
          tone: 'info',
          title: 'Launcher import needs the desktop app',
          description: 'Open VAULTED on Windows to scan a launcher you downloaded from Discord.',
        })
        return
      }
      const provider = providerCatalog.find(
        (entry) => launcher.providerIds.includes(entry.id) && entry.discordGate,
      )
      if (!provider?.discordGate) {
        pushToast({
          tone: 'info',
          title: `${launcher.name} has no importable Discord launcher`,
          description: 'Use its official installer or community route instead.',
        })
        return
      }
      setHubImportLauncher(launcher)
    },
    [native, providerCatalog, pushToast],
  )

  const handleHubImported = useCallback(
    async (providerId: string) => {
      const label =
        hubImportLauncher?.name ||
        providerCatalog.find((entry) => entry.id === providerId)?.label ||
        'Community launcher'
      const detection = await detectProviderLauncher(providerId).catch(() => null)
      // The importer verified the file, but the card must read the same
      // installed record the Start button will use. Never invent an installed
      // record when both checks disagree.
      const status = detection?.installed
        ? null
        : await fetchCommunityLauncherStatus(providerId)
      if (!detection?.installed && status?.installed !== true) {
        pushToast({
          tone: 'error',
          title: `${label} could not be verified`,
          description:
            'The file was scanned, but its launcher executable was not recorded. Select the launcher again.',
        })
        return
      }
      setLauncherDetections((prev) => ({
        ...prev,
        [providerId]: detection ?? {
          providerId,
          label,
          installed: true,
        },
      }))
      // A community launcher imported from Downloads must land on the same
      // All Launchers surface as an official install, with Start ready.
      setView('launchers')
      pushToast({
        tone: 'success',
        title: `${label} added`,
        description: 'Verified and ready to open from All Launchers.',
      })
    },
    [hubImportLauncher, providerCatalog, pushToast],
  )

  const handleHubDiscord = useCallback(
    async (launcher: HubLauncher) => {
      if (!launcher.discordUrl) {
        pushToast({
          tone: 'info',
          title: `${launcher.name} has no verified Discord`,
          description: 'This project uses its official launcher download instead.',
        })
        return
      }
      // The shared join state paints the button grey while the invite is on its
      // way, green once Discord accepts it, then keeps the way back on the card.
      const opened = await openAndTrackDiscordInvite(launcher.discordUrl)
      if (!opened) {
        pushToast({
          tone: 'error',
          title: 'Discord could not open',
          description:
            'Windows did not hand the invite to Discord. Copy the invite from the project and paste it into Discord.',
        })
        return
      }
      pushToast({
        tone: 'info',
        title: `${launcher.name} Discord opened`,
        description: launcher.importable
          ? 'Verified community invite. Download and setup help are there — this card keeps the way back.'
          : 'Community invite. Download and setup help are there — this card keeps the way back.',
      })
    },
    [pushToast],
  )

  // The card's explicit three-stage gate: launcher -> season -> play. It is
  // null for native clients and Discord-only routes that have no launcher app.
  const activeLauncherSetup = useMemo(() => {
    const provider = activeCompanionProvider
    if (!provider) return null
    // Only a season with a real launcher descriptor gets the launcher gate.
    // The catalog synthesizes a generic executable guess for every Discord
    // community; only an explicit provider.json descriptor (or an official
    // runtime/alias) means Step 1 is real. An archive/direct-launch community
    // can install its exact build without one, so forcing it into a file picker
    // would be a dead end.
    const launcherBacked =
      Boolean(provider.runtime) ||
      provider.launcherDeclared === true ||
      Boolean(launcherRuntimeProvider)
    if (!launcherBacked) return null
    const progress = activeCompanionProviderId
      ? runtimeProgress[activeCompanionProviderId]
      : undefined
    const detection = activeCompanionProviderId
      ? launcherDetections[activeCompanionProviderId]
      : undefined
    const installed =
      activeRuntime?.installed === true ||
      activeLauncher?.installed === true ||
      detection?.installed === true
    const busy =
      (activeCompanionProviderId
        ? launcherImportBusy[activeCompanionProviderId] === true
        : false) ||
      progress?.phase === 'downloading' ||
      progress?.phase === 'dlls' ||
      progress?.phase === 'installing'
    const error =
      progress?.phase === 'error'
        ? progress.error || 'The launcher install failed.'
        : activeCompanionProviderId
          ? launcherImportError[activeCompanionProviderId] ?? null
          : null
    const checking =
      native &&
      Boolean(activeCompanionProviderId) &&
      launcherChecks[activeCompanionProviderId!] !== false
    return {
      label:
        launcherRuntimeProvider?.label ||
        activeRuntime?.label ||
        activeLauncher?.label ||
        provider.label ||
        'Launcher',
      installed,
      busy,
      error,
      checking,
      discordUrl: provider.discordGate?.inviteUrl || null,
      onInstall: () => void handleInstallLauncher(),
    }
  }, [
    activeCompanionProvider,
    activeCompanionProviderId,
    activeLauncher,
    activeRuntime,
    handleInstallLauncher,
    launcherDetections,
    launcherRuntimeProvider,
    launcherImportBusy,
    launcherImportError,
    launcherChecks,
    runtimeProgress,
  ])

  /**
   * The only entry point allowed to start a multi-gigabyte season install.
   * An official launcher with runtime metadata downloads its live build; a
   * Discord community (or a launcher rotated to another season) installs its
   * exact verified archive and then hands the folder to that launcher for
   * Play. VAULTED never runs a local server.
   */
  const handleInstallSeason = useCallback(async () => {
    const build = activeBuild
    if (!build) return
    if (activeDownloadMode === 'none') {
      setDialogOpen(true)
      pushToast({
        tone: 'info',
        title: 'Add an existing build',
        description: `${build.season.label} has no launcher currently offering this exact build. Pick a folder you downloaded elsewhere.`,
        ttlMs: 20_000,
      })
      return
    }
    // The background poll is a cache. Re-check the live season at click time so
    // Era's current 6.21 build uses Era's own downloader instead of an archive
    // just because the first status sample had not arrived yet.
    let liveStatuses: Record<string, ProviderLiveStatus> | null = null
    try {
      liveStatuses = (await window.arc?.providerLiveStatus?.()) ?? null
    } catch {
      /* fall back to the last known live sample */
    }
    if (liveStatuses) {
      setProviderLiveStatus(liveStatuses)
      setProviderLiveChecked(true)
      setProviderLiveError(false)
    }

    const provider =
      installProviderForBuild(build) ??
      activeCompanionProvider ??
      providerCatalog.find((entry) => entry.id === build.onlineProvider?.id) ??
      null
    const providerId = provider?.id || build.onlineProvider?.id || ''
    const key = artKeyFor(build.season) ?? build.id
    const source = seasonManifest[key]
    const installProvider =
      provider && liveStatuses?.[provider.id]
        ? { ...provider, live: liveStatuses[provider.id] }
        : provider
    // One route decision for Download, Reinstall and the download button. An
    // official launcher with runtime metadata downloads its own live build; a
    // Discord community, a direct-launch route, or a launcher rotated away from
    // this season installs the exact archive this card names.
    const route = seasonInstallRoute(installProvider, key, source)
    if (route === 'archive') {
      requestDownload(build, { explicit: true, providerId, mode: 'archive' })
      return
    }
    if (route === 'provider') {
      // A manifest-backed build carries its own provider metadata. This path
      // never fetches a local server.
      void beginProviderSync(
        build,
        source?.providerBuild
          ? { ...source.providerBuild, seasonId: key }
          : { providerId, seasonId: key },
      )
      return
    }
    // Every launcher-owned season is handed to its own account and picker. A
    // Discord community without official installer metadata imports it once.
    const hasLauncher = route === 'launcher'
    if (!providerId || !provider || !hasLauncher) {
      // Discord-only providers have no launcher window. Their community is the
      // download path, so open exactly that invite instead of a dead button.
      const gate =
        provider?.discordGate ??
        build.discordGates?.find((entry) => entry.providerId === providerId) ??
        build.discordGates?.[0] ??
        null
      if (gate?.inviteUrl) {
        void openAndTrackDiscordInvite(gate.inviteUrl).then((opened) => {
          if (!opened) {
            pushToast({
              tone: 'error',
              title: 'Discord could not open',
              description: nativeMessage(
                'Windows did not hand the invite to Discord. Copy the invite from the project and paste it into Discord.',
              ),
            })
            return
          }
          pushToast({
            tone: 'info',
            title: `${gate.label || 'Community Discord'} opened`,
            description: `Download ${build.season.label} from that community, then use Add Build to link the folder.`,
            ttlMs: 30_000,
          })
        })
        return
      }
      // No launcher and no Discord source: the only real path is a build folder
      // the player already has. Open Add Build instead of pretending to download.
      setDialogOpen(true)
      pushToast({
        tone: 'info',
        title: 'Add an existing build',
        description: `${build.season.label} has no launcher or Discord source. Pick the build folder you downloaded elsewhere.`,
        ttlMs: 20_000,
      })
      return
    }
    void (async () => {
      let launcherReady = false
      try {
        launcherReady = await ensureSeasonLauncher(provider, build)
      } catch (error) {
        pushToast({
          tone: 'error',
          title: `${provider.label} could not be imported`,
          description: nativeMessage(
            error instanceof Error ? error.message : `Import ${provider.label} and try again.`,
          ),
        })
        return
      }
      if (!launcherReady) return
      try {
        const status = await checkLauncherAuth(providerId)
        if (
          !status?.hasLauncher ||
          status.signedIn === true ||
          (status.signedIn === null && launcherConfirmedRef.current.has(providerId))
        ) {
          requestDownload(build, { explicit: true, providerId, mode: 'launcher' })
          return
        }
        setLauncherAuthStatuses((prev) => ({ ...prev, [providerId]: status }))
        setLauncherSignInOpened(false)
        setLauncherSignInError(null)
        setLauncherSignIn({
          providerId,
          label: status.label || provider.label || 'Launcher',
          seasonLabel: build.season.label,
          verifiable: status.verifiable === true,
          signedIn: status.signedIn,
        })
      } catch {
        // A launcher-status read must never block a download. If the bridge is
        // unavailable, hand off to the launcher and let it own the sign-in.
        requestDownload(build, { explicit: true, providerId, mode: 'launcher' })
      }
    })()
  }, [
    activeBuild,
    activeCompanionProvider,
    activeDownloadMode,
    beginProviderSync,
    ensureSeasonLauncher,
    installProviderForBuild,
    providerCatalog,
    pushToast,
    requestDownload,
    seasonManifest,
  ])

  /** Open the launcher account popup from the card's Sign in button. */
  const openLauncherSignIn = useCallback(() => {
    const build = activeBuild
    const providerId = activeCompanionProviderId
    if (!build || !providerId) return
    const status = launcherAuthStatuses[providerId]
    if (status?.signedIn === true) return
    setLauncherSignInOpened(false)
    setLauncherSignInError(null)
    setLauncherSignIn({
      providerId,
      label: status?.label || launcherSignInLabel,
      seasonLabel: build.season.label,
      verifiable: status?.verifiable === true,
      signedIn: status?.signedIn ?? null,
    })
  }, [
    activeBuild,
    activeCompanionProviderId,
    launcherAuthStatuses,
    launcherSignInLabel,
  ])

  const closeLauncherSignIn = useCallback(() => {
    if (launcherSignInBusy) return
    setLauncherSignIn(null)
    setLauncherSignInOpened(false)
    setLauncherSignInError(null)
  }, [launcherSignInBusy])

  const openLauncherForSignIn = useCallback(async () => {
    const prompt = launcherSignIn
    if (!prompt || !window.arc?.openProviderLauncher) return
    setLauncherSignInBusy(true)
    setLauncherSignInError(null)
    try {
      const result = await window.arc.openProviderLauncher(prompt.providerId, {
        name: `${prompt.seasonLabel} sign-in`,
        signInOnly: true,
      })
      if (!result?.opened) {
        throw new Error(result?.error || `${prompt.label} could not be opened.`)
      }
      if (result.visible === false) {
        throw new Error(result.error || `${prompt.label} is running but its window could not be shown.`)
      }
      setLauncherSignInOpened(true)
    } catch (error) {
      setLauncherSignInError(
        error instanceof Error ? error.message : 'The launcher could not be opened.',
      )
    } finally {
      setLauncherSignInBusy(false)
    }
  }, [launcherSignIn])

  /**
   * Finish a launcher sign-in in one place: record the account, close the
   * launcher window VAULTED opened for it, bring VAULTED back to the front and
   * restore the Download Season button. The download itself still waits for
   * the player's click.
   */
  const finishLauncherSignIn = useCallback(
    async (prompt: LauncherSignInPrompt, status: LauncherAuthStatus | null, opened: boolean) => {
      if (launcherSignInCompletingRef.current) return
      launcherSignInCompletingRef.current = true
      setLauncherSignInBusy(true)
      setLauncherSignInError(null)
      try {
        if (status) {
          setLauncherAuthStatuses((prev) => ({ ...prev, [prompt.providerId]: status }))
          if (status.signedIn === true) {
            // Unlock the card immediately; main has already written the
            // provider-keyed account record when it verified the session.
            launcherConfirmedRef.current.add(prompt.providerId)
            setLauncherConfirmedIds((prev) =>
              prev.includes(prompt.providerId) ? prev : [...prev, prompt.providerId],
            )
            if (status.recorded !== true) {
              void recordLauncherAccount(prompt.providerId, {
                label: prompt.label,
                verifiable: status.verifiable === true,
              })
            }
          } else if (status.signedIn === null && prompt.signedIn === null) {
            // No readable store answered for this launcher. Register the
            // completed sign-in window for this exact provider instead of
            // pretending VAULTED verified a token it never saw.
            launcherConfirmedRef.current.add(prompt.providerId)
            setLauncherConfirmedIds((prev) =>
              prev.includes(prompt.providerId) ? prev : [...prev, prompt.providerId],
            )
            void recordLauncherAccount(prompt.providerId, {
              label: prompt.label,
              verifiable: false,
            })
          }
        } else if (prompt.signedIn === null) {
          // The launcher window closed and no store could be read. The closed
          // sign-in window is the confirmation for this provider only.
          launcherConfirmedRef.current.add(prompt.providerId)
          setLauncherConfirmedIds((prev) =>
            prev.includes(prompt.providerId) ? prev : [...prev, prompt.providerId],
          )
          void recordLauncherAccount(prompt.providerId, {
            label: prompt.label,
            verifiable: false,
          })
        }
        if (opened) {
          // Close only the season launcher VAULTED opened for sign-in. It cannot
          // reach any game process because this path never pressed Play.
          try {
            await stopProviderLauncher(prompt.providerId)
          } catch {
            /* close is best-effort; the account is still confirmed */
          }
        }
        setLauncherSignIn(null)
        setLauncherSignInOpened(false)
        try {
          await window.arc?.window?.focus?.()
        } catch {
          /* focus is best-effort */
        }
      } finally {
        setLauncherSignInBusy(false)
      }
    },
    [],
  )

  // The completion lock is released only after the popup is gone, so a late
  // launcher-exit event cannot record the same sign-in twice.
  useEffect(() => {
    if (!launcherSignIn) launcherSignInCompletingRef.current = false
  }, [launcherSignIn])

  // Every launcher writes its own account somewhere: Eon's Settings.ini, Omen's
  // .auth, a Local Storage token for the WebView2 projects, or its live session
  // API. Poll that exact provider while its window is open so the player never
  // has to return to VAULTED or press a continue button.
  useEffect(() => {
    const prompt = launcherSignIn
    if (!prompt || !launcherSignInOpened || launcherSignInBusy) return
    let cancelled = false
    let timer = 0
    const poll = async () => {
      if (cancelled || launcherSignInCompletingRef.current) return
      let status: LauncherAuthStatus | null = null
      try {
        status = await checkLauncherAuth(prompt.providerId)
      } catch {
        /* keep polling while the launcher window is open */
      }
      if (cancelled) return
      if (status) {
        setLauncherAuthStatuses((prev) => ({ ...prev, [prompt.providerId]: status }))
      }
      if (status?.signedIn === true) {
        void finishLauncherSignIn(prompt, status, true)
        return
      }
      timer = window.setTimeout(poll, 1500)
    }
    timer = window.setTimeout(poll, 1200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [finishLauncherSignIn, launcherSignIn, launcherSignInBusy, launcherSignInOpened])

  // If the player closes the sign-in window themselves, re-read that launcher's
  // saved session once and close the popup automatically. A verified session is
  // recorded; a signed-out store is left signed out instead of being faked.
  useEffect(() => {
    const prompt = launcherSignIn
    if (!prompt || !launcherSignInOpened) return
    let cancelled = false
    const unsubscribe = subscribeProviderLauncherExit((payload) => {
      if (payload.providerId !== prompt.providerId) return
      if (launcherSignInCompletingRef.current) return
      void (async () => {
        let status: LauncherAuthStatus | null = null
        try {
          status = await checkLauncherAuth(prompt.providerId)
        } catch {
          status = null
        }
        if (cancelled) return
        void finishLauncherSignIn(prompt, status, true)
      })()
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [finishLauncherSignIn, launcherSignIn, launcherSignInOpened])

  /** One-click repair to the exact live provider build, then Play. */
  const handleUpdateLiveBuild = useCallback(() => {
    const build = activeBuild
    if (!build) return
    const seasonId = artKeyFor(build.season) ?? build.id
    const source = seasonManifest[seasonId]
    const providerId = activeBuildIssue?.providerId || build.onlineProvider?.id
    if (!providerId) {
      pushToast({
        tone: 'error',
        title: 'No online build for this season',
        description: 'VAULTED could not find the online build mapped to this season.',
      })
      return
    }
    // A live build is updated by its launcher, not by a VAULTED archive. Native
    // providers with a chunk manifest still use their signed sync path.
    const provider = launcherProviderForBuild(build) ?? providerCatalog.find((entry) => entry.id === providerId) ?? null
    const hasLauncher =
      Boolean(provider) &&
      (provider?.mode === 'external' ||
        provider?.external === true ||
        Boolean(provider?.runtime || provider?.launcher))
    if (hasLauncher && provider) {
      void (async () => {
        try {
          if (!(await ensureSeasonLauncher(provider, build))) return
          await beginLauncherInstall(build, provider.id, { launchAfter: true })
        } catch (error) {
          pushToast({
            tone: 'error',
            title: `${provider.label} could not be prepared`,
            description: nativeMessage(
              error instanceof Error ? error.message : `Import ${provider.label} and try again.`,
            ),
          })
        }
      })()
      return
    }
    if (source?.providerBuild) {
      void beginProviderSync(build, {
        ...source.providerBuild,
        buildId: activeBuildIssue?.buildId || source.providerBuild.buildId,
        launchAfter: true,
      })
      return
    }
    pushToast({
      tone: 'error',
      title: 'No launcher for this season',
      description: `${build.season.label} has no wired launcher to update it.`,
    })
  }, [
    activeBuild,
    activeBuildIssue,
    beginLauncherInstall,
    beginProviderSync,
    ensureSeasonLauncher,
    launcherProviderForBuild,
    providerCatalog,
    pushToast,
    seasonManifest,
  ])

  /**
   * Replace an installed folder that holds another Fortnite build. `repair`
   * lets the downloader overwrite the existing season folder instead of being
   * refused because an executable is already there.
   */
  const handleReinstallSeason = useCallback(async () => {
    const build = activeBuild
    if (!build) return
    // Reinstall uses the same fresh live sample as Download. Era's live 6.21
    // build must not fall to an archive merely because the background poll has
    // not populated yet.
    let liveStatuses: Record<string, ProviderLiveStatus> | null = null
    try {
      liveStatuses = (await window.arc?.providerLiveStatus?.()) ?? null
    } catch {
      /* fall back to the last known live sample */
    }
    if (liveStatuses) {
      setProviderLiveStatus(liveStatuses)
      setProviderLiveChecked(true)
      setProviderLiveError(false)
    }
    const provider =
      installProviderForBuild(build) ??
      activeCompanionProvider ??
      providerCatalog.find((entry) => entry.id === build.onlineProvider?.id) ??
      null
    const providerId = provider?.id || build.onlineProvider?.id || ''
    const key = artKeyFor(build.season) ?? build.id
    const source = seasonManifest[key]
    const installProvider =
      provider && liveStatuses?.[provider.id]
        ? { ...provider, live: liveStatuses[provider.id] }
        : provider
    const route = seasonInstallRoute(installProvider, key, source)
    if (route === 'none') {
      setDialogOpen(true)
      pushToast({
        tone: 'info',
        title: 'Add an existing build',
        description: `${build.season.label} has no launcher or download source. Pick a folder you downloaded elsewhere.`,
        ttlMs: 20_000,
      })
      return
    }
    if (route === 'archive') {
      requestDownload(build, { explicit: true, providerId, mode: 'archive', repair: true })
      return
    }
    if (route === 'provider') {
      void beginProviderSync(
        build,
        source?.providerBuild
          ? { ...source.providerBuild, seasonId: key }
          : { providerId, seasonId: key },
      )
      return
    }
    const hasLauncher = route === 'launcher'
    if (!providerId || !provider || !hasLauncher) {
      pushToast({
        tone: 'error',
        title: 'No source for this reinstall',
        description: `${build.season.label} has no launcher or archive source configured.`,
      })
      return
    }
    void (async () => {
      try {
        if (!(await ensureSeasonLauncher(provider, build))) return
        await beginLauncherInstall(build, providerId)
      } catch (error) {
        pushToast({
          tone: 'error',
          title: `${provider.label} could not be prepared`,
          description: nativeMessage(
            error instanceof Error ? error.message : `Import ${provider.label} and try again.`,
          ),
        })
      }
    })()
  }, [
    activeBuild,
    activeCompanionProvider,
    beginLauncherInstall,
    beginProviderSync,
    ensureSeasonLauncher,
    installProviderForBuild,
    providerCatalog,
    pushToast,
    requestDownload,
    seasonManifest,
  ])

  /**
   * Retrac owns its signed Alea client and launcher. Every Retrac handoff,
   * including the automatic launch after Download Season, must go through the
   * installed official CLI so VAULTED can track its child PID and close the
   * launcher after Fortnite exits.
   */
  const openRetracBuild = useCallback(
    async (build: Build) => {
      if (activeRuntime?.required && !activeRuntime.installed) {
        pushToast({
          tone: 'info',
          title: `Install ${activeRuntime.label} first`,
          description: 'The big card installs the launcher before it offers the season download.',
        })
        return
      }
      if (!installed[build.id]) {
        pushToast({
          tone: 'info',
          title: 'Install Season first',
          description: `Press Install Season to download ${build.season.label}.`,
        })
        return
      }
      // Retrac can own a folder named for this season that still contains a
      // different client. Check the real version before seeding its library.
      const actualVersion = await detectInstalledVersion(build)
      if (actualVersion && !sameBuildVersion(actualVersion, build.version)) {
        const message = `This folder holds Fortnite ${actualVersion}, but ${build.season.label} needs ${build.version}. Reinstall the season or choose the correct build folder before playing.`
        setPhase('error')
        setLaunchStage(null)
        setLaunchFailure({ id: build.id, message })
        pushToast({
          tone: 'error',
          title: 'Wrong build in this folder',
          description: message,
          ttlMs: 30_000,
        })
        return
      }
      setPhase('launching')
      setLaunchStage('Opening Retrac 14.60…')
      try {
        const launchOptions =
          build.executable && build.path && installed[build.id]
            ? { id: build.id, version: build.version, folder: build.path, executable: build.executable }
            : undefined
        const result = await window.arc?.openProviderLauncher?.('retrac-official', launchOptions)
        if (!result?.opened) throw new Error(result?.error || 'Retrac could not be opened.')
        if (result.visible === false) {
          throw new Error(result.error || 'Retrac is running but its launcher window could not be shown.')
        }
        if (result.gameStarted === true) {
          setRunningId(build.id)
          setHostedLobby(null)
          setLaunchFailure((current) => (current?.id === build.id ? null : current))
          shop.sets.recordLaunch(build.id)
          setPhase('running')
          setLaunchStage(null)
          pushToast({
            tone: 'success',
            title: `Retrac ${build.version} is starting`,
            description:
              'VAULTED started the downloaded 14.60 client directly because Retrac could not start it.',
          })
          return
        }
        if (result.tracked && result.pid) {
          // Retrac is a tracked companion like every other external launcher.
          // Registering the process is what makes Stop close its whole tree and
          // what lets the game-started event move this card out of Starting…
          externalLauncherRef.current = {
            providerId: 'retrac-official',
            buildId: build.id,
            pid: result.pid,
          }
          setExternalLauncher(externalLauncherRef.current)
          setHostedLobby(null)
          setLaunchFailure((current) => (current?.id === build.id ? null : current))
          shop.sets.recordLaunch(build.id)
          // Only the observed Fortnite process flips the card to Running. The
          // game-start event uses the tracked launcher registered above, so
          // the card can still be stopped as soon as the client appears.
          setPhase('launching')
          setLaunchStage(`Starting Retrac ${build.version}…`)
        } else {
          setPhase('idle')
          setLaunchStage(null)
        }
        pushToast({
          tone: 'info',
          title: result.tracked ? 'Retrac is launching 14.60' : 'Retrac 14.60 opened',
          description: result.tracked
            ? 'Retrac is starting the downloaded build. If it asks, add the VAULTED 14.60 folder to its library once; VAULTED will close Retrac when Fortnite exits.'
            : result.path
              ? 'Sign in to Retrac and press Play there. Retrac owns its Alea client and matchmaking.'
              : 'Install Retrac’s official launcher, sign in, and press Play there.',
        })
      } catch (error) {
        setPhase('error')
        setLaunchStage(null)
        pushToast({
          tone: 'error',
          title: 'Retrac 14.60 could not be opened',
          description: error instanceof Error ? error.message : 'Unknown error.',
        })
      }
    },
    [activeRuntime, detectInstalledVersion, installed, pushToast, requestDownload, shop.sets],
  )

  /** Show the generic account prompt and remember the Play that should resume. */
  const openAccountPrompt = useCallback(
    (
      build: Build,
      provider: GlobalBackend,
      server?: {
        host: string
        port: number
        name?: string
        seasonId?: string | null
        fallback?: boolean
      },
    ) => {
      accountPromptRef.current = true
      setAccountError(null)
      // The launch has not started yet; clear any prior launching state so the
      // resumed Play is not rejected by startBuild's phase guard.
      setPhase('idle')
      setLaunchStage(null)
      setAccountPrompt({ build, provider, server })
    },
    [],
  )

  /**
   * Run the ordinary managed-build health check before any Play route hands the
   * build to a provider. This is shared by the direct and provider paths so an
   * account resume cannot skip it.
   */
  const runManagedPreflight = useCallback(
    async (build: Build): Promise<boolean> => {
      if (!isManagedBuild(build)) return true
      setPhase('launching')
      setLaunchStage('Checking build files before launch…')
      const verify = runBuildVerificationRef.current
      const check = verify ? await verify(build, { automatic: true }) : null
      const report = check?.report
      if (report && !report.verified) {
        const message = verificationSummary(report)
        setLaunchFailure({ id: build.id, message })
        setPhase('error')
        setLaunchStage(null)
        pushToast({
          tone: 'error',
          title: 'Build health check failed',
          description: message,
        })
        return false
      }
      if (check?.error) {
        setLaunchStage('Health check unavailable — starting Fortnite…')
      }
      return true
    },
    [pushToast],
  )

  /** Launch a downloaded season directly through its bundled provider profile. */
  const startOnlineProvider = useCallback(
    async (
      build: Build,
      provider: GlobalBackend,
      server?: {
        host: string
        port: number
        name?: string
        seasonId?: string | null
        /** true when this target belongs to a different season */
        fallback?: boolean
      },
    ): Promise<boolean> => {
      // A launcher may have a folder named for this season that actually holds
      // another build. Verify the client before opening anything: Play must
      // never hand the wrong season to a live backend.
      const actualVersion = await detectInstalledVersion(build)
      if (actualVersion && !sameBuildVersion(actualVersion, build.version)) {
        const message = `This folder holds Fortnite ${actualVersion}, but ${build.season.label} needs ${build.version}. Reinstall the season or choose the correct build folder before playing.`
        setPhase('error')
        setLaunchStage(null)
        setLaunchFailure({ id: build.id, message })
        pushToast({
          tone: 'error',
          title: 'Wrong build in this folder',
          description: message,
          ttlMs: 30_000,
        })
        return false
      }

      // External communities own their sign-in, anticheat and season handoff.
      // Open their documented entry point instead of pretending VAULTED can
      // inject into a backend that does not ship a compatible runtime.
      if (provider.mode === 'external' || provider.external) {
        // A Discord-only community publishes no launcher app. Its seasons are
        // played on the community's live public servers, which VAULTED joins
        // with its own direct launch — there is no launcher to hand off to.
        if (provider.directLaunch === true) {
          // The community launcher the player imported from Discord is what
          // authenticates this season's hosted session. It opens with Play and
          // stays open while the game runs.
          if (!window.arc?.openProviderLauncher) {
            pushToast({
              tone: 'error',
              title: 'This community needs the desktop app',
              description: 'Run "npm run app" to open community handoffs.',
            })
            return false
          }
          setPhase('launching')
          setLaunchStage('Starting community launcher…')
          setLaunchFailure((current) => (current?.id === build.id ? null : current))
          try {
            const result = await window.arc.openProviderLauncher(
              provider.id,
              companionLaunchPayload(build),
            )
            if (result?.opened) {
              if (result.visible === false) {
                const message =
                  result.error || `${provider.label} is running but its launcher window could not be shown.`
                setLaunchFailure({ id: build.id, message })
                setPhase('error')
                setLaunchStage(null)
                return false
              }
              if (result.gameStarted === true) {
                // The community launcher could not run, so VAULTED started the
                // exact downloaded client itself. Only Fortnite is on screen.
                setRunningId(build.id)
                setHostedLobby(null)
                shop.sets.recordLaunch(build.id)
                setLaunchFailure((current) => (current?.id === build.id ? null : current))
                setPhase('running')
                setLaunchStage(null)
                pushToast({
                  tone: 'success',
                  title: `${provider.label} is opening ${build.version}`,
                  description:
                    'VAULTED started this community season directly. Its launcher opens with it and stays open.',
                })
                return true
              }
              setExternalLauncher({
                providerId: provider.id,
                buildId: build.id,
                pid: result.pid ?? null,
              })
              setHostedLobby(null)
              shop.sets.recordLaunch(build.id)
              if (result.waitingForGame === true) {
                // Main points the launcher at this exact downloaded folder and
                // presses its own Play. Stay on "Starting…" until the real
                // Fortnite client exists.
                setPhase('launching')
                if (result.autoPlay === true) {
                  setLaunchStage(`Starting ${provider.label} ${build.version}…`)
                  pushToast({
                    tone: 'info',
                    title: `Starting ${provider.label} & Fortnite`,
                    description:
                      'VAULTED is opening the launcher, selecting this downloaded build, and pressing its Play. The launcher stays open.',
                  })
                } else {
                  setLaunchStage(`Sign in to ${provider.label}, then press Play…`)
                  let copiedPath = false
                  if (build.path) {
                    try {
                      await navigator.clipboard.writeText(build.path)
                      copiedPath = true
                    } catch {
                      copiedPath = false
                    }
                  }
                  pushToast({
                    tone: 'info',
                    title: `${provider.label} is open`,
                    description: `VAULTED is adding this downloaded build to ${provider.label}'s library. Sign in once, then press Play. If it is not listed, use Import Build and paste the folder path${
                      copiedPath ? ' (already copied)' : ''
                    }.`,
                    ttlMs: 20_000,
                  })
                }
                return true
              }
              setRunningId(build.id)
              setPhase('running')
              setLaunchStage(null)
              pushToast({
                tone: 'success',
                title: `${provider.label} is starting ${build.version}`,
                description: 'The community launcher stays open while Fortnite runs.',
              })
              return true
            }
            const gate = provider.discordGate ?? null
            const message =
              result?.error || `${provider.label} needs its community launcher once.`
            setPhase('idle')
            setLaunchStage(null)
            if (gate) {
              // Never bounce the player into a browser: the launcher is found
              // and adopted automatically once it is installed on this PC, so
              // the next Start opens it for the one-time sign-in.
              pushToast({
                tone: 'info',
                title: `${provider.label} launcher needed`,
                description: `Install ${gate.label}'s launcher once, then press Play Season — VAULTED finds it and opens it for you.`,
              })
            }
            setLaunchFailure({ id: build.id, message })
            pushToast({
              tone: 'info',
              title: `${provider.label} setup`,
              description: message,
            })
            return false
          } catch (error) {
            const message = nativeMessage(
              error instanceof Error ? error.message : 'The community launcher could not start.',
            )
            setPhase('error')
            setLaunchStage(null)
            setLaunchFailure({ id: build.id, message })
            pushToast({ tone: 'error', title: `${provider.label} could not start`, description: message })
            return false
          }
        }
        // External communities own their backend and their sign-in. VAULTED
        // never substitutes a local game server for them: it opens the
        // project's own launcher, which is the only client that can join their
        // live server. Seasons without such a server stay ONLINE UNAVAILABLE.
        if (!window.arc?.openProviderLauncher) {
          pushToast({
            tone: 'error',
            title: 'This community needs the desktop app',
            description: 'Run "npm run app" to open provider handoffs.',
          })
          return false
        }
        setPhase('launching')
        setLaunchStage('Starting launcher & Fortnite…')
        setLaunchFailure((current) => (current?.id === build.id ? null : current))
        setHostedLobby(null)
        try {
          const result = await window.arc.openProviderLauncher(
            provider.id,
            companionLaunchPayload(build),
          )
          if (result?.community) {
            // No launcher is installed. There is no verification modal any
            // more: report the missing launcher on the card and let the next
            // Start adopt it once it is installed (or downloaded).
            const message =
              result.error ||
              `${provider.label} has no launcher that VAULTED can open on this PC.`
            setLaunchFailure({ id: build.id, message })
            pushToast({
              tone: 'info',
              title: `${provider.label} community step`,
              description: message,
            })
            return false
          }
          if (!result?.opened) {
            // A launcher that exited on startup must not leave the card stuck
            // on "Starting…": show the exact reason and offer Try again.
            const message = result?.error || 'Check the community link and try again.'
            setLaunchFailure({ id: build.id, message })
            setPhase('error')
            setLaunchStage(null)
            pushToast({
              tone: 'error',
              title: `${provider.label} could not be opened`,
              description: message,
            })
            return false
          }
          if (result.visible === false) {
            const message =
              result.error || `${provider.label} is running but its launcher window could not be shown.`
            setLaunchFailure({ id: build.id, message })
            setPhase('error')
            setLaunchStage(null)
            pushToast({
              tone: 'error',
              title: `${provider.label} window could not be shown`,
              description: message,
            })
            return false
          }
          if (result.gameStarted === true) {
            // A launcher that never started the game no longer leaves the card
            // on Starting: the downloaded client is already opening.
            setRunningId(build.id)
            setHostedLobby(null)
            shop.sets.recordLaunch(build.id)
            setLaunchFailure((current) => (current?.id === build.id ? null : current))
            setPhase('running')
            setLaunchStage(null)
            pushToast({
              tone: 'success',
              title: `${provider.label} is opening ${build.version}`,
              description:
                'VAULTED started the downloaded season directly. Its launcher opens with it and stays open.',
            })
            return true
          }
          if (result.tracked && result.pid) {
            setExternalLauncher({ providerId: provider.id, buildId: build.id, pid: result.pid })
            shop.sets.recordLaunch(build.id)
            if (result.signInRequired === true) {
              // The launcher is open on its own account page. It must not look
              // like Fortnite is starting; the player finishes the sign-in and
              // presses Play again.
              setPhase('idle')
              setLaunchStage(null)
              const message = `Sign in to ${provider.label} in the window that just opened, then press Play again.`
              setLaunchFailure({ id: build.id, message })
              pushToast({
                tone: 'info',
                title: `Sign in to ${provider.label}`,
                description: message,
                ttlMs: 20_000,
              })
              return false
            }
            if (result.waitingForGame === true) {
              // Main selects this exact downloaded build in the launcher and
              // presses its own Play. Stay on "Starting…" until the real
              // client process exists; the tracked launcher keeps Stop reachable.
              setPhase('launching')
              setLaunchStage(`Starting ${provider.label} ${build.version}…`)
              pushToast({
                tone: 'info',
                title: `Starting ${provider.label} & Fortnite`,
                description:
                  result.autoPlay === true
                    ? 'VAULTED is selecting this downloaded build and pressing Play. If Windows asks about firewall access, choose Allow.'
                    : 'The launcher stays open while Fortnite runs. If Windows asks about firewall access, choose Allow.',
              })
              return true
            }
            setRunningId(build.id)
            setHostedLobby(null)
            setPhase('running')
            setLaunchStage(null)
          }
          pushToast({
            tone: 'success',
            title: result.tracked
              ? `${provider.label} is launching ${build.version}`
              : `${provider.label} opened`,
            description: result.tracked
              ? 'The provider launcher stays open while Fortnite runs. Use Stop on the season card to close it.'
              : 'Finish this season in the community launcher that owns its backend.',
          })
          return true
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unknown launcher error.'
          setPhase('error')
          setLaunchStage(null)
          setLaunchFailure({ id: build.id, message })
          pushToast({
            tone: 'error',
            title: `${provider.label} could not be opened`,
            description: message,
          })
          return false
        }
      }

      if (!window.arc?.launchOnlineProvider) {
        pushToast({
          tone: 'error',
          title: 'Online play needs the desktop app',
          description: 'Run "npm run app".',
        })
        return false
      }

      // Local, lobby-only engines are not online play. Never launch one from
      // Play; the season card explains that online is not available yet.
      if (isLocalEngine(provider)) {
        pushToast({
          tone: 'info',
          title: 'Online not available yet',
          description: ONLINE_UNAVAILABLE_MESSAGE,
        })
        return false
      }
      if (!['oauth', 'deeplink', 'embedded_web'].includes(provider.auth)) {
        pushToast({
          tone: 'info',
          title: 'Sign-in required',
          description: 'Sign in to VAULTED to play this season online.',
        })
        return false
      }
      {
        let oauthSignedIn = Boolean(
          providerAuthRef.current[provider.id]?.signedIn ||
            normalizeProviderId(session?.user.providerId) === provider.id,
        )
        if (!oauthSignedIn) {
          // A provider session may already exist in the encrypted main-process
          // store while the renderer is still starting. Refresh once before
          // asking the player to link the same provider again.
          await refreshProviderAuthStatus()
          oauthSignedIn = Boolean(
            providerAuthRef.current[provider.id]?.signedIn ||
              normalizeProviderId(session?.user.providerId) === provider.id,
          )
        }
        if (!oauthSignedIn) {
          // Every hosted account mode goes through one native prompt. It runs
          // in VAULTED's secure window and then resumes through startBuild so
          // the normal sign-in and managed-preflight gates still apply.
          openAccountPrompt(build, provider, server)
          return false
        }

        // After Discord OAuth succeeds, the account link is the launch
        // authorization. Let the live exchange run instead of reporting a
        // pre-auth "not ready" state.
        const discordAuthorized = provider.discordAuth === true && oauthSignedIn
        if (provider.launchHandshakePending && !discordAuthorized) {
          pushToast({
            tone: 'info',
            title: 'Online play is not ready yet',
            description: 'This season is still connecting. Try again shortly.',
          })
          return false
        }
      }

      const attemptToken = launchAttempts.start(build.id, server ? 'join' : 'host')
      setPhase('launching')
      setLaunchStage('Preparing online play…')
      try {
        const prepared = await window.arc.providerPrepare?.(provider.id)
        if (prepared && !prepared.ok) {
          throw new Error('Online files could not be prepared.')
        }
        setLaunchStage(
          server
            ? server.fallback
              ? `No live ${build.season.label} server — joining ${server.name || server.host}…`
              : 'Joining a public server…'
            : `Starting ${build.season.label} online…`,
        )
        const result = await launchOnlineProvider(build, provider, server)
        if (!result.launched) throw new Error('Online play could not be started.')
        const applied = launchAttempts.commitIfCurrent(attemptToken, () => {
          setRunningId(build.id)
          setPhase('running')
          setLaunchStage(null)
          setLaunchFailure(null)
          setHostedLobby(null)
          shop.sets.recordLaunch(build.id)
          pushToast({
            tone: 'success',
            title: server ? 'Joining a server' : 'Starting online play',
            description: server
              ? server.fallback
                ? `No live ${build.season.label} server — ${server.name || server.host} is a ${seasonLabelForId(server.seasonId)} server.`
                : `${build.season.label} · connecting to ${server.host}:${server.port}`
              : `${build.season.label} is starting online.`,
          })
        })
        // A stale attempt must not trigger the caller's local fallback: another
        // launch already owns this client.
        return applied || result.launched
      } catch (error) {
        launchAttempts.commitIfCurrent(attemptToken, () => {
          const parsedBuildIssue = parseProviderBuildIssue(error)
          const buildIssue = parsedBuildIssue?.issue
          const parsedIssue = parseProviderAccountIssue(error)
          const providerIssue = parsedIssue?.issue
          const message = nativeMessage(
            parsedBuildIssue?.message ||
              parsedIssue?.message ||
              (error instanceof Error ? error.message : 'Online play could not be started.'),
          )
          if (providerIssue?.reauthRequired === true) {
            // The backend rejected a stale/revoked token. Clear the cached
            // renderer state, open the same native account prompt used by a
            // first-time link, and let handleAccountContinue resume this Play.
            setProviderAuthStatus((prev) => ({
              ...prev,
              [provider.id]: {
                ...(prev[provider.id] ?? {
                  providerId: provider.id,
                  displayName: null,
                  avatarUrl: null,
                  accountId: null,
                  expiresAt: null,
                  verificationCompleted: false,
                }),
                signedIn: false,
              },
            }))
            setLaunchFailure(null)
            openAccountPrompt(build, provider, server)
            pushToast({
              tone: 'info',
              title: 'Online account needs reconnecting',
              description: 'Your session expired. Sign in once and VAULTED will resume this launch.',
            })
            return
          }
          const verificationUrl =
            providerIssue?.verificationRequired === true
              ? providerIssue.verificationUrl
              : undefined
          setLaunchFailure({
            id: build.id,
            message,
            providerId: provider.id,
            ...(verificationUrl ? { verificationUrl } : {}),
            ...(buildIssue ? { buildIssue } : {}),
          })
          setPhase('error')
          setLaunchStage(null)
          pushToast({
            tone: 'error',
            title: buildIssue
              ? 'Build files need updating'
              : providerIssue?.verificationRequired === true
                ? 'Verification needed'
                : providerIssue
                  ? 'Account needs attention'
                  : 'Launch failed',
            description: message,
          })
        })
        return false
      }
    },
    [
      detectInstalledVersion,
      installed,
      launchAttempts,
      openAccountPrompt,
      pushToast,
      refreshProviderAuthStatus,
      session?.user.providerId,
      session?.user.username,
      shop.sets,
    ],
  )

  const handleAccountContinue = useCallback(async () => {
    const pending = accountPrompt
    if (!pending || accountBusy) return
    const login = window.arc?.providerAuth?.login
    if (!login) {
      setAccountError('Online account connection needs the desktop app. Run "npm run app".')
      return
    }
    setAccountBusy(true)
    setAccountError(null)
    try {
      // Discord is the preferred method where the backend supports it; other
      // hosted providers use their configured OAuth or embedded flow.
      const status = await login(
        pending.provider.id,
        pending.provider.discordAuth === true ? 'discord' : undefined,
      )
      if (!status?.signedIn) {
        throw new Error('The online account was not connected. Try again.')
      }
      const next = {
        ...providerAuthRef.current,
        [pending.provider.id]: { ...status, providerId: pending.provider.id },
      }
      providerAuthRef.current = next
      setProviderAuthStatus(next)
      accountResumeRef.current = pending
      setAccountPrompt(null)
      accountPromptRef.current = false
      // The resume effect below waits for the signed-in provider to render,
      // then runs the ordinary Play path (sign-in gate + managed preflight).
    } catch (error) {
      accountResumeRef.current = null
      setAccountError(
        nativeMessage(error instanceof Error ? error.message : 'Account connection failed.'),
      )
    } finally {
      setAccountBusy(false)
    }
  }, [accountBusy, accountPrompt])

  const handleAccountCancel = useCallback(() => {
    if (accountBusy) return
    accountResumeRef.current = null
    setAccountPrompt(null)
    setAccountError(null)
    accountPromptRef.current = false
  }, [accountBusy])

  /** Re-scan every configured external directory immediately before Play. */
  const refreshCommunityServers = useCallback(async (): Promise<CommunityServer[]> => {
    const directory = await fetchCommunityDirectory({ token: onlineToken, force: true })
    setCommunityServers(directory.servers)
    setCommunityStatuses(directory.statuses)
    setCommunityDirectories(directory.directories)
    return directory.servers
  }, [onlineToken])

  const startBuild = useCallback(
    async (
      build: Build,
      join?: { host: string; port: number },
      options: { promptOnEmpty?: boolean; forceProviderId?: string } = {},
    ) => {
      if (build.archived === true) {
        pushToast({
          tone: 'info',
          title: `${build.season.label} is archived`,
          description: 'Use the separate 14.60 card for online play.',
        })
        return
      }
      const selectedValue = !join ? serverSelections[build.id] : undefined
      const externalChoice = selectedValue?.startsWith('global:')
        ? providerCatalog.find(
            (provider) =>
              provider.mode === 'external' &&
              `global:${provider.id}` === selectedValue,
          ) ?? null
        : null
      // External launcher/community links do not need a VAULTED account or a
      // locally installed build: the provider handles its own sign-in/install.
      if (externalChoice) {
        await startOnlineProvider(build, externalChoice)
        return
      }
      // A season downloaded inside a companion launcher stays tied to that
      // launcher. Opening the season's primary project instead would start a
      // different launcher whose library does not contain this exact build.
      const suppliedLauncher = (() => {
        if (join || selectedValue || options.forceProviderId) return null
        const providerId = build.launcherProviderId || ''
        if (!providerId) return null
        const provider = seasonProviders.find((entry) => entry.id === providerId)
        if (!provider || provider.mode !== 'external') return null
        // Retrac has its own version-checked, PID-tracked launch path below.
        if (provider.id === 'retrac-official') return null
        return provider
      })()
      if (suppliedLauncher) {
        if (installed[build.id] !== true) {
          pushToast({
            tone: 'info',
            title: 'Install Season first',
            description: `Press Install Season to download ${build.season.label}.`,
          })
          return
        }
        await startOnlineProvider(build, suppliedLauncher)
        return
      }
      // A season whose only remote route is a companion project must open that
      // launcher before the install/download gate. Downloading a 6–20 GB local
      // build first is not a remote connection and strands external-only
      // seasons on a local server.
      const automaticExternal = (() => {
        if (join || selectedValue || options.forceProviderId) return null
        const seasonKey = artKeyFor(build.season)
        if (!seasonKey) return null
        // Local launchers are no longer a destination. If this season has an
        // external online project, Auto may open it instead of a dead local
        // lobby.
        const candidates = seasonProviders.filter(
          (provider) =>
            provider.mode === 'external' &&
            // A Discord-only community has no launcher app to open: its
            // seasons are joined on live public servers through VAULTED's own
            // direct launch (see the live-server path below).
            provider.directLaunch !== true &&
            provider.id !== 'retrac-official' &&
            provider.runtime &&
            provider.supportedSeasons.includes(seasonKey) &&
            // A Discord-only listing or an unprobed launcher is not a verified
            // route. Only an explicit live sample may trigger a build download.
            provider.live?.online === true,
        )
        if (candidates.length === 0) return null
        const hostedLive = seasonProviders.some(
          (provider) =>
            provider.global === true &&
            provider.mode !== 'external' &&
            provider.supportedSeasons.includes(seasonKey) &&
            provider.live?.online === true,
        )
        if (hostedLive) return null
        return candidates.find((provider) => provider.id === build.onlineProvider?.id) ?? candidates[0] ?? null
      })()
      // The season build is a prerequisite for every online route, including a
      // launcher handoff: download it before Auto can open an external project.
      if (automaticExternal && !installed[build.id]) {
        // Starting or opening a season is not an install decision. The card's
        // Install Season button owns every multi-gigabyte download.
        pushToast({
          tone: 'info',
          title: 'Install Season first',
          description: `Press Install Season to download ${build.season.label}.`,
        })
        return
      }
      if (automaticExternal) {
        await startOnlineProvider(build, automaticExternal)
        return
      }
      // Retrac owns its own Alea account. Never put it behind VAULTED's account
      // prompt, including the launch resumed automatically after a download.
      const isRetracOfficial = build.onlineProvider?.id === 'retrac-official'
      if (!signedIn && !isRetracOfficial) {
        setSignInOpen(true)
        return
      }
      if (phase === 'launching') return
      // A paused entry is an invitation to resume, not an active download.
      if (downloads[build.id] && downloads[build.id].phase !== 'paused') return
      // A paused transfer is resumed by the Install Season button, never by a
      // launch or a selection.
      if (downloads[build.id]?.phase === 'paused') {
        pushToast({
          tone: 'info',
          title: 'Download paused',
          description: `Press Install Season to resume ${build.season.label}.`,
        })
        return
      }

      if (runningId === build.id) {
        pushToast({ tone: 'info', title: 'Already running', description: `${build.season.label} is open now.` })
        return
      }
      if (runningId) {
        pushToast({
          tone: 'info',
          title: 'Close the running build first',
          description: 'Only one Fortnite client can run at a time.',
        })
        return
      }

      // Route every Retrac entry point through the installed official CLI. This
      // is the same branch Play uses, so the post-download handoff opens Retrac
      // with its 14.60 build flag and registers the child for auto-close.
      if (isRetracOfficial) {
        await openRetracBuild(build)
        return
      }

      // Downloaded seasons launch directly through their provider. Uninstalled
      // cards stay on the existing Download → Play path.
      // Download and Play need a real online route: a live backend/server or a
      // verified project launcher. A season with neither stays locked.
      //
      // A Discord community is a real route once its invite is verified: Steps
      // 1-2 bring the community's own launcher in, and that launcher opens the
      // season's hosted servers. Until then the card keeps ONLINE UNAVAILABLE.
      const communityProvider = providerCatalog.find(
        (entry) => entry.id === build.onlineProvider?.id,
      )
      const communityGate = communityProvider?.discordGate ?? null
      // A Discord-hosted project is a real online route by itself. There is no
      // verification step to satisfy: joining the project's Discord is what
      // supplies its client and launcher, and VAULTED links both automatically.
      const communityUnlocked = Boolean(
        communityProvider?.directLaunch === true && communityGate,
      )
      // A downloaded season whose community launcher owns this exact build is
      // an online route even when that project's status page is down or has
      // rotated to another season. Play hands it the build; main starts the
      // client itself if the launcher cannot.
      const installedExternalProvider = installed[build.id]
        ? providerCatalog.find(
            (entry) =>
              entry.id === build.onlineProvider?.id &&
              (entry.mode === 'external' || entry.external === true) &&
              !isBannedOnlineProvider(entry.id),
          ) ?? null
        : null
      if (
        !onlineIsPlayable(playModes[build.id]) &&
        !communityUnlocked &&
        !installedExternalProvider
      ) {
        setPhase('error')
        setLaunchStage(null)
        setLaunchFailure({ id: build.id, message: ONLINE_UNAVAILABLE_MESSAGE })
        pushToast({
          tone: 'info',
          title: 'Online not available yet',
          description: ONLINE_UNAVAILABLE_MESSAGE,
        })
        return
      }

      if (!installed[build.id]) {
        pushToast({
          tone: 'info',
          title: 'Install Season first',
          description: `Press Install Season to download ${build.season.label}.`,
        })
        return
      }

      // A folder named for the season says nothing about the build inside it.
      // A launcher accepts only its own client, so hand it the wrong one is a
      // guaranteed failed session: block until the season is reinstalled.
      const detectedVersion = await detectInstalledVersion(build)
      if (detectedVersion && !sameBuildVersion(detectedVersion, build.version)) {
        const message = `This folder holds Fortnite ${detectedVersion}, but ${build.season.label} now installs ${build.version}. Reinstall the season from the card to play online.`
        setPhase('error')
        setLaunchStage(null)
        setLaunchFailure({ id: build.id, message })
        pushToast({
          tone: 'info',
          title: 'Reinstall this season to play online',
          description: message,
        })
        return
      }

      // Community seasons are never gated behind a Discord verification screen.
      // The player joins the project's Discord to get the client and its
      // launcher, and both are picked up automatically: the build from
      // Downloads, the launcher from its install or its own download.
      const selectedGate = activeBuild?.id === build.id ? activeDiscordGate : null

      // A verified ONLINE · DISCORD season is hosted by its community launcher
      // around the clock, not by the managed live-server directory. Hand it
      // straight to that launcher (open, for the whole session) so Start can
      // never fall through to "No live server available". A launcher that is
      // missing is discovered/scanned in main, and the prompt it returns opens
      // Step 2 instead of a fake server error.
      const hostedProviderId = selectedGate?.providerId ?? build.onlineProvider?.id
      const discordHostedProvider = providerCatalog.find(
        (entry) =>
          entry.id === hostedProviderId &&
          entry.external === true &&
          entry.directLaunch === true &&
          Boolean(entry.discordGate),
      )
      if (!join && !options.forceProviderId && discordHostedProvider) {
        // There is no verification gate: main discovers or adopts the community
        // launcher (installed, or still in Downloads) on demand, so Play always
        // hands the season to the launcher that hosts it.
        await startOnlineProvider(build, discordHostedProvider)
        return
      }
      if (
        !join &&
        !options.forceProviderId &&
        !serverSelections[build.id] &&
        installedExternalProvider
      ) {
        // The community launcher is already installed and owns this exact
        // build. Do not wait for a live-directory row or the project's current
        // season: hand Play this downloaded season now.
        await startOnlineProvider(build, installedExternalProvider)
        return
      }

      localSessionRef.current = null
      setLaunchFailure((current) => (current?.id === build.id ? null : current))

      // providerAuthRef is updated before the account-resume effect runs, so
      // this reads the provider that just signed in without waiting for the
      // state render that invoked this Play.
      const providerIsSignedIn = (provider: GlobalBackend) =>
        provider.auth === 'none' ||
        Boolean(providerAuthRef.current[provider.id]?.signedIn) ||
        Boolean(providerAuthStatus[provider.id]?.signedIn) ||
        (provider.auth === 'oauth' &&
          normalizeProviderId(session?.user.providerId) === provider.id)

      // A provider repair must re-run the live exchange immediately after the
      // archive is installed. Do not let the normal community-server selection
      // route this click away from Era and leave Play without a launch code.
      const forcedProvider = options.forceProviderId
        ? verifiedOAuthProviders.find((provider) => provider.id === options.forceProviderId) ??
          providerCatalog.find((provider) => provider.id === options.forceProviderId) ??
          null
        : null
      if (forcedProvider) {
        if (
          !forcedProvider.external &&
          forcedProvider.mode !== 'external' &&
          providerIsSignedIn(forcedProvider) &&
          !(await runManagedPreflight(build))
        ) {
          return
        }
        const started = await startOnlineProvider(build, forcedProvider)
        if (started) return
        if (accountPromptRef.current) return
        setLaunchStage(null)
        setLaunchFailure((current) =>
          current?.id === build.id
            ? current
            : {
                id: build.id,
                message: 'Online play could not start. Check the build and try Play again.',
              },
        )
        setPhase('error')
        return
      }

      // Refresh backend health at click time, then discover the live server
      // directory. The background poll is only a cache; Auto must not launch a
      // backend that was healthy a minute ago but is down right now.
      let liveStatuses: Record<string, ProviderLiveStatus> | null = null
      if (!join) {
        setLaunchStage('Checking live servers…')
        try {
          liveStatuses = (await window.arc?.providerLiveStatus?.()) ?? null
        } catch {
          /* fall back to the last known provider health */
        }
      }

      // Play always consults the live community directories before choosing a
      // destination. The 20-second background poll is only a cache; this scan
      // makes the click itself check Reboot/Eon/Era/EZFN/Stellar/Retrac
      // (and any other configured endpoint) instead of acting on stale rows.
      let availableCommunityServers = communityServers
      if (!join) {
        if (communityDiscoveryInFlight.current) return
        communityDiscoveryInFlight.current = true
        setLaunchStage('Checking live servers…')
        try {
          availableCommunityServers = await refreshCommunityServers()
        } catch {
          /* keep the last good scan only when the scan itself fails */
        } finally {
          communityDiscoveryInFlight.current = false
        }
      }

      // One route for relay/manual/external rows. Exact-season rows win; a
      // different-season external row is only a fallback when no global backend
      // is configured for this season.
      const allAvailable = mergeLobbies([
        ...availableCommunityServers,
        ...relayLobbies,
        ...manualLobbies,
      ]) as CommunityServer[]
      const route = routeExternalServer(build, allAvailable)
      const selection = !join ? serverSelections[build.id] : undefined
      const seasonKey = artKeyFor(build.season)
      const globalOptions = seasonKey
        ? autoGlobalProviders.filter(
            (provider) =>
              provider.supportedSeasons.includes(seasonKey) && !isLocalEngine(provider),
          )
        : []
      const selectedGlobal = selection?.startsWith('global:')
        ? globalOptions.find((provider) => `global:${provider.id}` === selection) ?? null
        : null
      const selectedIp = selection && !selection.startsWith('global:') ? selection : null
      const preferredIp = selectedIp
        ? allAvailable.find((server) => server.address === selectedIp)
        : undefined
      const providerIsAutoRoutable = (provider: GlobalBackend) =>
        providerCanAutoRoute(
          provider,
          liveStatuses?.[provider.id] ?? provider.live,
          route.exactServer,
        )
      const providerCanRoute = (provider: GlobalBackend) =>
        providerIsSignedIn(provider) ||
        provider.auth === 'oauth' ||
        provider.auth === 'deeplink' ||
        provider.auth === 'embedded_web'
      const mappedGlobal = build.onlineProvider
        ? globalOptions.find((provider) => provider.id === build.onlineProvider?.id) ?? null
        : null
      // VAULTED only auto-routes to an online backend. Bundled local engines
      // are deliberately excluded, even when no remote server is live.
      const autoRemoteCandidates = globalOptions
      const findAuto = (candidates: GlobalBackend[]) =>
        candidates.find(
          (provider) =>
            providerIsSignedIn(provider) &&
            providerIsAutoRoutable(provider) &&
            provider.id === build.onlineProvider?.id,
        ) ??
        candidates.find(
          (provider) =>
            providerCanRoute(provider) &&
            providerIsAutoRoutable(provider) &&
            provider.id === build.onlineProvider?.id,
        ) ??
        candidates.find(
          (provider) => providerIsSignedIn(provider) && providerIsAutoRoutable(provider),
        ) ??
        candidates.find(
          (provider) => providerCanRoute(provider) && providerIsAutoRoutable(provider),
        ) ??
        null
      const autoGlobal =
        findAuto(autoRemoteCandidates) ??
        // The badge can be ONLINE through any mapped engine. If the mapped
        // engine is the only route left, still attempt it instead of falling
        // through to a dead-end "no live server" message.
        (playModes[build.id]?.online || playModes[build.id]?.globalOnline
          ? autoRemoteCandidates.find((provider) => provider.id === mappedGlobal?.id) ??
            autoRemoteCandidates[0] ??
            null
          : null)
      const chosen = join
        ? null
        : selectedGlobal
          ? null
          : preferredIp ?? (selectedIp ? null : route.exactServer)
      const target = join ?? (selectedIp ? lobbyTarget(selectedIp) : chosen ? lobbyTarget(chosen.address) : null)
      const chosenIsFallback = Boolean(
        chosen && route.exactOptions.every((server) => server.address !== chosen.address),
      )
      const fallbackNote =
        !join && chosenIsFallback && chosen
          ? `No live ${build.season.label} server — ${chosen.name} is a ${seasonLabelForId(chosen.seasonId)} server.`
          : null
      // An explicit server pick still wins, but an automatic community row
      // must not bypass the mapped online engine. Passing that row to the
      // provider launch keeps its join address while still running the
      // exchange/socket handshake for the season.
      const preferredGlobal = selectedGlobal ?? (selectedIp || join ? null : autoGlobal)
      // A Discord-only community without a launcher app is never a launcher
      // target: its seasons launch directly into a live public server.
      const globalTarget = (
        selectedGlobal?.mode === 'external' && selectedGlobal.directLaunch !== true
          ? selectedGlobal
          : preferredGlobal
      )
      const providerTarget =
        globalTarget && globalTarget.directLaunch !== true ? globalTarget : null

      if (providerTarget) {
        // Do not run a full file scan before asking an unsigned player to
        // connect. Once the account is linked, the resumed Play reaches this
        // branch with a signed-in provider and runs the preflight normally.
        // External companions own their install and file verification, so a
        // VAULTED preflight must not block their official launcher handoff.
        const needsManagedPreflight =
          providerTarget.mode !== 'external' && providerTarget.external !== true
        if (
          needsManagedPreflight &&
          providerIsSignedIn(providerTarget) &&
          !(await runManagedPreflight(build))
        ) {
          return
        }
        const started = await startOnlineProvider(
          build,
          providerTarget,
          chosen
            ? {
                ...target!,
                name: chosen.name,
                seasonId: chosen.seasonId,
                fallback: Boolean(fallbackNote),
              }
            : undefined,
        )
        if (started) return
        if (accountPromptRef.current) return
        setLaunchStage(null)
        setLaunchFailure((current) =>
          current?.id === build.id
            ? current
            : {
                id: build.id,
                message: 'Online play could not connect. Try again shortly.',
              },
        )
        setPhase('error')
        return
      }

      // Live-only Play: do not silently start a local lobby when no backend or
      // community server is available. That is the one failure mode this client
      // should surface instead of hiding.
      if (!target) {
        const message = `No live ${build.season.label} server is online right now. Try again shortly.`
        setLaunchFailure({ id: build.id, message })
        setPhase('error')
        setLaunchStage(null)
        pushToast({
          tone: 'error',
          title: 'No live server available',
          description: message,
        })
        return
      }

      setLaunchFailure((current) => (current?.id === build.id ? null : current))

      // Installed downloads get a full automatic preflight. If the files or
      // the shared runtime are broken, explain that instead of handing the
      // client an install that is guaranteed to fail or close immediately.
      if (!(await runManagedPreflight(build))) return

      const attemptToken = launchAttempts.start(build.id, 'join')
      setPhase('launching')
      setLaunchStage(chosen ? `Joining ${chosen.name}…` : 'Joining a live external server…')
      const sourceKey = artKeyFor(build.season)
      const runtimeProfile =
        (sourceKey ? seasonManifest[sourceKey]?.runtimeProfile : undefined) ??
        runtimeProfileFor(build.season.chapter, build.version)

      try {
        await launchBuild(
          build,
          session?.user.username,
          {
            items: inventoryItemsFor(shop.owned),
            equipped: shop.equipped,
          },
          target,
          false,
          runtimeProfile,
          { botFill: false },
        )

        const applied = launchAttempts.commitIfCurrent(attemptToken, () => {
          localSessionRef.current = null
          setRunningId(build.id)
          setPhase('running')
          setLaunchStage(null)
          setLaunchFailure((current) => (current?.id === build.id ? null : current))
          shop.sets.recordLaunch(build.id)
          setHostedLobby(null)
          pushToast({
            tone: 'success',
            title: fallbackNote
              ? `Joining ${chosen?.name || target?.host} (fallback)`
              : `Joining ${chosen?.name || target?.host}`,
            description:
              fallbackNote ??
              `${build.season.label} · your client is pointed at ${target?.host}:${target?.port}.`,
          })
        })
        if (!applied) return
      } catch (error) {
        localSessionRef.current = null
        launchAttempts.commitIfCurrent(attemptToken, () => {
          const message = nativeMessage(
            error instanceof Error ? error.message : 'The client could not be started.',
          )
          setLaunchFailure({ id: build.id, message })
          setPhase('error')
          setLaunchStage(null)
          pushToast({
            tone: 'error',
            title: 'Launch failed',
            description: message,
          })
        })
      }
    },
    [
      activeRuntime,
      downloads,
      launchAttempts,
      openRetracBuild,
      phase,
      installed,
      launcherDetections,
      requestDownload,
      runManagedPreflight,
      startOnlineProvider,
      pushToast,
      runningId,
      lanIp,
      communityServers,
      relayLobbies,
      manualLobbies,
      verifiedOAuthProviders,
      nativeProviders,
      providerCatalog,
      providerAuthStatus,
      playModes,
      refreshCommunityServers,
      signedIn,
      builds,
      account.username,
      serverSelections,
      seasonManifest,
      session?.user.username,
      session?.user.providerId,
      providerOnly,
      shop.sets,
      shop.owned,
      shop.equipped,
      detectInstalledVersion,
    ],
  )

  useEffect(() => {
    startBuildRef.current = startBuild
  }, [startBuild])

  // Resume the Play that opened the account prompt only after the updated
  // provider session has rendered. startBuild then applies the normal VAULTED
  // sign-in gate, download checks, and managed-build preflight.
  useEffect(() => {
    const pending = accountResumeRef.current
    if (!pending || accountBusy) return
    const signedIn =
      Boolean(providerAuthRef.current[pending.provider.id]?.signedIn) ||
      normalizeProviderId(session?.user.providerId) === pending.provider.id
    if (!signedIn) return
    accountResumeRef.current = null
    void startBuildRef.current?.(
      pending.build,
      pending.server ? { host: pending.server.host, port: pending.server.port } : undefined,
    )
  }, [accountBusy, providerAuthStatus, session?.user.providerId])

  // The provider sync clears its DownloadState in a finally block. Wait for
  // that render before launching, otherwise startBuild would still see the
  // active download and return without starting the freshly repaired build.
  useEffect(() => {
    const pending = pendingProviderLaunchRef.current
    if (!pending) return
    if (downloads[pending.build.id] || !installed[pending.build.id]) return
    pendingProviderLaunchRef.current = null
    void startBuildRef.current?.(pending.build, undefined, {
      promptOnEmpty: true,
      forceProviderId: pending.forceProviderId,
    })
  }, [downloads, installed])

  // A public-lobby join can resolve successfully at the process level and then
  // fail once Fortnite tries to connect. Main watches the client log after the
  // launch; this closes the doomed client and points the player back at the
  // server dropdown instead of starting a server on this PC.
  const handleJoinFailure = useCallback(
    async (payload: { id?: string; host: string; port: number; reason: string }) => {
      if (!payload.id) return
      if (runningId && runningId !== payload.id) return
      const build = builds.find((item) => item.id === payload.id)
      if (!build) return

      await closeBuildProcess(build.id).catch(() => false)
      setRunningId(null)
      setPhase('error')
      setLaunchStage(null)
      setHostedLobby(null)
      setLaunchFailure({
        id: build.id,
        message: `${payload.reason === 'timeout' ? 'That server did not respond' : 'That server closed'} (${payload.host}). Pick another live server and try again.`,
      })
      pushToast({
        tone: 'info',
        title: payload.reason === 'timeout' ? 'That server did not respond' : 'That server closed',
        description: `Choose another live server for ${build.season.label} and press Play again.`,
      })
    },
    [builds, pushToast, runningId],
  )

  useEffect(() => {
    if (!native) return
    return subscribeJoinFailed((payload) => {
      void handleJoinFailure(payload)
    })
  }, [handleJoinFailure, native])

  /* ---------------------------------------------------------------- Auto-Fix */

  const patchAutoFixEntry = useCallback((id: string, patch: Partial<AutoFixEntryView>) => {
    setAutoFixEntries((prev) => {
      const current = prev[id] || { status: 'idle' as const }
      return { ...prev, [id]: { ...current, ...patch } }
    })
  }, [])

  const autoFixTargetFor = useCallback(
    (build: Build): AutoFixTarget => ({
      id: build.id,
      path: build.path,
      executable: build.executable,
      providerId: build.onlineProvider?.id || '',
      seasonId: artKeyFor(build.season) || build.id,
    }),
    [],
  )

  /** A stale profile can be re-pointed at the tree main found on disk. */
  const adoptAutoFixRecovery = useCallback(
    async (
      build: Build,
      recovered: { folder: string; executable: string } | null | undefined,
    ): Promise<Build> => {
      if (!recovered) return build
      const next: Build = { ...build, path: recovered.folder, executable: recovered.executable }
      // A recovered folder is only linked for the next launch once the profile
      // write finishes; saveProfilesState reports any write failure itself.
      const saved = await rememberInstalledBuild(next, recovered.folder)
      if (!saved) {
        throw new Error('The recovered build folder could not be saved to profiles.json.')
      }
      setBuilds((prev) => prev.map((item) => (item.id === build.id ? next : item)))
      setInstalled((prev) => ({ ...prev, [build.id]: true }))
      return next
    },
    [rememberInstalledBuild],
  )

  const scanAutoFixSeason = useCallback(
    async (build: Build, deep = true) => {
      patchAutoFixEntry(build.id, {
        status: 'scanning',
        label: `Checking ${build.season.label}…`,
        percent: 6,
        summary: undefined,
        error: undefined,
      })
      try {
        const scan = await scanAutoFix(autoFixTargetFor(build), deep)
        await adoptAutoFixRecovery(build, scan.recovered)
        patchAutoFixEntry(build.id, {
          status: 'done',
          scan,
          label: scan.running ? 'Fortnite is running' : 'Scan complete',
          percent: 100,
          error: undefined,
        })
        return scan
      } catch (error) {
        const message = nativeMessage(
          error instanceof Error ? error.message : 'The season could not be scanned.',
        )
        patchAutoFixEntry(build.id, { status: 'done', percent: 100, error: message })
        return null
      }
    },
    [adoptAutoFixRecovery, autoFixTargetFor, patchAutoFixEntry],
  )

  const scanAllAutoFix = useCallback(async () => {
    if (autoFixBusyRef.current) return
    const targets = builds.filter(
      (build) => installed[build.id] && !build.archived && isManagedBuild(build),
    )
    if (targets.length === 0) return
    autoFixBusyRef.current = true
    setAutoFixScanning(true)
    try {
      for (let index = 0; index < targets.length; index += 1) {
        const build = targets[index]
        setAutoFixScanLabel(
          `Scanning ${index + 1} of ${targets.length} · ${build.season.label}`,
        )
        await scanAutoFixSeason(build, true)
      }
    } finally {
      autoFixScannedRef.current = true
      setAutoFixScanLabel(null)
      setAutoFixScanning(false)
      autoFixBusyRef.current = false
    }
  }, [builds, installed, scanAutoFixSeason])

  /**
   * Repair only the damaged parts of a build. A managed provider sync reuses
   * every file that still matches its manifest; a season without a live
   * manifest repairs from its configured archive while the old tree is kept as
   * a `.vaulted-previous` backup.
   */
  const repairGameFilesForAutoFix = useCallback(
    async (build: Build) => {
      const seasonId = artKeyFor(build.season) || build.id
      const provider = build.onlineProvider
        ? providerCatalog.find((entry) => entry.id === build.onlineProvider?.id) ?? null
        : null
      const source = seasonManifest[seasonId]
      if (provider && provider.mode !== 'external') {
        const synced = await beginProviderSync(build, {
          providerId: provider.id,
          seasonId,
          quiet: true,
        })
        if (!synced) throw new Error('The online build could not be repaired.')
        return
      }
      // Auto-fix repairs native provider manifests only. A launcher-owned
      // season is reinstalled by its launcher; VAULTED no longer feeds it an
      // archive just to repair a file.
      if (source?.providerBuild) {
        const synced = await beginProviderSync(build, {
          ...source.providerBuild,
          seasonId,
          quiet: true,
        })
        if (!synced) throw new Error('The live build could not be repaired.')
        return
      }
      throw new Error(
        'This season is launcher-owned. Reinstall it in its launcher to repair it.',
      )
    },
    [beginProviderSync, providerCatalog, seasonManifest],
  )

  const fixAutoFixSeason = useCallback(
    async (build: Build) => {
      if (autoFixBusyRef.current) return
      autoFixBusyRef.current = true
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      patchAutoFixEntry(build.id, {
        status: 'fixing',
        label: 'Scanning before repair…',
        percent: 4,
        error: undefined,
        summary: undefined,
      })
      try {
        const before = await scanAutoFix(autoFixTargetFor(build), true)
        let current = await adoptAutoFixRecovery(build, before.recovered)
        const found = before.issues.length
        if (before.running) {
          patchAutoFixEntry(build.id, {
            status: 'done',
            scan: before,
            label: 'Close Fortnite first',
            percent: 100,
          })
          return
        }

        if (before.issues.some((issue) => issue.kind === 'build' || issue.kind === 'path')) {
          patchAutoFixEntry(build.id, {
            status: 'fixing',
            label: 'Repairing game files…',
            percent: 28,
          })
          await repairGameFilesForAutoFix(current)
          // The download may have moved the install to its canonical folder.
          await new Promise((resolve) => setTimeout(resolve, 150))
          const latest = buildsRef.current.find((item) => item.id === build.id)
          if (latest) current = latest
        }

        patchAutoFixEntry(build.id, {
          status: 'fixing',
          label: 'Repairing DLLs, launcher and leftovers…',
          percent: 66,
        })
        const repair = await repairAutoFix(autoFixTargetFor(current))
        current = await adoptAutoFixRecovery(current, repair.recovered)

        patchAutoFixEntry(build.id, {
          status: 'fixing',
          label: 'Re-checking the repaired season…',
          percent: 92,
        })
        const after = await scanAutoFix(autoFixTargetFor(current), true)
        await adoptAutoFixRecovery(current, after.recovered)
        const remaining = after.running ? 0 : after.issues.length
        launchHealthChecked.current.delete(build.id)
        patchAutoFixEntry(build.id, {
          status: 'done',
          scan: after,
          label: remaining === 0 ? 'Auto-Fix finished' : 'Auto-Fix needs attention',
          percent: 100,
          summary: {
            found,
            fixed: Math.max(0, found - remaining),
            remaining,
            freedBytes: repair.freedBytes,
          },
        })
        pushToast({
          tone: remaining === 0 ? 'success' : 'info',
          title:
            remaining === 0
              ? `${build.season.label} is healthy`
              : `${build.season.label} needs attention`,
          description:
            remaining === 0
              ? `${found === 0 ? 'No problems found' : `${found} problem${found === 1 ? '' : 's'} fixed`}${repair.actions.length > 0 ? ` · ${repair.actions[0]}` : ''}.`
              : `${remaining} problem${remaining === 1 ? '' : 's'} remain — open Auto-Fix for details.`,
        })
      } catch (error) {
        const message = nativeMessage(
          error instanceof Error ? error.message : 'Auto-Fix could not finish.',
        )
        patchAutoFixEntry(build.id, {
          status: 'done',
          percent: 100,
          label: 'Auto-Fix could not finish',
          error: message,
        })
        pushToast({ tone: 'error', title: 'Auto-Fix failed', description: message })
      } finally {
        autoFixBusyRef.current = false
      }
    },
    [
      adoptAutoFixRecovery,
      autoFixTargetFor,
      builds,
      patchAutoFixEntry,
      providerCatalog,
      pushToast,
      repairGameFilesForAutoFix,
      seasonManifest,
    ],
  )

  const fixAllAutoFix = useCallback(async () => {
    if (autoFixBusyRef.current) return
    const targets = builds.filter(
      (build) => installed[build.id] && !build.archived && isManagedBuild(build),
    )
    if (targets.length === 0) return
    setAutoFixFixingAll(true)
    try {
      for (const build of targets) await fixAutoFixSeason(build)
    } finally {
      setAutoFixFixingAll(false)
    }
  }, [builds, fixAutoFixSeason, installed])

  // Live repair progress from main keeps the Auto-Fix rows moving without
  // polling the filesystem.
  useEffect(() => {
    if (!native) return
    return subscribeAutoFixProgress((progress) => {
      setAutoFixEntries((prev) => {
        const current = prev[progress.id]
        if (!current) return prev
        return {
          ...prev,
          [progress.id]: {
            ...current,
            status: progress.phase === 'done' ? current.status : 'fixing',
            label: progress.label,
            percent: progress.percent,
          },
        }
      })
    })
  }, [native])

  useEffect(() => {
    if (view !== 'autofix' || !native) return
    if (autoFixScannedRef.current || builds.length === 0) return
    autoFixScannedRef.current = true
    void scanAllAutoFix()
  }, [builds.length, native, scanAllAutoFix, view])

  /**
   * Fast pre-launch check. Repairs runtime DLLs, stale leftovers and a broken
   * launcher silently; if game files are still damaged it opens Auto-Fix
   * instead of launching a client that is guaranteed to fail.
   */
  const preLaunchAutoFix = useCallback(
    async (build: Build): Promise<boolean> => {
      if (!native || !installed[build.id] || !isManagedBuild(build)) return true
      if (launchHealthChecked.current.has(build.id)) return true
      try {
        const target = autoFixTargetFor(build)
        let scan = await scanAutoFix(target, false)
        if (scan.running) return true
        if (scan.issues.length > 0) {
          await repairAutoFix(target)
          scan = await scanAutoFix(target, false)
        }
        if (scan.issues.length === 0) {
          launchHealthChecked.current.add(build.id)
          return true
        }
        await scanAutoFixSeason(build, true)
        setView('autofix')
        pushToast({
          tone: 'info',
          title: `${build.season.label} needs Auto-Fix`,
          description: `${scan.issues[0]?.label || 'Files are damaged'}. Run Auto-Fix before launching.`,
        })
        return false
      } catch {
        // A diagnostic failure must never block a launch.
        return true
      }
    },
    [autoFixTargetFor, installed, native, pushToast, scanAutoFixSeason],
  )

  const handlePrimary = useCallback(async () => {
    const build = activeBuild
    if (!build) return

    // Stop is one action for every route: close the game, the tracked client
    // tree, the season's companion launcher, and this renderer's session state.
    if (runningId === build.id || externalLauncher?.buildId === build.id) {
      const providerId =
        externalLauncher?.buildId === build.id ? externalLauncher.providerId : undefined
      const launcherPid =
        externalLauncher?.buildId === build.id ? externalLauncher.pid : null
      const launcherSnapshot = externalLauncher?.buildId === build.id ? externalLauncher : null

      // The button flips back to Play before IPC waits on Windows process exit.
      // Clear the ref synchronously so a launcher-exit event from the close is
      // not mistaken for the launcher crashing before the next render.
      externalLauncherRef.current = null
      setExternalLauncher(null)
      setRunningId(null)
      setPhase('idle')
      setLaunchStage(null)
      setHostedLobby(null)
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      localSessionRef.current = null
      if (!providerOnly) void clearOnlineLobby(onlineServiceUrlRef.current).catch(() => {})

      try {
        const closed = await closeBuildProcess(build.id, providerId, launcherPid)
        if (!closed) {
          // The native close re-scans the game images and only reports success
          // when none survive. Keep the card on Running when it could not
          // confirm the exit, so Play cannot start a second client.
          externalLauncherRef.current = launcherSnapshot
          setExternalLauncher(launcherSnapshot)
          setRunningId(build.id)
        }
        pushToast({
          tone: closed ? 'info' : 'error',
          title: closed ? 'Fortnite stopped' : 'Could not stop Fortnite',
          description: closed
            ? build.season.label
            : 'Windows did not confirm that every Fortnite process exited. Try Stop again.',
        })
      } catch (error) {
        // The IPC itself failed, so nothing confirms the game exited. Keep the
        // card on Running instead of showing a Play button over a live client.
        externalLauncherRef.current = launcherSnapshot
        setExternalLauncher(launcherSnapshot)
        setRunningId(build.id)
        pushToast({
          tone: 'error',
          title: 'Could not stop Fortnite',
          description: error instanceof Error ? error.message : 'Unknown error.',
        })
      }
      return
    }

    // Step 1 must finish before Play can touch the game or its launcher. A
    // season installed without its launcher is still not playable.
    if (activeLauncherSetup && !activeLauncherSetup.installed) {
      activeLauncherSetup.onInstall()
      return
    }

    // Fast pre-launch health check: repair DLL/launcher/leftover damage, and
    // send a genuinely broken install to Auto-Fix instead of starting it.
    if (!(await preLaunchAutoFix(build))) return

    // No Discord verification step exists: a community season goes straight to
    // its own launcher, which main discovers/adopts and opens for sign-in.

    // External companions own their own install and matchmaking. Play must
    // reopen the launcher that supplied this exact folder (the card's
    // "Hosted by …" project), not whichever backend Auto would pick today.
    // Retrac keeps its own version-checked CLI path below.
    const playBackend =
      [activeCompanionProvider, autoGlobalBackend].find(
        (provider): provider is GlobalBackend =>
          Boolean(provider) &&
          provider!.id !== 'retrac-official' &&
          (provider!.mode === 'external' || provider!.external === true),
      ) ?? null
    if (playBackend) {
      // Every online season needs its real Fortnite build on this PC before any
      // launcher opens. The card installs it from the launcher's live build or
      // the season's exact archive; Play only hands off the finished folder.
      if (!installed[build.id]) {
        if (activeRuntime?.required && !activeRuntime.installed) {
          await handleInstallRuntime()
          return
        }
        const seasonKey = artKeyFor(build.season)
        const source = seasonKey ? seasonManifest[seasonKey] : undefined
        if (source?.downloadUrl || source?.providerBuild) {
          pushToast({
            tone: 'info',
            title: 'Install Season first',
            description: `Press Install Season to download ${build.season.label}.`,
          })
          return
        }
      }
      await startOnlineProvider(build, playBackend)
      return
    }

    // A companion without an external backend still gates the season download
    // behind its official launcher.
    if (activeRuntime?.required && !activeRuntime.installed) {
      await handleInstallRuntime()
      return
    }

    // Chapter 2 Season 4 moved to Retrac's 14.60 client. Retrac owns its
    // signed Alea service and launcher; do not pass a 14.50 Tellurium login
    // to an endpoint that now requires -alea-auth.
    if (build.onlineProvider?.id === 'retrac-official') {
      await openRetracBuild(build)
      return
    }

    await startBuild(build, undefined, { promptOnEmpty: true })
  }, [
    activeBuild,
    activeCompanionProvider,
    activeDiscordGate,
    activeLauncherSetup,
    activeRuntime,
    autoGlobalBackend,
    downloads,
    handleInstallRuntime,
    installed,
    openRetracBuild,
    preLaunchAutoFix,
    seasonManifest,
    phase,
    providerOnly,
    pushToast,
    externalLauncher,
    runningId,
    signedIn,
    startBuild,
    startOnlineProvider,
  ])

  const handlePlayChallengeBuild = useCallback(
    (buildId: string) => {
      const build = builds.find((candidate) => candidate.id === buildId)
      if (!build) return
      setActiveId(build.id)
      setView('home')

      if (runningId === build.id) {
        pushToast({ tone: 'info', title: 'Already running', description: `${build.season.label} is open now.` })
        return
      }
      if (runningId && runningId !== build.id) {
        pushToast({
          tone: 'info',
          title: 'Close the running build first',
          description: 'Only one Fortnite client can run at a time.',
        })
        return
      }

      void startBuild(build, undefined, { promptOnEmpty: true })
    },
    [builds, pushToast, runningId, startBuild],
  )

  // Keep the lobby listed while the host is up; the relay drops entries it has
  // not heard from for two minutes.
  useEffect(() => {
    if (providerOnly || !hostedLobby || hostedLobby.publish === false) return
    const endpoint = cloudSettings.onlineServiceUrl.trim()
    if (!endpoint) return
    let closed = false
    const address = `${hostedLobby.address}:${hostedLobby.port}`
    const publish = async () => {
      if (closed) return
      try {
        // The injected server mirrors its live population every second. Publish
        // that count (host + bots + joiners) instead of a permanent "1".
        const status = window.arc?.sessionStatus
          ? await window.arc.sessionStatus().catch(() => null)
          : null
        // The host itself is a real player even before the server DLL has
        // reported its first population sample.
        const players = Math.max(1, Math.floor(status?.players ?? hostedLobby.players ?? 1))
        if (hostedLobby.players !== players) {
          setHostedLobby((current) =>
            current && current.address === hostedLobby.address && current.port === hostedLobby.port
              ? { ...current, players }
              : current,
          )
        }
        // One source, one registration: the configured relay gets the host;
        // no other lobby directory is updated behind the player's back.
        await publishOnlineLobby(endpoint, {
          address,
          buildId: hostedLobby.buildId,
          label: hostedLobby.label,
          public: hostedLobby.public,
          seasonId: hostedLobby.seasonId ?? null,
          players,
        })
      } catch {
        /* keep hosting; the next heartbeat retries the same source */
      }
    }
    publish()
    const timer = window.setInterval(() => void publish(), 10_000)
    return () => {
      closed = true
      window.clearInterval(timer)
    }
  }, [cloudSettings.onlineServiceUrl, hostedLobby, providerOnly])

  // A router can finish booting or receive UPnP later than the launch. Keep
  // trying the public mapping while the lobby is only visible on the LAN; once
  // it succeeds, republish the same lobby as an internet lobby automatically.
  useEffect(() => {
    if (!native || !hostedLobby || hostedLobby.public || hostedLobby.publish === false) return
    let cancelled = false
    let announced = false
    const refresh = async () => {
      if (cancelled) return
      try {
        const endpoint = await window.arc?.publicAddress?.()
        if (cancelled || !endpoint?.public) return
        setHostedLobby((current) => {
          if (!current || current.public) return current
          return {
            ...current,
            address: endpoint.address,
            port: endpoint.port,
            public: true,
          }
        })
        if (!announced) {
          announced = true
          pushToast({
            tone: 'success',
            title: 'Lobby is now public',
            description: `${hostedLobby.label} can be joined over the internet.`,
          })
        }
      } catch {
        /* keep the LAN lobby listed and try again */
      }
    }
    // Try once immediately; the launch-time mapping may have raced the router.
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [hostedLobby, native, pushToast])

  useEffect(() => {
    if (!runningId) setHostedLobby(null)
  }, [runningId])

  const handleJoinFriend = useCallback(
    (address: string, buildId: string | null, label: string | null) => {
      const build =
        builds.find((candidate) => candidate.id === buildId) ??
        (label ? builds.find((candidate) => candidate.season.label.toLowerCase() === label.toLowerCase()) : undefined) ??
        activeBuild
      if (!build) {
        pushToast({
          tone: 'info',
          title: 'Pick a build first',
          description: 'Choose the chapter and season you want to play, then press Join again.',
        })
        return
      }
      if (!installed[build.id]) {
        setActiveId(build.id)
        setView('home')
        pushToast({
          tone: 'info',
          title: `Download ${build.season.label} first`,
          description: 'That lobby runs a build this PC has not downloaded yet — press Play Season to get it.',
        })
        return
      }
      if (runningId && runningId !== build.id) {
        pushToast({
          tone: 'info',
          title: 'Close the running build first',
          description: 'Only one Fortnite client can run at a time.',
        })
        return
      }
      const parsed = lobbyTarget(address)
      if (!parsed) return
      setActiveId(build.id)
      setView('home')
      void startBuild(build, parsed)
    },
    [activeBuild, builds, installed, pushToast, runningId, startBuild],
  )

  const handleCancelDownload = useCallback(() => {
    if (!activeBuild) return
    void cancelDownload(activeBuild.id)
  }, [activeBuild])

  const handlePauseDownload = useCallback(async () => {
    const build = activeBuild
    if (!build || !downloads[build.id] || downloads[build.id].phase !== 'downloading') return

    pausedDownloadIds.current.add(build.id)
    try {
      const paused = await pauseDownload(build.id)
      if (!paused) {
        pausedDownloadIds.current.delete(build.id)
        return
      }
      setDownloads((prev) => {
        const current = prev[build.id]
        if (!current) return prev
        return { ...prev, [build.id]: { ...current, phase: 'paused', etaSeconds: null } }
      })
      pushToast({
        tone: 'info',
        title: 'Download paused',
        description: `${build.season.label} is saved — press Continue download to keep going.`,
      })
    } catch (error) {
      pausedDownloadIds.current.delete(build.id)
      pushToast({
        tone: 'error',
        title: 'Could not pause download',
        description: error instanceof Error ? error.message : 'Try again.',
      })
    }
  }, [activeBuild, downloads, pushToast])

  const runBuildVerification = useCallback(
    (
      build: Build,
      options: { automatic?: boolean; repair?: boolean } = {},
    ): Promise<VerifyJob | null> => {
      if (!installed[build.id] || !isManagedBuild(build) || profileExecutableFor(build, profiles)) {
        return Promise.resolve(null)
      }

      // Play and the automatic scan can race. One shared promise means one
      // scan, and both callers wait for the same result.
      const existing = verificationPromises.current.get(build.id)
      if (existing) return existing

      const repair = options.repair === true
      const providerId = build.onlineProvider?.id || ''
      const provider = providerId
        ? providerCatalog.find((candidate) => candidate.id === providerId) ?? null
        : null

      const promise = (async (): Promise<VerifyJob | null> => {
        const setStep = (
          step: NonNullable<VerifyJob['step']>,
          label: string,
          progress: number,
        ) => {
          setVerifyJobs((prev) => ({
            ...prev,
            [build.id]: { ...(prev[build.id] ?? { id: build.id }), phase: 'running', step, label, progress },
          }))
        }
        setLaunchFailure((current) => (current?.id === build.id ? null : current))
        setStep('game', 'Checking game files…', 8)
        try {
          let report = await verifyBuildFiles(build.id, build.path, build.executable)
          if (report.running) {
            setVerifyJobs((prev) => {
              const next = { ...prev }
              delete next[build.id]
              return next
            })
            if (!options.automatic) {
              pushToast({
                tone: 'info',
                title: 'Close Fortnite first',
                description: 'Verify files needs the client closed so every file can be read.',
              })
            }
            return null
          }

          let effectiveBuild = build
          if (repair && providerId && provider && provider.mode !== 'external') {
            setStep('repair', 'Repairing game files and online routing…', 34)
            const synced = await beginProviderSync(build, {
              providerId,
              seasonId: artKeyFor(build.season) ?? build.id,
              quiet: true,
            })
            if (!synced) {
              throw new Error('The installed files and online build could not be repaired automatically.')
            }
            effectiveBuild = synced
            report = await verifyBuildFiles(synced.id, synced.path, synced.executable)

            setStep('routing', 'Repairing redirect DLLs and injector…', 64)
            const prepared = await window.arc?.providerPrepare?.(providerId)
            if (prepared && prepared.ok === false) {
              throw new Error('The redirect DLL, SSL bypass, or injector could not be repaired.')
            }
          }

          if (repair && provider && provider.auth !== 'none') {
            setStep('session', 'Verifying online session…', 86)
            const refresh = window.arc?.providerAuth?.refresh
            if (refresh) {
              const status = await refresh(providerId)
              if (!status?.signedIn) {
                throw new Error('The online account needs to be connected again.')
              }
              setProviderAuthStatus((prev) => ({
                ...prev,
                [providerId]: { ...status, providerId },
              }))
            }
          }

          const job: VerifyJob = {
            id: build.id,
            phase: 'done',
            report,
            step: 'done',
            label: report.verified
              ? repair
                ? 'Ready to play online'
                : 'All files verified — no corruption found'
              : 'Repair finished with remaining issues',
            progress: 100,
          }
          setVerifyJobs((prev) => ({ ...prev, [build.id]: job }))
          if (!options.automatic) {
            if (report.verified) {
              setLaunchFailure(null)
              pushToast({
                tone: 'success',
                title: repair ? 'Ready to play online' : 'All files verified',
                description: `${effectiveBuild.season.label} · ${report.files.toLocaleString()} files checked${repair ? ' · game files, routing and session repaired' : ' · no corruption found'}.`,
              })
            } else {
              pushToast({
                tone: 'error',
                title: 'Repair needs attention',
                description: verificationSummary(report),
              })
            }
          }
          return job
        } catch (error) {
          const message = nativeMessage(
            error instanceof Error ? error.message : 'The build could not be verified.',
          )
          const parsed = parseProviderAccountIssue(error)
          const job: VerifyJob = {
            id: build.id,
            phase: 'done',
            error: message,
            step: parsed?.issue?.reauthRequired ? 'session' : 'done',
            label: parsed?.issue?.reauthRequired ? 'Connect the online account to finish' : 'Verify could not finish',
            progress: parsed?.issue?.reauthRequired ? 86 : 100,
          }
          setVerifyJobs((prev) => ({ ...prev, [build.id]: job }))
          if (parsed?.issue?.reauthRequired && provider && !options.automatic) {
            setProviderAuthStatus((prev) => ({
              ...prev,
              [providerId]: {
                ...(prev[providerId] ?? {
                  providerId,
                  displayName: null,
                  avatarUrl: null,
                  accountId: null,
                  expiresAt: null,
                  verificationCompleted: false,
                }),
                signedIn: false,
              },
            }))
            openAccountPrompt(build, provider)
            pushToast({
              tone: 'info',
              title: 'Online account needs reconnecting',
              description: 'Sign in once and VAULTED will finish the online repair.',
            })
          } else if (!options.automatic) {
            pushToast({ tone: 'error', title: 'Verify failed', description: message })
          }
          return job
        }
      })()

      verificationPromises.current.set(build.id, promise)
      void promise.finally(() => {
        if (verificationPromises.current.get(build.id) === promise) {
          verificationPromises.current.delete(build.id)
        }
      })
      return promise
    },
    [beginProviderSync, installed, openAccountPrompt, profiles, providerCatalog, pushToast],
  )
  runBuildVerificationRef.current = runBuildVerification

  // Every downloaded build is checked automatically, once per app session.
  // Scans run one at a time so startup does not hammer the disk.
  useEffect(() => {
    if (!native) return
    let cancelled = false
    const pending = builds.filter(
      (build) =>
        installed[build.id] &&
        isManagedBuild(build) &&
        !profileExecutableFor(build, profiles) &&
        !autoVerifiedIds.current.has(build.id),
    )
    if (pending.length === 0) return

    void (async () => {
      for (const build of pending) {
        if (cancelled) return
        autoVerifiedIds.current.add(build.id)
        await runBuildVerification(build, { automatic: true })
      }
    })()

    return () => {
      cancelled = true
    }
  }, [builds, installed, native, profiles, runBuildVerification])

  // A new download or a delete must be eligible for a fresh automatic check.
  useEffect(() => {
    for (const id of autoVerifiedIds.current) {
      if (!installed[id]) autoVerifiedIds.current.delete(id)
    }
  }, [installed])

  const handleVerifyBuild = useCallback(() => {
    const build = activeBuild
    if (!build || !installed[build.id]) return
    // profiles.json records the verified client for every managed install, so
    // that path alone is not a custom override. Only a different executable
    // (a player-picked client or a global launcher) belongs to that launcher.
    const customExecutable = profileExecutableFor(build, profiles)
    const ownExecutable =
      build.executable || (build.path ? executableFor(build.path) : '')
    if (!isManagedBuild(build) || isCustomExecutable(customExecutable, ownExecutable)) {
      pushToast({
        tone: 'info',
        title: 'Verify is for VAULTED downloads',
        description: 'Builds launched through a custom or global executable are checked by that launcher.',
      })
      return
    }
    void runBuildVerification(build, { repair: true })
  }, [activeBuild, installed, profiles, pushToast, runBuildVerification])

  /** Apply the library state after a build is deleted or unlinked. */
  const clearBuildInstall = useCallback(
    async (build: Build, options: { force?: boolean } = {}): Promise<boolean> => {
      // Persist the removal first. The UI must not claim an uninstall while
      // profiles.json still lists the build; a failed write is reported by
      // saveProfilesState and this returns false so callers withhold success.
      // `force` is only for a folder already deleted from disk: hiding it is
      // truthful even if the profile record could not be rewritten.
      const saved = await forgetBuildProfile(build)
      if (!saved && options.force !== true) return false
      setInstalled((prev) => ({ ...prev, [build.id]: false }))
      requestedDiskSizes.current.delete(build.path)
      setDiskSizes((prev) => {
        if (!build.path || prev[build.path] === undefined) return prev
        const next = { ...prev }
        delete next[build.path]
        return next
      })
      setBuilds((prev) =>
        prev.map((item) =>
          item.id === build.id
            ? {
                ...item,
                providerLabel: '',
                launcherProviderId: undefined,
                placeholder: true,
                executable: '',
                path: '',
                folderName: 'Not downloaded',
              }
            : item,
        ),
      )
      setPhase('idle')
      setVerifyJobs((prev) => {
        const next = { ...prev }
        delete next[build.id]
        return next
      })
      setLaunchFailure((current) => (current?.id === build.id ? null : current))
      return saved
    },
    [forgetBuildProfile],
  )

  const handleDeleteBuild = useCallback(async (target?: Build) => {
    const build = target ?? activeBuild
    if (!build || !installed[build.id] || deletingId) return
    const managed = isManagedBuild(build)
    const prompt = managed
      ? `Uninstall ${build.season.label} from this PC?\n\nThis permanently deletes the downloaded build and its archive from:\n${build.path}`
      : `Remove ${build.season.label} from VAULTED?\n\nYour existing folder will not be deleted:\n${build.path}`
    if (!window.confirm(prompt)) return

    setDeletingId(build.id)
    try {
      if (managed) {
        const result = await deleteBuild(build.id, build.path)
        if (!result.deleted) {
          pushToast({
            tone: 'error',
            title: result.running ? 'Close the build first' : 'Could not delete this build',
            description: result.running
              ? 'The client is still running. Close it, then try again.'
              : 'VAULTED could not remove that downloaded build folder.',
          })
          return
        }
      }

      const saved = await clearBuildInstall(build, { force: managed })
      // The folder is gone/unlinked, but do not claim the removal is complete
      // when profiles.json still lists it. An unmanaged unlink leaves the card
      // intact on a failed write so pressing Remove again can retry the save.
      if (!saved) return
      pushToast({
        tone: 'success',
        title: managed ? 'Build uninstalled' : 'Removed from VAULTED',
        description: managed
          ? `${build.season.label} and its archive were removed from this PC.`
          : `${build.season.label} was unlinked. Your folder at ${build.path} was not deleted.`,
      })
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Could not delete this build',
        description: error instanceof Error ? error.message : 'Unknown error.',
      })
    } finally {
      setDeletingId(null)
    }
  }, [activeBuild, clearBuildInstall, deletingId, installed, pushToast])

  const handleHubDelete = useCallback(
    async (launcher: HubLauncher) => {
      if (hubDeletingKey) return
      if (!window.arc?.deleteProviderLauncher) {
        pushToast({
          tone: 'error',
          title: 'Delete needs the desktop app',
          description: 'Run VAULTED on Windows to remove downloaded launchers.',
        })
        return
      }

      const seasons = seasonsForLauncher(launcher, builds, installed)
      // The selected install root is authoritative when it is custom; the
      // legacy regex alone would misclassify those builds as launcher-library
      // folders and leave their files behind.
      const managedRoot = profiles.defaultBuildsRoot || buildsRoot || ''
      const managedSeasons = seasons.filter((build) => isManagedBuild(build, managedRoot))
      const linkedSeasons = seasons.filter((build) => !isManagedBuild(build, managedRoot))
      // A linked build with a launcherProviderId is a folder the launcher's own
      // verified library reports. Anything else is a player-linked folder, so
      // VAULTED must only unlink it, never recursively delete it.
      const librarySeasons = linkedSeasons.filter((build) => Boolean(build.launcherProviderId))
      const customSeasons = linkedSeasons.filter((build) => !build.launcherProviderId)
      const listed = seasons.slice(0, 8).map((build) => `• ${build.season.label}`)
      if (seasons.length > 8) listed.push(`• …and ${seasons.length - 8} more`)
      const prompt = [
        `Delete ${launcher.name} from this PC?`,
        '',
        `This permanently removes the ${launcher.name} launcher installation and these downloaded seasons:`,
        ...(listed.length > 0 ? listed : ['• No downloaded seasons found']),
        ...(librarySeasons.length > 0
          ? [
              '',
              `${librarySeasons.length} season folder${librarySeasons.length === 1 ? '' : 's'} inside ${launcher.name}'s own library will be removed from the launcher; VAULTED-owned folders are deleted, while folders you linked are kept.`,
            ]
          : []),
        ...(customSeasons.length > 0
          ? [
              `${customSeasons.length} folder${customSeasons.length === 1 ? '' : 's'} you linked from outside a verified launcher library will be unlinked but kept.`,
            ]
          : []),
        '',
        'This cannot be undone.',
      ].join('\n')
      if (!window.confirm(prompt)) return

      setHubDeletingKey(launcher.key)
      const providerIds = [...new Set([...launcher.providerIds, launcher.primaryProviderId])]
      try {
        // Stop it first so Windows releases the executable and support files.
        for (const providerId of providerIds) {
          await stopProviderLauncher(providerId).catch(() => ({ stopped: false, survivors: 0 }))
        }
        setHubRunningProviders((prev) => updateProviderSet(prev, providerIds, false))
        const removal = await removeProviderLauncher({ providerIds })
        if (!removal.removed) {
          const reason =
            removal.failures[0]?.reason ||
            'Windows would not remove the launcher. Close it and try again.'
          pushToast({
            tone: 'error',
            title: `${launcher.name} could not be deleted`,
            description: reason,
          })
          return
        }

        const failedSeasons: string[] = []
        const failureReasons: string[] = []
        const profileFailures: string[] = []
        let deletedSeasons = 0
        let unlinkedSeasons = 0
        for (const build of managedSeasons) {
          try {
            const result = await deleteBuild(build.id, build.path)
            if (!result.deleted) {
              failedSeasons.push(build.season.label)
              failureReasons.push(
                result.running
                  ? 'A game client is still running, so its season folder stayed.'
                  : 'VAULTED could not delete a downloaded season folder.',
              )
              continue
            }
            if (!(await clearBuildInstall(build, { force: true }))) {
              profileFailures.push(build.season.label)
            }
            deletedSeasons += 1
          } catch (error) {
            failedSeasons.push(build.season.label)
            failureReasons.push(
              error instanceof Error ? error.message : 'A downloaded season could not be removed.',
            )
          }
        }
        for (const build of librarySeasons) {
          try {
            const result = await deleteLauncherLibraryBuild({
              providerId: build.launcherProviderId || launcher.primaryProviderId,
              folder: build.path,
            })
            if (!result.deleted) {
              failedSeasons.push(build.season.label)
              failureReasons.push(result.reason || 'The launcher library season could not be removed.')
              continue
            }
            if (!(await clearBuildInstall(build, { force: true }))) {
              profileFailures.push(build.season.label)
            }
            // A player-linked junction is removed from the launcher library
            // while its target folder stays on disk. Report that truthfully.
            if (result.keptTarget) unlinkedSeasons += 1
            else deletedSeasons += 1
          } catch (error) {
            failedSeasons.push(build.season.label)
            failureReasons.push(
              error instanceof Error ? error.message : 'The launcher library season could not be removed.',
            )
          }
        }
        for (const build of customSeasons) {
          if (!(await clearBuildInstall(build))) profileFailures.push(build.season.label)
          unlinkedSeasons += 1
        }

        if (failedSeasons.length > 0 || profileFailures.length > 0) {
          const reasons = [...failureReasons]
          if (profileFailures.length > 0) {
            reasons.push(
              `profiles.json could not save the removal of ${profileFailures.join(', ')}.`,
            )
          }
          pushToast({
            tone: 'error',
            title:
              failedSeasons.length > 0
                ? 'Launcher files removed, seasons stayed'
                : 'Launcher removed, profile not saved',
            description:
              failedSeasons.length > 0
                ? `Could not remove ${failedSeasons.join(', ')}. ${reasons[0] || 'Close the game client and try again.'} The launcher card stays so you can press Delete Launcher again.`
                : `${reasons[0] || 'profiles.json could not be written.'} Those season records may reappear after a restart; press Delete Launcher again to retry.`,
          })
          return
        }

        const removedIds = new Set(providerIds)
        setLauncherDetections((prev) => {
          let changed = false
          const next = { ...prev }
          for (const providerId of removedIds) {
            const detection = next[providerId]
            if (!detection?.installed) continue
            next[providerId] = { ...detection, installed: false }
            changed = true
          }
          return changed ? next : prev
        })
        setRuntimeStatuses((prev) => {
          let changed = false
          const next = { ...prev }
          for (const providerId of removedIds) {
            const status = next[providerId]
            if (!status?.installed) continue
            next[providerId] = { ...status, installed: false }
            changed = true
          }
          return changed ? next : prev
        })
        setRuntimeProgress((prev) => {
          let changed = false
          const next = { ...prev }
          for (const providerId of removedIds) {
            if (next[providerId] === undefined) continue
            delete next[providerId]
            changed = true
          }
          return changed ? next : prev
        })
        setLauncherImportError((prev) => {
          let changed = false
          const next = { ...prev }
          for (const providerId of removedIds) {
            if (next[providerId] === undefined) continue
            delete next[providerId]
            changed = true
          }
          return changed ? next : prev
        })
        setHubImportLauncher((current) => (current?.key === launcher.key ? null : current))

        const launcherRemoved = removal.removedCount > 0
        pushToast({
          tone: 'success',
          title: launcherRemoved ? `${launcher.name} deleted` : `${launcher.name} record cleared`,
          description: [
            launcherRemoved
              ? 'The launcher installation was removed.'
              : 'No launcher files remained; its stale installation record was cleared.',
            deletedSeasons > 0
              ? `${deletedSeasons} downloaded season${deletedSeasons === 1 ? '' : 's'} deleted.`
              : '',
            unlinkedSeasons > 0
              ? `${unlinkedSeasons} linked season${unlinkedSeasons === 1 ? '' : 's'} removed from VAULTED; their folders were kept.`
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        })
      } catch (error) {
        pushToast({
          tone: 'error',
          title: `${launcher.name} could not be deleted`,
          description:
            error instanceof Error ? error.message : 'Close the launcher and try again.',
        })
      } finally {
        setHubDeletingKey((current) => (current === launcher.key ? null : current))
      }
    },
    [builds, buildsRoot, clearBuildInstall, hubDeletingKey, installed, profiles, pushToast],
  )

  const handleOpenBuildFolder = useCallback(async (target?: Build) => {
    const folder = target?.path ?? activeBuild?.path
    if (!folder) return
    const result = await openBuildFolder(folder)
    if (!result.ok) {
      pushToast({
        tone: 'error',
        title: 'Could not open that folder',
        description: result.error || 'The install folder may have been moved or deleted.',
      })
    }
  }, [activeBuild?.path, pushToast])

  // settings tab: point the selected build at a different folder
  const handleBrowseFolder = useCallback(async () => {
    const build = activeBuild
    if (!build) return

    try {
      // Use the verified picker, not the bare folder chooser: a folder is only
      // a build location when it actually contains the Fortnite client.
      const picked = await pickExistingBuildFolder()
      if (!picked) return
      if (!picked.ok) {
        pushToast({
          tone: 'error',
          title: 'No Fortnite client in that folder',
          description: picked.error,
        })
        return
      }

      const parsed = buildFromPath(picked.folder, build.id)
      const next: Build = {
        ...build,
        ...parsed,
        path: picked.folder,
        executable: picked.executable,
        placeholder: false,
        addedAt: build.addedAt,
      }
      const saved = await rememberInstalledBuild(next, picked.folder)
      if (!saved) return
      setBuilds((prev) =>
        prev.map((item) => (item.id === build.id ? next : item)),
      )
      setInstalled((prev) => ({ ...prev, [build.id]: true }))
      requestedDiskSizes.current.delete(picked.folder)
      setPhase('idle')
      pushToast({
        tone: 'success',
        title: 'Location updated',
        description: next.season.known ? `${next.season.label} · v${next.version}` : picked.folder,
      })
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Could not change folder',
        description: error instanceof Error ? error.message : 'Unknown error.',
      })
    }
  }, [activeBuild, pushToast, rememberInstalledBuild])

  // Scan automatically on startup and whenever the configured builds root
  // changes, so a player never has to open and configure all 43 cards by hand.
  useEffect(() => {
    if (!native || !profilesLoaded) return

    const root = profiles.defaultBuildsRoot.trim()
    if (root) {
      const key = root.toLowerCase()
      if (scannedRoot.current === key) return
      scannedRoot.current = key
      void scanExistingBuilds({ quiet: true, rootOverride: root })
        .then(({ count, saved }) => {
          pushToast({
            tone: count > 0 && saved ? 'success' : 'info',
            title: count > 0 ? 'Builds folder scanned' : 'Builds folder saved',
            description:
              count > 0
                ? saved
                  ? `${count} season${count === 1 ? '' : 's'} matched and ready to play.`
                  : `${count} season${count === 1 ? '' : 's'} found, but profiles.json could not be saved.`
                : 'No season folders matched yet — add version-named folders and scan again.',
          })
        })
        .catch(() => {
          scannedRoot.current = ''
        })
      return
    }

    if (autoScanned.current) return
    autoScanned.current = true

    // Do not cancel this result in StrictMode's development cleanup: the
    // cleanup would otherwise discard the only automatic scan on startup.
    void scanExistingBuilds({ quiet: true }).then(({ count, saved }) => {
      if (count === 0 || !saved) return
      pushToast({
        tone: 'success',
        title: 'Builds found on this PC',
        description: `${count} installed season${count === 1 ? '' : 's'} detected and ready to play.`,
      })
    })
  }, [native, profilesLoaded, profiles.defaultBuildsRoot, pushToast, scanExistingBuilds])

  const handleSignInAuthenticated = useCallback(
    (next: RiftSession) => {
      const providerId = normalizeProviderId(next.user.providerId)
      const normalized = providerId
        ? { ...next, user: { ...next.user, providerId } }
        : next
      saveSession(normalized)
      setSession(normalized)
      setSignInOpen(false)
      if (providerId) {
        const previous = providerAuthRef.current[providerId]
        const nextStatuses = {
          ...providerAuthRef.current,
          [providerId]: {
            providerId,
            signedIn: true,
            displayName: normalized.user.username,
            avatarUrl: normalized.user.avatarUrl ?? previous?.avatarUrl ?? null,
            accountId: previous?.accountId ?? null,
            expiresAt: previous?.expiresAt ?? null,
          },
        }
        providerAuthRef.current = nextStatuses
        setProviderAuthStatus(nextStatuses)
        void refreshProviderAuthStatus()
      }
      pushToast({
        tone: 'success',
        title: 'Signed in',
        description: 'Download and Play are unlocked across every season.',
      })
    },
    [pushToast, refreshProviderAuthStatus],
  )

  const handleOpenFriends = useCallback(() => {
    if (!signedIn) {
      setSignInOpen(true)
      return
    }
    if (providerOnly) {
      pushToast({
        tone: 'info',
        title: 'VAULTED account needed',
        description:
          'Friends and the VAULTED relay need a VAULTED account. Global online play is still ready.',
      })
      return
    }
    setView((current) => (current === 'friends' ? 'home' : 'friends'))
  }, [providerOnly, pushToast, signedIn])

  const handleLogout = useCallback(async () => {
    const providerIds = new Set(
      providerCatalog
        .filter(
          (provider) =>
            provider.auth === 'oauth' &&
            (providerAuthStatus[provider.id]?.signedIn || provider.id === session?.user.providerId),
        )
        .map((provider) => provider.id),
    )
    const logout = window.arc?.providerAuth?.logout
    if (logout) {
      await Promise.all([...providerIds].map((providerId) => logout(providerId).catch(() => undefined)))
    }
    if (session) {
      if (providerOnly) clearNetworkSession()
      else await signOut(session.token)
    }
    setSession(null)
    setSignInOpen(false)
    setDrawerOpen(false)
    setDialogOpen(false)
    setView('home')
    if (providerIds.size > 0) void refreshProviderAuthStatus()
  }, [
    providerAuthStatus,
    providerCatalog,
    providerOnly,
    refreshProviderAuthStatus,
    session,
  ])

  const activeState: BuildState = !activeBuild
    ? 'missing'
    : runningId === activeBuild.id
      ? 'running'
      : downloads[activeBuild.id]?.phase === 'paused'
        ? 'paused'
        : downloads[activeBuild.id]
          ? 'downloading'
        : phase === 'launching'
          ? 'launching'
          : phase === 'error' && activeLaunchFailure
            ? 'error'
            : installed[activeBuild.id]
              ? 'ready'
              : 'missing'

  const accent = activeBuild?.season.accent ?? { from: '#7c8cff', to: '#a855f7', glow: '#7c8cff' }
  const activeDownloadSize = activeKey ? (seasonManifest[activeKey]?.sizeBytes ?? null) : null
  const settingsBuild =
    activeBuild && installed[activeBuild.id]
      ? {
          ...activeBuild,
          executable: profileExecutableFor(activeBuild, profiles) || activeBuild.executable,
          providerLabel: profileProviderLabelFor(activeBuild, profiles),
        }
      : activeBuild
  const canVerifyActive = Boolean(
    activeBuild &&
      installed[activeBuild.id] &&
      /vaulted launcher[\\/]+builds[\\/]/i.test(activeBuild.path),
  )
  const canRemoveActive = Boolean(activeBuild && installed[activeBuild.id])

  useEffect(() => {
    if (!session || providerOnly) return
    let cancelled = false
    const refresh = () => {
      fetchFriends()
        .then((summary) => {
          if (!cancelled) setFriendRequests(summary.incoming.length)
        })
        .catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 15000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [session, account.username])

  const hubContent = (
    <div className="relative flex h-screen flex-col overflow-hidden bg-[#06070f] text-mist">
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
        <div className="absolute -left-40 -top-48 h-[520px] w-[720px] rounded-full bg-violet-700/[0.13] blur-[150px]" />
        <div className="absolute -right-32 top-24 h-[420px] w-[520px] rounded-full bg-fuchsia-600/[0.09] blur-[140px]" />
        <div className="absolute bottom-[-14rem] left-1/3 h-[460px] w-[620px] rounded-full bg-cyan-500/[0.06] blur-[150px]" />
        <div className="absolute inset-0 grain opacity-25" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_5%,#05060d_82%)]" />
      </div>

      <HubTitleBar
        version={APP_VERSION}
        onlineCount={onlineLauncherCount}
        onlineLoading={!providerLiveChecked}
        onlineError={providerLiveError}
      />

      <div className="flex min-h-0 flex-1 gap-3 px-3 pt-3">
        <HubSidebar
          view={view}
          account={account}
          signedIn={signedIn}
          installedCount={launcherCards.filter((launcher) => launcher.installed).length}
          downloadsCount={activeHubDownloads}
          friendRequests={friendRequests}
          onNavigate={setView}
          onSignIn={() => setSignInOpen(true)}
          onLogout={() => void handleLogout()}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {view === 'home' ? (
            <HubHome
              launchers={launcherCards}
              onNavigate={setView}
              onInstall={(launcher) => void handleHubInstall(launcher)}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              onJoinCommunity={(launcher) => void handleHubDiscord(launcher)}
              busyProviderIds={busyHubProviderIds}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
              liveStatusChecked={providerLiveChecked}
              liveStatusError={providerLiveError}
            />
          ) : view === 'launchers' ? (
            <HubLaunchersView
              key="all-launchers"
              launchers={launcherCards}
              busyProviderIds={busyHubProviderIds}
              onInstall={(launcher) => void handleHubInstall(launcher)}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
            />
          ) : view === 'online-launchers' ? (
            <HubLaunchersView
              key="online-launchers"
              onlineOnly
              launchers={launcherCards}
              busyProviderIds={busyHubProviderIds}
              onInstall={(launcher) => void handleHubInstall(launcher)}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
              onBrowseAll={() => setView('launchers')}
              liveStatusChecked={providerLiveChecked}
              liveStatusError={providerLiveError}
            />
          ) : view === 'downloads' ? (
            <HubDownloadsView
              launchers={launcherCards}
              onNavigate={setView}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              onRetry={(launcher) => void handleHubInstall(launcher)}
              onImport={handleHubImport}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
            />
          ) : view === 'library' ? (
            <HubLibraryView
              launchers={launcherCards}
              onNavigate={setView}
              onInstall={(launcher) => void handleHubInstall(launcher)}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
              liveStatusChecked={providerLiveChecked}
              liveStatusError={providerLiveError}
            />
          ) : view === 'community' ? (
            <HubCommunityView
              launchers={launcherCards}
              onDiscord={(launcher) => void handleHubDiscord(launcher)}
              onNavigate={setView}
              onOpen={(launcher) => void handleHubOpen(launcher)}
              onClose={(launcher) => void handleHubClose(launcher)}
              onDelete={(launcher) => void handleHubDelete(launcher)}
              runningProviderIds={hubRunningProviders}
              closingLauncherKey={hubClosingKey}
              deletingLauncherKey={hubDeletingKey}
              liveStatusChecked={providerLiveChecked}
              liveStatusError={providerLiveError}
            />
          ) : view === 'settings' ? (
            <div className="h-full min-h-0 overflow-y-auto pr-1">
              <SettingsView
                build={settingsBuild}
                installed={activeBuild ? Boolean(installed[activeBuild.id]) : false}
                onBack={() => setView('home')}
                onBrowseFolder={handleBrowseFolder}
                onScanBuilds={() => {
                  const root = profiles.defaultBuildsRoot || buildsRoot || ''
                  void scanExistingBuilds(root ? { rootOverride: root } : {})
                }}
                onLinkExistingFolder={() => void handleLinkExistingFolder()}
                scanning={scanning}
                onOpenLibrary={() => setView('library')}
                accountName={account.username}
                manifest={manifest}
                sourcesStatus={sourcesStatus}
                sourcesError={sourcesError}
                onRefreshSources={() => void refreshSources()}
                cloudSourceUrl={cloudSettings.cloudSourceUrl}
                cloudInstallDir={cloudSettings.defaultInstallDir}
                cloudStatus={cloudStatus}
                cloudError={cloudError}
                cloudMode={cloudMode}
                cloudSyncCount={cloudCount}
                downloadsRoot={buildsRoot}
                onConnectCloud={handleConnectCloud}
                onResetCloud={handleResetCloud}
                onPickInstallDir={handlePickCloudInstallDir}
                defaultBuildsRoot={profiles.defaultBuildsRoot || buildsRoot || ''}
                detectedBuildCount={readySeasonCount}
                onPickDefaultBuildsRoot={handlePickDefaultBuildsRoot}
                appVersion={APP_VERSION}
                launcherScan={launcherScan}
                launcherScanBusy={launcherScanBusy}
                onVerifyLaunchers={() => void verifyLaunchers()}
              />
            </div>
          ) : view === 'autofix' ? (
            <div className="h-full min-h-0 overflow-y-auto pr-1">
              <AutoFixView
                builds={builds.filter(
                  (build) => installed[build.id] && !build.archived && isManagedBuild(build),
                )}
                entries={autoFixEntries}
                scanning={autoFixScanning}
                scanLabel={autoFixScanLabel}
                fixingAll={autoFixFixingAll}
                onBack={() => setView('home')}
                onScanAll={() => void scanAllAutoFix()}
                onFixAll={() => void fixAllAutoFix()}
                onFix={(build) => void fixAutoFixSeason(build)}
              />
            </div>
          ) : view === 'friends' && providerOnly ? (
            <section className="m-auto w-full max-w-xl rounded-3xl border border-amber-400/20 bg-[#0b0d18]/85 p-8 text-center shadow-2xl shadow-black/40">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">Online account</p>
              <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight text-white">
                Friends and relay stay gated.
              </h2>
              <p className="mx-auto mt-3 max-w-md text-[12.5px] leading-relaxed text-fog">
                You are signed in and global online play is ready. Friends and the VAULTED relay need a VAULTED
                account; VAULTED will not ask for a separate username or password here.
              </p>
              <button
                type="button"
                onClick={() => setView('home')}
                className="mt-6 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-[12px] font-semibold text-mist transition-colors hover:bg-white/[0.08]"
              >
                Back to the hub
              </button>
            </section>
          ) : view === 'friends' ? (
            <div className="h-full min-h-0 overflow-y-auto pr-1">
              <FriendsView
                username={account.username}
                onBack={() => setView('home')}
                onSummary={(summary) => setFriendRequests(summary?.incoming.length ?? 0)}
                onJoin={handleJoinFriend}
              />
            </div>
          ) : view === 'shop' ? (
            <div className="h-full min-h-0 overflow-y-auto pr-1">
              <ItemShopView
                shop={shop.shop}
                catalogCount={shop.catalogCount}
                vbucks={shop.vbucks}
                owned={shop.owned}
                equipped={shop.equipped}
                progress={shop.progress}
                challengeBuild={shop.challengeBuild}
                builds={builds}
                installed={installed}
                onChallengeBuild={shop.sets.challengeBuild}
                onClaim={shop.sets.claimTask}
                onPurchase={shop.sets.purchase}
                onEquip={shop.sets.equip}
                onPlayBuild={handlePlayChallengeBuild}
                pushToast={pushToast}
              />
            </div>
          ) : null}
        </main>
      </div>

      <footer className="flex h-8 shrink-0 items-center justify-between pl-[232px] pr-4 text-[8.5px] text-fog/35 2xl:pl-[240px] sm:pr-6">
        <p className="flex items-center gap-2">
          <span className="font-display font-bold italic tracking-[0.08em] text-fog/55">VAULTED</span>
          <span className="text-fog/20">v{APP_VERSION}</span>
          <span className="hidden text-fog/20 sm:inline">·</span>
          <span className="hidden sm:inline">Season art © Epic Games</span>
        </p>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setView('launchers')} className="hover:text-mist">
            Launchers
          </button>
          <button type="button" onClick={() => setView('community')} className="hover:text-mist">
            Community
          </button>
          <button type="button" onClick={() => setView('settings')} className="hover:text-mist">
            Support
          </button>
          <span className="flex items-center gap-1 text-emerald-300/60">
            <ShieldCheck className="h-3 w-3" /> Safety online
          </span>
        </div>
      </footer>

      {hubImportLauncher && hubImportGate && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Import ${hubImportLauncher.name}`}
          onClick={() => setHubImportLauncher(null)}
        >
          <div
            className="max-h-[82vh] w-full max-w-[560px] overflow-y-auto rounded-3xl border border-white/[0.09] bg-[#0c0f1c] p-5 shadow-2xl shadow-black/80"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[8px] font-bold uppercase tracking-[0.2em] text-violet-200/60">
                  Verified community launcher
                </p>
                <h2 className="mt-1 font-display text-xl font-bold text-white">
                  Import {hubImportLauncher.name}
                </h2>
                <p className="mt-1 text-[10.5px] leading-relaxed text-fog/55">
                  Select the file downloaded from its Discord. Nothing installs until the safety scan
                  and Defender pass finish.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHubImportLauncher(null)}
                className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-fog/70 hover:text-white"
              >
                Close
              </button>
            </div>
            <CommunityLauncherPanel
              gate={hubImportGate}
              verified={hubImportGate.communityVerified === true}
              context="hub"
              onImported={(providerId) => void handleHubImported(providerId)}
              onDone={() => setHubImportLauncher(null)}
            />
          </div>
        </div>
      )}

      <SignInModal
        open={signInOpen}
        onClose={() => setSignInOpen(false)}
        onAuthenticated={handleSignInAuthenticated}
      />
      <ConnectAccountModal
        open={Boolean(accountPrompt)}
        busy={accountBusy}
        error={accountError}
        onClose={handleAccountCancel}
        onContinue={() => void handleAccountContinue()}
      />
      <LauncherSignInModal
        open={Boolean(launcherSignIn)}
        seasonLabel={launcherSignIn?.seasonLabel ?? ''}
        launcherLabel={launcherSignIn?.label ?? 'launcher'}
        verifiable={launcherSignIn?.verifiable === true}
        signedIn={launcherSignIn?.signedIn ?? null}
        busy={launcherSignInBusy}
        opened={launcherSignInOpened}
        error={launcherSignInError}
        onOpen={() => void openLauncherForSignIn()}
        onClose={closeLauncherSignIn}
      />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  )

  if ((view as string) !== 'legacy') return hubContent

  return (
    <div className="relative h-screen overflow-hidden">
      {/* full-width drag handle: the frameless window can be moved from anywhere along the top */}
      <div className="app-drag fixed inset-x-0 top-0 z-30 h-8" aria-hidden />

      {/* ambient background, tinted by the selected chapter */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
        <div
          className="absolute -top-48 left-1/2 h-[560px] w-[880px] -translate-x-1/2 rounded-full opacity-25 blur-[150px] transition-colors duration-1000"
          style={{ background: accent.glow }}
        />
        <div
          className="absolute -bottom-32 right-[-6rem] h-[420px] w-[420px] rounded-full opacity-20 blur-[130px] transition-colors duration-1000"
          style={{ background: accent.from }}
        />
        <div className="absolute inset-0 grain opacity-40" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,transparent_15%,#05060a_75%)]" />
      </div>

      <div className="relative flex h-full w-full flex-col px-4 pb-5 pt-11 sm:px-6 sm:pb-7 sm:pt-12 2xl:px-8 3xl:px-10">
        <TopBar
          account={account}
          onLogout={() => void handleLogout()}
          season={activeBuild?.season ?? null}
          version={activeBuild?.version || null}
          buildCount={builds.length}
          onlineStatus={onlineStatus}
          communityOnline={onlineSeasonCount}
          providerOnly={providerOnly}
          signedIn={signedIn}
          settingsActive={view === 'settings'}
          shopActive={view === 'shop'}
          friendsActive={view === 'friends'}
          autoFixActive={view === 'autofix'}
          friendRequests={friendRequests}
          onOpenLibrary={() => setDrawerOpen(true)}
          onOpenSettings={() => setView((current) => (current === 'settings' ? 'home' : 'settings'))}
          onOpenShop={() => setView((current) => (current === 'shop' ? 'home' : 'shop'))}
          onOpenAutoFix={() => setView((current) => (current === 'autofix' ? 'home' : 'autofix'))}
          onOpenFriends={handleOpenFriends}
          onSignIn={() => setSignInOpen(true)}
        />

        <main className="mt-5 flex min-h-0 flex-1 flex-col overflow-y-auto pr-1 sm:mt-6">
          {view === 'autofix' ? (
            <AutoFixView
              builds={builds.filter(
                (build) => installed[build.id] && !build.archived && isManagedBuild(build),
              )}
              entries={autoFixEntries}
              scanning={autoFixScanning}
              scanLabel={autoFixScanLabel}
              fixingAll={autoFixFixingAll}
              onBack={() => setView('home')}
              onScanAll={() => void scanAllAutoFix()}
              onFixAll={() => void fixAllAutoFix()}
              onFix={(build) => void fixAutoFixSeason(build)}
            />
          ) : view === 'settings' ? (
            <SettingsView
              build={settingsBuild}
              installed={activeBuild ? Boolean(installed[activeBuild.id]) : false}
              onBack={() => setView('home')}
              onBrowseFolder={handleBrowseFolder}
              onScanBuilds={() => {
                const root = profiles.defaultBuildsRoot || buildsRoot || ''
                void scanExistingBuilds(root ? { rootOverride: root } : {})
              }}
              onLinkExistingFolder={() => void handleLinkExistingFolder()}
              scanning={scanning}
              onOpenLibrary={() => {
                setView('home')
                setDrawerOpen(true)
              }}
              accountName={account.username}
              manifest={manifest}
              sourcesStatus={sourcesStatus}
              sourcesError={sourcesError}
              onRefreshSources={() => void refreshSources()}
              cloudSourceUrl={cloudSettings.cloudSourceUrl}
              cloudInstallDir={cloudSettings.defaultInstallDir}
              cloudStatus={cloudStatus}
              cloudError={cloudError}
              cloudMode={cloudMode}
              cloudSyncCount={cloudCount}
              downloadsRoot={buildsRoot}
              onConnectCloud={handleConnectCloud}
              onResetCloud={handleResetCloud}
              onPickInstallDir={handlePickCloudInstallDir}
              defaultBuildsRoot={profiles.defaultBuildsRoot || buildsRoot || ''}
              detectedBuildCount={readySeasonCount}
              onPickDefaultBuildsRoot={handlePickDefaultBuildsRoot}
              appVersion={APP_VERSION}
              launcherScan={launcherScan}
              launcherScanBusy={launcherScanBusy}
              onVerifyLaunchers={() => void verifyLaunchers()}
            />
          ) : view === 'friends' && providerOnly ? (
            <section className="m-auto w-full max-w-xl rounded-3xl border border-amber-400/20 bg-ink/80 p-8 text-center shadow-2xl shadow-black/40">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-300">Online account</p>
              <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight text-white">
                Friends and relay stay gated.
              </h2>
              <p className="mx-auto mt-3 max-w-md text-[12.5px] leading-relaxed text-fog">
                You are signed in and global online play is ready. Friends and the VAULTED relay need a VAULTED
                account; VAULTED will not ask for a separate username or password here.
              </p>
              <button
                type="button"
                onClick={() => setView('home')}
                className="mt-6 rounded-xl border border-line bg-white/[0.04] px-4 py-2.5 text-[12px] font-semibold text-mist transition-colors hover:bg-white/[0.08]"
              >
                Back to seasons
              </button>
            </section>
          ) : view === 'friends' ? (
            <FriendsView
              username={account.username}
              onBack={() => setView('home')}
              onSummary={(summary) => setFriendRequests(summary?.incoming.length ?? 0)}
              onJoin={handleJoinFriend}
            />
          ) : view === 'shop' ? (
            <ItemShopView
              shop={shop.shop}
              catalogCount={shop.catalogCount}
              vbucks={shop.vbucks}
              owned={shop.owned}
              equipped={shop.equipped}
              progress={shop.progress}
              challengeBuild={shop.challengeBuild}
              builds={builds}
              installed={installed}
              onChallengeBuild={shop.sets.challengeBuild}
              onClaim={shop.sets.claimTask}
              onPurchase={shop.sets.purchase}
              onEquip={shop.sets.equip}
              onPlayBuild={handlePlayChallengeBuild}
              pushToast={pushToast}
            />
          ) : (
          <div className="grid min-h-0 flex-1 items-stretch gap-4 overflow-hidden lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-1 xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-6 2xl:grid-cols-[minmax(0,1fr)_460px] 3xl:grid-cols-[minmax(0,1fr)_600px] 3xl:gap-8">
            <div className="animate-fade-up h-full">
              <ActiveBuildCard
                key={`${activeBuild?.id ?? 'no-active-build'}:${drawerOpen ? 'library' : 'card'}`}
                build={activeBuild}
                state={activeState}
                externalLauncherActive={Boolean(
                  activeBuild && externalLauncher?.buildId === activeBuild.id,
                )}
                download={activeBuild ? downloads[activeBuild.id] ?? null : null}
                playMode={activePlayMode}
                autoServer={activeServerRoute?.exactServer ?? null}
                autoGlobalBackend={autoGlobalBackend}
                serverOptions={activeServerRoute?.exactOptions ?? []}
                selectedServer={
                  selectedServerValue && !selectedServerValue.startsWith('global:')
                    ? selectedServerValue
                    : null
                }
                onSelectServer={(address) => {
                  if (!activeBuild) return
                  setServerSelections((prev) => {
                    const next = { ...prev }
                    if (address) next[activeBuild.id] = address
                    else delete next[activeBuild.id]
                    return next
                  })
                }}
                signedIn={signedIn}
                onSignIn={() => setSignInOpen(true)}
                runtime={activeRuntime}
                onInstallRuntime={() => void handleInstallRuntime()}
                launcherSetup={activeLauncherSetup}
                onInstallSeason={handleInstallSeason}
                launcherSignInRequired={launcherSignInRequired}
                launcherSigningIn={launcherSigningIn}
                launcherAuthChecking={launcherAuthPending}
                launcherSignInLabel={launcherSignInLabel}
                launcherAccountLabel={launcherAccountLabel}
                onLauncherSignIn={openLauncherSignIn}
                accountAuthRequired={Boolean(
                  activeBuild && installed[activeBuild.id] && activeAccountBackend,
                )}
                accountSignedIn={activeAccountSignedIn}
                onConnectAccount={() => {
                  if (activeBuild && activeAccountBackend) {
                    openAccountPrompt(activeBuild, activeAccountBackend)
                  }
                }}
                discordGate={null}
                launcherDetected={activeLauncher?.installed === true}
                account={account}
                sourceKeys={sourceKeys}
                downloadMode={activeDownloadMode}
                downloadSize={activeDownloadSize}
                diskSize={activeBuild ? diskSizes[activeBuild.path] ?? null : null}
                installed={installed}
                installedVersion={activeInstalledVersion}
                versionMismatch={activeVersionMismatch}
                onReinstallSeason={handleReinstallSeason}
                canRemove={canRemoveActive}
                canVerify={canVerifyActive}
                managed={canVerifyActive}
                deleting={deletingId === activeBuild?.id}
                launchStage={launchStage}
                launchError={activeLaunchFailure}
                launchErrorLocal={activeLaunchFailureLocal}
                launchVerificationUrl={activeLaunchVerificationUrl}
                buildVerificationRequired={Boolean(activeBuildIssue)}
                liveBuildVersion={
                  activeBuildIssue?.buildVersion ??
                  (activeKey ? seasonManifest[activeKey]?.buildVersion ?? null : null)
                }
                onUpdateLiveBuild={handleUpdateLiveBuild}
                onRetryLaunch={() => void handlePrimary()}
                hostedLobby={activeBuild && hostedLobby?.buildId === activeBuild.id ? hostedLobby : null}
                verify={activeVerifyJob}
                onVerify={handleVerifyBuild}
                onLocateFolder={() => void handleLinkExistingFolder()}
                onOpenFolder={() => void handleOpenBuildFolder()}
                onLogout={() => void handleLogout()}
                onPrimary={handlePrimary}
                onPauseDownload={() => void handlePauseDownload()}
                onCancelDownload={handleCancelDownload}
                onDelete={handleDeleteBuild}
                onChangeBuild={() => setDrawerOpen(true)}
                onAddBuild={() => setDialogOpen(true)}
              />
            </div>

            <div className="animate-fade-up h-full [animation-delay:90ms]">
              <LibraryRail
                builds={builds}
                activeId={activeBuild?.id ?? null}
                installed={installed}
                sourceKeys={sourceKeys}
                sourceSizes={sourceSizes}
                diskSizes={diskSizes}
                activeCounts={activeCounts}
                activeKey={activeKey}
                playModes={playModes}
                downloads={downloads}
                onSelect={handleSelect}
                onAdd={() => setDialogOpen(true)}
                onLinkExisting={() => void handleLinkExistingFolder()}
                onOpenFolder={(build) => void handleOpenBuildFolder(build)}
                onRemove={(build) => void handleDeleteBuild(build)}
              />
            </div>
          </div>
          )}
        </main>

        <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-4 text-[11px] text-fog/80">
          <p>VAULTED v{APP_VERSION} — every season since 2017 · season art © Epic Games</p>
          <p className="font-mono">
            {builds.length} build{builds.length === 1 ? '' : 's'} indexed
          </p>
        </footer>
      </div>

      <BuildDrawer
        open={drawerOpen}
        builds={builds}
        activeId={activeBuild?.id ?? null}
        installed={installed}
        sourceKeys={sourceKeys}
        sourceSizes={sourceSizes}
        diskSizes={diskSizes}
        activeCounts={activeCounts}
        activeKey={activeKey}
        playModes={playModes}
        downloads={downloads}
        onClose={() => setDrawerOpen(false)}
        onSelect={handleSelect}
        onAdd={() => {
          setDrawerOpen(false)
          setDialogOpen(true)
        }}
        onOpenFolder={(build) => void handleOpenBuildFolder(build)}
        onRemove={(build) => void handleDeleteBuild(build)}
      />

      <AddBuildDialog open={dialogOpen} onClose={() => setDialogOpen(false)} onAdd={handleAdd} />

      <SignInModal
        open={signInOpen}
        onClose={() => {
          setSignInOpen(false)
            }}
        onAuthenticated={handleSignInAuthenticated}
      />

      <ConnectAccountModal
        open={Boolean(accountPrompt)}
        busy={accountBusy}
        error={accountError}
        onClose={handleAccountCancel}
        onContinue={() => void handleAccountContinue()}
      />

      <LauncherSignInModal
        open={Boolean(launcherSignIn)}
        seasonLabel={launcherSignIn?.seasonLabel ?? ''}
        launcherLabel={launcherSignIn?.label ?? 'launcher'}
        verifiable={launcherSignIn?.verifiable === true}
        signedIn={launcherSignIn?.signedIn ?? null}
        busy={launcherSignInBusy}
        opened={launcherSignInOpened}
        error={launcherSignInError}
        onOpen={() => void openLauncherForSignIn()}
        onClose={closeLauncherSignIn}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  )
}
