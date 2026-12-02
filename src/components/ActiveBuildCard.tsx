import {
  Archive,
  ArrowLeftRight,
  Ban,
  Check,
  ChevronDown,
  CircleCheck,
  Download,
  FolderPlus,
  FolderOpen,
  FolderSearch,
  Globe2,
  HardDrive,
  Loader2,
  LogIn,
  MessageCircle,
  Pause,
  Play,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { AccountChip } from './AccountChip'
import { BuildArt } from './BuildArt'
import { artKeyFor } from '../lib/art'
import { cx } from '../lib/cx'
import { formatDownloadSize, formatEtaClock, formatSpeed, formatTransferProgress } from '../lib/downloadSize'
import { lobbyPlayers } from '../lib/friends'
import { openDiscordInvite } from '../lib/launch'
import {
  ONLINE_UNAVAILABLE_MESSAGE,
  communityHostedMessage,
  communityLockedMessage,
  onlineIsLive,
  onlineIsPlayable,
  onlineIsUnavailable,
  onlinePlayerCount,
  onlineStatusLabel,
  seasonServerCount,
  seasonStatusLabel,
  type SeasonPlayMode,
} from '../lib/playMode'
import type { CommunityServer } from '../lib/network'
import type {
  Account,
  Build,
  BuildState,
  BuildVerifyReport,
  DiscordGate,
  DownloadState,
  GlobalBackend,
  SeasonDownloadMode,
} from '../types'

interface ActiveBuildCardProps {
  build: Build | null
  state: BuildState
  /** A tracked companion launcher is open and Fortnite has not started yet. */
  externalLauncherActive?: boolean
  download: DownloadState | null
  /** shared live online state for this season */
  playMode?: SeasonPlayMode
  /** best live server for the selected season, used only for native status */
  autoServer?: CommunityServer | null
  /** backend Play uses automatically when no exact server is live */
  autoGlobalBackend?: GlobalBackend | null
  /** live external servers for this exact season */
  serverOptions?: CommunityServer[]
  /** explicitly selected external server address, null = Auto */
  selectedServer?: string | null
  onSelectServer?: (address: string | null) => void
  /** whether a VAULTED or verified provider session is active */
  signedIn?: boolean
  /** open the in-app VAULTED sign-in modal */
  onSignIn?: () => void
  /** signed companion launcher required before the season download */
  runtime?: {
    providerId: string
    required: boolean
    label: string
    installed: boolean
    phase?: 'downloading' | 'dlls' | 'installing' | 'error'
    percent?: number | null
    error?: string | null
  } | null
  onInstallRuntime?: () => void
  /** Step 1 of a launcher-backed season: the launcher must exist before the build. */
  launcherSetup?: {
    label: string
    installed: boolean
    busy?: boolean
    error?: string | null
    /** the first launcher probe has not answered yet */
    checking?: boolean
    /** pinned Discord invite for a launcher distributed through the community */
    discordUrl?: string | null
    onInstall: () => void
  } | null
  /** explicit Install Season action: the only path allowed to start a download */
  onInstallSeason?: () => void
  /** the season's companion launcher account is required before downloading */
  launcherSignInRequired?: boolean
  /** the launcher sign-in popup is opening or checking the account */
  launcherSigningIn?: boolean
  /** the launcher account probe has not answered yet */
  launcherAuthChecking?: boolean
  launcherSignInLabel?: string
  /** launcher this PC is registered as signed into, when VAULTED knows it */
  launcherAccountLabel?: string | null
  /** open the launcher account popup from the download-button slot */
  onLauncherSignIn?: () => void
  /** this season's active backend needs an online account link */
  accountAuthRequired?: boolean
  /** the hosted provider already has an encrypted session */
  accountSignedIn?: boolean
  /** open the generic account connection prompt */
  onConnectAccount?: () => void
  /** Discord community that unlocks online play for this season */
  discordGate?: DiscordGate | null
  /** the community invite has been verified on this PC */
  discordGateVerified?: boolean
  /** this community's launcher executable was found on this PC */
  launcherDetected?: boolean
  account: Account
  sourceKeys?: Set<string>
  /** what the missing-season action can use: launcher, Discord, or Add Build */
  downloadMode?: SeasonDownloadMode
  downloadSize?: number | null
  /** detected bytes in the installed build folder */
  diskSize?: number | null
  installed?: Record<string, boolean>
  canRemove?: boolean
  canVerify?: boolean
  /** true when VAULTED downloaded this build and may delete its folder */
  managed?: boolean
  deleting?: boolean
  launchStage?: string | null
  /** persistent explanation for a failed launch or unexpected client close */
  launchError?: string | null
  /** local-host fallback: never show it as a raw crash report */
  launchErrorLocal?: boolean
  /** provider account verification is required before online play */
  launchVerificationUrl?: string | null
  /** provider build.verify rejected the installed files */
  buildVerificationRequired?: boolean
  /** the real Fortnite version inside the installed folder, when detected */
  installedVersion?: string
  /** the folder is installed but holds another build than this card installs */
  versionMismatch?: boolean
  /** repair the season to the build this card installs */
  onReinstallSeason?: () => void
  /** exact live version the repair will install, e.g. "6.21" */
  liveBuildVersion?: string | null
  /** one-click download/repair to the provider's live manifest */
  onUpdateLiveBuild?: () => void
  onRetryLaunch?: () => void
  /** this PC's currently published lobby, if it is hosting this build */
  hostedLobby?: { address: string; port: number; public: boolean; label: string; players?: number } | null
  verify?: {
    phase: 'running' | 'done'
    report?: BuildVerifyReport
    error?: string
    step?: 'game' | 'repair' | 'routing' | 'session' | 'done'
    label?: string
    progress?: number
  } | null
  onVerify?: () => void
  /** optional: link a build folder that already exists on this PC */
  onLocateFolder?: () => void
  onOpenFolder?: () => void
  onLogout: () => void
  onPrimary: () => void
  onPauseDownload: () => void
  onCancelDownload: () => void
  onDelete?: () => void
  onChangeBuild: () => void
  onAddBuild: () => void
}

function statusToneFor(
  health: ServerHealth | null,
  playMode: SeasonPlayMode | undefined,
  label = '',
): 'up' | 'down' | 'checking' | 'muted' {
  // The badge text is authoritative: a LAUNCHER pill is a real online route
  // (the season's own project hosts it), so it is green. ONLINE UNAVAILABLE
  // stays red.
  if (label === 'LAUNCHER') return 'up'
  // A verified Discord community hosts the season on its own launchers.
  if (label === 'ONLINE · DISCORD') return 'up'
  if (label.startsWith('ONLINE UNAVAILABLE')) return 'down'
  if (health?.state === 'down') return 'down'
  if (health?.state === 'checking') return 'checking'
  // ONLINE and ONLINE · DISCORD cards get the green treatment.
  if (health?.state === 'link') {
    if (String(health.linkLabel || '').startsWith('ONLINE')) return 'up'
    return onlineIsLive(playMode) ? 'up' : 'down'
  }
  if (health?.state === 'up' || onlineIsLive(playMode)) return 'up'
  if (playMode?.externalAvailable === true) return onlineIsPlayable(playMode) ? 'up' : 'down'
  return 'down'
}

function serverCountLabel(servers: number): string {
  return `${Math.max(0, Math.floor(servers))} ${servers === 1 ? 'server' : 'servers'}`
}

function playerCountLabel(players: number): string {
  return `${Math.max(0, Math.floor(players))} ${players === 1 ? 'player' : 'players'}`
}

function compactCount(value: number): string {
  const count = Math.max(0, Math.floor(value))
  return count >= 1000
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(count)
    : String(count)
}

function communityCountLabel(players: number): string {
  return `${compactCount(players)} online`
}

type ServerHealthState = 'up' | 'down' | 'checking' | 'link'

interface ServerHealth {
  state: ServerHealthState
  /** label for an external launcher/community link with no live health status */
  linkLabel?: string
  players?: number
  communityPlayers?: number
  populationSource?: 'provider' | 'discord' | 'directory'
  populationLabel?: string
  servers?: number
  pingMs?: number
  reason?: string
  checkedAt?: string
}

function healthForBackend(provider: GlobalBackend | null | undefined): ServerHealth {
  // External providers are destinations, not game backends. A missing health
  // probe must not turn a working launcher or Discord community into OFFLINE.
  if (provider?.external === true || provider?.mode === 'external') {
    return {
      state: 'link',
      linkLabel: provider.launchKind === 'discord' ? 'ONLINE · DISCORD' : 'LAUNCHER',
    }
  }
  // A bundled local engine is not a global server. Never turn its probe into
  // an ONLINE · 1 SERVER claim, even if the local backend responds.
  if (provider?.global !== true || provider?.mode === 'download') {
    return { state: 'link', linkLabel: 'ONLINE UNAVAILABLE' }
  }
  if (!provider?.live) return { state: 'checking' }
  return {
    state: provider.live.online ? 'up' : 'down',
    players: provider.live.players,
    communityPlayers: provider.live.communityPlayers,
    populationSource: provider.live.populationSource,
    populationLabel: provider.live.populationLabel,
    servers: provider.live.servers,
    pingMs: provider.live.pingMs,
    reason: provider.live.reason,
    checkedAt: provider.live.checkedAt,
  }
}

function healthForServer(server: CommunityServer | null | undefined): ServerHealth {
  if (!server) return { state: 'checking' }
  const savedOnline = (server as CommunityServer & { online?: boolean }).online
  return {
    state: savedOnline === false || server.public === false ? 'down' : 'up',
    players: server.playersKnown === false ? undefined : lobbyPlayers(server),
    servers: 1,
    pingMs: server.pingMs,
    reason: savedOnline === false ? 'Saved server is marked offline.' : undefined,
  }
}

function healthCheckedLabel(health: ServerHealth): string {
  if (!health.checkedAt) return ''
  const checked = new Date(health.checkedAt)
  if (Number.isNaN(checked.getTime())) return ''
  return `checked ${checked.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })}`
}

function healthTitle(health: ServerHealth): string {
  return [
    health.state === 'up'
      ? 'Server up'
      : health.state === 'down'
        ? 'Server down'
        : health.state === 'link'
          ? 'External provider link'
          : 'Checking server health',
    health.populationSource === 'discord' && health.communityPlayers !== undefined
      ? `Community ${communityCountLabel(health.communityPlayers)} — not in-game players`
      : undefined,
    health.reason,
    healthCheckedLabel(health),
  ]
    .filter(Boolean)
    .join(' · ')
}

const STATE_PILL: Record<BuildState, { label: string; dot: string; text: string }> = {
  missing: { label: 'Not installed', dot: 'bg-amber-400', text: 'text-amber-300' },
  downloading: { label: 'Downloading', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  paused: { label: 'Paused', dot: 'bg-amber-400', text: 'text-amber-300' },
  ready: { label: 'Ready', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  launching: { label: 'Launching', dot: 'bg-amber-400', text: 'text-amber-300' },
  running: { label: 'Running', dot: 'bg-rose-400', text: 'text-rose-300' },
  error: { label: 'Failed', dot: 'bg-rose-400', text: 'text-rose-300' },
}

export function ActiveBuildCard({
  build,
  state,
  download,
  playMode,
  autoServer,
  autoGlobalBackend,
  serverOptions = [],
  selectedServer = null,
  onSelectServer,
  signedIn = true,
  onSignIn,
  runtime = null,
  onInstallRuntime,
  launcherSetup = null,
  onInstallSeason,
  launcherSignInRequired = false,
  launcherSigningIn = false,
  launcherAuthChecking = false,
  launcherSignInLabel = 'Launcher',
  launcherAccountLabel = null,
  onLauncherSignIn,
  accountAuthRequired = false,
  accountSignedIn = false,
  onConnectAccount,
  discordGate,
  discordGateVerified = false,
  launcherDetected = false,
  account,
  sourceKeys,
  downloadMode,
  downloadSize,
  diskSize,
  installed,
  canRemove,
  canVerify,
  managed,
  deleting,
  launchStage,
  launchError,
  launchErrorLocal,
  launchVerificationUrl,
  buildVerificationRequired,
  installedVersion = '',
  versionMismatch = false,
  onReinstallSeason,
  liveBuildVersion,
  onUpdateLiveBuild,
  onRetryLaunch,
  hostedLobby,
  verify,
  onVerify,
  onLocateFolder,
  onOpenFolder,
  onLogout,
  externalLauncherActive = false,
  onPrimary,
  onPauseDownload,
  onCancelDownload,
  onDelete,
  onChangeBuild,
  onAddBuild,
}: ActiveBuildCardProps) {
  if (!build) {
    return (
      <section className="relative flex min-h-[460px] flex-col items-center justify-center overflow-hidden rounded-3xl border border-dashed border-line bg-panel/50 px-8 py-16 text-center">
        <div className="absolute inset-0 opacity-40 grain" aria-hidden />
        <span className="grid h-14 w-14 place-items-center rounded-2xl border border-line bg-panel-hi text-fog">
          <FolderPlus className="h-6 w-6" />
        </span>
        <h2 className="mt-5 font-display text-2xl font-semibold tracking-tight text-mist">No build selected</h2>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-fog">
          Drop in a downloaded build folder — like <span className="font-mono text-mist/90">3.6-CL-15538114</span> — and
          VAULTED works out the chapter and season for you.
        </p>
        <button
          type="button"
          onClick={onAddBuild}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-void transition-transform duration-300 hover:-translate-y-0.5 hover:bg-mist active:translate-y-0"
        >
          <FolderPlus className="h-4 w-4" /> Add your first build
        </button>
      </section>
    )
  }

  const { season } = build
  const archived = build.archived === true
  const busy = state === 'launching' || state === 'downloading'
  const verificationRequired = Boolean(launchVerificationUrl)
  const buildUpdateRequired = Boolean(buildVerificationRequired && onUpdateLiveBuild)
  const pill = archived
    ? { label: 'Archived', dot: 'bg-slate-400', text: 'text-mist/70' }
    : verificationRequired
    ? { label: 'Verification needed', dot: 'bg-amber-400', text: 'text-amber-300' }
    : buildUpdateRequired
      ? { label: 'Build update needed', dot: 'bg-amber-400', text: 'text-amber-300' }
      : launchErrorLocal
        ? { label: 'Unavailable', dot: 'bg-amber-400', text: 'text-amber-300' }
        : STATE_PILL[state]
  const isOnlineProvider = Boolean(build.onlineProvider)
  const showLocateExisting = !busy && state !== 'running' && !isOnlineProvider
  const isInstalled = Boolean(installed?.[build.id])
  const signedOut = signedIn === false
  // The official Retrac launcher owns its own sign-in and 14.60 client, so the
  // archive card must never gate it behind a VAULTED account or a download.
  const officialExternal = build?.onlineProvider?.id === 'retrac-official'
  const externalHero = Boolean(
    autoGlobalBackend &&
      (autoGlobalBackend.mode === 'external' || autoGlobalBackend.external),
  )
  // A launcher-backed season owns its own account. Showing "Sign in to Play"
  // while the card already says "Signed in to Hestia Launcher" (or hiding
  // Download Season behind a VAULTED account) is contradictory: Play reveals
  // the launcher's own sign-in when it needs it.
  const launcherOwnsPlay = Boolean(
    isOnlineProvider ||
      build.launcherProviderId ||
      downloadMode === 'launcher' ||
      downloadMode === 'archive' ||
      launcherDetected ||
      launcherAccountLabel ||
      (autoGlobalBackend && (autoGlobalBackend.mode === 'external' || autoGlobalBackend.external)),
  )
  const requiresSignIn =
    !archived &&
    !officialExternal &&
    !launcherOwnsPlay &&
    signedOut &&
    ['missing', 'paused', 'ready', 'error'].includes(state)
  // Only offer the account prompt for an installed season. A missing build
  // still uses the normal Download path, then asks for the account before Play.
  const accountConnectRequired = Boolean(
    !archived &&
      !launcherOwnsPlay &&
      accountAuthRequired &&
      accountSignedIn === false &&
      isInstalled &&
      ['ready', 'error'].includes(state) &&
      !busy,
  )
  // A Discord gate only changes the Play action once the build is actually
  // ready. Download, pause and resume keep their normal install language.
  const discordLocked = Boolean(
    !archived &&
      discordGate &&
      discordGate.statusOnly !== true &&
      !discordGateVerified &&
      isInstalled &&
      ['ready', 'error'].includes(state) &&
      !busy,
  )
  const signInTarget = isInstalled ? 'Play' : 'Download'

  const hasDownloadSource =
    downloadMode === 'none'
      ? false
      : downloadMode === 'launcher' || downloadMode === 'discord'
        ? true
        : Boolean(artKeyFor(season) && sourceKeys?.has(artKeyFor(season)!))
  const addExistingBuild = downloadMode === 'none' && !isInstalled
  const discordDownload = downloadMode === 'discord' && !isInstalled
  const runtimeLabel = runtime?.label || autoGlobalBackend?.runtime?.label || 'companion launcher'
  const runtimeRequired = runtime?.required === true || autoGlobalBackend?.runtime?.required === true
  const runtimeReady = !runtimeRequired || runtime?.installed === true
  const runtimeBusy =
    runtimeRequired &&
    (runtime?.phase === 'downloading' ||
      runtime?.phase === 'dlls' ||
      runtime?.phase === 'installing')
  const discordProjectLabel = discordGate?.label?.replace(/ Discord$/i, '') || 'Project'
  const discordSetupEligible = Boolean(
    discordGate &&
      discordGate.statusOnly !== true &&
      !runtimeRequired &&
      !discordDownload &&
      onlineIsPlayable(playMode),
  )
  const discordSetupLocked = Boolean(
    !archived &&
      state === 'missing' &&
      discordSetupEligible &&
      !discordGateVerified &&
      !launcherDetected &&
      // A real archive never needs Discord verification: VAULTED installs it
      // itself. Only a build with no source at all still points at the server.
      !hasDownloadSource,
  )
  // An installed season whose community launcher owns this build is a real
  // online route even when the project's status page is down or has rotated to
  // another season. Play still hands it the exact build; main starts the
  // client itself if that launcher cannot.
  const installedExternalRoute = Boolean(
    isInstalled &&
      playMode?.availability === 'launcher' &&
      playMode?.providerLabel &&
      playMode?.communityRouteLocked !== true,
  )
  const companionSeason =
    externalHero || runtimeRequired || discordSetupEligible || installedExternalRoute
  // A launcher-backed season has an explicit three-stage setup:
  // 1. install the launcher, 2. install the season, 3. play. The season cannot
  // be installed or started until the launcher exists on this PC.
  const launcherRequired = Boolean(launcherSetup)
  const launcherReady = !launcherSetup || launcherSetup.installed
  const seasonInstallLabel =
    launcherRequired || runtimeRequired ? 'Install Season' : 'Download Season'
  const launcherChecking = launcherSetup?.checking === true
  const launcherBusy = launcherSetup?.busy === true
  // Never replace Stop or an in-flight download with the launcher gate while
  // the game is already running or a transfer is underway. Detection can lag
  // for a frame after Start; that must not hide the Stop button.
  const launcherGateActive =
    launcherRequired &&
    !launcherReady &&
    !launcherChecking &&
    (state === 'missing' || state === 'ready' || state === 'error')
  const stepOneComplete = launcherRequired
    ? launcherReady
    : runtimeRequired
      ? runtimeReady
      : Boolean(discordGateVerified || launcherDetected)
  const setupBanner =
    !archived && state === 'missing' && launcherGateActive
      ? null
      : !archived && state === 'missing'
        ? discordSetupLocked
          ? `Step 1 — Join & Verify ${discordProjectLabel} Discord to unlock the season install.`
          : runtimeRequired && !runtimeReady
            ? `Step 1 — Install ${runtimeLabel} to unlock the season install.`
            : null
        : null
  const downloadUnlocked =
    hasDownloadSource &&
    !busy &&
    !archived &&
    !isInstalled &&
    launcherReady &&
    (discordDownload ||
      (runtimeReady &&
        !requiresSignIn &&
        !launcherSignInRequired &&
        !discordSetupLocked &&
        (downloadMode === 'launcher' ||
          downloadMode === 'archive' ||
          onlineIsPlayable(playMode))))
  // Every launcher-backed season shows the Step 1/2/3 sequence until Play is
  // reachable. A missing launcher keeps the gate visible even after the build
  // folder is already on disk.
  const setupSequence =
    !archived &&
    build.archiveInstallable !== true &&
    (state === 'missing' ||
      launcherGateActive ||
      (launcherChecking && (state === 'ready' || state === 'error')))
  const liveTransfer = download?.phase === 'downloading'
  // A zero-byte sample after data has started is a real stall, not "still
  // measuring". Showing it plainly stops an ETA from looking frozen when the
  // server has stopped sending.
  const stalled = liveTransfer && download?.speedBytesPerSecond === 0 && (download?.received ?? 0) > 0
  const etaLabel = liveTransfer ? formatEtaClock(download?.etaSeconds) ?? (stalled ? 'Stalled' : null) : null
  const speedLabel = liveTransfer
    ? formatSpeed(download?.speedBytesPerSecond) ?? (stalled ? '0 MB/s' : null)
    : null
  const transferLabel = liveTransfer
    ? formatTransferProgress(download?.received, download?.total)
    : null
  const downloadSizeLabel = downloadSize ? formatDownloadSize(downloadSize) : null
  const showRemove = Boolean(canRemove && isInstalled && !busy && state !== 'running' && onDelete)
  const showVerify = Boolean(canVerify && isInstalled && !busy && state !== 'running' && onVerify)
  const showOpenFolder = Boolean(isInstalled && onOpenFolder)
  // The hero and the sidebar read the same map. The hosted fallback keeps this
  // card correct if it is rendered in isolation during a transition.
  const activeGlobalBackend = autoGlobalBackend ?? null
  const onlinePlayers = onlinePlayerCount(playMode)
  const onlineServers = seasonServerCount(playMode)
  // The hero, every sidebar card, and the selector all report the same
  // season-wide total; picking one row changes the route, not the count.
  const liveServers = onlineServers
  const livePlayers = onlinePlayers
  const selectedServerOption = selectedServer
    ? serverOptions.find((server) => server.address === selectedServer) ?? null
    : null
  // A verified Discord community is a real hosted route even though its
  // launcher exposes no joinable server list: the dropdown names the host and
  // keeps its green pill instead of falling back to ONLINE UNAVAILABLE.
  const communityHostLabel =
    String(autoGlobalBackend?.label || playMode?.externalProviderLabel || '').trim() || null
  const communityHosted = playMode?.communityAvailable === true
  const communityHostMessage = communityHosted ? communityHostedMessage(communityHostLabel) : ''
  // Every verified community mapped to this season gets its own row, even when
  // the season also has live servers. Without this, alternates such as Chapter
  // OG and EVO vanished behind the live-server badge on Chapter 2 Season 2.
  const communityGates = Array.from(
    new Map(
      [...(build.discordGates ?? []), ...(discordGate ? [discordGate] : [])]
        .filter(
          (gate) =>
            gate.communityVerified === true && gate.statusOnly !== true && Boolean(gate.inviteUrl),
        )
        .map((gate) => [gate.providerId, gate] as const),
    ).values(),
  )
  const serverBadge =
    liveServers > 0
      ? `ONLINE · ${liveServers} ${liveServers === 1 ? 'SERVER' : 'SERVERS'}`
      : communityHosted
        ? 'ONLINE · DISCORD'
        : externalHero || playMode?.externalAvailable || installedExternalRoute
          ? 'LAUNCHER'
          : 'ONLINE UNAVAILABLE'
  // A LAUNCHER or ONLINE · DISCORD pill is a playable route; ONLINE UNAVAILABLE
  // is not.
  const serverBadgeLive =
    liveServers > 0 ||
    serverBadge === 'LAUNCHER' ||
    serverBadge === 'ONLINE · DISCORD' ||
    onlineIsLive(playMode)
  const activeBackendHealth = healthForBackend(activeGlobalBackend)
  const activeBackendOffline = activeBackendHealth.state === 'down'
  const heroHealth: ServerHealth | null = autoServer
    ? healthForServer(autoServer)
    : activeGlobalBackend
      ? activeBackendHealth
      : null
  const heroCommunity =
    heroHealth?.communityPlayers !== undefined
      ? communityCountLabel(heroHealth.communityPlayers)
      : ''
  const activePopulationLabel = livePlayers > 0 ? playerCountLabel(livePlayers) : ''
  const activePopulationDetail = activePopulationLabel ? ` · ${activePopulationLabel}` : ''
  const onlineStatus = heroHealth
    ? heroHealth.state === 'up'
      ? onlineStatusLabel(onlinePlayers, onlineServers)
      : heroHealth.state === 'down'
        ? 'ONLINE UNAVAILABLE'
        : heroHealth.state === 'link'
          ? heroHealth.linkLabel || 'LAUNCHER'
          : 'CHECKING'
    : installedExternalRoute
      ? 'LAUNCHER'
      : seasonStatusLabel(playMode)
  const onlineUnavailable = onlineIsUnavailable(playMode) && !installedExternalRoute
  // A real Discord community whose launcher runs another build keeps the red
  // pill, but the copy names that host instead of claiming nobody runs it.
  const communityLockedLabel =
    !communityHosted && playMode?.communityRouteLocked === true
      ? String(playMode.communityRouteLabel || '').trim() || null
      : null
  const unavailableMessage = communityLockedLabel
    ? communityLockedMessage(communityLockedLabel)
    : build.onlineUnavailableMessage || ONLINE_UNAVAILABLE_MESSAGE
  const onlineUnavailableForPlay =
    onlineUnavailable &&
    isInstalled &&
    !busy &&
    state !== 'running' &&
    !installedExternalRoute
  const statusTone = statusToneFor(heroHealth, playMode, onlineStatus)
  const heroStatusTitle = onlineUnavailable
    ? unavailableMessage
    : communityHosted
      ? communityHostMessage
      : heroHealth
        ? healthTitle(heroHealth)
        : onlineStatus
  const lobbyCount = playMode?.lobbyCount ?? (hostedLobby?.public ? 1 : 0)

  const verifyReport = verify?.report
  const verifyIssues = verifyReport
    ? [
        ['Missing', verifyReport.issues.missing],
        ['Empty files', verifyReport.issues.empty],
        ['Unreadable', verifyReport.issues.unreadable],
        ['Leftover temp files', verifyReport.issues.temp],
        ['Corrupt PAK data', verifyReport.issues.corrupt],
        ['Runtime files', verifyReport.issues.runtime],
      ].filter((entry) => (entry[1] as string[]).length > 0)
    : []

  const defaultStatePrimary = {
    missing: officialExternal
      ? {
          label: 'Download 14.60',
          icon: Globe2,
          background: 'linear-gradient(120deg, #7c8cff, #4752c4)',
          glow: 'rgba(124,140,255,0.55)',
        }
      : addExistingBuild
        ? {
            label: 'Add existing build',
            icon: FolderPlus,
            background: 'linear-gradient(120deg, #34d399, #059669)',
            glow: 'rgba(16,185,129,0.55)',
          }
        : discordDownload
          ? {
              label: 'Get build in Discord',
              icon: MessageCircle,
              background: 'linear-gradient(120deg, #5865F2, #4752c4)',
              glow: 'rgba(88,101,242,0.55)',
            }
          : hasDownloadSource
            ? {
                label:
                  build.archiveInstallable === true
                    ? `Download offline archive${downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}`
                    : `Download ${season.label}${downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}`,
                icon: Download,
                background: 'linear-gradient(120deg, #34d399, #059669)',
                glow: 'rgba(16,185,129,0.55)',
              }
            : {
                label: 'Add existing build',
                icon: FolderPlus,
                background: 'linear-gradient(120deg, #34d399, #059669)',
                glow: 'rgba(16,185,129,0.55)',
              },
    paused: {
      label:
        download?.percent != null
          ? `Continue download · ${download.percent}%`
          : 'Continue download',
      icon: Download,
      background: 'linear-gradient(120deg, #fbbf24, #d97706)',
      glow: 'rgba(251,191,36,0.5)',
    },
    downloading: {
      label:
        download?.phase === 'launcher'
          ? 'Opening the season launcher…'
          : download?.phase === 'runtime'
          ? 'Preparing the provider runtime…'
          : download?.phase === 'extracting'
            ? 'Unpacking…'
            : download?.phase === 'verifying'
              ? 'Verifying checksum…'
              : download?.percent != null
            ? speedLabel
              ? `Downloading… ${download.percent}% · ${speedLabel}`
              : `Downloading… ${download.percent}%`
            : speedLabel
              ? `Downloading… ${speedLabel}`
              : 'Downloading…',
      icon: Loader2,
      background: 'linear-gradient(120deg, #10b981, #047857)',
      glow: 'rgba(16,185,129,0.45)',
    },
    ready: {
      label: 'Play',
      icon: Play,
      background: 'linear-gradient(120deg, #34d399, #059669)',
      glow: 'rgba(16,185,129,0.55)',
    },
    launching: {
      label: 'Starting…',
      icon: Loader2,
      background: 'linear-gradient(120deg, #7c8cff, #a855f7)',
      glow: 'rgba(124,140,255,0.45)',
    },
    running: {
      label: 'Stop',
      icon: X,
      background: 'linear-gradient(120deg, #f43f5e, #b91c1c)',
      glow: 'rgba(244,63,94,0.55)',
    },
    error: {
      label: 'Try again',
      icon: TriangleAlert,
      background: 'linear-gradient(120deg, #fbbf24, #d97706)',
      glow: 'rgba(251,191,36,0.45)',
    },
  }[state]
  const onlineUnavailablePrimary = {
    label: 'Online unavailable',
    icon: Ban,
    background: 'linear-gradient(120deg, #64748b, #334155)',
    glow: 'rgba(100,116,139,0.35)',
  }
  const downloadPausedOffline =
    state === 'paused' && !onlineIsPlayable(playMode) && downloadMode !== 'archive'
  const statePrimary = archived
    ? {
        label: 'Archive only',
        icon: Archive,
        background: 'linear-gradient(120deg, #64748b, #334155)',
        glow: 'rgba(100,116,139,0.35)',
      }
    : defaultStatePrimary

  const externalStart =
    companionSeason && isInstalled && state === 'ready' && launcherReady
      ? {
          label: 'Play Season',
          icon: Play,
          background: 'linear-gradient(120deg, #34d399, #059669)',
          glow: 'rgba(16,185,129,0.55)',
        }
      : null

  // The launcher is open but the game is not running yet. Keep Stop reachable
  // instead of reporting a Fortnite session that main has not observed.
  const externalWaitingStop =
    externalLauncherActive && state === 'launching'
      ? {
          label: 'Stop',
          icon: X,
          background: 'linear-gradient(120deg, #f43f5e, #b91c1c)',
          glow: 'rgba(244,63,94,0.55)',
        }
      : null

  const primary = archived
    ? statePrimary
    : onlineUnavailableForPlay || downloadPausedOffline
      ? onlineUnavailablePrimary
    : accountConnectRequired
    ? {
        label: 'Connect online account',
        icon: ShieldCheck,
        background: 'linear-gradient(120deg, #7c8cff, #4752c4)',
        glow: 'rgba(124,140,255,0.55)',
      }
    : discordSetupLocked
      ? {
          label: `Join & Verify ${discordGate?.label?.replace(/ Discord$/i, '') || 'Project'} Discord`,
          icon: MessageCircle,
          background: 'linear-gradient(120deg, #5865F2, #4752c4)',
          glow: 'rgba(88,101,242,0.55)',
        }
    : discordLocked
      ? {
          label: 'Join Discord to Play',
          icon: MessageCircle,
          background: 'linear-gradient(120deg, #5865F2, #4752c4)',
          glow: 'rgba(88,101,242,0.55)',
        }
    : addExistingBuild && state === 'missing'
      ? {
          label: 'Add existing build',
          icon: FolderPlus,
          background: 'linear-gradient(120deg, #34d399, #059669)',
          glow: 'rgba(16,185,129,0.55)',
        }
    : discordDownload && state === 'missing'
      ? {
          label: 'Get build in Discord',
          icon: MessageCircle,
          background: 'linear-gradient(120deg, #5865F2, #4752c4)',
          glow: 'rgba(88,101,242,0.55)',
        }
    : requiresSignIn
      ? {
          label: `Sign in to ${signInTarget}`,
          icon: LogIn,
          background: 'linear-gradient(120deg, #4b5563, #374151)',
          glow: 'rgba(75,85,99,0.35)',
        }
      : externalWaitingStop ?? externalStart ?? statePrimary
  const primaryBusy =
    busy &&
    !externalWaitingStop &&
    !requiresSignIn &&
    !accountConnectRequired
  const primaryDisabled =
    archived ||
    onlineUnavailableForPlay ||
    downloadPausedOffline ||
    (!requiresSignIn &&
      !accountConnectRequired &&
      !discordSetupLocked &&
      ((busy && !externalWaitingStop) ||
        (state === 'missing' &&
          !hasDownloadSource &&
          !addExistingBuild &&
          !officialExternal &&
          !externalHero)))

  const PrimaryIcon = primary.icon

  const statusText: Record<BuildState, string> = {
    missing: onlineUnavailableForPlay
      ? 'No live online server for this season right now.'
      : launcherChecking
        ? 'Checking for the season launcher on this PC…'
        : launcherGateActive
        ? `Step 1 — install ${launcherSetup?.label || 'the launcher'} to unlock the season install.`
        : setupBanner
          ? 'Complete Step 1 to unlock the season install.'
      : launcherSignInRequired && !requiresSignIn
      ? `Sign in to ${launcherSignInLabel} to unlock ${seasonInstallLabel}.`
      : discordDownload
        ? 'Download this build from its community Discord, then add the folder here.'
        : discordSetupEligible
        ? requiresSignIn
          ? 'Step 2 — sign in to unlock the season install.'
          : `${seasonInstallLabel} installs the exact ${season.label} build${downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}, then Play opens ${autoGlobalBackend?.label || 'its community launcher'}.`
      : externalHero
      ? requiresSignIn
        ? 'Step 2 — sign in to unlock the season install.'
        : runtimeRequired && !runtimeReady
          ? `Step 1 — install ${runtimeLabel} to unlock the season download.`
          : `${seasonInstallLabel} installs the exact ${season.label} build${downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}, then Play opens ${autoGlobalBackend?.label || 'its community launcher'}.`
      : officialExternal
      ? runtimeRequired && !runtime?.installed
        ? `Step 1 — install ${runtimeLabel} to unlock the season download.`
        : requiresSignIn
          ? 'Step 2 — sign in to unlock the season download.'
          : hasDownloadSource
            ? `Ready — ${downloadSizeLabel ? `${downloadSizeLabel} download. ` : ''}${seasonInstallLabel} unlocks the exact 14.60 build.`
            : 'No download source is configured for this season yet.'
      : runtimeRequired && !runtime?.installed
        ? `Install ${runtimeLabel} first.`
        : addExistingBuild
          ? 'No launcher or Discord source is mapped for this season — add a build folder you downloaded elsewhere.'
          : requiresSignIn
              ? `Sign in to unlock ${seasonInstallLabel}.`
              : hasDownloadSource
      ? build.archiveInstallable === true
        ? downloadSizeLabel
          ? `Not on this PC yet — ${downloadSizeLabel} offline archive.`
          : 'Not on this PC yet — offline archive.'
        : downloadSizeLabel
          ? `Not on this PC yet — ${downloadSizeLabel} download.`
          : 'Not on this PC yet — download it to play.'
      : 'Not on this PC, and no download source for this season.',
    paused:
      download?.percent != null
        ? `Download paused at ${download.percent}% — continue where it left off.`
        : 'Download paused — continue where it left off.',
    downloading:
      download?.phase === 'launcher'
        ? 'Opening the season launcher so it can download its own build…'
        : download?.phase === 'runtime'
        ? 'Downloading and verifying the provider runtime…'
        : download?.phase === 'extracting'
          ? 'Unpacking the build…'
          : download?.phase === 'verifying'
            ? 'Verifying the archive checksum…'
            : 'Downloading the build…',
    ready:
      launcherGateActive
        ? `Step 1 — install ${launcherSetup?.label || 'the launcher'} to unlock Play.`
        : communityHosted
        ? `Ready — Play Season opens ${communityHostLabel || 'the community launcher'} and hands it this downloaded build; press Play there and VAULTED hides it when Fortnite starts.`
        : // Discord-only communities have no launcher app: Start joins one of
          // their live public servers with VAULTED's own direct launch.
          discordSetupEligible
        ? `Ready — Play Season joins a live ${season.label} server.`
        : companionSeason
        ? `Ready — Play Season launches ${season.label} in ${autoGlobalBackend?.label || 'the community launcher'}.`
        : discordLocked
        ? `Ready — join ${discordGate?.label || 'the community Discord'} to unlock online play.`
        : onlineUnavailable
        ? unavailableMessage
        : playMode?.availability === 'launcher' && !playMode?.online
        ? playMode?.externalAvailable
          ? 'Ready — Play opens the community launcher that hosts this season.'
          : ONLINE_UNAVAILABLE_MESSAGE
        : playMode?.availability === 'unsupported' && !playMode?.online
          ? ONLINE_UNAVAILABLE_MESSAGE
          : playMode?.availability === 'directory' && !playMode?.online
            ? ONLINE_UNAVAILABLE_MESSAGE
            : activeGlobalBackend
              ? activeBackendHealth.state === 'checking'
                ? 'Ready — checking online status before launch.'
                : activeBackendOffline
                  ? 'Ready — this season is offline right now. Try again later.'
                  : `Ready — ${serverCountLabel(liveServers)}${activePopulationDetail}. Play connects automatically.`
              : liveServers > 0
                ? `Ready — ${serverCountLabel(liveServers)}${activePopulationDetail}. Play connects automatically.`
                : lobbyCount > 0
                  ? `Ready — online play is available. Play joins a server automatically.`
                  : livePlayers > 0
                    ? `Ready — ${livePlayers} player${livePlayers === 1 ? '' : 's'} playing online.`
                    : 'Ready — online play is ready.',
    launching: launchStage ?? 'Fortnite is starting. Have fun.',
    running: hostedLobby
      ? hostedLobby.public
        ? `Fortnite is running — your lobby is public at ${hostedLobby.address}:${hostedLobby.port}.`
        : 'Fortnite is running — your lobby is WiFi-only. Forward UDP 7777 or use a tunnel in Settings for internet play.'
      : 'Fortnite is running. Have fun.',
    error: verificationRequired
      ? 'Account verification is required before online play can start.'
      : launchErrorLocal
        ? 'No live server was available — try again shortly.'
        : 'Could not start the client. Check the build path and try again.',
  }
  const effectiveStatusText = archived
    ? 'Archive-only build. This season is no longer available online.'
    : onlineUnavailable && !['missing', 'paused', 'downloading', 'launching', 'running'].includes(state)
      ? unavailableMessage
      : statusText[state]

  return (
    <section className="relative isolate flex h-full flex-col overflow-hidden rounded-3xl border border-line bg-panel shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
      <BuildArt season={season} />

      <div className="relative flex min-h-0 flex-1 flex-col p-6 sm:p-8 xl:p-10 2xl:p-12 3xl:p-14">
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="flex min-h-full flex-col">
        {/* top row */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/35 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-mist/90 backdrop-blur">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: season.accent.glow, boxShadow: `0 0 12px ${season.accent.glow}` }}
              />
              Season · {season.short}
            </span>
            {build.version && (
              <span className="inline-flex items-center rounded-full border border-white/10 bg-black/35 px-2.5 py-1.5 font-mono text-[10.5px] font-semibold text-mist/80 backdrop-blur">
                v{build.version}
              </span>
            )}
            <span
              title={heroStatusTitle}
              aria-label={`Server status: ${onlineStatus}`}
              className={cx(
                'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] backdrop-blur',
                statusTone === 'down'
                  ? 'border-rose-400/55 bg-rose-500/[0.18] text-rose-200 shadow-[0_0_26px_rgba(244,63,94,0.22)]'
                  : statusTone === 'checking'
                    ? 'border-amber-400/40 bg-amber-400/[0.1] text-amber-200'
                    : statusTone === 'muted'
                      ? 'border-white/15 bg-white/[0.04] text-mist/70'
                      : 'border-emerald-300/50 bg-emerald-400/[0.15] text-emerald-200 shadow-[0_0_26px_rgba(16,185,129,0.2)]',
              )}
            >
              <span
                className={cx(
                  'h-2 w-2 rounded-full',
                  statusTone === 'down'
                    ? 'bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.95)]'
                    : statusTone === 'checking'
                      ? 'bg-amber-300'
                      : statusTone === 'muted'
                        ? 'bg-slate-400'
                        : 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.95)]',
                  statusTone === 'up' && livePlayers > 0 && 'animate-pulse',
                )}
              />
              {onlineStatus}
            </span>
            {heroCommunity && (
              <span
                title={`Community ${heroCommunity} — live community presence, not in-game players.`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-arc/25 bg-arc/[0.08] px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-arc/90 backdrop-blur"
              >
                <Globe2 className="h-3 w-3" />
                Community · {heroCommunity}
              </span>
            )}
            {discordGate && onlineIsPlayable(playMode) && onlineStatus !== 'ONLINE · DISCORD' && (
              <span
                title={
                  discordGate.statusOnly
                    ? `${discordGate.label}: official community status. Play opens Retrac directly.`
                    : `${discordGate.label}: online play unlocks through the community Discord.`
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#5865F2]/40 bg-[#5865F2]/15 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#c7ccff] backdrop-blur"
              >
                <MessageCircle className="h-3 w-3" />
                ONLINE · DISCORD
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {signedOut ? (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 rounded-2xl border border-emerald-400/35 bg-emerald-400/[0.1] px-3 py-2 text-[12px] font-semibold text-emerald-100 transition-colors duration-200 hover:border-emerald-400/65 hover:bg-emerald-400/15 hover:text-white"
              >
                <LogIn className="h-4 w-4" /> Sign in
              </button>
            ) : (
              <span onClick={(event) => event.stopPropagation()}>
                <AccountChip account={account} onLogout={onLogout} />
              </span>
            )}
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/35 px-3 py-1.5 text-[11px] font-medium text-mist/90 backdrop-blur">
              <span className={cx('h-1.5 w-1.5 rounded-full', pill.dot, busy && 'animate-pulse')} />
              {pill.label}
            </span>
          </div>
        </div>

        {/* headline */}
        <div className="mt-8 sm:mt-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fog">Fortnite</p>
          <h1 className="mt-2 font-display text-[2.6rem] font-bold leading-[1.02] tracking-[-0.03em] text-white sm:text-6xl xl:text-7xl 2xl:text-[5.5rem] 3xl:text-[6.5rem]">
            {season.label}
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-mist/70 2xl:max-w-lg 2xl:text-[15px] 3xl:max-w-xl 3xl:text-[16px]">
            {season.era}
          </p>

          {onlineUnavailable && (
            <div
              role="status"
              className="mt-4 flex max-w-xl items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-400/[0.08] px-3 py-2.5 text-[11.5px] font-medium leading-relaxed text-amber-100 backdrop-blur 2xl:max-w-2xl 2xl:px-4 2xl:py-3 2xl:text-[12.5px]"
            >
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span>{unavailableMessage}</span>
            </div>
          )}

          {versionMismatch && (
            <div
              role="status"
              className="mt-4 flex max-w-xl flex-wrap items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-400/[0.09] px-3 py-2.5 text-[11.5px] font-medium leading-relaxed text-amber-100 backdrop-blur 2xl:max-w-2xl 2xl:px-4 2xl:py-3 2xl:text-[12.5px]"
            >
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="min-w-0 flex-1">
                This folder holds Fortnite {installedVersion || 'an older build'}, but {season.label}{' '}
                now installs {build.version}. Play is blocked until it is reinstalled.
              </span>
              {onReinstallSeason && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    onReinstallSeason()
                  }}
                  title={`Download ${build.version} over the existing folder`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-300/45 bg-amber-300/15 px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-amber-100 transition-colors duration-200 hover:border-amber-200/70 hover:bg-amber-300/25 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  Reinstall Season{downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}
                </button>
              )}
            </div>
          )}

          {!onlineUnavailable && communityHosted && (
            <div
              role="status"
              className="mt-4 flex max-w-xl items-start gap-2 rounded-xl border border-emerald-400/35 bg-emerald-400/[0.08] px-3 py-2.5 text-[11.5px] font-medium leading-relaxed text-emerald-100 backdrop-blur 2xl:max-w-2xl 2xl:px-4 2xl:py-3 2xl:text-[12.5px]"
            >
              <MessageCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span>{communityHostMessage}</span>
            </div>
          )}

          {isInstalled && (
            <div className="mt-4 flex max-w-xl items-center gap-2 rounded-xl border border-emerald-400/20 bg-black/25 px-3 py-2 text-[10.5px] text-fog backdrop-blur 2xl:max-w-2xl 2xl:px-4 2xl:py-2.5 2xl:text-[11.5px]">
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <span className="shrink-0 font-mono font-semibold text-emerald-100">
                {diskSize != null ? formatDownloadSize(diskSize) : 'Detecting size…'}
              </span>
              <span className="text-fog/40">·</span>
              <span className="min-w-0 truncate font-mono text-mist/75" title={build.path}>
                {build.path}
              </span>
            </div>
          )}

          {onSelectServer && (
            <details className="group relative mt-4 max-w-xl 2xl:max-w-2xl">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-[10.5px] text-fog backdrop-blur transition-colors duration-200 hover:border-emerald-400/35 [&::-webkit-details-marker]:hidden">
                <Server className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                <span className="min-w-0 flex-1 truncate font-semibold text-mist">
                  {onlineUnavailable
                    ? 'No online server available yet'
                    : communityHosted && liveServers === 0
                      ? `${communityHostLabel || 'Discord community'} · Discord community`
                      : selectedServerOption
                        ? selectedServerOption.address
                        : 'Auto · best live server'}
                </span>
                <span
                  className={cx(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.06em]',
                    serverBadgeLive
                        ? 'border-emerald-300/45 bg-emerald-400/20 text-emerald-200'
                        : 'border-rose-400/25 bg-rose-500/[0.08] text-rose-200/80',
                  )}
                >
                  <span
                    className={cx(
                      'h-1.5 w-1.5 rounded-full',
                      serverBadgeLive
                        ? 'bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.9)]'
                        : 'bg-rose-400/80',
                    )}
                  />
                  {serverBadge}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fog transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <div className="absolute inset-x-0 bottom-full z-40 mb-2 max-h-72 overflow-y-auto rounded-xl border border-line bg-[#0b131c] p-1.5 shadow-2xl shadow-black/70">
                <button
                  type="button"
                  onClick={(event) => {
                    onSelectServer(null)
                    event.currentTarget.closest('details')?.removeAttribute('open')
                  }}
                  className={cx(
                    'flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                    !selectedServer ? 'bg-emerald-400/[0.09]' : 'hover:bg-white/[0.05]',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11.5px] font-semibold text-mist">
                      Auto · best live server
                    </span>
                    <span className="mt-0.5 block text-[9.5px] text-fog/80">
                      {onlineUnavailable
                        ? unavailableMessage
                        : communityHosted && liveServers === 0
                          ? communityHostMessage
                          : `${serverBadge} · Play connects automatically`}
                    </span>
                  </span>
                </button>
                {communityGates.length > 0 && (
                  <>
                    <p className="px-2.5 pb-1 pt-2 text-[8.5px] font-bold uppercase tracking-[0.16em] text-fog/60">
                      Discord communities · this season
                    </p>
                    {build.onlineProvider?.label && (
                      <p className="px-2.5 pb-1 text-[9px] text-fog/70">
                        Primary route ·{' '}
                        <span className="font-semibold text-mist/85">
                          {build.onlineProvider.label}
                        </span>
                      </p>
                    )}
                    {communityGates.map((gate) => (
                      <button
                        key={gate.providerId}
                        type="button"
                        title={gate.inviteUrl}
                        onClick={async (event) => {
                          const opened = await openDiscordInvite(gate.inviteUrl)
                          if (opened) {
                            event.currentTarget.closest('details')?.removeAttribute('open')
                          }
                        }}
                        className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-semibold text-mist">
                            {gate.label.replace(/ Discord$/i, '')}
                          </span>
                          <span className="mt-0.5 block text-[9.5px] leading-snug text-fog/80">
                            Discord community · open its pinned server invite.
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#5865F2]/45 bg-[#5865F2]/15 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.06em] text-[#c7ccff]">
                          <MessageCircle className="h-2.5 w-2.5" />
                          Open Discord
                        </span>
                      </button>
                    ))}
                  </>
                )}
                {serverOptions.length > 0 && (
                  <>
                    <p className="px-2.5 pb-1 pt-2 text-[8.5px] font-bold uppercase tracking-[0.16em] text-fog/60">
                      Live servers · this season
                    </p>
                    {serverOptions.map((server, index) => (
                      <button
                        key={`${server.address}-${server.id}`}
                        type="button"
                        onClick={(event) => {
                          onSelectServer(server.address)
                          event.currentTarget.closest('details')?.removeAttribute('open')
                        }}
                        className={cx(
                          'flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                          selectedServer === server.address
                            ? 'bg-emerald-400/[0.09]'
                            : 'hover:bg-white/[0.05]',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-semibold text-mist">
                            Live server {index + 1}
                          </span>
                          <span className="mt-0.5 block truncate text-[9.5px] text-fog/80">
                            {server.address}
                            {server.playersKnown === false
                              ? ''
                              : ` · ${lobbyPlayers(server)} player${lobbyPlayers(server) === 1 ? '' : 's'}`}
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-300/35 bg-emerald-400/15 px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-[0.06em] text-emerald-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          ONLINE · 1 SERVER
                        </span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            </details>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {hostedLobby ? (
              <span
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold',
                  hostedLobby.public
                    ? 'border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-100'
                    : 'border-amber-400/30 bg-amber-400/[0.08] text-amber-100',
                )}
                title={hostedLobby.public ? 'Reachable from the internet' : 'Only reachable by players on this WiFi'}
              >
                <span
                  className={cx(
                    'h-1.5 w-1.5 rounded-full',
                    hostedLobby.public ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]' : 'bg-amber-400',
                  )}
                />
                {hostedLobby.public ? 'Your lobby is public' : 'Your lobby is WiFi-only'} ·{' '}
                {hostedLobby.address}:{hostedLobby.port}
              </span>
            ) : liveServers > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.08] px-2.5 py-1 text-[10.5px] font-semibold text-emerald-100">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                {liveServers} live {liveServers === 1 ? 'server' : 'servers'} online
                {livePlayers > 0 ? ` · ${livePlayers} player${livePlayers === 1 ? '' : 's'}` : ''}
              </span>
            ) : null}
          </div>
        </div>

        {/* bottom: progress, status, action dock */}
        <div className="relative mt-auto pt-6">
          {download && (
            <div className="mb-3">
              <div className="h-2.5 w-full overflow-hidden rounded-full border border-white/[0.06] bg-black/50">
                <div
                  className={cx(
                    'h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-300 shadow-[0_0_18px_rgba(52,211,153,0.65)] transition-[width] duration-300 ease-out',
                    download.phase === 'downloading' && download.percent == null && 'animate-pulse opacity-60',
                  )}
                  style={{ width: download.percent != null ? `${download.percent}%` : '100%' }}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px]">
                <span className="text-fog">
                  {download.phase === 'paused'
                    ? 'Interrupted — your partial download is kept'
                    : download.phase === 'launcher'
                      ? 'Opening the season launcher to download its build…'
                      : download.phase === 'runtime'
                      ? 'Preparing the signed provider runtime…'
                      : download.phase === 'extracting'
                        ? 'Unpacking archive…'
                        : download.phase === 'verifying'
                          ? 'Verifying checksum…'
                          : 'Downloading build…'}
                </span>
                <span className="font-mono font-semibold text-emerald-300">
                  {download.percent != null ? `${download.percent}%` : '…'}
                </span>
              </div>
              {liveTransfer && (
                <div className="mt-2 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.07] text-[10px]">
                  <div className="min-w-0 bg-[#0a1119]/95 px-2.5 py-2">
                    <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-fog/60">
                      Downloaded
                    </p>
                    <p className="mt-0.5 whitespace-nowrap font-mono text-[10.5px] font-semibold text-mist">
                      {transferLabel ?? 'Starting…'}
                    </p>
                  </div>
                  <div className="min-w-0 bg-[#0a1119]/95 px-2.5 py-2">
                    <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-fog/60">
                      Speed
                    </p>
                    <p className="mt-0.5 whitespace-nowrap font-mono text-[10.5px] font-semibold text-emerald-300">
                      {speedLabel ?? 'Measuring…'}
                    </p>
                  </div>
                  <div className="min-w-0 bg-[#0a1119]/95 px-2.5 py-2">
                    <p className="text-[8px] font-semibold uppercase tracking-[0.12em] text-fog/60">
                      Time left
                    </p>
                    <p className="mt-0.5 whitespace-nowrap font-mono text-[10.5px] font-semibold text-emerald-200">
                      {etaLabel ?? 'Calculating…'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {verify && (
            <div
              className={cx(
                'mb-3 rounded-2xl border px-3.5 py-3 text-[11.5px] leading-relaxed backdrop-blur',
                verify.phase === 'running'
                  ? 'border-arc/30 bg-arc/[0.08] text-mist'
                  : verify.error || (verifyReport && !verifyReport.verified)
                    ? 'border-rose-400/30 bg-rose-500/[0.08] text-rose-100'
                    : 'border-emerald-400/30 bg-emerald-400/[0.07] text-emerald-100',
              )}
              role="status"
              aria-live="polite"
            >
              <div className="flex items-start gap-2">
                {verify.phase === 'running' ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-arc" />
                ) : verify.error || (verifyReport && !verifyReport.verified) ? (
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                ) : (
                  <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {verify.phase === 'running'
                      ? verify.label || 'Checking game files…'
                      : verify.error
                        ? verify.label || 'Verify could not finish'
                        : verifyReport?.verified
                          ? verify.label || 'All files verified — no corruption found'
                          : `${verifyReport?.issueCount ?? 0} problem${verifyReport?.issueCount === 1 ? '' : 's'} found`}
                  </p>
                  {verify.phase === 'running' ? (
                    <>
                      <p className="mt-0.5 text-[10.5px] text-fog">
                        {verify.step === 'game'
                          ? 'Checking required executables, PAK/UCAS/UTOC content and manifests.'
                          : verify.step === 'repair'
                            ? 'Downloading only missing or corrupted chunks from the live provider manifest.'
                            : verify.step === 'routing'
                              ? 'Verifying the redirect DLL, SSL bypass, exchange patch and VaultedInjector.'
                              : 'Rotating the encrypted account token before online play.'}
                      </p>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/40">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-arc to-emerald-400 transition-all duration-300"
                          style={{ width: `${Math.max(4, Math.min(100, verify.progress ?? 8))}%` }}
                        />
                      </div>
                    </>
                  ) : verify.error ? (
                    <p className="mt-0.5 text-[10.5px] text-rose-200/80">{verify.error}</p>
                  ) : verifyReport ? (
                    <>
                      <p className="mt-0.5 font-mono text-[10px] text-fog">
                        {verifyReport.files.toLocaleString()} files · {formatDownloadSize(verifyReport.bytes)} ·{' '}
                        {verifyReport.paks.toLocaleString()} PAK files ·{' '}
                        {(verifyReport.elapsedMs / 1000).toFixed(1)}s
                      </p>
                      {verifyIssues.length > 0 && (
                        <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto pr-1">
                          {verifyIssues.map(([label, paths]) => (
                            <div key={String(label)}>
                              <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-rose-300">
                                {String(label)} · {(paths as string[]).length}
                              </p>
                              {(paths as string[]).slice(0, 6).map((path) => (
                                <p key={path} className="truncate font-mono text-[9.5px] text-rose-100/75" title={path}>
                                  {path}
                                </p>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          )}

          {launchError && (
            <div
              className={cx(
                'mb-3 rounded-2xl border px-3.5 py-3 text-[11.5px] leading-relaxed backdrop-blur',
                verificationRequired || buildUpdateRequired
                  ? 'border-amber-400/35 bg-amber-400/[0.08] text-amber-100'
                  : launchErrorLocal
                    ? 'border-amber-400/30 bg-amber-400/[0.07] text-amber-100'
                    : 'border-rose-400/30 bg-rose-500/[0.08] text-rose-100',
              )}
              role={verificationRequired || buildUpdateRequired || launchErrorLocal ? 'status' : 'alert'}
            >
              <div className="flex items-start gap-2">
                <TriangleAlert
                  className={cx(
                    'mt-0.5 h-4 w-4 shrink-0',
                    verificationRequired || buildUpdateRequired || launchErrorLocal
                      ? 'text-amber-300'
                      : 'text-rose-300',
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {verificationRequired
                      ? 'Account verification needed'
                      : buildUpdateRequired
                        ? 'Build files need updating'
                        : launchErrorLocal
                          ? 'Local match unavailable'
                          : 'Why the last launch stopped'}
                  </p>
                  <p
                    className={cx(
                      'mt-1 break-words',
                      verificationRequired || buildUpdateRequired
                        ? 'text-[11px] leading-relaxed text-amber-100/90'
                        : launchErrorLocal
                          ? 'text-[11px] text-amber-100/85'
                          : 'max-h-40 overflow-y-auto whitespace-pre-wrap font-mono text-[9.5px] leading-relaxed text-rose-100/80',
                    )}
                  >
                    {launchError}
                  </p>
                  {buildUpdateRequired && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateLiveBuild?.()}
                        title="Download or repair the exact live build files, then launch"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/40 bg-amber-300/15 px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-amber-100 transition-colors duration-200 hover:border-amber-200/70 hover:bg-amber-300/25 hover:text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Update Live Build{liveBuildVersion ? ` (${liveBuildVersion})` : ''}
                      </button>
                    </div>
                  )}
                  {verificationRequired && onRetryLaunch && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onRetryLaunch}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.05em] text-mist transition-colors duration-200 hover:border-white/30 hover:bg-white/[0.12] hover:text-white"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Retry launch
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 text-[12.5px]">
            {state === 'error' ? (
              <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
            ) : busy ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
            ) : state === 'paused' ? (
              <Download className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            ) : state === 'running' ? (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
            ) : state === 'missing' ? (
              <Download className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            ) : (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
            )}
            <p className={cx('transition-colors duration-300', pill.text)}>{effectiveStatusText}</p>
          </div>
        </div>
      </div>
        </div>

      {/* actions stay outside the scroll area so a long error log cannot hide them */}
      <div className="relative shrink-0 pt-4">
        <div className="rounded-2xl border border-white/10 bg-ink/90 p-2 shadow-[0_36px_70px_-22px_rgba(0,0,0,0.95),0_10px_26px_-12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
                {setupBanner && (
                  <div
                    role="status"
                    className="mb-2 flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-400/[0.08] px-3 py-2.5 text-[11px] font-medium leading-relaxed text-amber-100"
                  >
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span>{setupBanner}</span>
                  </div>
                )}
                {launcherAccountLabel && (
                  <p className="mb-2 flex items-center gap-1.5 rounded-xl border border-emerald-300/20 bg-emerald-400/[0.06] px-3 py-1.5 text-[10.5px] font-semibold text-emerald-200">
                    <ShieldCheck className="h-3 w-3 shrink-0" />
                    Signed in to {launcherAccountLabel}
                  </p>
                )}
                <div className="relative flex flex-wrap items-center gap-2">
                  {setupSequence ? (
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {launcherSetup && !launcherSetup.installed && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              if (!launcherBusy && !launcherChecking) launcherSetup.onInstall()
                            }}
                            disabled={launcherBusy || launcherChecking}
                            title={
                              launcherChecking
                                ? 'Checking this PC for the season launcher…'
                                : `Install ${launcherSetup.label} before installing or playing this season`
                            }
                            className={cx(
                              'inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[12.5px] font-semibold text-white shadow-[0_14px_34px_-16px_rgba(124,140,255,0.65)] transition-all duration-200',
                              launcherBusy || launcherChecking
                                ? 'cursor-progress opacity-85'
                                : 'hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]',
                            )}
                            style={{ background: 'linear-gradient(120deg, #7c8cff, #4752c4)' }}
                          >
                            {launcherBusy || launcherChecking ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            <span>
                              {launcherChecking
                                ? 'Checking launcher…'
                                : launcherBusy
                                  ? `Installing ${launcherSetup.label}…`
                                  : `Install ${launcherSetup.label}`}
                            </span>
                          </button>
                        )}

                        {launcherSetup && !launcherSetup.installed && launcherSetup.discordUrl && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              void openDiscordInvite(launcherSetup.discordUrl || '')
                            }}
                            title={`Open ${launcherSetup.label} Discord to download the launcher`}
                            className="inline-flex items-center gap-2 rounded-xl border border-[#5865F2]/40 bg-[#5865F2]/15 px-3.5 py-3 text-[11.5px] font-semibold text-[#c7ccff] transition-colors duration-200 hover:border-[#5865F2]/70 hover:bg-[#5865F2]/25 hover:text-white"
                          >
                            <MessageCircle className="h-4 w-4" />
                            Get launcher in Discord
                          </button>
                        )}

                        {runtimeRequired && !runtimeReady && launcherReady && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              if (!runtimeBusy) onInstallRuntime?.()
                            }}
                            disabled={runtimeBusy || !onInstallRuntime}
                            title={
                              runtimeBusy
                                ? `Installing ${runtimeLabel}…`
                                : `Download and run the official ${runtimeLabel} installer`
                            }
                            className={cx(
                              'inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[12.5px] font-semibold text-white shadow-[0_14px_34px_-16px_rgba(124,140,255,0.65)] transition-all duration-200',
                              runtimeBusy
                                ? 'cursor-progress opacity-85'
                                : 'hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]',
                            )}
                            style={{ background: 'linear-gradient(120deg, #7c8cff, #4752c4)' }}
                          >
                            {runtimeBusy ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            <span>
                              {runtimeBusy
                                ? `${
                                    runtime?.phase === 'installing'
                                      ? 'Installing'
                                      : runtime?.phase === 'dlls'
                                        ? 'Staging DLLs for'
                                        : 'Downloading'
                                  } ${runtimeLabel}${
                                    runtime?.percent != null ? ` · ${runtime.percent}%` : '…'
                                  }`
                                : runtime?.phase === 'error'
                                  ? `Retry ${runtimeLabel}`
                                  : `Install ${runtimeLabel}`}
                            </span>
                          </button>
                        )}

                        {requiresSignIn && !addExistingBuild && !discordDownload && launcherReady && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              onSignIn?.()
                            }}
                            title={`Sign in to unlock ${seasonInstallLabel} for ${season.label}`}
                            className="inline-flex items-center gap-2 rounded-xl border border-emerald-300/35 bg-emerald-400/[0.1] px-4 py-3 text-[12.5px] font-semibold text-emerald-100 transition-colors duration-200 hover:border-emerald-300/65 hover:bg-emerald-400/15 hover:text-white"
                          >
                            <LogIn className="h-4 w-4" />
                            Sign in to Download
                          </button>
                        )}

                        {launcherSignInRequired &&
                          launcherReady &&
                          !requiresSignIn &&
                          !addExistingBuild &&
                          !discordDownload && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              if (launcherAuthChecking || launcherSigningIn) return
                              onLauncherSignIn?.()
                            }}
                            disabled={launcherAuthChecking || launcherSigningIn}
                            title={
                              launcherAuthChecking
                                ? `Checking ${launcherSignInLabel} account…`
                                : launcherSigningIn
                                  ? `Signing in to ${launcherSignInLabel}…`
                                  : `Sign in to ${launcherSignInLabel} to unlock ${seasonInstallLabel}`
                            }
                            className={cx(
                              'inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[12.5px] font-semibold text-white shadow-[0_14px_34px_-16px_rgba(16,185,129,0.8)] transition-all duration-200',
                              launcherAuthChecking || launcherSigningIn
                                ? 'cursor-wait bg-emerald-500/70 opacity-85'
                                : 'bg-gradient-to-r from-emerald-400 to-emerald-600 text-void hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]',
                            )}
                          >
                            {launcherAuthChecking || launcherSigningIn ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <LogIn className="h-4 w-4" />
                            )}
                            <span>
                              {launcherAuthChecking
                                ? 'Checking launcher sign-in…'
                                : launcherSigningIn
                                  ? 'Signing in…'
                                  : 'Sign in'}
                            </span>
                          </button>
                        )}

                        {addExistingBuild && state === 'missing' && launcherReady ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              onAddBuild()
                            }}
                            title={`Add an existing ${season.label} build folder`}
                            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-emerald-600 px-4 py-3 text-[12.5px] font-semibold text-void shadow-[0_14px_34px_-14px_rgba(16,185,129,0.8)] transition-all duration-200 hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]"
                          >
                            <FolderPlus className="h-4 w-4" />
                            <span>Add existing build</span>
                          </button>
                        ) : discordSetupLocked && launcherReady ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              onPrimary()
                            }}
                            title={`Verify ${discordProjectLabel} Discord to unlock Install Season`}
                            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#5865F2] to-[#4752c4] px-4 py-3 text-[12.5px] font-semibold text-white shadow-[0_14px_34px_-16px_rgba(88,101,242,0.75)] transition-all duration-200 hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]"
                          >
                            <MessageCircle className="h-4 w-4" />
                            <span>Verify {discordProjectLabel} Discord</span>
                          </button>
                        ) : runtimeRequired && !runtimeReady ? null : !launcherReady ? null : launcherSignInRequired ? null : (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation()
                              if (!downloadUnlocked) return
                              // The season download starts only from this button.
                              if (onInstallSeason) onInstallSeason()
                              else onPrimary()
                            }}
                            disabled={!downloadUnlocked}
                            aria-disabled={!downloadUnlocked}
                            title={
                              discordDownload
                                ? 'Open the community Discord and download this season build there.'
                                : discordSetupLocked
                                ? `Join and verify ${discordGate?.label || 'the community Discord'} first.`
                                : downloadMode !== 'launcher' &&
                                    downloadMode !== 'archive' &&
                                    !onlineIsPlayable(playMode)
                                ? 'Download unlocks when this season has a real online launcher or live server.'
                                : !hasDownloadSource
                                ? 'No download source is available for this season.'
                                : !runtimeReady
                                  ? `Install ${runtimeLabel} first.`
                                  : requiresSignIn
                                    ? 'Sign in to unlock the season download.'
                                    : busy
                                      ? 'A download is already running.'
                                      : `Install ${season.label}`
                            }
                            className={cx(
                              'inline-flex items-center gap-2 rounded-xl px-4 py-3 text-[12.5px] font-semibold transition-all duration-200',
                              downloadUnlocked
                                ? 'bg-gradient-to-r from-emerald-400 to-emerald-600 text-void shadow-[0_14px_34px_-14px_rgba(16,185,129,0.8)] hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]'
                                : 'cursor-not-allowed border border-white/10 bg-white/[0.04] text-fog/55',
                            )}
                          >
                            {discordDownload ? (
                              <MessageCircle className="h-4 w-4" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                            <span>
                              {discordDownload
                                ? 'Get build in Discord'
                                : launcherRequired || runtimeRequired
                                  ? 'Install Season'
                                  : 'Download Season'}
                              {!discordDownload && downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}
                            </span>
                          </button>
                        )}
                      </div>

                      {(launcherRequired || runtimeRequired || discordSetupLocked) && (
                        <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.1em]">
                          {launcherRequired ? (
                            <>
                              <span className={launcherReady ? 'text-emerald-300' : 'text-fog'}>
                                1 · Launcher
                              </span>
                              <span className="text-fog/40">→</span>
                              <span
                                className={
                                  launcherReady && isInstalled ? 'text-emerald-300' : 'text-fog'
                                }
                              >
                                2 · Season
                              </span>
                              <span className="text-fog/40">→</span>
                              <span
                                className={
                                  launcherReady && isInstalled
                                    ? 'text-emerald-300'
                                    : 'text-fog'
                                }
                              >
                                3 · Play
                              </span>
                            </>
                          ) : (
                            <>
                              <span className={stepOneComplete ? 'text-emerald-300' : 'text-fog'}>
                                1 · {runtimeRequired ? 'Runtime' : 'Discord'}
                              </span>
                              <span className="text-fog/40">→</span>
                              <span
                                className={
                                  !requiresSignIn && !launcherSignInRequired
                                    ? 'text-emerald-300'
                                    : 'text-fog'
                                }
                              >
                                2 · Sign in
                              </span>
                              <span className="text-fog/40">→</span>
                              <span className={downloadUnlocked ? 'text-emerald-300' : 'text-fog'}>
                                3 · Download
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      {runtimeRequired &&
                        !runtimeReady &&
                        (runtime?.phase === 'downloading' ||
                          runtime?.phase === 'dlls' ||
                          runtime?.phase === 'installing') && (
                          <div className="w-full max-w-md">
                            <div className="flex items-center justify-between text-[10px] text-fog">
                              <span>
                                {runtime.phase === 'installing'
                                  ? 'Running the official installer…'
                                  : runtime.phase === 'dlls'
                                    ? 'Staging required DLLs (Tellurium, Cobalt, Memory)…'
                                    : 'Downloading the official installer…'}
                              </span>
                              <span className="font-mono">
                                {runtime.percent != null ? `${runtime.percent}%` : 'starting…'}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/40">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-arc to-emerald-400 transition-all duration-300"
                                style={{ width: `${Math.max(2, Math.min(100, runtime.percent ?? 4))}%` }}
                              />
                            </div>
                          </div>
                        )}

                      {runtime?.error && (
                        <p className="max-w-xl text-[10.5px] leading-relaxed text-rose-200" role="alert">
                          {runtime.error}
                        </p>
                      )}
                      {launcherSetup?.error && !runtime?.error && (
                        <p className="max-w-xl text-[10.5px] leading-relaxed text-rose-200" role="alert">
                          {launcherSetup.error}
                        </p>
                      )}
                    </div>
                  ) : (
                  <div
                    className={cx(
                      'inline-flex overflow-hidden rounded-xl transition-all duration-300',
                      requiresSignIn && !accountConnectRequired
                        ? 'opacity-90'
                        : primaryBusy
                          ? 'opacity-85'
                          : 'hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 active:scale-[0.99]',
                    )}
                    style={{
                      background: primary.background,
                      boxShadow:
                        primaryBusy || (requiresSignIn && !accountConnectRequired)
                          ? undefined
                          : `0 14px 34px -16px ${primary.glow}`,
                    }}
                  >
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        if (accountConnectRequired) {
                          onConnectAccount?.()
                          return
                        }
                        if (requiresSignIn && !addExistingBuild && !discordDownload) {
                          onSignIn?.()
                          return
                        }
                        if (primaryDisabled) return
                        if (addExistingBuild) {
                          onAddBuild()
                          return
                        }
                        if (discordDownload && onInstallSeason) {
                          onInstallSeason()
                          return
                        }
                        // A folder holding another build cannot launch: the
                        // primary action repairs it instead of playing.
                        if (versionMismatch && onReinstallSeason) {
                          onReinstallSeason()
                          return
                        }
                        // An install or a paused transfer is a download intent:
                        // only the explicit handler may start or resume it.
                        if ((state === 'missing' || state === 'paused') && onInstallSeason) {
                          onInstallSeason()
                          return
                        }
                        onPrimary()
                      }}
                      disabled={primaryDisabled}
                      aria-disabled={
                        (requiresSignIn && !addExistingBuild && !discordDownload) ||
                        accountConnectRequired ||
                        primaryDisabled
                      }
                      title={
                        versionMismatch
                          ? `This folder holds Fortnite ${installedVersion || 'another build'}; reinstall ${build.version} to play online`
                          : onlineUnavailableForPlay
                            ? unavailableMessage
                          : accountConnectRequired
                            ? 'Connect an online account to play this season'
                            : requiresSignIn
                              ? `Sign in to ${signInTarget.toLowerCase()} ${season.label}`
                              : undefined
                      }
                      className={cx(
                        'group relative inline-flex items-center gap-2.5 overflow-hidden px-5 py-3 text-[13.5px] font-semibold text-white 2xl:px-6 2xl:py-3.5 2xl:text-[14.5px] 3xl:px-8 3xl:py-4 3xl:text-[15.5px]',
                        requiresSignIn || accountConnectRequired
                          ? 'cursor-pointer'
                          : primaryBusy
                            ? 'cursor-progress'
                            : '',
                      )}
                    >
                      {!requiresSignIn && !accountConnectRequired && (
                        <span className="absolute inset-0 -translate-x-[120%] bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-[120%]" />
                      )}
                      <PrimaryIcon className={cx('h-4 w-4', primaryBusy && 'animate-spin')} />
                      <span className="relative">
                        {versionMismatch
                          ? `Reinstall Season${downloadSizeLabel ? ` · ${downloadSizeLabel}` : ''}`
                          : primary.label}
                      </span>
                    </button>

                  </div>
                  )}

                  {showLocateExisting && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onLocateFolder?.()
                      }}
                      aria-label={`Locate an existing install for ${season.label}`}
                      title="Locate a build folder already on this PC"
                      className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-fog transition-colors duration-200 hover:border-arc/40 hover:bg-white/[0.08] hover:text-white"
                    >
                      <FolderSearch className="h-4 w-4" />
                    </button>
                  )}

                  {showOpenFolder && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenFolder?.()
                      }}
                      aria-label={`Open ${season.label} install folder`}
                      title="Open install folder in Windows Explorer"
                      className="inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] p-3 text-fog transition-colors duration-200 hover:border-emerald-400/40 hover:bg-emerald-400/10 hover:text-emerald-200"
                    >
                      <FolderOpen className="h-4 w-4" />
                    </button>
                  )}

                  {state === 'downloading' && download?.phase === 'downloading' && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onPauseDownload()
                      }}
                      aria-label={`Pause ${season.label} download`}
                      title="Pause and keep the downloaded part"
                      className="inline-flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-3 text-[12.5px] font-semibold 2xl:px-4 2xl:py-3.5 2xl:text-[13.5px] 3xl:px-5 3xl:py-4 3xl:text-[14.5px] text-amber-200 transition-all duration-200 hover:border-amber-400/70 hover:bg-amber-400/20 hover:text-white active:scale-[0.99]"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Pause
                    </button>
                  )}

                  {state === 'downloading' && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onCancelDownload()
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 px-3.5 py-3 text-[12.5px] font-semibold 2xl:px-4 2xl:py-3.5 2xl:text-[13.5px] 3xl:px-5 3xl:py-4 3xl:text-[14.5px] text-white shadow-[0_12px_28px_-14px_rgba(244,63,94,0.85)] transition-all duration-200 hover:from-rose-500 hover:to-red-500 hover:brightness-110 active:scale-[0.99]"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      {download?.phase === 'extracting' ? 'Cancel unpacking' : 'Cancel'}
                    </button>
                  )}

                  {showVerify && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onVerify?.()
                      }}
                      disabled={verify?.phase === 'running'}
                      aria-label={`Verify and repair ${season.label} files`}
                      title={`Scan ${season.label}, then automatically repair files, online routing, DLLs and the account session`}
                      className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] px-3.5 py-3 text-[12.5px] font-semibold 2xl:px-4 2xl:py-3.5 2xl:text-[13.5px] 3xl:px-5 3xl:py-4 3xl:text-[14.5px] text-emerald-200 transition-all duration-200 hover:border-emerald-400/60 hover:bg-emerald-400/15 hover:text-white disabled:cursor-wait disabled:opacity-60"
                    >
                      {verify?.phase === 'running' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      {verify?.phase === 'running' ? 'Repairing…' : 'Verify & Repair'}
                    </button>
                  )}

                  {showRemove && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onDelete?.()
                      }}
                      disabled={deleting}
                      aria-label={`${managed ? 'Uninstall' : 'Remove'} ${season.label}`}
                      title={
                        managed
                          ? 'Uninstall this build and remove it from this PC'
                          : 'Remove from VAULTED — your folder stays on disk'
                      }
                      className="inline-flex items-center justify-center rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-rose-200 transition-all duration-200 hover:border-rose-400/70 hover:bg-rose-500/20 hover:text-white disabled:cursor-wait disabled:opacity-60"
                    >
                      {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      onChangeBuild()
                    }}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-[12.5px] font-medium text-mist transition-colors duration-200 hover:border-arc/40 hover:bg-white/[0.08] hover:text-white"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" /> Change build
                  </button>

                  <span className="ml-auto hidden items-center gap-1 pr-2 text-[10.5px] text-fog/70 sm:flex">
                    <Sparkles className="h-3 w-3 text-amber-300/70" />
                    {account.outfit}
                  </span>
                </div>
              </div>
            </div>
        </div>
    </section>
  )
}
