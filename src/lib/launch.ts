import { artKeyFor } from './art'
import { beginDiscordJoin, completeDiscordJoin } from './discordJoin'
import type {
  AutoFixProgress,
  AutoFixRepairResult,
  AutoFixScanResult,
  Build,
  BuildExitInfo,
  BuildVerifyReport,
  GlobalBackend,
  ProviderBuild,
  OnlineProviderConfig,
  ProviderAuthStatus,
  ProviderLiveStatus,
  ShopEquipped,
  ShopItemType,
} from '../types'
import type { CommunityServer, CommunityServerQuery, CommunityServerResult } from './network'

export interface ProviderLauncherStatus {
  providerId: string
  pid: number
  startedAt: string
}

export interface ProviderLauncherRemoval {
  removed: boolean
  removedCount: number
  removedByProvider: Record<string, number>
  failedCount: number
  failures: Array<{ providerId: string; reason: string }>
  cleanProviderIds: string[]
}

/**
 * A season folder found in a companion launcher's own library. The provider is
 * the launcher that supplied the folder, so Play can reopen that launcher
 * instead of the season's primary project.
 */
export interface LauncherLibraryBuild {
  providerId: string
  folder: string
  executable?: string
  version?: string
  source?: string
}

export interface ProviderLauncherExit {
  providerId: string
  pid: number
  reason: string
}

export interface InventoryItem {
  id: string
  type: ShopItemType
}

export interface InventoryPayload {
  items: InventoryItem[]
  equipped?: ShopEquipped
}

export interface InventorySyncResult {
  synced: boolean
  added?: number
  owned?: number
  accountId?: string
  reason?: string
  error?: string
}

export interface LaunchPayload {
  id?: string
  path: string
  executable: string
  version: string
  /** private-server account name shown in Fortnite */
  username?: string
  /** the account's owned shop items, written into the in-game athena profile */
  inventory?: InventoryPayload
      /** set to join a friend's lobby instead of starting a host */
  joinHost?: string
  joinPort?: number
  /** only automatic public-lobby joins are allowed to fall back to hosting */
  joinFallback?: boolean
  /** pre-assigned runtime for this build, from the season manifest */
  runtimeProfile?: 'legacy' | 'modern'
  /** request bot fill; main writes it only when the active runtime declares support */
  botFill?: boolean
}

export interface WindowControls {
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  /** bring VAULTED back after a launcher sign-in finishes */
  focus?(): Promise<boolean>
  close(): Promise<void>
}

export interface OnlineProviderLaunchResult {
  installed: boolean
  launched: boolean
  /** main started the downloaded client itself because no launcher could */
  gameStarted?: boolean
  direct?: boolean
  providerId?: string
  name?: string
  pid?: number | null
  hookVerified?: boolean
  external?: boolean
  provider?: string
  error?: string
}

export interface ProviderPrepareResult {
  ok: boolean
  providerId: string
  label?: string
  cached?: boolean
  external?: boolean
  /** DLLs staged and verified by this prepare/download step. */
  dlls?: string[]
  error?: string
}

export interface DownloadProgress {
  id: string
  received: number
  total: number
  /** null when the server sends no content-length */
  percent: number | null
  /** estimated seconds left, or null while the rate is unknown */
  etaSeconds: number | null
  /** live transfer rate in bytes per second */
  bytesPerSecond: number | null
  /** the resolved source URL, including a bucket fallback switch */
  url?: string
  phase: 'downloading' | 'verifying' | 'extracting' | 'runtime' | 'launcher'
}

export interface ProviderRuntimeStatus {
  providerId: string
  required: boolean
  label: string
  installed: boolean
}

/** One installer the player downloaded from a community Discord. */
export interface CommunityLauncherCandidate {
  name: string
  path: string
  size: number
  modifiedAt: string
  kind: string
}

export interface CommunityLauncherScan {
  safe: boolean
  reason?: string
  name?: string
  size?: number
  sha256?: string
  defender?: 'clean' | 'threats' | 'unavailable'
}

export interface CommunityLauncherStatus {
  providerId: string
  installed: boolean
  executableName?: string
  installerName?: string
  sha256?: string
  defender?: string
  installedAt?: string
}

export interface ProviderLauncherDetection {
  providerId: string
  label: string
  installed: boolean
}

export interface ProviderRuntimeProgress {
  providerId: string
  label?: string
  /** `dlls` stages the redirect/runtime DLLs during the launcher download. */
  phase: 'downloading' | 'dlls' | 'installing' | 'done' | 'error'
  percent: number | null
  received: number
  total: number
  etaSeconds: number | null
  bytesPerSecond: number | null
  error?: string
}

export interface InterruptedDownload {
  id: string
  key: string
  url: string
  sha256: string | null
  received: number
  total: number
  percent: number | null
}

export interface DownloadResult {
  filePath: string
  executable: string | null
  folder: string
  reason?: 'mobile' | 'no-executable' | null
  /** archive was checked against every expected provider manifest file */
  manifestVerified?: boolean
  manifestFiles?: number
  manifestBytes?: number
  /** signed desktop runtime prepared alongside the season build */
  runtimeVersion?: string
  runtimeInstalled?: boolean
  runtimeInstaller?: string
  runtimeExecutable?: string
  runtimeError?: string
  /** the online-only season's other launcher started for its own prepare step */
  companion?: CompanionDownloadResult
}

/** Launcher-owned account state, checked before a season download. */
export interface LauncherAuthStatus {
  providerId: string
  label: string
  /** the season hands off to its own launcher app */
  hasLauncher: boolean
  /** true/false when VAULTED can read the launcher's saved session; null otherwise */
  signedIn: boolean | null
  /** false when the launcher has no readable token and the player confirms */
  verifiable: boolean
  /** VAULTED registered this launcher account and remembers it across restarts */
  recorded?: boolean
  /** where the answer came from: the launcher's store, its live window, or VAULTED's record */
  source?: 'disk' | 'page' | 'registry' | ''
}

/** One row in Settings' Connected Launchers scan. */
export interface LauncherScanEntry {
  providerId: string
  aliases: string[]
  name: string
  label: string
  installed: boolean
  signedIn: boolean
  verifiable: boolean
  source: 'disk' | 'page' | 'registry' | ''
}

export interface LauncherScanResult {
  scannedAt: string
  launchers: LauncherScanEntry[]
}

/** Result of opening a season's other launcher after its build was installed. */
export interface CompanionDownloadResult {
  providerId: string
  label: string
  /** the official runtime installer or a Discord-distributed launcher */
  installSource?: 'official' | 'discord'
  started: boolean
  installed: boolean
  /** this handoff installed or imported the launcher itself */
  installedNow?: boolean
  alreadyRunning?: boolean
  /** true only when the launcher's real window was shown on screen */
  visible?: boolean
  /** the companion launcher opened visibly because its own account sign-in gates its download */
  signInRequired?: boolean
  pid?: number | null
  reason?:
    | 'launcher-missing'
    | 'install-failed'
    | 'spawn-failed'
    | 'not-external'
    | string
  error?: string
}

/** Result of a launcher-owned season install. */
export interface LauncherInstallResult {
  providerId: string
  label: string
  folder: string
  executable: string | null
  /** exact build version detected inside the folder the launcher installed */
  buildVersion?: string
  /** launcher whose own library supplied the adopted folder */
  launcherProviderId?: string
  started: boolean
  /** the launcher is open but has not produced a client yet */
  pending?: boolean
  signInRequired?: boolean
  reason?: string
  companion?: CompanionDownloadResult
}

export interface ProviderSyncResult {
  folder: string
  executable: string
  buildId: string
  buildName: string
  buildVersion: string
  files: number
  totalBytes: number
  downloadedBytes: number
  reusedBytes: number
  /** the online-only season's other launcher started for its own prepare step */
  companion?: CompanionDownloadResult
}

/**
 * Exposed by electron/preload.cjs. Every call is optional so the renderer still
 * type-checks (and degrades) outside the desktop shell.
 */
export interface LauncherBridge {
  platform?: string
  launchBuild(payload: LaunchPayload): Promise<{
    pid: number | null
    privateServer?: boolean
    matchmaking?: boolean
    joined?: string | null
    /** The local host failed before a client was launched. */
    localHostUnavailable?: boolean
    reason?: string
  }>
  lanIp?(): Promise<string | null>
  /** where friends should connect: public mapping when available, otherwise LAN */
  publicAddress?(): Promise<{ address: string; port: number; public: boolean; method: string } | null>
  /** live population written by the injected server during a hosted match */
  sessionStatus?(): Promise<{
    players: number
    humans: number
    bots: number
    phase: number
    updated: string
  } | null>
  getPublicAddress?(): Promise<string>
  setPublicAddress?(value: string): Promise<{ ok: boolean; error?: string; value?: string | null }>
  closeBuild?(payload: {
    id: string
    providerId?: string
    launcherPid?: number
  }): Promise<{ closed: boolean }>
  syncInventory?(payload: InventoryPayload & { username: string }): Promise<InventorySyncResult>
  /** persisted account session so reinstalling keeps the player signed in */
  accountSession?: {
    read(): Promise<string | null>
    save(value: string): Promise<boolean>
    clear(): Promise<boolean>
  }
  checkBuilds?(builds: Array<{ id: string; executable: string; path: string }>): Promise<Record<string, boolean>>
  /**
   * The real build inside an installed folder (Engine/Build/Build.version or
   * the shipping executable's FileVersion), so a season re-versioned from 3.0
   * to 3.6 cannot keep launching an old folder.
   */
  detectBuildVersion?(folder: string): Promise<{
    version: string
    changelist: number | null
    source: string
  }>
  /** open a verified community Discord invite through the OS */
  openDiscordInvite?(url: string): Promise<{ opened: boolean; url: string }>
  /**
   * Discord-hosted seasons are downloaded from the community itself. These
   * find a client build already sitting in Downloads and unpack it into the
   * season's existing folder, so the community's own file is what runs.
   */
  findSeasonArchives?(payload: {
    buildPath: string
    version: string
  }): Promise<Array<{ name: string; path: string; size: number; modifiedAt: string }>>
  importSeasonArchive?(payload: {
    buildId: string
    buildPath: string
    version: string
    archivePath: string
  }): Promise<{ ok: boolean; executable: string; root: string; archive: string }>
  launcherInstall?(payload: {
    id: string
    key: string
    providerId: string
    seasonId?: string
    version?: string
    sizeBytes?: number
  }): Promise<LauncherInstallResult>
  downloadBuild?(payload: {
    id: string
    key: string
    url: string
    sha256?: string
    fallbackUrl?: string
    /** allow replacing an installed season folder with a provider repair archive */
    repair?: boolean
    /** folder name to prefer when an old nested build is also present */
    preferredFolder?: string
    /** validate every extracted file against this provider build manifest */
    providerId?: string
    seasonId?: string
    buildId?: string
    validateProvider?: boolean
  }): Promise<DownloadResult>
  /** open the season's other launcher after VAULTED installed its build */
  startCompanionDownload?(
    providerId: string,
    folder: string,
  ): Promise<CompanionDownloadResult | null>
  /** download/repair a season from its provider's live chunk manifest */
  syncProviderBuild?(payload: {
    id: string
    key: string
    providerId: string
    seasonId: string
    buildId?: string
  }): Promise<ProviderSyncResult>
  deleteBuild?(payload: { id: string; path: string }): Promise<{ deleted: boolean; managed: boolean; running?: boolean }>
  /** delete a season folder that a launcher's own library lists */
  deleteLauncherLibraryBuild?(payload: {
    providerId: string
    folder: string
  }): Promise<{ deleted: boolean; reason?: string; keptTarget?: boolean }>
  cleanupBuildStorage?(): Promise<{ folders: string[]; freedBytes: number; removed: string[] }>
  verifyBuild?(payload: { id: string; path: string; executable: string }): Promise<BuildVerifyReport>
  /** Auto-Fix scan/repair for a downloaded season */
  autoFix?: {
    scan(payload: {
      id: string
      path: string
      executable: string
      providerId?: string
      seasonId?: string
      deep?: boolean
    }): Promise<AutoFixScanResult>
    repair(payload: {
      id: string
      path: string
      executable: string
      providerId?: string
      seasonId?: string
      forceLauncher?: boolean
    }): Promise<AutoFixRepairResult>
    onProgress(callback: (progress: AutoFixProgress) => void): () => void
  }
  cancelDownload?(payload: { id: string }): Promise<{ cancelled: boolean }>
  pauseDownload?(payload: { id: string }): Promise<{ paused: boolean }>
  /** partial downloads left behind by a crash, quit, or network stop */
  listInterruptedDownloads?(): Promise<InterruptedDownload[]>
  onDownloadProgress?(callback: (progress: DownloadProgress) => void): () => void
  onBuildExited?(callback: (payload: BuildExitInfo) => void): () => void
  onProviderLauncherExited?(callback: (payload: ProviderLauncherExit) => void): () => void
  /** main observed the season launcher's real game process */
  onCompanionGameStarted?(callback: (payload: { providerId: string; pid: number }) => void): () => void
  /** the launcher opened but Fortnite never started (firewall prompt, closed, …) */
  onCompanionGameTimeout?(callback: (payload: { providerId: string; message: string }) => void): () => void
  onCompanionPlayAttention?(callback: (payload: { providerId: string; message: string }) => void): () => void
  /** main handed this downloaded build to the community launcher's library */
  onCommunityBuildLinked?(callback: (payload: {
    providerId: string
    linked: boolean
    added: boolean
    already: boolean
    supported: boolean
    reason: string
    title: string
  }) => void): () => void
  /** main's in-session heartbeat could not keep the account session alive */
  onProviderSessionExpired?(callback: (payload: {
    providerId: string
    label: string
    message: string
  }) => void): () => void
  onJoinFailed?(callback: (payload: { id?: string; host: string; port: number; reason: string }) => void): () => void
  onLaunchStatus?(callback: (payload: { id?: string; message: string }) => void): () => void
  pickFolder?(): Promise<string | null>
  /** folder picker for the cloud source install directory */
  pickInstallDir?(): Promise<string | null>
  /** persisted cloud source URL, online service and install directory */
  settings?: {
    read(): Promise<{
      cloudSourceUrl?: string
      onlineServiceUrl?: string
      defaultInstallDir?: string
      hostPublicLobby?: boolean
    } | null>
    save(settings: {
      cloudSourceUrl: string
      onlineServiceUrl: string
      defaultInstallDir: string
      hostPublicLobby: boolean
    }): Promise<{
      ok: boolean
      settings?: {
        cloudSourceUrl: string
        onlineServiceUrl: string
        defaultInstallDir: string
        hostPublicLobby: boolean
      }
      error?: string
    }>
  }
  /** `%APPDATA%\VAULTED Launcher\profiles.json` */
  profiles?: {
    read(): Promise<unknown>
    save(profiles: unknown): Promise<{
      ok: boolean
      profiles?: unknown
      path?: string
      error?: string
    }>
  }
  /** native file picker for the global client executable */
  pickExecutable?(): Promise<string | null>
  /** native folder picker for the global builds root */
  pickBuildsRoot?(): Promise<string | null>
  /** pick and verify an existing Fortnite build folder */
  linkBuildFolder?(): Promise<
    { ok: true; folder: string; executable: string } | { ok: false; error: string } | null
  >
  /** verify a typed/pasted build folder without opening a picker */
  resolveBuildFolder?(
    folder: string,
  ): Promise<{ ok: true; folder: string; executable: string } | { ok: false; error: string }>
  /** total bytes on disk for an installed build */
  buildSize?(folder: string): Promise<number | null>
  /** open an installed build in Windows Explorer */
  openBuildFolder?(folder: string): Promise<{ ok: boolean; error?: string }>
  /** CORS-free text fetch through the Electron main process */
  fetchText?(url: string, options?: { method?: 'GET' | 'POST'; body?: string }): Promise<{
    ok: boolean
    status: number
    url: string
    text: string
    error?: string
  }>
  /** configured public community directories, resolved in the main process */
  fetchCommunityServers?(query: CommunityServerQuery): Promise<CommunityServerResult>
  /** live global OGFN backends from resources/providers/provider.json */
  providerCatalog?(): Promise<GlobalBackend[]>
  /** Detect an installed community launcher without downloading anything. */
  providerLauncherDetect?(providerId: string): Promise<ProviderLauncherDetection | null>
  /** Record a launcher detected at its documented install path. */
  providerLauncherAdopt?(
    providerId: string,
  ): Promise<{ providerId: string; installed: boolean } | null>
  /** Whether the season's own launcher already has a saved account session. */
  launcherAuthStatus?(providerId: string): Promise<LauncherAuthStatus | null>
  /** Scan every companion launcher's saved session for Settings. */
  scanLauncherAccounts?(): Promise<LauncherScanResult | null>
  /** Save which launcher this PC is signed into, so a restart still knows. */
  launcherAccountRecord?(
    providerId: string,
    payload?: { label?: string; verifiable?: boolean },
  ): Promise<{ ok: boolean; accounts?: unknown[] } | null>
  /** Verify the public invite for a Discord-gated community. */
  discordGateVerify?(providerId: string): Promise<{
    ok: boolean
    providerId: string
    guildId: string
    guildName?: string
    memberCount?: number
    inviteUrl: string
    verifiedAt: number
  }>
  /** Open a validated Discord invite in the user's Discord/browser. */
  /** health and population sampled from the configured global backends */
  providerLiveStatus?(): Promise<Record<string, ProviderLiveStatus>>
  /** repair the bundled, hash-checked provider files before one-click launch */
  providerPrepare?(providerId: string): Promise<ProviderPrepareResult>
  /** live provider builds for providers with runtime season discovery */
  providerBuilds?(providerId: string): Promise<ProviderBuild[]>
  /** native provider account link for global_live backends */
  providerAuth?: {
    status(): Promise<Record<string, ProviderAuthStatus>>
    login(providerId: string, method?: 'discord' | 'google'): Promise<ProviderAuthStatus>
    /** silent rotating refresh; throws a re-auth marker when rejected */
    refresh?(providerId: string): Promise<ProviderAuthStatus & { refreshed?: boolean }>
    /** explicit account verification; never invoked by Play */
    verifyAccount?(
      providerId: string,
      options?: { seasonId?: string; version?: string },
    ): Promise<{ code: string; expiresIn: number; buildId: string; buildName: string }>
    logout(providerId: string): Promise<ProviderAuthStatus>
    /** main broadcasts a provider-wide status after any account link change */
    onProviderAuthChanged?(callback: (status: ProviderAuthStatus) => void): () => void
  }
  /** validate and measure a public manual game-server address */
  probeServer?(payload: { host: string; port: number }): Promise<{
    reachable: boolean
    pingMs?: number
    host?: string
    port?: number
    method?: 'tcp' | 'icmp'
    error?: string
  }>
  /** configured install root where one-click downloads are unpacked */
  getBuildsRoot?(): Promise<string>
  scanBuilds?(roots?: string[]): Promise<string[]>
  scanLauncherBuilds?(): Promise<LauncherLibraryBuild[]>
  session?: {
    /** synchronous, so the first render already knows the user */
    readSync(): string | null
    save(value: string): Promise<boolean>
    clear(): Promise<boolean>
  }
  /** open a signed third-party launcher that owns its own anticheat/runtime */
  openProviderLauncher?(
    providerId: string,
    options?: {
      /** season card id, so a directly started client is tracked by Stop */
      id?: string
      version?: string
      gameVersion?: string
      name?: string
      folder?: string
      executable?: string
      /** open the launcher for its own account sign-in, not a game launch */
      signInOnly?: boolean
    },
  ): Promise<{
    opened: boolean
    path?: string
    url?: string
    error?: string
    args?: string[]
    version?: string
    pid?: number | null
    tracked?: boolean
    /** the launcher window is visible for a one-time sign-in */
    visible?: boolean
    /** main is starting the launcher's own game and will report the real PID */
    waitingForGame?: boolean
    /** main is selecting this exact build and pressing the launcher's Play */
    autoPlay?: boolean
    /** the launcher is on its account page; its window was revealed */
    signInRequired?: boolean
    /** main started the downloaded client itself; no launcher is involved */
    gameStarted?: boolean
    direct?: boolean
    /** the community step is required because no launcher is installed */
    community?: boolean
    /** invite the in-app community dialog can show; never opened by VAULTED */
    inviteUrl?: string
  }>
  stopProviderLauncher?(providerId: string): Promise<{ stopped: boolean; survivors?: number }>
  deleteProviderLauncher?(payload: {
    providerIds: string[]
  }): Promise<ProviderLauncherRemoval>
  providerLauncherStatus?(): Promise<ProviderLauncherStatus[]>
  providerRuntimeStatus?(providerId: string): Promise<ProviderRuntimeStatus | null>
  installProviderRuntime?(providerId: string): Promise<{
    ok: boolean
    providerId: string
    label: string
    version: string
    installed: boolean
    /** DLLs staged and verified during the launcher download step. */
    dlls?: string[]
  }>
  onRuntimeProgress?(callback: (progress: ProviderRuntimeProgress) => void): () => void
  /** launch a downloaded season through its bundled provider profile */
  launchOnlineProvider?(payload: {
    id: string
    providerId: string
    seasonId: string
    version: string
    buildFolderPath: string
    /** connected VAULTED account, used for companion launches without a provider code */
    username?: string
    joinHost?: string
    joinPort?: number
  }): Promise<OnlineProviderLaunchResult>
  /** Discord-community launchers the player downloads and imports by hand */
  communityLauncher?: {
    candidates(): Promise<CommunityLauncherCandidate[]>
    scan(providerId: string, file: string): Promise<CommunityLauncherScan>
    import(
      providerId: string,
      file: string,
    ): Promise<{
      ok: boolean
      executableName?: string
      defender?: string
      sha256?: string
    }>
    status(providerId: string): Promise<CommunityLauncherStatus | null>
    forget(providerId: string): Promise<{ cleared: boolean }>
    pick(): Promise<string | null>
  }
  /** absolute path for a file dropped onto the window (Electron webUtils) */
  pathForFile?(file: File): string
  window?: WindowControls
}

declare global {
  interface Window {
    arc?: LauncherBridge
  }
}

/** Major.minor of a catalog or on-disk version; "3.6.0-CL-4019403" gives "3.6". */
function versionKeyOf(value: string | null | undefined): string | null {
  const match = String(value || '').match(/(?<!\d)(\d{1,2})\.(\d{1,2})(?:\.(\d{1,2}))?(?!\d)/)
  return match ? `${Number(match[1])}.${Number(match[2])}` : null
}

/**
 * True unless both sides name a real build and those builds differ. An unknown
 * installed version (no Build.version, unreadable executable) never blocks a
 * launch on its own.
 */
export function sameBuildVersion(
  installed: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  const left = versionKeyOf(installed)
  const right = versionKeyOf(expected)
  if (!left || !right) return true
  return left === right
}

/**
 * Open a community's verified Discord invite. Main re-checks the host allowlist;
 * the plain-browser build falls back to a new tab so the button still works.
 */
export async function openDiscordInvite(url: string): Promise<boolean> {
  const invite = String(url || '').trim()
  if (!/^https:\/\/discord\.(?:gg|com)\//i.test(invite)) return false
  if (typeof window === 'undefined') return false
  if (typeof window.arc?.openDiscordInvite === 'function') {
    try {
      const result = await window.arc.openDiscordInvite(invite)
      return result?.opened === true
    } catch {
      return false
    }
  }
  window.open(invite, '_blank', 'noopener,noreferrer')
  return true
}

/**
 * Open a community invite and report the hand-off to every card that offers it.
 * Discord owns the join itself, so this tracks the two states VAULTED can
 * prove: the invite leaving for Discord, and the OS accepting it. A refusal
 * clears the grey joining state instead of pretending the player joined.
 */
export async function openAndTrackDiscordInvite(url: string): Promise<boolean> {
  const invite = String(url || '').trim()
  if (!invite) return false
  beginDiscordJoin(invite)
  let opened = false
  try {
    opened = await openDiscordInvite(invite)
  } catch {
    opened = false
  }
  completeDiscordJoin(invite, opened)
  return opened
}

export function hasNativeBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.arc?.launchBuild === 'function'
}

export function hasWindowControls(): boolean {
  return typeof window !== 'undefined' && typeof window.arc?.window?.minimize === 'function'
}

export function canDownloadBuilds(): boolean {
  return typeof window !== 'undefined' && typeof window.arc?.downloadBuild === 'function'
}

/** Electron prefixes IPC errors with boilerplate; strip it for the UI. */
export function cleanIpcError(error: unknown): Error {
  const raw = error instanceof Error ? error.message : String(error)
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
  return new Error(cleaned || 'Something went wrong.')
}

export async function launchBuild(
  build: Build,
  username?: string,
  inventory?: InventoryPayload,
  join?: { host: string; port: number },
  fallbackToHost = false,
  runtimeProfile?: 'legacy' | 'modern',
  options: { botFill?: boolean } = {},
): Promise<{
  pid: number | null
  privateServer?: boolean
  matchmaking?: boolean
  joined?: string | null
  localHostUnavailable?: boolean
  reason?: string
}> {
  if (!hasNativeBridge()) {
    throw new Error('Launching needs the desktop app — run "npm run app".')
  }

  try {
    return await window.arc!.launchBuild({
      id: build.id,
      path: build.path,
      executable: build.executable,
      version: build.version,
      username,
      inventory,
      joinHost: join?.host,
      joinPort: join?.port,
      joinFallback: join ? fallbackToHost : undefined,
      runtimeProfile,
      botFill: options.botFill === true,
    })
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/**
 * Mirrors the account's owned shop items into the private server profile. This
 * is intentionally best-effort outside the desktop shell; the launch payload
 * performs the same sync again before the client starts.
 */
export async function syncVaultedInventory(
  payload: InventoryPayload & { username?: string },
): Promise<InventorySyncResult> {
  if (!payload.username || typeof window === 'undefined' || !window.arc?.syncInventory) {
    return { synced: false, reason: 'desktop-only' }
  }
  try {
    return await window.arc.syncInventory({
      username: payload.username,
      items: payload.items,
      equipped: payload.equipped,
    })
  } catch (error) {
    return { synced: false, error: cleanIpcError(error).message }
  }
}

export async function closeBuildProcess(
  id: string,
  providerId?: string,
  launcherPid?: number | null,
): Promise<boolean> {
  if (!window.arc?.closeBuild) return false
  try {
    const result = await window.arc.closeBuild({
      id,
      ...(providerId ? { providerId } : {}),
      ...(Number.isInteger(launcherPid) && Number(launcherPid) > 0
        ? { launcherPid: Number(launcherPid) }
        : {}),
    })
    return Boolean(result?.closed)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function checkInstalledBuilds(builds: Build[]): Promise<Record<string, boolean>> {
  if (!window.arc?.checkBuilds) return {}
  try {
    return await window.arc.checkBuilds(
      builds.map((build) => ({ id: build.id, executable: build.executable, path: build.path })),
    )
  } catch {
    return {}
  }
}

/** Launches a downloaded season through its bundled provider profile. */
export async function launchOnlineProvider(
  build: Build,
  provider: OnlineProviderConfig,
  server?: Pick<CommunityServer, 'host' | 'port'> | null,
  username?: string,
): Promise<OnlineProviderLaunchResult> {
  if (!window.arc?.launchOnlineProvider) {
    throw new Error('Online play needs the desktop app.')
  }
  try {
    return await window.arc.launchOnlineProvider({
      id: build.id,
      providerId: provider.id,
      seasonId: artKeyFor(build.season) ?? build.id,
      version: build.version,
      buildFolderPath: build.path,
      ...(username ? { username } : {}),
      ...(server ? { joinHost: server.host, joinPort: server.port } : {}),
    })
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function syncProviderBuild(payload: {
  id: string
  key: string
  providerId: string
  seasonId: string
  buildId?: string
}): Promise<ProviderSyncResult> {
  if (!window.arc?.syncProviderBuild) {
    throw new Error('Provider build updates need the desktop app — run "npm run app".')
  }
  try {
    return await window.arc.syncProviderBuild(payload)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function startDownload(
  id: string,
  key: string,
  url: string,
  sha256?: string,
  fallbackUrl?: string,
  options: {
    repair?: boolean
    preferredFolder?: string
    providerId?: string
    seasonId?: string
    buildId?: string
    validateProvider?: boolean
  } = {},
): Promise<DownloadResult> {
  if (!window.arc?.downloadBuild) {
    throw new Error('Downloads need the desktop app — run "npm run app".')
  }

  try {
    return await window.arc.downloadBuild({
      id,
      key,
      url,
      sha256,
      fallbackUrl,
      ...(options.repair ? { repair: true } : {}),
      ...(options.preferredFolder ? { preferredFolder: options.preferredFolder } : {}),
      ...(options.providerId ? { providerId: options.providerId } : {}),
      ...(options.seasonId ? { seasonId: options.seasonId } : {}),
      ...(options.buildId ? { buildId: options.buildId } : {}),
      ...(options.validateProvider ? { validateProvider: true } : {}),
    })
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/**
 * After a VAULTED install on an online-only season, open that season's other
 * launcher off-screen so its own prepare/download step starts. Main installs
 * a missing launcher first (verified metadata or a scanned Discord download).
 */
export async function startCompanionDownload(
  providerId: string,
  folder: string,
): Promise<CompanionDownloadResult | null> {
  if (!window.arc?.startCompanionDownload) return null
  try {
    return await window.arc.startCompanionDownload(providerId, folder)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/**
 * Hand a season install to its wired launcher and adopt the resulting build.
 * This never asks VAULTED to fetch the season archive.
 */
export async function installSeasonInLauncher(payload: {
  id: string
  key: string
  providerId: string
  seasonId?: string
  version?: string
  sizeBytes?: number
}): Promise<LauncherInstallResult> {
  if (!window.arc?.launcherInstall) {
    throw new Error('Launcher installs need the desktop app — run "npm run app".')
  }
  try {
    return await window.arc.launcherInstall(payload)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function cleanupBuildStorage(): Promise<{
  folders: string[]
  freedBytes: number
  removed: string[]
}> {
  if (!window.arc?.cleanupBuildStorage) return { folders: [], freedBytes: 0, removed: [] }
  try {
    return await window.arc.cleanupBuildStorage()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function deleteBuild(id: string, path: string): Promise<{ deleted: boolean; managed: boolean; running?: boolean }> {
  if (!window.arc?.deleteBuild) return { deleted: false, managed: false }
  try {
    return await window.arc.deleteBuild({ id, path })
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function verifyBuildFiles(id: string, path: string, executable: string): Promise<BuildVerifyReport> {
  if (!window.arc?.verifyBuild) {
    throw new Error('Verify files needs the desktop app — run "npm run app".')
  }
  try {
    return await window.arc.verifyBuild({ id, path, executable })
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function cancelDownload(id: string): Promise<void> {
  try {
    await window.arc?.cancelDownload?.({ id })
  } catch {
    /* aborted anyway */
  }
}

export async function pauseDownload(id: string): Promise<boolean> {
  if (!window.arc?.pauseDownload) return false
  try {
    const result = await window.arc.pauseDownload({ id })
    return Boolean(result?.paused)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export function subscribeDownloadProgress(callback: (progress: DownloadProgress) => void): () => void {
  return window.arc?.onDownloadProgress?.(callback) ?? (() => {})
}

export async function fetchProviderRuntimeStatus(
  providerId: string,
): Promise<ProviderRuntimeStatus | null> {
  if (!window.arc?.providerRuntimeStatus) return null
  try {
    return await window.arc.providerRuntimeStatus(providerId)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function detectProviderLauncher(
  providerId: string,
): Promise<ProviderLauncherDetection | null> {
  if (!window.arc?.providerLauncherDetect) return null
  try {
    return await window.arc.providerLauncherDetect(providerId)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Record a launcher already installed at its documented path, once. */
export async function adoptProviderLauncher(providerId: string): Promise<boolean> {
  if (!window.arc?.providerLauncherAdopt) return false
  try {
    const result = await window.arc.providerLauncherAdopt(providerId)
    return result?.installed === true
  } catch {
    return false
  }
}

/** Ask main whether the season's launcher already has a saved account. */
export async function checkLauncherAuth(providerId: string): Promise<LauncherAuthStatus | null> {
  if (!window.arc?.launcherAuthStatus) return null
  try {
    return await window.arc.launcherAuthStatus(providerId)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Read every companion launcher's session for Settings' Connected Launchers. */
export async function scanLauncherAccounts(): Promise<LauncherScanResult | null> {
  if (!window.arc?.scanLauncherAccounts) return null
  try {
    return await window.arc.scanLauncherAccounts()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Remember a completed launcher sign-in for this PC. */
export async function recordLauncherAccount(
  providerId: string,
  payload: { label?: string; verifiable?: boolean } = {},
): Promise<boolean> {
  if (!window.arc?.launcherAccountRecord) return false
  try {
    const result = await window.arc.launcherAccountRecord(providerId, payload)
    return result?.ok === true
  } catch {
    return false
  }
}

export async function installProviderRuntime(providerId: string) {
  if (!window.arc?.installProviderRuntime) {
    throw new Error('Companion runtime installation needs the desktop app.')
  }
  try {
    return await window.arc.installProviderRuntime(providerId)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export function subscribeProviderRuntimeProgress(
  callback: (progress: ProviderRuntimeProgress) => void,
): () => void {
  return window.arc?.onRuntimeProgress?.(callback) ?? (() => {})
}

export function subscribeBuildExit(callback: (payload: BuildExitInfo) => void): () => void {
  return window.arc?.onBuildExited?.(callback) ?? (() => {})
}

export function subscribeProviderSessionExpired(
  callback: (payload: { providerId: string; label: string; message: string }) => void,
): () => void {
  return window.arc?.onProviderSessionExpired?.(callback) ?? (() => {})
}

export function subscribeProviderLauncherExit(
  callback: (payload: ProviderLauncherExit) => void,
): () => void {
  return window.arc?.onProviderLauncherExited?.(callback) ?? (() => {})
}

export function subscribeCompanionGameStarted(
  callback: (payload: { providerId: string; pid: number }) => void,
): () => void {
  return window.arc?.onCompanionGameStarted?.(callback) ?? (() => {})
}

export function subscribeCompanionGameTimeout(
  callback: (payload: { providerId: string; message: string }) => void,
): () => void {
  return window.arc?.onCompanionGameTimeout?.(callback) ?? (() => {})
}

export function subscribeCompanionPlayAttention(
  callback: (payload: { providerId: string; message: string }) => void,
): () => void {
  return window.arc?.onCompanionPlayAttention?.(callback) ?? (() => {})
}

export function subscribeCommunityBuildLinked(
  callback: (payload: {
    providerId: string
    linked: boolean
    added: boolean
    already: boolean
    supported: boolean
    reason: string
    title: string
  }) => void,
): () => void {
  return window.arc?.onCommunityBuildLinked?.(callback) ?? (() => {})
}

/**
 * Close a launcher and report whether any of its processes survived. A
 * `stopped` value without a zero survivor count means a real close was
 * attempted but the process is still running, so the UI must not claim success.
 */
export async function stopProviderLauncher(
  providerId: string,
): Promise<{ stopped: boolean; survivors: number }> {
  if (!window.arc?.stopProviderLauncher) return { stopped: false, survivors: 0 }
  try {
    const result = await window.arc.stopProviderLauncher(providerId)
    return {
      stopped: result?.stopped === true,
      survivors: Number.isFinite(Number(result?.survivors))
        ? Math.max(0, Math.floor(Number(result?.survivors)))
        : 0,
    }
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Remove the selected launcher files and VAULTED's installer cache in main. */
export async function deleteLauncherLibraryBuild(payload: {
  providerId: string
  folder: string
}): Promise<{ deleted: boolean; reason?: string; keptTarget?: boolean }> {
  if (!window.arc?.deleteLauncherLibraryBuild) {
    throw new Error('Launcher season deletion needs the VAULTED desktop app.')
  }
  try {
    return await window.arc.deleteLauncherLibraryBuild(payload)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function removeProviderLauncher(payload: {
  providerIds: string[]
}): Promise<ProviderLauncherRemoval> {
  if (!window.arc?.deleteProviderLauncher) {
    throw new Error('Launcher deletion needs the VAULTED desktop app.')
  }
  try {
    return await window.arc.deleteProviderLauncher(payload)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export function subscribeJoinFailed(
  callback: (payload: { id?: string; host: string; port: number; reason: string }) => void,
): () => void {
  return window.arc?.onJoinFailed?.(callback) ?? (() => {})
}

export async function scanLauncherLibraryBuilds(): Promise<LauncherLibraryBuild[]> {
  if (!window.arc?.scanLauncherBuilds) return []
  try {
    const entries = await window.arc.scanLauncherBuilds()
    if (!Array.isArray(entries)) return []
    const found = new Map<string, LauncherLibraryBuild>()
    for (const entry of entries) {
      const folder = typeof entry?.folder === 'string' ? entry.folder.trim() : ''
      const providerId = typeof entry?.providerId === 'string' ? entry.providerId.trim() : ''
      if (!folder || !providerId) continue
      // One folder may be listed twice by a launcher's damaged store, but a
      // provider must never be dropped: the card is tied to the launcher that
      // actually supplied it.
      const key = `${providerId.toLowerCase()}|${folder.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()}`
      if (found.has(key)) continue
      found.set(key, {
        providerId,
        folder,
        executable: typeof entry.executable === 'string' ? entry.executable : '',
        version: typeof entry.version === 'string' ? entry.version : '',
        source: typeof entry.source === 'string' ? entry.source : 'library',
      })
    }
    return [...found.values()]
  } catch {
    return []
  }
}

export async function scanInstalledBuilds(roots: string[] = []): Promise<string[]> {
  if (!window.arc?.scanBuilds) return []
  try {
    const folders = await window.arc.scanBuilds(roots.filter((root) => typeof root === 'string' && root.trim()))
    return Array.isArray(folders) ? folders.filter((folder) => typeof folder === 'string') : []
  } catch {
    return []
  }
}

export async function pickBuildFolder(): Promise<string | null> {
  if (!window.arc?.pickFolder) return null
  try {
    return await window.arc.pickFolder()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Native picker that verifies FortniteClient-Win64-Shipping.exe before linking. */
export async function pickExistingBuildFolder(): Promise<
  { ok: true; folder: string; executable: string } | { ok: false; error: string } | null
> {
  if (!window.arc?.linkBuildFolder) return null
  try {
    return await window.arc.linkBuildFolder()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/**
 * Verify a path from Add Build with the same client check as the native
 * picker. On success the caller gets the canonical build root and the exact
 * executable, never a guessed path.
 */
export async function resolveBuildFolder(
  folder: string,
): Promise<{ ok: true; folder: string; executable: string } | { ok: false; error: string }> {
  if (!window.arc?.resolveBuildFolder) {
    return { ok: false, error: 'Build folder checks need the desktop app.' }
  }
  try {
    const result = await window.arc.resolveBuildFolder(folder)
    if (!result || result.ok !== true) {
      return {
        ok: false,
        error:
          result && typeof result.error === 'string'
            ? result.error
            : 'That folder does not contain a Fortnite client.',
      }
    }
    return result
  } catch (error) {
    return { ok: false, error: cleanIpcError(error).message }
  }
}

export async function getBuildSize(folder: string): Promise<number | null> {
  if (!window.arc?.buildSize || !folder) return null
  try {
    const size = await window.arc.buildSize(folder)
    return typeof size === 'number' && Number.isFinite(size) ? size : null
  } catch {
    return null
  }
}

export async function openBuildFolder(folder: string): Promise<{ ok: boolean; error?: string }> {
  if (!window.arc?.openBuildFolder) return { ok: false, error: 'Opening folders needs the desktop app.' }
  try {
    return await window.arc.openBuildFolder(folder)
  } catch (error) {
    return { ok: false, error: cleanIpcError(error).message }
  }
}

/** Folder picker for the cloud source's default install directory. */
export async function pickInstallDir(): Promise<string | null> {
  if (!window.arc?.pickInstallDir) return null
  try {
    return await window.arc.pickInstallDir()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Installers already sitting in this PC's Downloads folder. */
export async function listCommunityLauncherCandidates(): Promise<CommunityLauncherCandidate[]> {
  if (!window.arc?.communityLauncher) return []
  try {
    return await window.arc.communityLauncher.candidates()
  } catch {
    return []
  }
}

export async function fetchCommunityLauncherStatus(
  providerId: string,
): Promise<CommunityLauncherStatus | null> {
  if (!window.arc?.communityLauncher) return null
  try {
    return await window.arc.communityLauncher.status(providerId)
  } catch {
    return null
  }
}

/**
 * Scan + install one community launcher. Main refuses anything that fails the
 * SFX/dropper, Defender or local-backend gate, so an error here is the block.
 */
export async function importCommunityLauncherFile(
  providerId: string,
  file: string,
): Promise<{ ok: boolean; portable?: boolean; executableName?: string; defender?: string }> {
  if (!window.arc?.communityLauncher) {
    throw new Error('Importing a community launcher needs the desktop app.')
  }
  try {
    return await window.arc.communityLauncher.import(providerId, file)
  } catch (error) {
    throw cleanIpcError(error)
  }
}

export async function pickCommunityLauncherFile(): Promise<string | null> {
  if (!window.arc?.communityLauncher) return null
  try {
    return await window.arc.communityLauncher.pick()
  } catch (error) {
    throw cleanIpcError(error)
  }
}

/** Absolute path of a file the player dropped onto VAULTED. */
export function droppedFilePath(file: File): string {
  return window.arc?.pathForFile?.(file) || ''
}
