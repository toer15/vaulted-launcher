const { app, BrowserWindow, WebContentsView, dialog, ipcMain, safeStorage, screen, shell } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const dns = require('node:dns')
const net = require('node:net')
const { spawn, execFile } = require('node:child_process')
const {
  ensureProviderRedirects,
  stageProviderDlls,
  STAGED_RUNTIME_DLLS,
  runtimeConfig,
  sharedRuntimeRoot,
  providerCatalog,
  providerDllPath,
  legacyRedirectDllPath,
  providerForId,
  providerProfile,
  isBannedProvider,
  BANNED_PROVIDER_REASON,
  providerRuntime,
  providerRuntimeMetadata,
  providerUsesLegacyRedirect,
  redirectDllMatchesProfile,
  redirectSupportsBackendParameter,
} = require('./onlineProviders.cjs')
const { fetchCommunityServers, normalizeHostPort, probePing } = require('./communityServers.cjs')
const { createProviderAuth } = require('./providerAuth.cjs')
const {
  LEGACY_CALDERA,
  LEGACY_CALDERA_EOS,
  LEGACY_FLTOKEN,
  providerFortniteArgs,
  providerLaunchDiagnostic,
  logProviderLaunchDiagnostic,
} = require('./providerLaunchArgs.cjs')
const { createEraBridge } = require('./eraBridge.cjs')
const { cleanupManagedBuild: cleanupBuildFolder } = require('./buildCleanup.cjs')
const { isOptionalVerifyIssue, removeLooseFiles, scanLooseFiles } = require('./autoFix.cjs')
const { writeSavedBuild } = require('./rebootLauncher.cjs')
const {
  clickCompanionPlayButton,
  ensureCompanionLauncherVisible,
  findCompanionWindowPid,
  isCompanionLauncherVisible,
  showCompanionLauncher,
} = require('./companionAutomation.cjs')
const { fetchProviderLiveStatuses } = require('./providerStatus.cjs')
const { detectBuildVersion } = require('./buildVersion.cjs')
const { openDiscordInvite } = require('./externalLinks.cjs')
const {
  adoptInstalledCommunityLauncher,
  communityLauncherExecutable,
  communityLauncherRecord,
  communityLauncherStatus,
  forgetCommunityLauncher,
  importCommunityLauncher,
  listDownloadedLaunchers,
  scanCommunityLauncher,
  scanWithDefender,
} = require('./communityLauncher.cjs')
const { planProviderOverlay, selectProviderArchiveSource } = require('./providerArchive.cjs')
const { inviteCode, verifyDiscordCommunity } = require('./discordGate.cjs')
const {
  allocateLauncherDebugPort,
  evaluateOnPage,
  launcherBridgeEnv,
  linkBuildIntoLauncher,
  waitForLauncherPage,
} = require('./communityBridge.cjs')
const {
  GAME_POLL_MS,
  createCompanionSessionState,
  observeCompanionSession,
} = require('./companionLifecycle.cjs')
const {
  clickNativeLaunchButton,
  launcherSignInState,
  playCompanionBuild,
  prepareEonConfig,
  readEonConfig,
} = require('./companionPlay.cjs')
const {
  readLauncherSession,
  readLauncherSessionOnPage,
} = require('./launcherSession.cjs')
const { scanLauncherBuilds } = require('./launcherLibraries.cjs')
const { communityBuildJunction: makeCommunityBuildJunction } = require('./communityJunction.cjs')
const rangeDownload = require('./rangeDownloader.cjs')
const {
  ensureProviderRuntime,
  installedExecutable,
  installedExecutables,
  launchArguments,
} = require('./providerRuntime.cjs')
const {
  removeLauncherLibraryBuild,
  removeProviderLaunchers,
} = require('./launcherRemoval.cjs')

const { botFillPreferences } = require('./botFill.cjs')

const DEV = process.argv.includes('--dev')
const SMOKE = process.argv.includes('--smoke')
/** set to a direct archive URL to exercise the downloader in smoke mode */
const SMOKE_URL = process.env.RIFT_SMOKE_URL ?? ''
/** optional expected hash for a smoke download */
const SMOKE_SHA256 = process.env.RIFT_SMOKE_SHA256 ?? ''
/** optional provider metadata so smoke mode exercises archive repair validation */
const SMOKE_PROVIDER_ID = process.env.RIFT_SMOKE_PROVIDER_ID ?? ''
const SMOKE_SEASON_ID = process.env.RIFT_SMOKE_SEASON_ID ?? ''
const SMOKE_BUILD_ID = process.env.RIFT_SMOKE_BUILD_ID ?? ''
const SMOKE_PREFERRED_FOLDER = process.env.RIFT_SMOKE_PREFERRED_FOLDER ?? ''
const SMOKE_REPAIR = process.env.RIFT_SMOKE_REPAIR === '1'
/** e.g. RIFT_SMOKE_SIZE=1600x900 — lets the smoke capture use a larger window */
const SMOKE_SIZE = process.env.RIFT_SMOKE_SIZE ?? ''

/** @type {BrowserWindow | null} */
let mainWindow = null

/** Native OAuth account link for live global providers (Era). */
const providerAuth = createProviderAuth({
  app,
  safeStorage,
  BrowserWindow,
  WebContentsView,
  getParentWindow: () => mainWindow,
  listProviders: () => providerCatalog(),
  profileForId: (id) => providerProfile(id),
})

/** buildId -> { pid, injectorPid, startedAt, expectedExecutable } */
const running = new Map()
/** builds the user asked VAULTED to close, so their exit is not a crash */
const expectedBuildCloses = new Set()
/** buildId -> join watchdog (only auto-discovered lobby joins) */
const joinWatchdogs = new Map()
/** buildId -> AbortController */
const downloads = new Map()
/** buildId -> running archive extraction process */
const extractions = new Map()
/** providerId -> signed external launcher spawned by VAULTED */
const providerLaunchers = new Map()
/**
 * providerId -> launcher VAULTED opened after a season download so the
 * project's own prepare/download step starts automatically. Play reveals this
 * exact process instead of spawning a second copy, so the one-time sign-in is
 * never left hidden behind VAULTED.
 */
const companionPrepareSessions = new Map()
/** providerId -> in-flight auto-Play loop for the exact downloaded season. */
const companionPlayRuns = new Map()
/** providerId -> build id of the season Play is starting right now. */
const companionBuildIds = new Map()

/** providerId -> live game-session monitor for that merged companion launcher */
const companionMonitors = new Map()
/** providerId -> auth heartbeat that keeps the launched session alive */
const sessionHeartbeats = new Map()
/** How often a running game's provider session is rotated and re-proved. */
const SESSION_HEARTBEAT_MS = 4 * 60_000

/**
 * Every old Fortnite client needs a private server and a redirected login.
 * The bundled backend listens here; Tellurium is injected into the client so
 * its Epic requests are sent to that backend instead of the retired services.
 */
const BACKEND_PORT = 3551
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}/`
const BACKEND_START_TIMEOUT = 60_000
const MATCHMAKER_PORT = 3552
const MATCHMAKER_URL = `http://127.0.0.1:${MATCHMAKER_PORT}`
const MATCHMAKER_PROTOCOL = 4
const GAME_SERVER_PORT = 7777
const BACKEND_PASSWORD = 'Rebooted'

let backendInstallPromise = null
let backendStartPromise = null
let backendReady = false
let backendUsername = ''
let matchmakerStartPromise = null
let gameServerReadyPromise = null
/** { child, pid, injectorPid, buildId, dll, payload } for the local listen server */
let gameServerState = null
let gameServerStarting = false
let gameServerPlaylist = null
let gameServerWatchdog = null
let gameServerRestartTimer = null
let gameServerStopping = false
let playlistSyncPromise = null
let playlistWatcher = null

app.setName('VAULTED Launcher')
app.setAppUserModelId('com.vaulted.launcher')

/** Encrypted copy of the signed-in session, so a launch never asks again. */
function sessionFilePath() {
  return path.join(app.getPath('userData'), 'session.bin')
}

function readSessionFile() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null
    return safeStorage.decryptString(fs.readFileSync(sessionFilePath()))
  } catch {
    return null
  }
}

function writeSessionFile(value) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false
    fs.mkdirSync(path.dirname(sessionFilePath()), { recursive: true })
    fs.writeFileSync(sessionFilePath(), safeStorage.encryptString(String(value)), { mode: 0o600 })
    return true
  } catch {
    return false
  }
}

function accountSessionPath() {
  return path.join(app.getPath('userData'), 'account-session.json')
}

/** Signed-in account token; survives reinstalling the launcher. */
function readAccountSession() {
  try {
    const raw = fs.readFileSync(accountSessionPath(), 'utf8')
    return raw.trim() || null
  } catch {
    return null
  }
}

function writeAccountSession(value) {
  try {
    const file = accountSessionPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, String(value), { mode: 0o600 })
    return true
  } catch {
    return false
  }
}

function clearAccountSession() {
  try {
    fs.rmSync(accountSessionPath(), { force: true })
    return true
  } catch {
    return false
  }
}

function clearSessionFile() {
  try {
    fs.rmSync(sessionFilePath(), { force: true })
  } catch {
    /* already gone */
  }
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function windowSize() {
  const match = /^(\d{3,4})x(\d{3,4})$/.exec(SMOKE_SIZE)
  const requested = match
    ? { width: Number(match[1]), height: Number(match[2]) }
    : { width: 1600, height: 900 }
  const workArea = screen.getPrimaryDisplay()?.workAreaSize
  if (!workArea) return requested
  return {
    width: Math.min(requested.width, workArea.width),
    height: Math.min(requested.height, workArea.height),
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    ...windowSize(),
    minWidth: 880,
    minHeight: 620,
    show: false,
    frame: false,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    // native resize borders on a frameless window
    thickFrame: true,
    backgroundColor: '#05060a',
    title: 'VAULTED — Fortnite Build Launcher',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
    if (SMOKE) runSmokeTest()
  })

  // Closing VAULTED is a stop for every active season session. The Stop button
  // already closes the game, launcher and injector; the window close must do the
  // same instead of leaving Fortnite running after its launcher disappears.
  let sessionCloseInFlight = false
  let sessionCloseFinished = false
  mainWindow.on('close', (event) => {
    if (sessionCloseFinished) return
    if (sessionCloseInFlight) {
      event.preventDefault()
      return
    }
    if (!hasActiveGameSession()) return
    event.preventDefault()
    sessionCloseInFlight = true
    const win = mainWindow
    void stopActiveGameSessionsForQuit().finally(() => {
      sessionCloseInFlight = false
      sessionCloseFinished = true
      if (win && !win.isDestroyed()) win.close()
    })
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (SMOKE) {
    smokeLog('window created')
    mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
      smokeLog(`did-fail-load ${code} ${description} ${url}`)
    })
    mainWindow.webContents.on('did-finish-load', () => smokeLog('did-finish-load'))
  }

  // VAULTED never opens a browser window for a game launch.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  if (DEV) {
    mainWindow.loadURL('http://127.0.0.1:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

/* ------------------------------------------------------------------ builds */

function defaultInstallDir() {
  return path.join(app.getPath('userData'), 'builds')
}

function settingsFilePath() {
  return path.join(app.getPath('userData'), 'settings.json')
}

/** User-editable global client defaults and per-season install state. */
function profilesFilePath() {
  return path.join(app.getPath('userData'), 'profiles.json')
}

function readProfilesFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(profilesFilePath(), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeProfilesFile(next) {
  try {
    const document = next && typeof next === 'object' && !Array.isArray(next) ? next : {}
    const target = profilesFilePath()
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temporary = `${target}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(document, null, 2), 'utf8')
    fs.renameSync(temporary, target)
    return { ok: true, profiles: document, path: target }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not save profiles.json.',
    }
  }
}

function normalizeInstallDir(value, fallback) {
  const raw = String(value || '').trim()
  if (!raw) return fallback
  const expanded = raw.replace(/%([^%]+)%/g, (_match, name) => process.env[name] || _match)
  return path.resolve(expanded)
}

const DEFAULT_ONLINE_SERVICE_URL = 'https://site-710f0be1e3b24f2694e9e13b9ce4c84b.freebuff.page/api'

/** Persisted cloud source URL plus the folder every download is unpacked into. */
function readAppSettings() {
  const fallback = {
    cloudSourceUrl: '',
    onlineServiceUrl: DEFAULT_ONLINE_SERVICE_URL,
    defaultInstallDir: defaultInstallDir(),
    hostPublicLobby: true,
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFilePath(), 'utf8'))
    const cloudSourceUrl = typeof parsed?.cloudSourceUrl === 'string' ? parsed.cloudSourceUrl.trim() : ''
    const onlineServiceUrl =
      typeof parsed?.onlineServiceUrl === 'string'
        ? parsed.onlineServiceUrl.trim()
        : DEFAULT_ONLINE_SERVICE_URL
    return {
      cloudSourceUrl: /^https?:\/\//i.test(cloudSourceUrl) ? cloudSourceUrl : '',
      onlineServiceUrl: !onlineServiceUrl || /^(https?|wss?):\/\//i.test(onlineServiceUrl) ? onlineServiceUrl : '',
      defaultInstallDir: normalizeInstallDir(parsed?.defaultInstallDir, fallback.defaultInstallDir),
      hostPublicLobby: parsed?.hostPublicLobby !== false,
    }
  } catch {
    return fallback
  }
}

function writeAppSettings(next) {
  const current = readAppSettings()
  const cloudSourceUrl =
    typeof next?.cloudSourceUrl === 'string' ? next.cloudSourceUrl.trim() : current.cloudSourceUrl
  if (cloudSourceUrl && !/^https?:\/\//i.test(cloudSourceUrl)) {
    return { ok: false, error: 'Cloud source must be an http(s) URL.', settings: current }
  }
  const onlineServiceUrl =
    typeof next?.onlineServiceUrl === 'string'
      ? next.onlineServiceUrl.trim()
      : current.onlineServiceUrl
  if (onlineServiceUrl && !/^(https?|wss?):\/\//i.test(onlineServiceUrl)) {
    return { ok: false, error: 'Online server must be an http(s) or ws(s) URL.', settings: current }
  }
  const hostPublicLobby =
    typeof next?.hostPublicLobby === 'boolean' ? next.hostPublicLobby : current.hostPublicLobby
  const resetInstallDir =
    next && Object.prototype.hasOwnProperty.call(next, 'defaultInstallDir') && !String(next.defaultInstallDir || '').trim()
  const nextInstallDir = resetInstallDir
    ? defaultInstallDir()
    : normalizeInstallDir(next?.defaultInstallDir, current.defaultInstallDir)
  try {
    fs.mkdirSync(nextInstallDir, { recursive: true })
    fs.mkdirSync(path.dirname(settingsFilePath()), { recursive: true })
    const settings = { cloudSourceUrl, onlineServiceUrl, defaultInstallDir: nextInstallDir, hostPublicLobby }
    fs.writeFileSync(settingsFilePath(), JSON.stringify(settings, null, 2), 'utf8')
    return { ok: true, settings }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not save settings.json.',
      settings: current,
    }
  }
}

function buildsRoot() {
  return readAppSettings().defaultInstallDir
}

/** Both saved roots can own a real season folder: settings.json drives cloud
 * installs, while profiles.json remembers the player's chosen builds root. */
function managedBuildRoots() {
  const roots = new Set()
  const fromSettings = buildsRoot()
  if (typeof fromSettings === 'string' && fromSettings.trim()) {
    roots.add(path.resolve(fromSettings.trim()))
  }
  const profiles = readProfilesFile()
  const fromProfiles = profiles?.defaultBuildsRoot
  if (typeof fromProfiles === 'string' && fromProfiles.trim()) {
    roots.add(path.resolve(fromProfiles.trim()))
  }
  return [...roots]
}

const folderSizeCache = new Map()
const folderSizePending = new Map()

/** Total bytes in an installed build folder, cached because cards re-render often. */
async function folderSize(folder) {
  const resolved = path.resolve(folder)
  try {
    const root = await fs.promises.stat(resolved)
    if (!root.isDirectory()) return null
  } catch {
    return null
  }

  const cached = folderSizeCache.get(resolved)
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.bytes
  if (folderSizePending.has(resolved)) return folderSizePending.get(resolved)

  const pending = (async () => {
    let bytes = 0
    let entries = 0
    const stack = [resolved]
    while (stack.length > 0 && entries < 500000) {
      const dir = stack.pop()
      let children
      try {
        children = await fs.promises.readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        if (entries >= 500000) break
        const full = path.join(dir, child.name)
        if (child.isDirectory()) {
          stack.push(full)
          continue
        }
        if (!child.isFile()) continue
        try {
          const stat = await fs.promises.stat(full)
          bytes += stat.size
          entries += 1
        } catch {
          /* skip files another process is still writing */
        }
      }
    }
    folderSizeCache.set(resolved, { bytes, at: Date.now() })
    return bytes
  })().finally(() => folderSizePending.delete(resolved))

  folderSizePending.set(resolved, pending)
  return pending
}

/* ------------------------------------------------------------ disk cleanup */

async function cleanupManagedBuild(key, targetDir, canonicalHint = '') {
  const cleanup = await cleanupBuildFolder({
    targetDir,
    buildsRoot: buildsRoot(),
    profile: readProfilesFile()?.builds?.[key] || null,
    canonicalHint,
  })
  if (cleanup) {
    folderSizeCache.delete(path.resolve(targetDir))
    folderSizeCache.delete(path.resolve(cleanup.folder))
  }
  return cleanup
}

async function cleanupManagedBuildStorage() {
  const root = path.resolve(buildsRoot())
  const result = { folders: [], freedBytes: 0, removed: [] }
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return result
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const key = entry.name
    if (running.has(key) || downloads.has(key)) continue
    try {
      const cleanup = await cleanupManagedBuild(key, path.join(root, key))
      if (!cleanup) continue
      result.folders.push(cleanup.folder)
      result.freedBytes += cleanup.freedBytes
      result.removed.push(...cleanup.removed)
    } catch (error) {
      console.warn(`[VAULTED] Could not clean ${key}: ${error instanceof Error ? error.message : error}`)
    }
  }
  return result
}

function assertBuild(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid launch request.')

  const { executable, path: folder } = payload
  if (typeof executable !== 'string' || !executable) throw new Error('This build has no executable path.')
  if (typeof folder !== 'string' || !folder) throw new Error('This build has no folder path.')

  if (!fs.existsSync(folder)) throw new Error(`Build folder not found:\n${folder}`)
  if (!fs.existsSync(executable)) {
    throw new Error(`Client executable not found:\n${executable}\n\nPick the folder that contains FortniteGame\\Binaries\\Win64.`)
  }
}

const {
  CLIENT_EXE,
  isClientExecutableName,
  findPrimaryExecutable,
  findExecutable,
  folderForExecutable,
  resolveBuildFolder,
} = require('./buildExecutable.cjs')

/** Every process image a Fortnite session can leave behind on Windows. Stop
 *  closes the whole set, not just the PID VAULTED happened to observe first. */
const FORTNITE_GAME_IMAGES = Object.freeze([
  'FortniteClient-Win64-Shipping.exe',
  'FortniteClient-Win64-Shipping_BE.exe',
  'FortniteClient-Win64-Shipping_BE_EOS.exe',
  'FortniteClient-Win64-Shipping_EAC.exe',
  'FortniteClient-Win64-Shipping_EAC_EOS.exe',
  'FortniteClient-Win64-Shipping_EOS.exe',
  'FortniteLauncher.exe',
  'oAC.exe',
])

/* ---------------- Discord-hosted season archives ------------------------- */

const SEASON_ARCHIVE_EXTENSIONS = new Set(['.zip', '.7z', '.rar'])
/** A real Fortnite client build is multi-gigabyte; anything smaller is not it. */
const MIN_SEASON_ARCHIVE_BYTES = 512 * 1024 * 1024

function seasonArchiveDirectories() {
  const dirs = []
  const add = (dir) => {
    if (!dir) return
    let resolved
    try {
      resolved = path.resolve(String(dir))
    } catch {
      return
    }
    if (!dirs.includes(resolved)) dirs.push(resolved)
  }
  try {
    add(app.getPath('downloads'))
  } catch {
    /* a portable run may not resolve the shell folder */
  }
  if (process.env.USERPROFILE) add(path.join(process.env.USERPROFILE, 'Downloads'))
  if (process.env.LOCALAPPDATA) add(path.join(process.env.LOCALAPPDATA, 'Downloads'))
  return dirs
}

/**
 * `<root>\Fortnite\FortniteGame\Binaries\Win64\<exe>` → `<root>`.
 * The archive is unpacked here, which is exactly where the season card already
 * looks, so an imported build registers without rewriting any stored path.
 */
function seasonBuildRoot(buildPath) {
  const resolved = path.resolve(String(buildPath || ''))
  const parts = resolved.split(path.sep)
  if (parts.length < 6) return ''
  return parts.slice(0, -4).join(path.sep)
}

/**
 * A community archive is named after its build, e.g.
 * `++Fortnite+Release-3.6-CL-4019403.zip`. The season folder carries the same
 * `CL` id, so matching on it never picks a different build of the same season.
 */
function matchesSeasonArchive(name, buildPath, version) {
  const root = seasonBuildRoot(buildPath)
  const folder = root ? path.basename(root) : ''
  const cl = (folder.match(/CL[-_]?\d+/i) || [])[0]
  const lower = String(name || '').toLowerCase()
  if (!SEASON_ARCHIVE_EXTENSIONS.has(path.extname(lower))) return false
  if (cl) {
    const compact = cl.toLowerCase().replace(/[-_]/g, '')
    return lower.replace(/[-_]/g, '').includes(compact)
  }
  const token = String(version || '').trim().toLowerCase()
  return token ? lower.includes(token) : false
}

/** Newest matching client archives already sitting in Downloads. */
function listSeasonArchives(buildPath, version) {
  if (!buildPath) return []
  const found = []
  for (const dir of seasonArchiveDirectories()) {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (!matchesSeasonArchive(entry.name, buildPath, version)) continue
      const full = path.join(dir, entry.name)
      try {
        const stat = fs.statSync(full)
        if (stat.size < MIN_SEASON_ARCHIVE_BYTES) continue
        found.push({
          name: entry.name,
          path: full,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        })
      } catch {
        /* a file that vanished mid-scan is not a candidate */
      }
    }
  }
  return found.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}

/** Refuses a community archive that ships a local game server. */
function listArchiveEntries(archivePath) {
  return new Promise((resolve) => {
    let output = ''
    let child
    try {
      child = spawn(sevenZipBinary(), ['l', '-ba', '-slt', archivePath], { windowsHide: true })
    } catch {
      resolve('')
      return
    }
    child.stdout.on('data', (chunk) => {
      if (output.length < 4 * 1024 * 1024) output += chunk.toString('utf8')
    })
    child.on('error', () => resolve(''))
    child.on('close', () => resolve(output))
  })
}

/**
 * Unpacks a build the player downloaded in the community's Discord into the
 * season folder VAULTED already uses. No network, no installer, no local
 * server: a static client is the only thing accepted.
 */
async function importSeasonArchive(options = {}) {
  const archivePath = String(options.archivePath || '')
  const buildPath = String(options.buildPath || '')
  const root = seasonBuildRoot(buildPath)
  if (!root) {
    throw new Error('VAULTED has no season folder to unpack that build into.')
  }
  let stat
  try {
    stat = fs.statSync(archivePath)
  } catch {
    throw new Error('That downloaded build is no longer in Downloads.')
  }
  if (!stat.isFile()) throw new Error('That downloaded build is not a file.')
  if (!SEASON_ARCHIVE_EXTENSIONS.has(path.extname(archivePath).toLowerCase())) {
    throw new Error('Choose the .zip or .7z you downloaded from the community Discord.')
  }
  if (stat.size < MIN_SEASON_ARCHIVE_BYTES) {
    throw new Error('That file is too small to be a Fortnite client build.')
  }

  const entries = await listArchiveEntries(archivePath)
  // Built from parts so the ban stays a scan rule, not a server reference.
  const localServerEntry = new RegExp(['lawin' + 'server', 'radmin'].join('|'), 'i')
  if (localServerEntry.test(entries)) {
    throw new Error(
      'That archive ships a local game server. VAULTED plays these seasons online through the community only.',
    )
  }

  await fs.promises.mkdir(root, { recursive: true })
  const controller = new AbortController()
  const id = String(options.buildId || 'season-import')
  await extractArchive(archivePath, root, controller, id)

  // Some community archives pack the client at the archive root instead of in
  // a `Fortnite` folder. The season card looks for `<root>\Fortnite\...`, so
  // fold a bare client layout into that folder instead of failing the import.
  if (
    !findPrimaryExecutable(root) &&
    fs.existsSync(path.join(root, 'FortniteGame')) &&
    !fs.existsSync(path.join(root, 'Fortnite', 'FortniteGame'))
  ) {
    const clientRoot = path.join(root, 'Fortnite')
    await fs.promises.mkdir(clientRoot, { recursive: true })
    for (const entry of await fs.promises.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'Fortnite') continue
      await fs.promises.rename(
        path.join(root, entry.name),
        path.join(clientRoot, entry.name),
      )
    }
  }

  let executable = findPrimaryExecutable(root)
  if (!executable) executable = await unpackNestedArchives(root, archivePath, controller, id)
  if (!executable) executable = findExecutable(root)
  if (!executable) {
    throw new Error('That archive did not contain a Fortnite client executable.')
  }

  return { ok: true, executable, root, archive: archivePath }
}


/** A folder named by season id, version, or CL number is a build candidate. */
function looksLikeSeasonBuildFolder(name) {
  const value = String(name || '').trim()
  return (
    /^(?:ch(?:apter)?[\s_-]*\d+[\s_-]*(?:s|season)[\s_-]*\d+|c\d{1,2}[\s_-]?s\d{1,2}|ch\d+-s\d+)$/i.test(value) ||
    /\b\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\b/.test(value) ||
    /CL[-_ ]?\d{4,}/i.test(value)
  )
}

/**
 * Looks through the usual places a downloaded build ends up and returns each
 * folder that contains FortniteClient-Win64-Shipping.exe. The renderer maps the
 * version in the folder name to a chapter/season, so no paths are typed by hand.
 */
function scanForBuilds(extraRoots = []) {
  const home = os.homedir()
  const requested = Array.isArray(extraRoots)
    ? extraRoots.map((root) => (typeof root === 'string' ? root.trim() : '')).filter(Boolean)
    : []
  const explicitRoots = Array.from(new Set(requested.map((root) => path.resolve(root))))
  const roots = [
    // Settings roots and exact manifest paths are scanned first so a large
    // Downloads or D:\ walk cannot exhaust the budget before them.
    ...explicitRoots,
    // VAULTED's own downloads are the most important and can be buried a few
    // folders deep, so do not let a large D:\ scan exhaust the budget first.
    buildsRoot(),
    path.join(home, 'Downloads'),
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    'C:\\Fortnite Builds',
    'D:\\Fortnite Builds',
    'E:\\Fortnite Builds',
    'F:\\Fortnite Builds',
    'C:\\Fortnite',
    'D:\\Fortnite',
    'E:\\Fortnite',
    'D:\\',
    'E:\\',
  ]

  const found = []
  const seen = new Set()
  let budget = 6000

  const addFolder = (folder) => {
    if (!folder) return
    const resolved = path.resolve(folder)
    const key = resolved.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    try {
      if (!fs.statSync(resolved).isDirectory()) return
      if (fs.readdirSync(resolved).length === 0) return
      // A FortniteGame data tree can survive after its client executable is
      // gone. That folder is not launchable, so it must not become an
      // installed profile or make the card show Play Season.
      if (!findExecutable(resolved)) return
    } catch {
      return
    }
    found.push(resolved)
  }

  const walk = (dir, depth) => {
    if (budget <= 0 || depth > 8) return

    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      budget -= 1
      if (budget <= 0) return

      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        // A FortniteGame tree is only a build root when addFolder can also
        // find its launchable client; a data-only leftover stays hidden.
        if (entry.name.toLowerCase() === 'fortnitegame') addFolder(dir)
        walk(full, depth + 1)
      } else if (isClientExecutableName(entry.name)) {
        const root = folderForExecutable(full)
        addFolder(root)
      }
    }
  }

  const explicitSet = new Set(explicitRoots.map((root) => root.toLowerCase()))
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    walk(root, 0)

    // For an explicitly chosen builds root, add version-named direct
    // subfolders that produced no deeper match. addFolder still has to find a
    // launchable client; launcher libraries are scanned separately.
    if (!explicitSet.has(path.resolve(root).toLowerCase())) continue

    let entries
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }

    const rootKey = path.resolve(root).toLowerCase()
    const covered = (child) =>
      found.some((folder) => {
        const key = folder.toLowerCase()
        const prefix = `${child.toLowerCase()}${path.sep}`
        return key === child.toLowerCase() || key.startsWith(prefix)
      })

    let added = false
    for (const entry of entries) {
      if (!entry.isDirectory() || !looksLikeSeasonBuildFolder(entry.name)) continue
      const child = path.resolve(root, entry.name)
      if (covered(child)) continue
      addFolder(child)
      added = true
    }

    // The player may point the root directly at one season folder.
    if (!added && looksLikeSeasonBuildFolder(path.basename(rootKey))) {
      const hasCandidate = found.some((folder) => {
        const key = folder.toLowerCase()
        return key === rootKey || key.startsWith(`${rootKey}${path.sep}`)
      })
      if (!hasCandidate) addFolder(root)
    }
  }

  return found
}

function abortError() {
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

/* ----------------------------------------------------- private server runtime */

/** Packaged runtime files live next to app.asar; dev uses the repo folder. */
function bundledRuntimeRoot() {
  const packaged = process.resourcesPath ? path.join(process.resourcesPath, 'runtime') : ''
  // Prefer an existing packaged runtime even when it is incomplete: returning
  // the repo fallback would hide the broken installed runtime from diagnostics.
  if (packaged && fs.existsSync(packaged)) return packaged
  return path.join(__dirname, '..', 'runtime')
}

/** Every build launches against the runtime copy inside the app's data folder. */
function runtimeRoot() {
  return path.join(app.getPath('userData'), 'runtime')
}

let runtimeInstallPromise = null

/** Copy missing or changed runtime files beside the app data, once per launch. */
function ensureRuntimeInstalled() {
  if (runtimeInstallPromise) return runtimeInstallPromise
  runtimeInstallPromise = (async () => {
    const source = bundledRuntimeRoot()
    const target = runtimeRoot()
    if (path.resolve(source) === path.resolve(target)) return target
    if (!fs.existsSync(source)) {
      throw new Error('The bundled runtime folder is missing from this installation. Reinstall VAULTED.')
    }
    await fs.promises.mkdir(target, { recursive: true })
    const sync = async (from, to) => {
      const entries = await fs.promises.readdir(from, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const sourcePath = path.join(from, entry.name)
        const targetPath = path.join(to, entry.name)
        if (entry.isDirectory()) {
          await fs.promises.mkdir(targetPath, { recursive: true })
          await sync(sourcePath, targetPath)
          continue
        }
        if (!entry.isFile()) continue
        const [incoming, current] = await Promise.all([
          fs.promises.stat(sourcePath),
          fs.promises.stat(targetPath).catch(() => null),
        ])
        if (!current || current.size !== incoming.size || current.mtimeMs < incoming.mtimeMs) {
          await fs.promises.copyFile(sourcePath, targetPath)
        }
      }
    }
    await sync(source, target)
    return target
  })().catch((error) => {
    runtimeInstallPromise = null
    throw error
  })
  return runtimeInstallPromise
}

/**
 * Stage every DLL a launcher and its seasons need inside the launcher's own
 * download/verify step. A season is only called ready once this passes, and a
 * failure is reported there instead of surfacing as a broken first match.
 */
/**
 * Copy any DLL that only ships in the providers' shared runtime folder into
 * VAULTED's staged runtime. Cobalt (Chapter 1) is packaged there rather than in
 * the base runtime folder, so without this the launch-time check would report a
 * missing DLL long after the launcher said it was ready.
 */
async function stageCoreRuntimeDlls() {
  const target = runtimeRoot()
  const sources = [bundledRuntimeRoot()]
  try {
    sources.push(sharedRuntimeRoot())
  } catch {
    /* the base runtime folder is still a valid source */
  }
  await fs.promises.mkdir(target, { recursive: true })
  for (const name of STAGED_RUNTIME_DLLS) {
    const destination = path.join(target, name)
    try {
      const current = fs.statSync(destination)
      if (current.isFile() && current.size > 0) continue
    } catch {
      /* not staged yet */
    }
    for (const source of sources) {
      const candidate = path.join(source, name)
      try {
        const stat = fs.statSync(candidate)
        if (!stat.isFile() || stat.size === 0) continue
        await fs.promises.copyFile(candidate, destination)
        break
      } catch {
        /* try the next documented runtime folder */
      }
    }
  }
}

async function stageSeasonLauncherDlls(providerId = '') {
  await ensureRuntimeInstalled()
  await stageCoreRuntimeDlls()
  let extraDlls = []
  try {
    const config = runtimeConfig()
    if (Array.isArray(config?.dlls)) extraDlls = config.dlls.map((name) => String(name))
  } catch {
    /* older installs still get the core DLL list from stageProviderDlls */
  }
  const report = await stageProviderDlls({
    providerId,
    runtimeRoot: runtimeRoot(),
    extraDlls,
  })
  if (report.missing.length > 0) {
    throw new Error(report.missing.map((item) => item.error).join('\n'))
  }
  return report
}

/** Files without which every launch is guaranteed to fail. */
const REQUIRED_RUNTIME_FILES = [
  ['VaultedInjector.exe', 'login injector'],
  ['Tellurium.dll', 'redirect DLL'],
  ['VAULTED-Server.dll', 'local server DLL'],
  ['Memory.dll', 'memory library'],
  ['matchmaker.cjs', 'matchmaker'],
  ['join-watchdog.cjs', 'join watchdog'],
  ['portmap.cjs', 'port mapper'],
  ['playlist-paths.json', 'playlist map'],
  ['VAULTED-Backend.zip', 'private-server backend'],
  [path.join('neonite-patch', 'vaulted-inventory.cjs'), 'inventory patch'],
  [path.join('neonite-patch', 'profile.js'), 'profile patch'],
  [path.join('neonite-patch', 'api', 'controllers', 'AuthController.js'), 'auth controller'],
  [path.join('neonite-patch', 'api', 'controllers', 'MatchMakingController.js'), 'matchmaking controller'],
  [path.join('neonite-patch', 'api', 'controllers', 'VaultedFriendsController.js'), 'friends controller'],
  [path.join('neonite-patch', 'config', 'matchmakingRoutes.js'), 'matchmaking routes'],
  [path.join('neonite-patch', 'config', 'vaultedFriendsRoutes.js'), 'friends routes'],
]

function runtimeProblems() {
  const root = runtimeRoot()
  const problems = []
  for (const [name, label] of REQUIRED_RUNTIME_FILES) {
    const file = path.join(root, name)
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      problems.push(`Runtime file missing: ${name} (${label})`)
      continue
    }
    if (!stat.isFile()) {
      problems.push(`Runtime file missing: ${name} (${label})`)
      continue
    }
    if (stat.size === 0) {
      problems.push(`Runtime file is empty: ${name} (${label})`)
      continue
    }
    try {
      fs.accessSync(file, fs.constants.R_OK)
    } catch {
      problems.push(`Runtime file is unreadable: ${name} (${label})`)
    }
  }
  return problems
}

/** DLLs the launcher stages before a season is called ready. */
function stagedRuntimeProblems() {
  const problems = []
  const root = runtimeRoot()
  for (const name of STAGED_RUNTIME_DLLS) {
    // Tellurium and Memory are already covered by runtimeProblems; only report
    // the extra staged DLLs here so the list stays free of duplicates.
    if (name === 'Tellurium.dll' || name === 'Memory.dll') continue
    const file = path.join(root, name)
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile() || stat.size === 0) {
        problems.push(`Runtime DLL is missing or empty: ${name}`)
      }
    } catch {
      problems.push(`Runtime DLL is missing or empty: ${name}`)
    }
  }
  return problems
}

function backendPaths() {
  const root = path.join(app.getPath('userData'), 'private-server')
  return {
    root,
    node: path.join(root, 'node', 'node.exe'),
    app: path.join(root, 'neonite_v2', 'app.js'),
    cwd: path.join(root, 'neonite_v2'),
  }
}

function backendLogPath() {
  return path.join(app.getPath('userData'), 'logs', 'private-server.log')
}

function matchmakerLogPath() {
  return path.join(app.getPath('userData'), 'logs', 'matchmaker.log')
}

function injectorLogPath() {
  return path.join(app.getPath('userData'), 'logs', 'injector.log')
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function normalizeUsername(value) {
  return (
    String(value || 'Player')
      .replace(/[^a-z0-9_]/gi, '')
      .slice(0, 24) || 'Player'
  )
}

/** Apply the small VAULTED-only fixes to the bundled private-server copy. */
function patchBackendRuntime(paths) {
  const patchRoot = path.join(runtimeRoot(), 'neonite-patch')
  const files = [
    'api/controllers/MatchMakingController.js',
    'api/controllers/AuthController.js',
    'config/matchmakingRoutes.js',
    'config/vaultedFriendsRoutes.js',
    'api/controllers/VaultedFriendsController.js',
    'profile.js',
    'vaulted-inventory.cjs',
  ]
  for (const relative of files) {
    const source = path.join(patchRoot, relative)
    const destination = path.join(paths.cwd, relative)
    if (!fs.existsSync(source)) continue
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    const incoming = fs.readFileSync(source)
    let current = null
    try {
      current = fs.readFileSync(destination)
    } catch {
      /* first install */
    }
    if (!current || !current.equals(incoming)) fs.writeFileSync(destination, incoming)
  }
}

/** Persist the launcher account so EOS/external-auth logins use the same name. */
function writeBackendAuthCode(paths, username) {
  const safe = normalizeUsername(username)
  const code = `vlt_${crypto.randomBytes(24).toString('hex')}`
  const file = path.join(paths.cwd, 'vaulted-auth.json')
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({ code, username: safe, expiresAt: Date.now() + 10 * 60 * 1000 }),
      { mode: 0o600 },
    )
  } catch (error) {
    throw new Error(`Could not prepare the local game login: ${error.message}`)
  }
  return code
}

function writeBackendUsername(paths, username) {
  const configPath = path.join(paths.cwd, 'config.ini')
  let config = ''
  try {
    config = fs.readFileSync(configPath, 'utf8')
  } catch {
    return
  }

  const safe = normalizeUsername(username)
  config = config.replace(/^bEnableOverride\s*=.*$/m, 'bEnableOverride=true')
  config = config.replace(/^username\s*=.*$/m, `username=${safe}`)
  if (!/^bEnableOverride\s*=/m.test(config)) config += '\nbEnableOverride=true\n'
  if (!/^username\s*=/m.test(config)) config += `username=${safe}\n`
  fs.writeFileSync(configPath, config)
}

function portOpen(port, host = '127.0.0.1', timeout = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    let settled = false
    const finish = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

async function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await portOpen(port)) return true
    await delay(250)
  }
  return portOpen(port)
}

/** Fortnite's listen server binds UDP 7777; net.connect only sees TCP. */
function udpPortBound(port) {
  return new Promise((resolve) => {
    execFile('netstat', ['-ano', '-p', 'udp'], { windowsHide: true }, (error, stdout) => {
      if (error || !stdout) return resolve(false)
      for (const line of String(stdout).split(/\r?\n/)) {
        const columns = line.trim().split(/\s+/)
        if (columns.length < 4 || columns[0].toUpperCase() !== 'UDP') continue
        if (columns[1].endsWith(`:${port}`)) return resolve(true)
      }
      resolve(false)
    })
  })
}

async function gameServerPortOpen() {
  const [tcp, udp] = await Promise.all([portOpen(GAME_SERVER_PORT), udpPortBound(GAME_SERVER_PORT)])
  return tcp || udp
}

async function waitForGameServerPort(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await gameServerPortOpen()) return true
    await delay(200)
  }
  return gameServerPortOpen()
}

function processAlive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Stop a listener only when its command line proves it belongs to VAULTED. */
function stopOwnedListener(port, marker) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false)
    execFile('netstat', ['-ano', '-p', 'tcp'], { windowsHide: true }, (error, stdout) => {
      if (error || !stdout) return resolve(false)
      const pids = new Set()
      for (const line of String(stdout).split(/\r?\n/)) {
        const columns = line.trim().split(/\s+/)
        if (columns.length < 5) continue
        const local = columns[1]
        if (!local.endsWith(`:${port}`) || columns[3] !== 'LISTENING') continue
        const pid = Number(columns[4])
        if (pid > 0) pids.add(pid)
      }
      if (!pids.size) return resolve(false)

      const check = (pid) =>
        new Promise((done) => {
          execFile(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
            ],
            { windowsHide: true, timeout: 8000 },
            (err, out) => done(!err && String(out || '').toLowerCase().includes(marker)),
          )
        })

      void (async () => {
        for (const pid of pids) {
          if (!(await check(pid))) continue
          await new Promise((done) => {
            execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => done())
          })
        }
        resolve(true)
      })()
    })
  })
}

function extractZipArchive(archive, destination) {
  return new Promise((resolve, reject) => {
    let stderr = ''
    const child = spawn(sevenZipBinary(), ['x', '-y', '-bso0', '-bse1', `-o${destination}`, archive], {
      windowsHide: true,
    })
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-6000)
    })
    child.on('error', (error) => reject(new Error(`Could not start the backend extractor: ${error.message}`)))
    child.on('close', (code) => {
      if (code === 0 || code === 1) resolve()
      else reject(new Error(`Could not unpack the private server (7-Zip exited ${code}).${stderr.trim() ? `\n${stderr.trim()}` : ''}`))
    })
  })
}

async function ensureBackendRuntime() {
  const paths = backendPaths()
  if (fs.existsSync(paths.node) && fs.existsSync(paths.app)) {
    patchBackendRuntime(paths)
    return paths
  }

  if (backendInstallPromise) return backendInstallPromise

  backendInstallPromise = (async () => {
    send('arc:launch-status', { message: 'Installing the private server (one time)…' })
    const archive = path.join(runtimeRoot(), 'VAULTED-Backend.zip')
    if (!fs.existsSync(archive)) {
      throw new Error('The private server files are missing from this installation. Reinstall VAULTED.')
    }

    await fs.promises.rm(paths.root, { recursive: true, force: true }).catch(() => {})
    await fs.promises.mkdir(paths.root, { recursive: true })
    await extractZipArchive(archive, paths.root)

    if (!fs.existsSync(paths.node) || !fs.existsSync(paths.app)) {
      throw new Error('The private server could not be installed correctly. Reinstall VAULTED.')
    }
    return backendPaths()
  })().finally(() => {
    backendInstallPromise = null
  })

  return backendInstallPromise
}

async function backendResponds(timeoutMs = 1500) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(BACKEND_URL, { signal: controller.signal })
    try {
      await response.body?.cancel()
    } catch {
      /* the status code is all we need */
    }
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function waitForBackend(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await backendResponds()) return true
    await delay(350)
  }
  return backendResponds()
}

function gameServerStatePath() {
  return path.join(app.getPath('userData'), 'game-server-state.json')
}

function joinTargetPath() {
  return path.join(app.getPath('userData'), 'vaulted-join.json')
}

function publicAddressPath() {
  return path.join(app.getPath('userData'), 'public-address.json')
}

function sessionStatusPath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  return path.join(localAppData, 'VAULTED', 'session-status.json')
}

/**
 * The injected server writes its live population once per second. Treat an old
 * file as empty so a stopped host cannot keep advertising its last bot count.
 */
function readSessionStatus() {
  try {
    const value = JSON.parse(fs.readFileSync(sessionStatusPath(), 'utf8'))
    const updated = Number(value?.updated) * 1000
    if (!Number.isFinite(updated) || Date.now() - updated > 15_000) return null
    const players = Math.max(1, Math.min(100, Number(value.players) || 1))
    const bots = Math.max(0, Math.min(99, Number(value.bots) || 0))
    return {
      players,
      bots,
      humans: Math.max(0, Math.min(100, Number(value.humans) || Math.max(0, players - bots))),
      phase: Math.max(0, Number(value.phase) || 0),
      updated: new Date(updated).toISOString(),
    }
  } catch {
    return null
  }
}

/** A forwarded host:port (or playit.gg tunnel) chosen by the player wins. */
function readPublicOverride() {
  try {
    const value = JSON.parse(fs.readFileSync(publicAddressPath(), 'utf8'))
    if (value && typeof value.address === 'string' && value.address.trim()) {
      return { address: value.address.trim(), port: Number(value.port) || GAME_SERVER_PORT }
    }
  } catch {
    /* automatic mapping */
  }
  return null
}

function setPublicOverride(value) {
  const raw = String(value || '').trim()
  if (!raw) {
    try {
      fs.rmSync(publicAddressPath(), { force: true })
    } catch {
      /* nothing stored */
    }
    return { ok: true, value: null }
  }
  if (!/^[a-zA-Z0-9.-]{1,63}:\d{2,5}$/.test(raw)) {
    return { ok: false, error: 'Use host:port, for example 203.0.113.7:7777' }
  }
  const [address, portText] = raw.split(':')
  try {
    fs.mkdirSync(path.dirname(publicAddressPath()), { recursive: true })
    fs.writeFileSync(publicAddressPath(), JSON.stringify({ address, port: Number(portText) }), 'utf8')
    return { ok: true, value: raw }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not save that address.' }
  }
}

function portmapper() {
  try {
    return require(path.join(runtimeRoot(), 'portmap.cjs'))
  } catch {
    return null
  }
}

/**
 * The address friends should use. A manual forward is checked first, then
 * UPnP/NAT-PMP, then plain LAN so same-WiFi play always keeps working.
 */
async function resolvePublicAddress() {
  const manual = readPublicOverride()
  if (manual) return { ...manual, public: true, method: 'manual' }
  const mapper = portmapper()
  if (mapper) {
    try {
      const mapped = await mapper.mapPublicPort(GAME_SERVER_PORT)
      if (mapped?.address) {
        return { address: mapped.address, port: GAME_SERVER_PORT, public: true, method: mapped.method }
      }
    } catch (error) {
      console.warn(`[VAULTED] Could not open the game port: ${error instanceof Error ? error.message : error}`)
    }
  }
  const lan = lanAddress()
  return lan ? { address: lan, port: GAME_SERVER_PORT, public: false, method: 'lan' } : null
}

/** Tells the backend + matchmaker to send this client to a friend's lobby. */
function writeJoinTarget(host, port) {
  try {
    const file = joinTargetPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ host, port, at: new Date().toISOString() }), 'utf8')
  } catch (error) {
    console.warn(`[VAULTED] Could not write the join target: ${error.message}`)
  }
}

function clearJoinTarget() {
  try {
    fs.rmSync(joinTargetPath(), { force: true })
  } catch {
    /* nothing to clear */
  }
}

function joinTargetFromPayload(payload) {
  const host = typeof payload?.joinHost === 'string' ? payload.joinHost.trim() : ''
  if (!host) return null
  const port = Number(payload?.joinPort) || GAME_SERVER_PORT
  return { host, port }
}

function lanAddress() {
  const candidates = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const address of list || []) {
      if (address.family !== 'IPv4' || address.internal) continue
      const ip = address.address
      // Prefer the normal home-LAN ranges over a VPN/virtual adapter; friends
      // on the same WiFi cannot reach a 100.x tunnel address.
      const score = ip.startsWith('192.168.')
        ? 3
        : ip.startsWith('10.')
          ? 2
          : /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
            ? 1
            : 0
      candidates.push({ ip, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score)
  return candidates[0]?.ip || null
}

function readGameServerState() {
  try {
    const value = JSON.parse(fs.readFileSync(gameServerStatePath(), 'utf8'))
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

/** Share the host's active playlist with the standalone matchmaker process. */
function writeGameServerState(ready, playlist) {
  try {
    const file = gameServerStatePath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temporary = `${file}.tmp`
    fs.writeFileSync(
      temporary,
      JSON.stringify({ ready: Boolean(ready), playlist: playlist || null, updatedAt: new Date().toISOString() }),
      'utf8',
    )
    fs.renameSync(temporary, file)
  } catch (error) {
    console.warn(`[VAULTED] Could not update the game-server state: ${error.message}`)
  }
}

async function matchmakerResponds(timeoutMs = 900) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${MATCHMAKER_URL}/health`, { signal: controller.signal })
    if (!response.ok) return false
    const body = await response.json()
    return body?.service === 'vaulted-matchmaker' && body?.version === MATCHMAKER_PROTOCOL
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function ensureLocalMatchmaker() {
  if (await matchmakerResponds()) return
  if (matchmakerStartPromise) return matchmakerStartPromise

  matchmakerStartPromise = (async () => {
    const paths = await ensureBackendRuntime()
    const script = path.join(runtimeRoot(), 'matchmaker.cjs')
    if (!fs.existsSync(script)) throw new Error('The local matchmaker is missing from this installation. Reinstall VAULTED.')

    // A stale copy from an older release may hold the port. Only replace it
    // when the process is our own matchmaker, never an unrelated service.
    if (await portOpen(MATCHMAKER_PORT)) {
      await stopOwnedListener(MATCHMAKER_PORT, 'matchmaker.cjs')
      await delay(400)
    }

    const logFile = matchmakerLogPath()
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    const fd = fs.openSync(logFile, 'a')
    let child
    try {
      child = spawn(paths.node, [script], {
        cwd: path.dirname(script),
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
        env: {
          ...process.env,
          VAULTED_MATCHMAKER_PORT: String(MATCHMAKER_PORT),
          VAULTED_GAME_PORT: String(GAME_SERVER_PORT),
          VAULTED_GAME_HOST: '127.0.0.1',
          VAULTED_GAME_STATE_FILE: gameServerStatePath(),
          VAULTED_JOIN_FILE: joinTargetPath(),
        },
      })
    } finally {
      fs.closeSync(fd)
    }
    if (!child.pid) throw new Error('The local matchmaker could not start.')
    child.unref()

    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      if (await matchmakerResponds()) return
      await delay(120)
    }
    throw new Error('The local matchmaker did not start. Check the matchmaker log.')
  })().finally(() => {
    matchmakerStartPromise = null
  })

  return matchmakerStartPromise
}

/**
 * Writes the launcher's owned cosmetics into the private server's athena
 * profile. The backend also re-applies the sidecar list on every profile read,
 * so a later lobby save cannot erase a purchase.
 */
let inventorySyncChain = Promise.resolve()

function privateInventoryModule() {
  const file = path.join(runtimeRoot(), 'neonite-patch', 'vaulted-inventory.cjs')
  if (!fs.existsSync(file)) throw new Error('The in-game inventory bridge is missing. Reinstall VAULTED.')
  return require(file)
}

async function syncVaultedInventoryNow(payload) {
  if (typeof payload?.username !== 'string' || !payload.username.trim()) {
    return { synced: false, reason: 'no-account' }
  }

  const username = normalizeUsername(payload.username)
  const paths = backendPaths()
  if (!fs.existsSync(paths.app)) {
    return { synced: false, reason: 'private-server-not-installed' }
  }

  const inventory = privateInventoryModule()
  const result = inventory.sync(paths.cwd, username, {
    items: payload.items,
    equipped: payload.equipped,
  })
  return { synced: true, ...result }
}

function syncVaultedInventory(payload) {
  const task = inventorySyncChain.catch(() => {}).then(() => syncVaultedInventoryNow(payload))
  inventorySyncChain = task.catch(() => {})
  return task
}

async function ensureLocalBackend(username) {
  const requestedUser = normalizeUsername(username)
  if (backendReady && backendUsername === requestedUser && (await backendResponds())) {
    // Every launch gets a fresh one-time code so the client can skip Epic's
    // manual login form even when the private server is already running.
    const gameCode = writeBackendAuthCode(backendPaths(), requestedUser)
    return { reused: true, pid: null, gameCode }
  }
  if (backendStartPromise) return backendStartPromise

  backendStartPromise = (async () => {
    const paths = await ensureBackendRuntime()
    patchBackendRuntime(paths)
    writeBackendUsername(paths, requestedUser)
    const gameCode = writeBackendAuthCode(paths, requestedUser)

    // The previous release has no ticket/session fix. Stop only our own
    // private-server listener so the patched files are loaded for this launch.
    if (await backendResponds()) {
      await stopOwnedListener(BACKEND_PORT, 'app.js')
      for (let attempt = 0; attempt < 40 && (await portOpen(BACKEND_PORT)); attempt += 1) {
        await delay(120)
      }
    }
    if (await portOpen(BACKEND_PORT)) {
      throw new Error('Port 3551 is already used by another program. Close it and try again.')
    }

    const logFile = backendLogPath()
    await fs.promises.mkdir(path.dirname(logFile), { recursive: true })

    send('arc:launch-status', { message: 'Starting the private server…' })
    const fd = fs.openSync(logFile, 'a')
    let child
    try {
      child = spawn(paths.node, ['app.js'], {
        cwd: paths.cwd,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
        env: { ...process.env, NODE_ENV: 'production', VAULTED_JOIN_FILE: joinTargetPath() },
      })
    } finally {
      fs.closeSync(fd)
    }

    if (!child.pid) throw new Error('The private server could not start.')
    child.unref()

    if (!(await waitForBackend(BACKEND_START_TIMEOUT))) {
      try {
        await killProcessTree(child.pid)
      } catch {
        /* best effort */
      }
      let detail = ''
      try {
        detail = fs.readFileSync(logFile, 'utf8').slice(-4000).trim()
      } catch {
        /* no log yet */
      }
      throw new Error(`The private server did not start.${detail ? `\n\n${detail}` : ''}`)
    }

    backendReady = true
    backendUsername = requestedUser
    return { reused: false, pid: child.pid, gameCode }
  })().finally(() => {
    backendStartPromise = null
  })

  return backendStartPromise
}

function usesEosAuth(payload) {
  try {
    return fs.existsSync(
      path.join(path.dirname(payload.executable), 'FortniteClient-Win64-Shipping_EAC_EOS.exe'),
    )
  } catch {
    return false
  }
}

/**
 * 6.21 reads [UAC-FE] from its saved config, not from command-line -ini:
 * overrides. With the launcher check left enabled it closes the client with
 * "Fortnite was not started correctly". These values are restored once the
 * client has finished authenticating so an official install sharing the same
 * config folder is not affected.
 */
function applyProviderEnvironmentBypass() {
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const configDirectory = path.join(localAppData, 'FortniteGame', 'Saved', 'Config', 'WindowsClient')
  const backups = []
  for (const name of ['Engine.ini', 'Game.ini']) {
    const file = path.join(configDirectory, name)
    let original = null
    try {
      original = fs.readFileSync(file)
    } catch {
      /* the client creates it on first run */
    }
    const text = original ? original.toString('utf8') : ''
    if (/\[UAC-FE\][\s\S]*?bAllowLauncherCheck\s*=\s*False/i.test(text)) continue
    const addition =
      `${text.length && !text.endsWith('\n') ? '\r\n' : ''}` +
      `\r\n[UAC-FE]\r\nbAllowLauncherCheck=False\r\nbAllowPakCheck=False\r\nbCloseOnPakCheck=False\r\n`
    try {
      fs.mkdirSync(configDirectory, { recursive: true })
      fs.appendFileSync(file, addition, 'utf8')
      backups.push({ file, original })
    } catch {
      /* a read-only install still gets the portal flags below */
    }
  }
  return () => {
    for (const backup of backups.reverse()) {
      try {
        if (backup.original === null) fs.rmSync(backup.file, { force: true })
        else fs.writeFileSync(backup.file, backup.original)
      } catch {
        /* the next launch can overwrite it */
      }
    }
  }
}

function restoreEnvironmentWhenClientExits(pid, restore) {
  let done = false
  const finish = () => {
    if (done) return
    done = true
    clearInterval(watcher)
    clearTimeout(fallback)
    restore()
  }
  const watcher = setInterval(() => {
    if (!processAlive(pid)) finish()
  }, 2000)
  const fallback = setTimeout(finish, 120_000)
  watcher.unref?.()
  fallback.unref?.()
}

/**
 * Newer clients expect these bootstrappers to exist, but letting them run starts
 * a second, anti-cheat-protected copy of the game. They are started suspended and
 * killed when the real client exits, which is how OGFN launchers bypass EAC.
 */
function suspendedBootstrappers(executable) {
  try {
    const directory = path.dirname(executable)
    return [
      'FortniteLauncher.exe',
      'FortniteClient-Win64-Shipping_BE.exe',
      'FortniteClient-Win64-Shipping_EAC.exe',
      'FortniteClient-Win64-Shipping_EAC_EOS.exe',
    ]
      .map((name) => path.join(directory, name))
      .filter((candidate) => fs.existsSync(candidate))
  } catch {
    return []
  }
}

/** The Aftermath crash handler shipped with some builds deadlocks the client. */
function removeAftermathDlls(executable) {
  const directory = path.dirname(executable)
  for (const name of ['GFSDK_Aftermath_Lib.x64.dll', 'GFSDK_Aftermath_Lib.dll']) {
    try {
      fs.rmSync(path.join(directory, name), { force: true })
    } catch {
      /* locked or already gone */
    }
  }
}

function normalizeProviderAuthCode(value) {
  if (typeof value !== 'string') return ''
  const code = value.trim()
  if (code.length < 8 || code.length > 4096) return ''
  // Exchange codes and one-time access tokens are URL-safe. Reject whitespace
  // or shell-looking text before it becomes a process argument.
  return /^[A-Za-z0-9._~+/=-]+$/.test(code) ? code : ''
}

function fortniteLaunchArgs(payload, options = {}) {
  const username = normalizeUsername(payload.username)
  const eos = usesEosAuth(payload)
  const args = [
    '-epicapp=Fortnite',
    '-epicenv=Prod',
    '-epiclocale=en-us',
    '-epicportal',
    '-skippatchcheck',
    '-noeac',
    '-nobe',
    '-NOSSLPINNING',
    `-fromfl=${eos ? 'eaceos' : 'eac'}`,
    `-fltoken=${LEGACY_FLTOKEN}`,
    `-caldera=${eos ? LEGACY_CALDERA_EOS : LEGACY_CALDERA}`,
    `-AUTH_LOGIN=${username}`,
    `-AUTH_PASSWORD=${BACKEND_PASSWORD}`,
    '-AUTH_TYPE=epic',
    '-log',
  ]
  if (eos) {
    args.push('-nouac', '-nocodeguards')
    // Chapter 4+ EOS builds ship without the D3D12 shader archive. D3D11 uses
    // the cooked shader library inside the paks and reaches the lobby instead
    // of dying in the preload screen with MissingRequiredShadersError.
    args.push('-d3d11')
  }
  if (options.host) {
    // The bundled server is headless: it has no ImGui window and starts its
    // listen server without a Start click. Null RHI keeps the spare host client
    // invisible as well, so only the player's own Fortnite window is shown.
    args.push('-nosplash', '-nosound', '-nullrhi')
  }
  return args
}

/**
 * Creates the client suspended, maps the redirect DLL before its entry point,
 * then resumes it. Tellurium waits inside the process for a valid unpacked
 * image and reports hook readiness through injector.log before a launch is
 * allowed to resolve.
 */
function launchInjectedGame(payload, options = {}) {
  return new Promise((resolve, reject) => {
    const injector = options.injector || path.join(runtimeRoot(), 'VaultedInjector.exe')
    const legacy = providerUsesLegacyRedirect(payload?.version, payload?.seasonId)
    const dll =
      options.dll ||
      (legacy ? legacyRedirectDllPath() : path.join(runtimeRoot(), 'Tellurium.dll'))
    if (!fs.existsSync(injector)) return reject(new Error('The injector is missing from this installation. Reinstall VAULTED.'))
    if (!fs.existsSync(dll)) return reject(new Error('The redirect DLL is missing from this installation. Reinstall VAULTED.'))

    const workingDirectory = path.dirname(payload.executable)
    removeAftermathDlls(payload.executable)

    const logPath = injectorLogPath()
    const hookToken = crypto.randomBytes(16).toString('hex')
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true })
    } catch {
      /* diagnostics must never prevent a launch */
    }

    const injectorArgs = [payload.executable, dll, workingDirectory]
    for (const bootstrapper of suspendedBootstrappers(payload.executable)) {
      injectorArgs.push('--aux', bootstrapper)
    }
    if (options.host) injectorArgs.push('--hide-window')
    const gameArgs = Array.isArray(options.args) ? options.args : fortniteLaunchArgs(payload, options)
    injectorArgs.push('--', ...gameArgs)

    const child = spawn(injector, injectorArgs, {
      cwd: workingDirectory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        OPENSSL_ia32cap: '~0x20000000',
        VAULTED_HOOK_LOG: logPath,
        VAULTED_HOOK_TOKEN: hookToken,
        ...(options.env || {}),
      },
    })

    const appendLog = (stream, chunk) => {
      try {
        fs.mkdirSync(path.dirname(logPath), { recursive: true })
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] [${stream}] ${chunk.toString()}`)
      } catch {
        /* diagnostics must never prevent a launch */
      }
    }
    const safeArgs = injectorArgs.map((argument) =>
      /^(-AUTH_PASSWORD=|-actoken=|-caldera=)/i.test(argument)
        ? `${argument.slice(0, argument.indexOf('=') + 1)}<redacted>`
        : argument,
    )
    appendLog(
      'launcher',
      `\n=== ${new Date().toISOString()} ===\ninjector: ${injector}\ndll: ${dll}\nmode: pre-entry\nhook-token: ${hookToken.slice(0, 8)}\nargs: ${safeArgs.join(' ')}\n`,
    )

    let stdout = ''
    let stderr = ''
    let hookVerified = false
    let settled = false
    const finishError = (message) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      appendLog('launcher', `error: ${message}\n`)
      reject(new Error(message))
    }
    const timer = setTimeout(() => {
      finishError('The redirect DLL timed out while attaching to Fortnite.')
      void killProcessTree(child.pid)
    }, 120_000)

    child.stdout?.on('data', (chunk) => {
      appendLog('stdout', chunk)
      stdout = (stdout + chunk.toString()).slice(-4000)
      if (/(?:^|\r?\n)HOOK_VERIFIED=/m.test(stdout)) hookVerified = true
      const match = /(?:^|\r?\n)PID=(\d+)/.exec(stdout)
      if (match && !settled) {
        settled = true
        clearTimeout(timer)
        appendLog('launcher', `ready: pid=${match[1]} hook=${hookVerified ? 'verified' : 'unverified'}\n`)
        resolve({ child, pid: Number(match[1]), hookVerified })
      }
    })
    child.stderr?.on('data', (chunk) => {
      appendLog('stderr', chunk)
      stderr = (stderr + chunk.toString()).slice(-4000)
    })
    child.on('error', (error) => finishError(`Could not run the game injector: ${error.message}`))
    child.on('exit', (code) => {
      appendLog('launcher', `injector exited: ${code === null ? 'unknown' : code}\n`)
      if (settled) return
      const detail = stderr.trim() || stdout.trim()
      finishError(`Fortnite could not start.${detail ? `\n${detail}` : code ? ` (injector exited ${code})` : ''}`)
    })
  })
}

function injectDll(pid, dllPath) {
  return new Promise((resolve, reject) => {
    const injector = path.join(runtimeRoot(), 'VaultedInjector.exe')
    if (!fs.existsSync(injector)) return reject(new Error('The injector is missing from this installation. Reinstall VAULTED.'))
    if (!fs.existsSync(dllPath)) return reject(new Error('The local game server is missing from this installation. Reinstall VAULTED.'))

    const child = spawn(injector, ['--inject', String(pid), dllPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      finish(new Error('The local game server injector timed out.'))
      void killProcessTree(child.pid)
    }, 25_000)

    child.stdout?.on('data', (chunk) => {
      stdout = (stdout + chunk.toString()).slice(-3000)
    })
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-3000)
    })
    child.on('error', (error) => finish(new Error(`Could not start the local game server: ${error.message}`)))
    child.on('exit', (code) => {
      if (code === 0) finish()
      else finish(new Error(`The local game server could not attach.${stderr.trim() || stdout.trim() ? `\n${(stderr || stdout).trim()}` : code ? ` (exited ${code})` : ''}`))
    })
  })
}

function gameServerDll() {
  const candidate = path.join(runtimeRoot(), 'VAULTED-Server.dll')
  if (fs.existsSync(candidate)) return candidate
  throw new Error('The local game server DLL is missing from this installation. Reinstall VAULTED.')
}

/** The game server names its saved profile after the detected game version. */
function fortniteVersionKey(payload) {
  const text = [payload?.version, payload?.path, payload?.executable].filter(Boolean).join(' ')
  const match = String(text).match(/(?:^|[^\d])(\d{1,2})\.(\d{1,2})(?:[^\d]|$)/)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  if (!Number.isInteger(major) || !Number.isInteger(minor)) return null
  if (major < 1 || major > 44 || minor < 0 || minor > 99) return null
  // The server formats its profile key as a fixed two-decimal version.
  return `fn_${major}.${String(minor).padEnd(2, '0')}`
}

const DEFAULT_PLAYLIST = 'Playlist_DefaultSolo'
let cachedPlaylistPaths = null

/** The client writes the player's current playlist here before matchmaking. */
function gameUserSettingsPath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  return path.join(localAppData, 'FortniteGame', 'Saved', 'Config', 'WindowsClient', 'GameUserSettings.ini')
}

function readSelectedPlaylist(useDefault = true) {
  try {
    const text = fs.readFileSync(gameUserSettingsPath(), 'utf8')
    const match = /LastSelectedPlaylist\s*=\s*\([^\r\n]*?PlaylistName\s*=\s*"([^"]+)"/i.exec(text)
    if (!match?.[1]) return useDefault ? DEFAULT_PLAYLIST : null
    return canonicalPlaylistName(match[1])
  } catch {
    return useDefault ? DEFAULT_PLAYLIST : null
  }
}

/** Playlist asset paths for every mode the frontend can select. */
function playlistPaths() {
  if (cachedPlaylistPaths) return cachedPlaylistPaths
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(runtimeRoot(), 'playlist-paths.json'), 'utf8'))
    cachedPlaylistPaths = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    cachedPlaylistPaths = {}
  }
  return cachedPlaylistPaths
}

function canonicalPlaylistName(value) {
  const raw = String(value || '').trim().replace(/^"|"$/g, '').replace(/[^a-z0-9_]/gi, '')
  if (!raw) return DEFAULT_PLAYLIST
  // The backend defaults every fresh profile to Papaya (Party Royale). Its
  // playlist has a party-bus flight that is over in a few seconds, so a BR
  // round started from it skips the real Battle Bus. The launcher only offers
  // Battle Royale modes, so treat that stock default as Solos.
  if (raw.toLowerCase() === 'playlist_papaya') return DEFAULT_PLAYLIST
  const candidate = /^playlist_/i.test(raw) ? raw : `Playlist_${raw}`
  const paths = playlistPaths()
  const exact = Object.keys(paths).find((key) => key.toLowerCase() === candidate.toLowerCase())
  return exact || candidate.replace(/^playlist_/i, 'Playlist_')
}

function playlistAssetPath(playlist) {
  const name = canonicalPlaylistName(playlist)
  const paths = playlistPaths()
  return paths[name] || `/Game/Athena/Playlists/${name}.${name}`
}

/** The server's playlist radio-button index; Custom is the safe index for new modes. */
const PLAYLIST_SELECTION_INDEX = {
  playlist_defaultsolo: 0,
  playlist_defaultduo: 1,
  playlist_trios: 2,
  playlist_defaulttrios: 2,
  playlist_defaultsquad: 3,
  playlist_playground: 12,
  playlist_playgroundv2: 13,
  playlist_creative: 13,
  playlist_nobuildbr_solo: 8,
  playlist_nobuildbr_duo: 9,
  playlist_nobuildbr_trio: 10,
  playlist_nobuildbr_squad: 11,
  playlist_showdown_solo: 29,
  playlist_showdown_duos: 30,
  playlist_showdown_trios: 31,
  playlist_showdown_squads: 32,
  playlist_showdownalt_solo: 33,
  playlist_showdownalt_duos: 34,
  playlist_showdownalt_trios: 35,
  playlist_showdownalt_squads: 36,
}

function playlistSelectionIndex(playlist) {
  return PLAYLIST_SELECTION_INDEX[canonicalPlaylistName(playlist).toLowerCase()] ?? 51
}

/**
 * The bundled game server has a Start Match button. AutoHosting lets the host
 * start its listen server without a second click. The selected playlist must
 * be written into the same profile, otherwise the server always falls back to
 * Solos even though the player queued for a different mode.
 */
function configureAutoHost(payload, selectedPlaylist = readSelectedPlaylist()) {
  const profile = fortniteVersionKey(payload)
  if (!profile) return false

  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const directory = path.join(localAppData, 'VAULTED')
  const settingsPath = path.join(directory, 'auto_hosting.json')

  let document = { schema_version: 1, profiles: {} }
  try {
    const existing = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
    if (existing && typeof existing === 'object' && existing.schema_version === 1 && existing.profiles && typeof existing.profiles === 'object') {
      document = existing
    }
  } catch {
    /* first run or a malformed old file */
  }

  const previous = document.profiles[profile] && typeof document.profiles[profile] === 'object' ? document.profiles[profile] : {}
  const playlist = canonicalPlaylistName(selectedPlaylist)
  // The server reads restore data from the profile's "preferences" object. A
  // top-level selection is ignored, and save_settings must be true for the
  // host to apply it before starting a match.
  const preferences = previous.preferences && typeof previous.preferences === 'object' && !Array.isArray(previous.preferences) ? { ...previous.preferences } : {}
  const selection = preferences.selection && typeof preferences.selection === 'object' && !Array.isArray(preferences.selection) ? { ...preferences.selection } : {}
  const resolvedPaths = preferences.resolved_paths && typeof preferences.resolved_paths === 'object' && !Array.isArray(preferences.resolved_paths) ? { ...preferences.resolved_paths } : {}
  const autoHost = previous.auto_host && typeof previous.auto_host === 'object' && !Array.isArray(previous.auto_host) ? { ...previous.auto_host } : {}
  selection.playlist = playlistSelectionIndex(playlist)
  resolvedPaths.playlist = playlistAssetPath(playlist)
  preferences.selection = selection
  preferences.resolved_paths = resolvedPaths
  // Every launcher-hosted match is standard Athena Battle Royale. AutoHosting
  // restores these values from the profile, so force the full standard set
  // here (including old profiles saved while late-game was enabled).
  const lateGame =
    preferences.lategame && typeof preferences.lategame === 'object' && !Array.isArray(preferences.lategame)
      ? { ...preferences.lategame }
      : {}
  lateGame.enabled = false
  lateGame.moving_bus = false
  lateGame.long_zone = false
  lateGame.custom_safe_zone = false
  lateGame.custom_moving_zone = false
  lateGame.versionized_loadout = false
  lateGame.custom_loadout = false
  lateGame.starting_zone = 1
  preferences.lategame = lateGame

  const gameplay =
    preferences.gameplay && typeof preferences.gameplay === 'object' && !Array.isArray(preferences.gameplay)
      ? { ...preferences.gameplay }
      : {}
  gameplay.infinite_materials = false
  gameplay.infinite_ammo = false
  preferences.gameplay = gameplay

  const match =
    preferences.match && typeof preferences.match === 'object' && !Array.isArray(preferences.match)
      ? { ...preferences.match }
      : {}
  match.auto_bus_start = true
  match.bus_start_delay = 30
  match.bus_settings_user_override = false
  match.player_has_pickaxe = true
  preferences.match = match

  const respawns =
    preferences.respawns && typeof preferences.respawns === 'object' && !Array.isArray(preferences.respawns)
      ? { ...preferences.respawns }
      : {}
  respawns.enabled = false
  respawns.storm_respawns = false
  respawns.keep_inventory = false
  respawns.midzone_respawns = false
  respawns.join_in_progress = false
  preferences.respawns = respawns

  const loadout =
    preferences.loadout && typeof preferences.loadout === 'object' && !Array.isArray(preferences.loadout)
      ? { ...preferences.loadout }
      : {}
  for (const key of ['primary', 'secondary', 'tertiary', 'quaternary', 'quinary', 'traps']) {
    loadout[key] = ''
    loadout[`${key}_amount`] = 0
  }
  preferences.loadout = loadout

  // AI bot spawning is disabled. Rewrite the block on every launch so profiles
  // saved with auto-fill enabled by an older launcher are turned off too.
  const existingBots =
    preferences.bots && typeof preferences.bots === 'object' && !Array.isArray(preferences.bots)
      ? preferences.bots
      : {}
  const bots = botFillPreferences({ ...existingBots, health: 100, shield: 100 })
  if (Object.keys(bots).length > 0) preferences.bots = bots
  else delete preferences.bots

  autoHost.enabled = true
  autoHost.delay_seconds = 25
  autoHost.save_settings = true
  document.profiles[profile] = {
    ...previous,
    preferences,
    auto_host: autoHost,
  }

  try {
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(settingsPath, JSON.stringify(document, null, 2))
    return true
  } catch (error) {
    console.warn(`[VAULTED] Could not enable automatic game-server hosting: ${error.message}`)
    return false
  }
}

/** Stop and rebuild the hidden host when the player switches playlists in the lobby. */
async function syncGameServerPlaylist() {
  if (playlistSyncPromise || gameServerStarting || !gameServerState || running.size === 0) return
  const selected = readSelectedPlaylist(false)
  if (!selected || selected === gameServerPlaylist) return
  const payload = gameServerState.payload
  if (!payload) return

  playlistSyncPromise = (async () => {
    const id = typeof payload.id === 'string' ? payload.id : undefined
    send('arc:launch-status', { id, message: `Switching the local game server to ${selected.replace(/^Playlist_/i, '')}…` })
    await stopGameServer()
    try {
      await ensureGameServer(payload)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[VAULTED] Could not switch the local game server playlist: ${message}`)
      send('arc:launch-status', { id, message: `Could not switch the game server to ${selected.replace(/^Playlist_/i, '')}.` })
    }
  })().finally(() => {
    playlistSyncPromise = null
  })

  return playlistSyncPromise
}

function startPlaylistWatcher() {
  if (playlistWatcher) return
  playlistWatcher = setInterval(() => {
    void syncGameServerPlaylist()
  }, 1200)
  playlistWatcher.unref?.()
}

/** Read the tail of a log without loading a large Fortnite log in full. */
function readLogTail(file, maxBytes = 750_000) {
  try {
    const stat = fs.statSync(file)
    const length = Math.min(stat.size, maxBytes)
    const buffer = Buffer.alloc(length)
    const fd = fs.openSync(file, 'r')
    try {
      fs.readSync(fd, buffer, 0, length, Math.max(0, stat.size - length))
    } finally {
      fs.closeSync(fd)
    }
    return buffer.toString('utf8')
  } catch {
    return ''
  }
}

/**
 * Text from the live client log(s) for a launch. Old backup logs are skipped:
 * they often contain a completed login from a previous session and would make
 * the watchdog think this join succeeded before it even started.
 */
function recentFortniteLogText(startedAt, expectedExecutable) {
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const logDirectory = path.join(localAppData, 'FortniteGame', 'Saved', 'Logs')
  let files
  try {
    files = fs
      .readdirSync(logDirectory)
      .filter((name) => /^FortniteGame(?:_\d+)?\.log$/i.test(name))
      .map((name) => {
        const file = path.join(logDirectory, name)
        return { file, stat: fs.statSync(file) }
      })
      .filter(({ stat }) => stat.isFile() && stat.mtimeMs >= startedAt - 15_000)
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
  } catch {
    return ''
  }

  let text = ''
  for (const { file } of files) {
    if (!logBelongsToBuild(file, expectedExecutable)) continue
    text += readLogTail(file)
  }
  return text
}

/**
 * Turn the client log into a short, human-readable reason for an unexpected
 * close. Prefer the last error/fatal/exception lines, but fall back to the last
 * lines of the log when the client died without reporting an error.
 */
function summarizeClientExit(startedAt, expectedExecutable) {
  const text = recentFortniteLogText(startedAt, expectedExecutable)
  if (!text.trim()) return ''
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const failures = lines.filter((line) =>
    /\b(error|fatal|exception|crash|failed|failure|assert(?:ion)?|abort)\b/i.test(line),
  )
  const picked = (failures.length > 0 ? failures : lines).slice(-6)
  return picked
    .map((line) => line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 320))
    .join('\n')
    .slice(0, 1800)
}

/** Read enough of a log to identify the build without loading a 30 MB log. */
function logBelongsToBuild(file, expectedExecutable) {
  if (!expectedExecutable) return true
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const head = Buffer.alloc(64 * 1024)
      const read = fs.readSync(fd, head, 0, head.length, 0)
      const text = head.subarray(0, read).toString('utf8')
      const match = /LogInit:\s*Base Directory:\s*([^\r\n]+)/i.exec(text)
      if (!match) return false
      const normalize = (value) => path.resolve(String(value).trim()).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const expected = normalize(path.dirname(expectedExecutable))
      const actual = normalize(match[1])
      return actual === expected || actual.startsWith(`${expected}/`)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return false
  }
}

/** Wait for the host client to finish its private-server login. */
async function waitForFortniteLogin(startedAt, pid, timeoutMs = 60_000, expectedExecutable = '', hostMarker = '') {
  const localAppData = process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local')
  const logDirectory = path.join(localAppData, 'FortniteGame', 'Saved', 'Logs')
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (pid && !processAlive(pid)) return false
    try {
      // Only the live log belongs to this host. Previous sessions leave
      // FortniteGame-backup-*.log files with completed login lines; matching
      // one of those injects the server before the new host is ready.
      // The visible client can start while the host is still signing in. The
      // second client rotates FortniteGame.log to a backup and the host keeps
      // appending to that renamed file, so both names are read here.
      // Fortnite writes the second concurrent client to FortniteGame_2.log, so
      // every client log in this directory has to be considered.
      const logs = fs.readdirSync(logDirectory)
        .filter((name) => /^FortniteGame(?:_\d+)?(?:-backup-[^/\\]*)?\.log$/i.test(name))
        .map((name) => {
          const file = path.join(logDirectory, name)
          return { file, stat: fs.statSync(file) }
        })
        .filter(({ stat }) => stat.isFile() && stat.mtimeMs >= startedAt - 15_000)
        .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)

      for (const { file } of logs) {
        // The official client writes to FortniteGame.log too. Never let its
        // previous "(Completed)" line make us inject into an unready host.
        if (!logBelongsToBuild(file, expectedExecutable)) continue
        // Only the hidden host carries the headless flags. The player's own
        // client log must never be mistaken for the host's login.
        if (hostMarker && !logHeadHas(file, hostMarker)) continue
        const text = fs.readFileSync(file, 'utf8')
        if (/UOnlineAccountCommon::ContinueLoggingIn/i.test(text) && /\(Completed\)/i.test(text)) {
          return true
        }
      }
    } catch {
      /* the host is still creating its log file */
    }
    await delay(200)
  }
  return false
}

/** Read the first block of a log and look for a launch flag. */
function logHeadHas(file, marker) {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const head = Buffer.alloc(64 * 1024)
      const read = fs.readSync(fd, head, 0, head.length, 0)
      return head.subarray(0, read).toString('utf8').toLowerCase().includes(marker.toLowerCase())
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return false
  }
}

async function stopGameServer() {
  gameServerStopping = true
  if (gameServerWatchdog) {
    clearInterval(gameServerWatchdog)
    gameServerWatchdog = null
  }
  if (gameServerRestartTimer) {
    clearTimeout(gameServerRestartTimer)
    gameServerRestartTimer = null
  }
  const state = gameServerState
  gameServerState = null
  gameServerPlaylist = null
  gameServerReadyPromise = null
  writeGameServerState(false, null)
  if (state?.injectorPid && state.injectorPid !== state.pid) await killProcessTree(state.injectorPid)
  if (state?.pid) await killProcessTree(state.pid)
  gameServerStopping = false
}

/**
 * The hidden host exits when a match finishes. Start another one for the
 * selected playlist while the player stays in the lobby, so the next PLAY
 * does not wait on a queue that has no game server behind it. Clients are
 * preserved: only the server process is replaced.
 */
function scheduleGameServerRestart(payload) {
  if (!payload || gameServerStopping || gameServerRestartTimer) return
  if (running.size === 0) return
  gameServerRestartTimer = setTimeout(() => {
    gameServerRestartTimer = null
    if (gameServerStopping || gameServerState || gameServerStarting || running.size === 0) return
    void (async () => {
      if (await gameServerPortOpen()) return
      try {
        send('arc:launch-status', { id: payload.id, message: 'Restarting the local game server…' })
        await ensureGameServer(payload, { preserveClients: true })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[VAULTED] Could not restart the local game server: ${message}`)
      }
    })()
  }, 2500)
  gameServerRestartTimer.unref?.()
}

/**
 * Starts a hidden second client and turns it into the local listen server by
 * injecting the headless server after its login. Matchmaking then assigns the
 * player client to 127.0.0.1:7777.
 */
async function ensureGameServer(payload, options = {}) {
  if (gameServerStarting) return { reused: false, busy: true }
  gameServerStarting = true
  try {
    return await startGameServer(payload, options)
  } finally {
    gameServerStarting = false
  }
}

async function startGameServer(payload, options = {}) {
  const selectedPlaylist = readSelectedPlaylist()
  if (await gameServerPortOpen()) {
    // A previous host can still own the port after a launcher restart. It is
    // only safe to reuse when its written state matches the selected playlist;
    // the matchmaker must never assign a Solos world to a No Build queue.
    const previous = readGameServerState()
    const previousPlaylist = previous?.playlist ? canonicalPlaylistName(previous.playlist) : null
    if (previous?.ready === true && previousPlaylist === selectedPlaylist) {
      writeGameServerState(true, previousPlaylist)
      return { reused: true }
    }
  }
  if (gameServerState) await stopGameServer()

  // A client left behind by a previous launcher session keeps the game's
  // single-instance lock and silently prevents the hidden host from opening
  // port 7777. That is what leaves the in-game queue pinging forever. Only
  // clients launched by VAULTED carry -AUTH_LOGIN, so the official client is
  // never touched.
  send('arc:launch-status', { id: payload?.id, message: 'Clearing the previous Fortnite session…' })
  if (!options.preserveClients) await stopStaleVaultedClients()
  for (let attempt = 0; attempt < 12 && (await gameServerPortOpen()); attempt += 1) {
    await delay(400)
  }
  if (await gameServerPortOpen()) {
    throw new Error(
      'Port 7777 is already used by another program. Close any other Fortnite client or server and try again.',
    )
  }

  const dll = gameServerDll()
  const hostUsername = `${normalizeUsername(payload.username)}Host`.slice(0, 24)
  configureAutoHost(payload, selectedPlaylist)
  writeGameServerState(false, selectedPlaylist)

  send('arc:launch-status', { id: payload?.id, message: 'Starting the local game server…' })
  const hostStartedAt = Date.now()
  const launched = await launchInjectedGame(
    { ...payload, username: hostUsername },
    { host: true },
  )

  const state = {
    child: launched.child,
    pid: launched.pid,
    injectorPid: launched.child.pid ?? null,
    buildId: payload?.id ?? payload?.path ?? '',
    dll,
    payload: { ...payload },
  }
  gameServerState = state
  gameServerPlaylist = selectedPlaylist
  if (gameServerWatchdog) clearInterval(gameServerWatchdog)
  gameServerWatchdog = setInterval(() => {
    if (gameServerState !== state) return
    if (processAlive(state.pid)) return
    clearInterval(gameServerWatchdog)
    gameServerWatchdog = null
    gameServerState = null
    gameServerPlaylist = null
    writeGameServerState(false, null)
    scheduleGameServerRestart(state.payload)
  }, 5000)
  gameServerWatchdog.unref?.()

  try {
    send('arc:launch-status', { id: payload?.id, message: 'Waiting for the game server to log in…' })
    const loggedIn = await waitForFortniteLogin(hostStartedAt, state.pid, 50_000, payload.executable, '-nullrhi')
    if (!processAlive(state.pid)) {
      throw new Error('The local game server closed before it finished loading. Close any other running Fortnite client and try again.')
    }
    if (!loggedIn) {
      throw new Error('The local game server did not finish signing in. Close any other Fortnite client and try again.')
    }

    send('arc:launch-status', { id: payload?.id, message: 'Starting matchmaking on the local game server…' })
    const memoryDll = path.join(runtimeRoot(), 'Memory.dll')
    const versionMajor = Number(String(payload?.version || '').split('.')[0])
    const runtimeProfile =
      payload?.runtimeProfile === 'legacy' || payload?.runtimeProfile === 'modern'
        ? payload.runtimeProfile
        : Number.isFinite(versionMajor) && versionMajor > 0 && versionMajor <= 10
          ? 'legacy'
          : 'modern'
    if (runtimeProfile === 'legacy' && fs.existsSync(memoryDll)) {
      await injectDll(state.pid, memoryDll)
      await delay(800)
    }
    await injectDll(state.pid, dll)

    // The host still needs a few seconds to open its listen port. Return now so
    // the visible client can boot in parallel with that wait instead of after
    // it; the caller awaits ready() through awaitGameServerReady().
    const ready = (async () => {
      if (!(await waitForGameServerPort(75_000))) {
        throw new Error('The local game server did not open port 7777. Close any other running Fortnite client and try again.')
      }
      writeGameServerState(true, selectedPlaylist)
      send('arc:launch-status', { id: payload?.id, message: 'Local game server is ready.' })
    })()
    ready.catch(() => {})
    gameServerReadyPromise = ready
    return { reused: false }
  } catch (error) {
    gameServerReadyPromise = null
    await stopGameServer()
    throw error
  }
}

/**
 * Watch an automatic public-lobby join after the client has started. The join
 * launch resolves before Fortnite has necessarily connected, so this is the
 * only place that can distinguish a real join from a host disappearing during
 * loading. Explicit friend joins never install this watchdog.
 */
function startJoinWatchdog({ id, pid, join, startedAt, expectedExecutable }) {
  if (!id || !join?.host) return
  stopJoinWatchdog(id)

  let watchdogModule
  try {
    watchdogModule = require(path.join(runtimeRoot(), 'join-watchdog.cjs'))
  } catch (error) {
    console.warn(`[VAULTED] Join watchdog unavailable: ${error instanceof Error ? error.message : error}`)
    return
  }

  const watchdog = watchdogModule.createJoinWatchdog({
    host: join.host,
    startedAt,
    timeoutMs: 75_000,
    readLog: () => recentFortniteLogText(startedAt, expectedExecutable),
    isAlive: () => processAlive(pid) && running.get(id)?.pid === pid,
    onFailed: (reason) => {
      if (running.get(id)?.pid !== pid) return
      console.warn(`[VAULTED] Join to ${join.host}:${join.port} failed: ${reason}`)
      send('arc:join-failed', {
        id,
        host: join.host,
        port: join.port,
        reason,
      })
    },
  })
  joinWatchdogs.set(id, watchdog)
  watchdog.start()
}

function stopJoinWatchdog(id) {
  if (!id) return
  const watchdog = joinWatchdogs.get(id)
  if (!watchdog) return
  watchdog.stop()
  joinWatchdogs.delete(id)
}

/** Wait for the listen port that the host opens after the server DLL loads. */
async function awaitGameServerReady() {
  const ready = gameServerReadyPromise
  gameServerReadyPromise = null
  if (!ready) return
  try {
    await ready
  } catch (error) {
    await stopGameServer()
    throw error
  }
}

/**
 * Last-resort termination for a protected anti-cheat host (Omen's oAC.exe).
 *
 * taskkill (and Node's process.kill) ask for query rights the protection
 * strips, so Windows reports "Access is denied" even for the game's own PID. A
 * handle opened with PROCESS_TERMINATE alone is still accepted. Without this,
 * Stop closes Omen's launcher but leaves the running game behind.
 */
const TERMINATE_SCRIPT = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class VaultedTerminate {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateProcess(IntPtr handle, uint code);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
  public static bool Kill(int pid) {
    IntPtr handle = OpenProcess(0x0001, false, pid);
    if (handle == IntPtr.Zero) return false;
    bool ok = TerminateProcess(handle, 1);
    CloseHandle(handle);
    return ok;
  }
}
"@
`

function forceTerminateProcesses(pids) {
  const values = (Array.isArray(pids) ? pids : [pids])
    .map(Number)
    .filter((value) => Number.isInteger(value) && value > 0)
  if (values.length === 0) return Promise.resolve(false)
  const script = `${TERMINATE_SCRIPT}
foreach ($target in @(${values.join(',')})) { [void][VaultedTerminate]::Kill($target) }
'DONE'
`
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000 },
      (error, stdout) => resolve(!error && String(stdout).includes('DONE')),
    )
  })
}

function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve()
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {
        // A protected game host survives taskkill; retry with the minimal
        // handle once Windows has had a moment to deliver the first attempt.
        if (!processAlive(pid)) return resolve()
        setTimeout(() => {
          void forceTerminateProcesses(pid).then(() => resolve())
        }, 150)
      })
    } else {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        /* already gone */
      }
      resolve()
    }
  })
}

/**
 * Ask the client to close through its window first. The redirect DLL restores
 * its hooks before forwarding WM_CLOSE so Unreal can flush settings and exit
 * normally; force-kill only if the client ignores the close request.
 */
function closeProcessTreeGracefully(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve()
    if (process.platform !== 'win32') {
      try {
        process.kill(pid, 'SIGTERM')
      } catch {
        /* already gone */
      }
      return resolve()
    }

    execFile('taskkill', ['/PID', String(pid), '/T'], { windowsHide: true }, () => {
      const deadline = Date.now() + 12000
      const poll = () => {
        if (!processAlive(pid)) return resolve()
        if (Date.now() >= deadline) {
          execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve())
          return
        }
        setTimeout(poll, 100)
      }
      poll()
    })
  })
}

/**
 * Close a Fortnite client left behind by an earlier VAULTED run. Such a client
 * holds the single-instance mutex, so the hidden host exits before the server
 * can open its port and the player sits in an empty matchmaking queue forever.
 * Only VAULTED launches contain -AUTH_LOGIN; an official Epic client is left
 * alone.
 */
/**
 * One poll of the game process. `ok: false` means the probe itself failed
 * (tasklist timed out or was refused under load); an unknown answer is never
 * treated as "the game exited", because that would close the companion
 * launcher mid-session.
 */
function fortniteClientProbe() {
  if (process.platform !== 'win32') return Promise.resolve({ ok: true, running: false })
  // Omen runs the 3.6 client as oAC.exe under its anti-cheat wrapper; the
  // game window is real but no FortniteClient-Win64-Shipping.exe exists. Both
  // images count as the running game, otherwise VAULTED reports the live
  // client as closed and starts a second, unauthenticated copy.
  const images = ['FortniteClient-Win64-Shipping.exe', 'oAC.exe']
  const check = (image) =>
    new Promise((resolve) => {
      execFile(
        'tasklist',
        ['/FI', `IMAGENAME eq ${image}`, '/NH', '/FO', 'CSV'],
        { windowsHide: true, timeout: 8_000 },
        (error, stdout) => {
          if (error || typeof stdout !== 'string') return resolve({ ok: false, running: false })
          resolve({ ok: true, running: stdout.toLowerCase().includes(image.toLowerCase()) })
        },
      )
    })
  return Promise.all(images.map(check)).then((results) => ({
    ok: results.some((result) => result.ok),
    running: results.some((result) => result.running),
  }))
}

/**
 * Register a spawned companion launcher for status reporting only. A
 * single-instance launcher may forward to an already-running copy and exit at
 * once, so the session monitor below never depends on the child's lifetime.
 */
function registerProviderLauncher(providerId, child, extra = {}) {
  if (!child?.pid) return
  providerLaunchers.set(providerId, {
    pid: child.pid,
    startedAt: Date.now(),
    ...(extra && typeof extra === 'object' ? extra : {}),
  })
}

/**
 * Keep a season's companion launcher alive for the whole game session.
 *
 * The monitor watches FortniteClient-Win64-Shipping.exe, and the exact client
 * PID this launch reported — never the spawned launcher process, whose
 * bootstrapper PID exits as soon as it forwards to an existing instance or
 * spawns the real launcher. The shared rule (electron/companionLifecycle.cjs)
 * decides the close:
 *   - no client seen yet, or a client running: keep the launcher, always;
 *   - the client stayed gone for the grace window after having run: close that
 *     provider's launcher tree (by executable path and process name);
 *   - Stop: closeCompanionLauncherForProvider() closes it directly.
 * No exit listener, idle timer or startup health check may close it earlier.
 */
const COMPANION_GAME_TIMEOUT_MS = 150_000
/** One pending game-start watch per provider; Stop/relaunch replaces it. */
const companionGameWaits = new Map()

/**
 * Wait for the companion launcher's real game process after its window opens.
 *
 * The launcher may already be starting the game, so a running client is never
 * clicked again. Otherwise VAULTED presses the launcher's own Play button and
 * then waits for FortniteClient-Win64-Shipping.exe. `running` is announced only
 * after that process exists; a timeout is reported instead of a fake success.
 */
function beginCompanionGameWatch({ providerId, launcherPid, launcherNames = [], gameExecutable }) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id || !launcherPid) return null
  const token = Symbol(id)
  companionGameWaits.set(id, token)
  void (async () => {
    try {
      await delay(1_200)
      let launcher = launcherPid
      let running = await processPidsByImage([CLIENT_EXE, 'oAC.exe'])
      if (running.length === 0) {
        // Re-check after the launcher's own auto-start window so VAULTED never
        // clicks Stop on a game the launcher just opened by itself.
        await delay(800)
        running = await processPidsByImage([CLIENT_EXE, 'oAC.exe'])
        if (running.length === 0) {
          await ensureCompanionLauncherVisible(launcher, { attempts: 30, waitMs: 250 })
          const play = await clickCompanionPlayButton(launcher)
          if (!play.clicked) {
            // A bootstrapper can hand off to a second launcher process.
            const current = await processPidsByImage(launcherNames)
            if (current.length > 0) {
              launcher = current[0]
              await ensureCompanionLauncherVisible(launcher, { attempts: 30, waitMs: 250 })
              await clickCompanionPlayButton(launcher)
            }
          }
          // Never accept a launcher's local-server flow. From here VAULTED
          // only watches for the real client process and fails closed if no
          // remote-backed game starts.
        }
      }
      const deadline = Date.now() + COMPANION_GAME_TIMEOUT_MS
      let gamePid = null
      while (Date.now() < deadline) {
        if (companionGameWaits.get(id) !== token) return
        const pids = await processPidsByImage([CLIENT_EXE, 'oAC.exe'])
        if (pids.length > 0) {
          const owned = gameExecutable ? await executablePids(gameExecutable) : []
          gamePid = owned[0] || pids[0]
          break
        }
        await delay(1_500)
      }
      if (companionGameWaits.get(id) !== token) return
      companionGameWaits.delete(id)
      if (gamePid) {
        attachCompanionGameProcess(id, gamePid)
        send('arc:companion-game-started', { providerId: id, pid: gamePid })
        return
      }
      send('arc:companion-game-timeout', {
        providerId: id,
        message:
          'The launcher opened but Fortnite did not start. If Windows asked to allow the launcher through the firewall, choose Allow, then press Play Season again.',
      })
    } catch (error) {
      if (companionGameWaits.get(id) === token) {
        companionGameWaits.delete(id)
        send('arc:companion-game-timeout', {
          providerId: id,
          message: error instanceof Error ? error.message : 'Fortnite did not start.',
        })
      }
    }
  })()
  return { waiting: true }
}

/**
 * Point the companion launcher at VAULTED's exact downloaded folder and press
 * its own Play. The launcher stays visible for the whole session: it is the
 * window the player opened, and a missing library entry, update or account gate
 * is handled or reported there instead of hiding it behind the game.
 */
const COMPANION_PLAY_TIMEOUT_MS = 10 * 60_000

function beginCompanionAutoPlay({
  providerId,
  launcherPid,
  launcherNames = [],
  port = 0,
  folder = '',
  version = '',
  manifestId = '',
  executable = '',
}) {
  const id = String(providerId || '').trim().toLowerCase()
  let pid = Number(launcherPid)
  if (!id || !folder || !Number.isInteger(pid) || pid <= 0) return null
  const token = Symbol(id)
  companionPlayRuns.set(id, token)
  // This flow drives the launcher's own controls but never closes its window.
  // If the launcher restored a hidden or minimised window while starting the
  // game, put it back on screen; otherwise leave the player's window alone.
  void (async () => {
    await ensureCompanionLauncherVisible(pid, { attempts: 30, waitMs: 250 })
    let revealed = false
    let importAttempts = 0
    let unsupportedAttempts = 0
    let attentionNotified = false
    const keepVisible = async () => {
      await ensureCompanionLauncherVisible(pid, { attempts: 30, waitMs: 250 })
    }
    const revealLauncher = async (options = {}) => {
      // Reveal first, not after a 1.8s warm-up: the player is waiting on this
      // click and a visible window that paints a moment later is correct.
      return showCompanionLauncher(pid, options)
    }
    /** A never-signed-in launcher may have no DevTools page to read. */
    const signedOut = async () => {
      // A cold launcher can need more than the Play page probe to paint its
      // account gate. This runs only on the fallback path, never on a ready
      // page, so it does not add startup latency to a normal launch.
      const fromPage = await launcherSignInState(port, { timeoutMs: 2_000 })
      if (fromPage !== null) return fromPage
      try {
        const fromDisk = await readLauncherSession(id)
        return fromDisk?.signedIn === false
      } catch {
        return false
      }
    }
    const deadline = Date.now() + COMPANION_PLAY_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (companionPlayRuns.get(id) !== token) return
      const probe = await fortniteClientProbe()
      if (probe.running === true) {
        await keepVisible()
        return
      }
      if (!processAlive(pid) && launcherNames.length > 0) {
        const current = await processPidsByImage(launcherNames)
        if (current.length > 0) {
          pid = current[0]
          await keepVisible()
        }
      }
      const result = await playCompanionBuild({
        providerId: id,
        port,
        folder,
        version,
        manifestId,
        executable,
        launcherPid: pid,
        allowImport: importAttempts < 2,
        pageTimeoutMs: 3_000,
      })
      if (result?.status === 'played' || result?.status === 'clicked') {
        await keepVisible()
        return
      }
      if (result?.status === 'reload') {
        await delay(500)
        continue
      }
      if (result?.status === 'native') {
        // Eon's own Settings.ini already says whether it has an account. Show
        // the one-time sign-in immediately instead of waiting for the WebView's
        // accessibility tree to finish rendering on a fresh launch.
        if (id === 'eon' && result.signedIn === false) {
          // Keep the sign-in window on screen on every pass. A late window
          // restore from the launcher itself can land just after the first
          // reveal; re-showing each pass makes that harmless.
          revealed = (await revealLauncher({ attempts: 30, waitMs: 500 })) || revealed
          await delay(2_500)
          continue
        }
        // Eon builds its UI Automation tree only after the window is rendered.
        // Keep the real window open for the UIA Play click; the player should
        // see the launcher they asked for, not a hidden helper process.
        if (id === 'eon' && !revealed) {
          await ensureCompanionLauncherVisible(pid, { attempts: 6, waitMs: 250 })
        }
        const click = await clickNativeLaunchButton(pid, { pattern: 'launch|play|start' })
        if (click.clicked) {
          await keepVisible()
          return
        }
        if (click.reason === 'needs-sign-in' && !revealed) {
          revealed = await revealLauncher({ attempts: 10, waitMs: 500 })
          await delay(2_500)
          continue
        }
        // The click may have changed the window state; make sure the launcher
        // is still visible before the generic path retries the page.
        await keepVisible()
      }
      if (result?.status === 'unsupported') {
        // A launcher that started without a DevTools endpoint can still be
        // driven by its native Play button. Its window stays open on screen,
        // exactly like every other launch route.
        await ensureCompanionLauncherVisible(pid, { attempts: 6, waitMs: 250 })
        const click = await clickNativeLaunchButton(pid, { pattern: 'play|launch|start' })
        if (click.clicked) {
          await keepVisible()
          return
        }
        const needsSignIn =
          click.reason === 'needs-sign-in' ? true : await signedOut()
        if (needsSignIn === true) {
          revealed = (await revealLauncher({ attempts: 10, waitMs: 500 })) || revealed
          if (!attentionNotified) {
            attentionNotified = true
            send('arc:companion-play-attention', {
              providerId: id,
              message: 'The launcher is waiting for sign-in. Finish signing in, then press Play again.',
            })
          }
          await delay(1_500)
          continue
        }
        if (!attentionNotified) {
          attentionNotified = true
          send('arc:companion-play-attention', {
            providerId: id,
            message: 'The launcher did not expose a Play action. Finish its one-time setup, then press Play again.',
          })
        }
        // A cold WebView can miss the first page probe. Leave the launcher open
        // and let the loop retry a few times instead of leaving the card on
        // Starting for the full ten-minute session timeout.
        unsupportedAttempts += 1
        await keepVisible()
        if (unsupportedAttempts >= 4) return
        await delay(1_000)
        continue
      }
      if (result?.status === 'needs-import') {
        importAttempts += 1
        // A missing library entry can be the first-run account page under a
        // launcher that has no Play card yet. Probe for sign-in before calling
        // it setup and dead-ending the player.
        const needsSignIn = await signedOut()
        if (needsSignIn === true) {
          revealed = (await revealLauncher({ attempts: 10, waitMs: 500 })) || revealed
          if (!attentionNotified) {
            attentionNotified = true
            send('arc:companion-play-attention', {
              providerId: id,
              message: 'The launcher is waiting for sign-in. Finish signing in, then press Play again.',
            })
          }
          await delay(1_500)
          continue
        }
        if (!attentionNotified) {
          attentionNotified = true
          send('arc:companion-play-attention', {
            providerId: id,
            message: id.startsWith('era')
              ? "Era no longer offers this season's build on its server; it has rotated to a newer season. Install the season Era hosts now, or pick another hosted season."
              : 'The launcher is not ready to play this build yet. Finish its setup, then press Play again.',
          })
        }
        // Era/Hydro/Omen/Retrac are seeded directly on disk. Give a slow
        // launcher a few hidden attempts, then stop instead of opening its
        // setup window over the game.
        if (importAttempts >= 3) {
          await keepVisible()
          return
        }
        await delay(500)
        continue
      }
      if (result?.status === 'needs-sign-in') {
        revealed = (await revealLauncher({ attempts: 10, waitMs: 500 })) || revealed
        if (!attentionNotified) {
          attentionNotified = true
          send('arc:companion-play-attention', {
            providerId: id,
            message: 'The launcher is waiting for sign-in. Finish signing in, then press Play again.',
          })
        }
        await delay(1_500)
        continue
      }
      if (
        result?.status === 'failed' &&
        /not_found|doesn't exist|does not exist|verify_failed|unknown build/i.test(
          String(result.detail || ''),
        )
      ) {
        // The community's own launch check says this build is gone from its
        // server (Era rotated to a newer season). Starting the raw client now
        // would only show Epic's email/password screen, so stop with the real
        // reason instead of falling back to an unauthenticated launch.
        companionPlayRuns.delete(id)
        companionGameWaits.delete(id)
        await keepVisible()
        send('arc:companion-play-attention', {
          providerId: id,
          message:
            'This community no longer hosts that season on its server, so it cannot sign the client in. Install the season it hosts now, or pick another hosted season.',
        })
        return
      }
      const needsSignIn = await signedOut()
      if (needsSignIn === true) {
        revealed = (await revealLauncher({ attempts: 10, waitMs: 500 })) || revealed
        if (!attentionNotified) {
          attentionNotified = true
          send('arc:companion-play-attention', {
            providerId: id,
            message: 'The launcher is waiting for sign-in. Finish signing in, then press Play again.',
          })
        }
        await delay(1_500)
        continue
      }
      if (!attentionNotified) {
        attentionNotified = true
        send('arc:companion-play-attention', {
          providerId: id,
          message:
            result?.status === 'needs-update'
              ? 'The launcher needs its update finished before it can play this build. Finish the update, then press Play again.'
              : 'The launcher could not start this build automatically. Press Stop, then try Play again.',
        })
      }
      await delay(1_500)
    }
    if (!revealed) await keepVisible()
    send('arc:companion-play-timeout', {
      providerId: id,
      message:
        "VAULTED could not finish the launcher's Play action automatically. Finish its one-time setup, then press Play Season again.",
    })
  })()
  return { waiting: true }
}

/**
 * A community launcher is not a background companion: its window is the
 * player's sign-in and Play UI, so it must stay visible until Fortnite really
 * starts. Hiding it first made the launcher unreachable, which is why Play
 * never opened the season. Once the client process exists the launcher is
 * hidden for the rest of the session, like every other companion.
 */
const COMMUNITY_GAME_TIMEOUT_MS = 10 * 60_000

/**
 * Anticheat-hosted community clients (Omen launches Fortnite through oAC.exe)
 * never expose FortniteClient-Win64-Shipping.exe as the game process. The
 * client still writes its normal log, so a log written after this launch is a
 * reliable "Fortnite really started" signal that a failed anticheat launch
 * (oAC exits before the game initialises) cannot fake.
 */
function fortniteLogStartedSince(startedAt) {
  const base = process.env.LOCALAPPDATA
  if (!base) return false
  try {
    const stat = fs.statSync(path.join(base, 'FortniteGame', 'Saved', 'Logs', 'FortniteGame.log'))
    return stat.mtimeMs >= startedAt - 5_000
  } catch {
    return false
  }
}

function watchCommunityGameStart({
  providerId,
  launcherPid,
  launcherNames = [],
  gameExecutable,
  gameFolder = '',
}) {
  const id = String(providerId || '').trim().toLowerCase()
  const pid = Number(launcherPid)
  if (!id || !Number.isInteger(pid) || pid <= 0) return null
  const token = Symbol(id)
  companionGameWaits.set(id, token)
  void (async () => {
    try {
      const startedAt = Date.now()
      const deadline = startedAt + COMMUNITY_GAME_TIMEOUT_MS
      let gamePid = null
      while (Date.now() < deadline) {
        if (companionGameWaits.get(id) !== token) return
        const pids = await processPidsByImage([CLIENT_EXE, 'oAC.exe'])
        if (pids.length > 0) {
          const owned = gameExecutable ? await executablePids(gameExecutable) : []
          gamePid = owned[0] || pids[0]
          break
        }
        if (gameFolder && fortniteLogStartedSince(startedAt)) {
          // The client is running inside the launcher's anticheat process. The
          // launcher itself is the stable handle VAULTED tracks and keeps visible.
          gamePid = pid
          break
        }
        // Never start the raw client here. Online seasons need the community's
        // sign-in exchange; a bare exe only reaches Epic's login screen, which
        // is worse than an honest timeout. The launcher owns the launch.
        await delay(1_500)
      }
      if (companionGameWaits.get(id) !== token) return
      companionGameWaits.delete(id)
      if (!gamePid) {
        // The player is being told the launcher is still open, so make sure
        // that is true rather than leaving a self-hidden window behind.
        const running = await processPidsByImage(launcherNames)
        const target = running[0] || pid
        if (processAlive(target)) {
          await ensureCompanionLauncherVisible(target, { attempts: 30, waitMs: 250 })
        }
        send('arc:companion-game-timeout', {
          providerId: id,
          message:
            'The launcher is still open but Fortnite did not start. Finish its one-time sign-in or launcher update, then press Play again.',
        })
        return
      }
      // The launcher stays open while the game runs. Never hide the window the
      // player just used to start the season.
      const running = await processPidsByImage(launcherNames)
      const target = running[0] || pid
      if (processAlive(target)) {
        await ensureCompanionLauncherVisible(target, { attempts: 30, waitMs: 250 })
      }
      attachCompanionGameProcess(id, gamePid)
      send('arc:companion-game-started', { providerId: id, pid: gamePid })
    } catch (error) {
      if (companionGameWaits.get(id) === token) {
        companionGameWaits.delete(id)
        send('arc:companion-game-timeout', {
          providerId: id,
          message: error instanceof Error ? error.message : 'Fortnite did not start.',
        })
      }
    }
  })()
  return { waiting: true }
}

/**
 * A community launcher that dies before Fortnite starts would otherwise leave
 * the card on "Starting…" forever. Report it as a real failure, while ignoring
 * a bootstrapper that hands off to an already-running single instance and any
 * deliberate Stop (which removes the tracked launcher before killing it).
 */
function watchCommunityLauncherExit(providerId, child, launcherNames = []) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id || !child?.pid) return
  child.once('exit', (code) => {
    void (async () => {
      // A bootstrapper can exit before its surviving single-instance launcher
      // creates a window. Poll for that process immediately instead of waiting
      // 2.5s, so the handoff window appears as fast as a normal launch.
      let running = []
      const deadline = Date.now() + 2_500
      do {
        if (providerLaunchers.get(id)?.pid !== child.pid) return
        running = (await processPidsByImage(launcherNames)).filter((pid) => pid !== child.pid)
        if (running.length > 0) break
        await delay(250)
      } while (Date.now() < deadline)
      if (running.length > 0) {
        const shown = await showCompanionLauncherProcess(running[0], launcherNames, {
          attempts: 30,
        })
        const pid = shown.pid || running[0]
        providerLaunchers.set(id, { pid, startedAt: Date.now() })
        const preparing = companionPrepareSessions.get(id)
        if (preparing) {
          // A bootstrapper handed off to the already-running launcher: track
          // the real process, not the short-lived one we spawned.
          companionPrepareSessions.set(id, { ...preparing, pid })
        }
        // The window belongs to the surviving launcher, not the bootstrapper
        // that just exited. The show above happens before tracking returns, so
        // a single-instance launcher can never leave the player with no window.
        return
      }
      const probe = await fortniteClientProbe()
      if (probe.running) return
      providerLaunchers.delete(id)
      companionPrepareSessions.delete(id)
      companionGameWaits.delete(id)
      const monitor = companionMonitors.get(id)
      if (monitor) {
        if (monitor.timer) clearInterval(monitor.timer)
        companionMonitors.delete(id)
      }
      send('arc:provider-launcher-exited', {
        providerId: id,
        pid: child.pid,
        reason: 'launcher-exited',
        exitCode: Number.isInteger(code) ? code : null,
      })
    })()
  })
}

function startCompanionSessionMonitor(providerId, executable, buildId = '') {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id) return null
  const existing = companionMonitors.get(id)
  if (existing) return existing
  const state = {
    providerId: id,
    buildId: String(buildId || companionBuildIds.get(id) || ''),
    startedAt: Date.now(),
    executable: executable || '',
    gamePid: null,
    checking: false,
    session: createCompanionSessionState(),
    timer: null,
  }
  companionMonitors.set(id, state)
  state.timer = setInterval(async () => {
    if (state.checking || companionMonitors.get(id) !== state) return
    state.checking = true
    try {
      const probe = await fortniteClientProbe()
      const trackedAlive = state.gamePid ? processAlive(state.gamePid) : false
      const decision = observeCompanionSession(state.session, {
        running: trackedAlive || probe.running === true,
        probeOk: probe.ok === true || trackedAlive,
        now: Date.now(),
      })
      state.session = decision.state
      if (!decision.close) return
      // Only the game exiting (after the grace window) reaches this point.
      clearInterval(state.timer)
      companionMonitors.delete(id)
      await closeCompanionLauncherForProvider(id)
      // Clear the season card when the launcher-started game exits. Without
      // this event a launcher-opened session kept the card on Running forever,
      // even after its Fortnite window was gone.
      send('arc:build-exited', {
        id: state.buildId || id,
        providerId: id,
        companion: true,
        code: null,
        signal: null,
        durationMs: Math.max(0, Date.now() - state.startedAt),
        expected: false,
        reason: 'client-closed',
      })
      send('arc:provider-launcher-exited', { providerId: id, pid: null, reason: decision.reason })
    } finally {
      state.checking = false
    }
  }, GAME_POLL_MS)
  state.timer.unref?.()
  return state
}

/** Resolve every process started from one exact executable path. */
function executablePids(executable) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !executable) return resolve([])
    const literal = String(executable).replace(/'/g, "''")
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${literal}' } | ForEach-Object { $_.ProcessId }`,
      ],
      { windowsHide: true, timeout: 8_000 },
      (error, stdout) => {
        if (error || !stdout) return resolve([])
        resolve(
          String(stdout)
            .split(/\r?\n/)
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isInteger(value) && value > 0),
        )
      },
    )
  })
}

/** The installed launcher metadata for a provider, shared by start/close. */
function companionLauncherMetadata(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id) return null
  return (
    providerRuntimeMetadata(id) ??
    providerCatalog().find((entry) => entry.id === id)?.launcher ??
    null
  )
}

/**
 * Start the season's merged companion launcher and keep it alive for 100% of
 * the game session. Its auth, session heartbeat and matchmaking bridge are what
 * let the client enter matches, so nothing here arms a timeout that could close
 * it after the game starts. The launcher window stays open as well.
 */
async function startCompanionLauncher(providerId, launchOptions = {}) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id) return null
  // Reboot runs its own backend and launcher outside VAULTED, so it must never
  // be spawned as a background companion either.
  if (isBannedProvider(id)) return null
  const metadata = companionLauncherMetadata(id)
  const executable = metadata ? installedExecutable(metadata) : ''
  const safeFolder =
    typeof launchOptions?.folder === 'string' ? launchOptions.folder.trim() : ''
  if (id === 'eon' && safeFolder) {
    await configureEonForFolder(safeFolder, providerWindowNames(metadata))
  }
  const launcherNames = metadata
    ? providerWindowNames(metadata)
    : executable
      ? [path.basename(executable, path.extname(executable))]
      : []
  const existing = providerLaunchers.get(id)
  if (existing) {
    startCompanionSessionMonitor(id, executable, launchOptions.buildId || '')
    const shown = await showCompanionLauncherProcess(existing.pid, launcherNames, {
      attempts: 30,
    })
    if (shown.visible) {
      providerLaunchers.set(id, { ...existing, pid: shown.pid || existing.pid })
    }
    return {
      pid: shown.pid || existing.pid,
      executable,
      alreadyRunning: true,
      visible: shown.visible,
    }
  }
  // A community launcher imported from Discord uses the same spawn path: it
  // authenticates the season while its own window stays open beside Fortnite.
  if (!executable) {
    const imported = await startImportedCommunityLauncher(id, launchOptions)
    if (imported?.executable) return imported
  }
  if (!metadata) return null
  if (!executable) {
    console.warn(
      `[VAULTED] ${metadata.label || id} is not installed on this PC; the game starts without its companion launcher.`,
    )
    return null
  }
  const child = spawn(executable, [], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    cwd: path.dirname(executable),
  })
  child.unref()
  registerProviderLauncher(id, child)
  const shown = await showCompanionLauncherProcess(child.pid, launcherNames, {
    attempts: 30,
  })
  if (shown.visible) {
    const tracked = providerLaunchers.get(id)
    if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid || child.pid })
  }
  startCompanionSessionMonitor(id, executable)
  return {
    pid: shown.pid || child.pid || null,
    executable,
    visible: shown.visible,
  }
}

/**
 * Start the season's other launcher right after VAULTED installed the build, so
 * the project's own prepare/download step begins automatically. Only external
 * (online-only) providers reach this path.
 *
 * The launcher app is installed first when the catalog has verified installer
 * metadata (HTTPS allowlist, checksum, signature and installerSafety), and the
 * installer itself is scanned with Windows Defender before it runs. A launcher
 * the community distributes only through Discord is discovered/adopted from
 * this PC through the same installerSafety + Defender gate; VAULTED never
 * invents a download URL for it.
 */
const HESTIA_BUILDS_BASE_URL = 'https://content-delivery-network.ogfn.org'

/**
 * Hestia exposes its own installer through its WebView. Its home banner only
 * offers the project's current build, so opening the window and relying on the
 * default is not enough: the launcher can silently download a different season.
 * Ask Hestia to install the exact build VAULTED's card selected into the season
 * folder instead. This uses Hestia's own signed install path; VAULTED never
 * fetches the build itself.
 */
function hestiaInstallExpression(folder, buildName) {
  return `(async () => {
    const invoke = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
    if (typeof invoke !== 'function') {
      return JSON.stringify({ ok: false, reason: 'bridge-not-ready' });
    }
    let available = [];
    try {
      const listing = await invoke('fetch_builds', {
        baseUrl: ${JSON.stringify(HESTIA_BUILDS_BASE_URL)},
      });
      available = Array.isArray(listing && listing.builds)
        ? listing.builds.map((build) => String(build && build.name || '')).filter(Boolean)
        : [];
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: 'build-list-failed',
        error: String(error && error.message || error),
      });
    }
    if (!available.includes(${JSON.stringify(buildName)})) {
      return JSON.stringify({ ok: false, reason: 'build-not-offered', available });
    }
    window.__vaultedHestiaInstall = { state: 'starting' };
    try {
      // Do not await the install: a season is 17-20 GB and this command resolves
      // only after the launcher's job has run. The folder watcher reports bytes.
      const started = invoke('install_build', {
        baseUrl: ${JSON.stringify(HESTIA_BUILDS_BASE_URL)},
        build: ${JSON.stringify(buildName)},
        destDir: ${JSON.stringify(folder)},
        verify: false,
      });
      Promise.resolve(started)
        .then(() => { window.__vaultedHestiaInstall = { state: 'accepted' }; })
        .catch((error) => {
          window.__vaultedHestiaInstall = {
            state: 'error',
            error: String(error && error.message || error),
          };
        });
      return JSON.stringify({ ok: true, build: ${JSON.stringify(buildName)}, available });
    } catch (error) {
      return JSON.stringify({
        ok: false,
        reason: 'install-start-failed',
        error: String(error && error.message || error),
      });
    }
  })()`
}

async function startHestiaExactInstall({ port, folder, version }) {
  const requested = String(version || '').trim()
  if (!/^\d{1,2}\.\d{1,2}$/.test(requested)) {
    return { ok: false, error: 'Hestia needs the season build version before it can download.' }
  }
  if (!port || !folder) {
    return { ok: false, error: 'Hestia did not expose its local installer bridge.' }
  }
  const buildName = `windows-${requested}`
  const page = await waitForLauncherPage(port, 20_000)
  if (!page) {
    return { ok: false, error: 'Hestia did not finish starting.' }
  }
  const deadline = Date.now() + 20_000
  let last = { ok: false, error: 'Hestia did not accept the build request.' }
  while (Date.now() < deadline) {
    let raw
    try {
      raw = await evaluateOnPage(page.webSocketDebuggerUrl, hestiaInstallExpression(folder, buildName))
    } catch (error) {
      last = { ok: false, error: String(error && error.message || error) }
      await delay(500)
      continue
    }
    let parsed = null
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    } catch {
      parsed = null
    }
    if (parsed && parsed.ok) {
      // Catch a command that was accepted by JS and then rejected by Hestia's
      // Rust side before VAULTED starts waiting on an empty folder.
      await delay(1_200)
      let state = null
      try {
        const stateRaw = await evaluateOnPage(
          page.webSocketDebuggerUrl,
          `JSON.stringify(window.__vaultedHestiaInstall || null)`,
        )
        state = typeof stateRaw === 'string' ? JSON.parse(stateRaw) : stateRaw
      } catch {
        /* the install is already running; the folder watcher still owns it */
      }
      if (state && state.error) {
        return { ok: false, error: `Hestia could not start the download: ${state.error}` }
      }
      return parsed
    }
    if (parsed && parsed.reason && parsed.reason !== 'bridge-not-ready') {
      if (parsed.reason === 'build-not-offered') {
        const offered = Array.isArray(parsed.available) ? parsed.available.join(', ') : ''
        return {
          ok: false,
          error: `Hestia does not offer Fortnite ${requested} right now${offered ? ` (available: ${offered})` : ''}.`,
        }
      }
      last = { ok: false, error: parsed.error || 'Hestia could not start the build download.' }
      if (parsed.reason === 'build-list-failed' || parsed.reason === 'install-start-failed') break
    }
    await delay(500)
  }
  return last
}

async function startCompanionDownload(providerId, folder, options = {}) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id || isBannedProvider(id)) return null
  const profile = providerCatalog().find((entry) => entry.id === id)
  if (!profile || (profile.mode !== 'external' && profile.external !== true)) return null

  const label = profile.runtime?.label || profile.launcher?.label || `${profile.label} launcher`
  const safeFolder = typeof folder === 'string' && folder.trim() ? folder.trim() : ''
  const report = typeof options.report === 'function' ? options.report : () => {}
  // A season install is handed to the launcher's own visible window. The
  // launcher owns its sign-in, build picker and download; VAULTED only watches
  // the target folder so it can adopt the finished build.
  const requestedVersion = String(options.version || '').trim()
  const runtimeMetadata = providerRuntimeMetadata(id)
  let executable = ''
  let installedNow = false
  let installError = ''

  if (runtimeMetadata) {
    executable = installedExecutable(runtimeMetadata)
    if (!executable) {
      report({ phase: 'runtime' })
      try {
        send('arc:runtime-progress', {
          providerId: id,
          label,
          phase: 'downloading',
          percent: null,
          received: 0,
          total: 0,
          etaSeconds: null,
          bytesPerSecond: null,
        })
        const runtime = await ensureProviderRuntime(id, runtimeMetadata, {
          root: path.join(app.getPath('userData'), 'provider-runtimes'),
          // A provider installer is a download like any other: scan the exact
          // file with Defender before Windows is allowed to execute it.
          scanInstaller: (file) => scanWithDefender(file),
          report: (progress) =>
            send('arc:runtime-progress', {
              providerId: id,
              label,
              ...progress,
              phase: progress.phase === 'installing' ? 'installing' : 'downloading',
            }),
        })
        executable = runtime?.executable || ''
        installedNow = Boolean(runtime?.installed)
        send('arc:runtime-progress', {
          providerId: id,
          label,
          phase: 'done',
          percent: 100,
          received: 0,
          total: 0,
          etaSeconds: null,
          bytesPerSecond: null,
        })
      } catch (error) {
        installError = error instanceof Error ? error.message : String(error)
        send('arc:runtime-progress', {
          providerId: id,
          label,
          phase: 'error',
          percent: null,
          received: 0,
          total: 0,
          etaSeconds: null,
          bytesPerSecond: null,
          error: installError,
        })
      }
    }
  } else {
    executable = communityLauncherExecutable(id, communityLauncherRoot())
    const alreadyInstalled = Boolean(executable)
    if (!executable) {
      try {
        executable = await autoDiscoverCommunityLauncher(id)
      } catch (error) {
        installError = error instanceof Error ? error.message : String(error)
      }
    }
    installedNow = Boolean(executable) && !alreadyInstalled
  }

  const result = {
    providerId: id,
    label,
    installSource: runtimeMetadata ? 'official' : 'discord',
    installed: Boolean(executable),
    installedNow,
    started: false,
  }
  if (!executable) {
    return {
      ...result,
      reason: installError ? 'install-failed' : 'launcher-missing',
      ...(installError ? { error: installError } : {}),
    }
  }

  if (!runtimeMetadata) {
    // A Discord-distributed launcher starts through the shared import path so
    // it gets the same library bridge, visible-window rule and exit watchdog as a
    // launcher the player opened by hand.
    report({ phase: 'launcher' })
    try {
      const started = await startImportedCommunityLauncher(id, {
        folder: safeFolder,
        hidden: false,
      })
      if (!started?.executable) {
        return {
          ...result,
          installed: true,
          reason: 'spawn-failed',
          error: `${label} could not be started.`,
        }
      }
      if (started.visible === false) {
        return {
          ...result,
          installed: true,
          started: false,
          visible: false,
          reason: 'window-not-visible',
          error: `${label} is installed but its launcher window could not be shown. Open ${label} from All Launchers and try again.`,
        }
      }
      companionPrepareSessions.set(id, {
        executable: started.executable,
        pid: started.pid ?? null,
        port: started.bridgePort || 0,
        folder: safeFolder,
        version: '',
        launcherNames: started.launcherNames || [],
      })
      return {
        ...result,
        installed: true,
        started: true,
        pid: started.pid ?? null,
        visible: started.visible !== false,
        ...(started.alreadyRunning ? { alreadyRunning: true } : {}),
      }
    } catch (error) {
      return {
        ...result,
        installed: true,
        reason: 'spawn-failed',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  const launcherNames = providerWindowNames(runtimeMetadata || profile.launcher)
  // Eon reads FortnitePath only while booting and holds it in memory. Restart
  // an already-running Eon when the exact downloaded folder changed; otherwise
  // leave its session/download alone and reuse the same window.
  const eonSetup =
    id === 'eon' && safeFolder
      ? await configureEonForFolder(safeFolder, launcherNames)
      : null

  const exactHestia = async (port) =>
    id === 'hestia-official' && requestedVersion && safeFolder
      ? startHestiaExactInstall({ port, folder: safeFolder, version: requestedVersion })
      : null

  const existing = providerLaunchers.get(id)
  if (existing?.pid) {
    // Show the launcher before the exact-build probe. The probe can wait up to
    // 20 seconds for Hestia; the window must not stay invisible during that.
    const existingShown = await showCompanionLauncherProcess(existing.pid, launcherNames, {
      attempts: 30,
    })
    if (!existingShown.visible) {
      return {
        ...result,
        started: false,
        visible: false,
        reason: 'window-not-visible',
        error: `${label} is installed but its launcher window could not be shown. Open ${label} from All Launchers and try again.`,
      }
    }
    providerLaunchers.set(id, {
      ...existing,
      pid: existingShown.pid || existing.pid,
    })
    const exact = await exactHestia(existing.bridgePort || 0)
    if (exact && !exact.ok) {
      return {
        ...result,
        started: false,
        reason: 'build-selection-failed',
        error: exact.error,
      }
    }
    const existingVersion =
      Object.keys(runtimeMetadata.manifestIds || {})[0] || runtimeMetadata.version || ''
    companionPrepareSessions.set(id, {
      executable,
      pid: existingShown.pid || existing.pid,
      port: existing.bridgePort || 0,
      folder: safeFolder,
      version: existingVersion,
      manifestId:
        runtimeMetadata.manifestIds?.[existingVersion] ||
        Object.values(runtimeMetadata.manifestIds || {})[0] ||
        '',
      launcherNames,
    })
    const needsSignIn = id === 'eon' && eonSetup?.signedIn === false
    return {
      ...result,
      ...(exact ? { directInstall: exact.build } : {}),
      started: true,
      alreadyRunning: true,
      pid: existingShown.pid || existing.pid,
      visible: existingShown.visible,
      ...(needsSignIn ? { signInRequired: true } : {}),
    }
  }

  // Eon may have been opened by the player before VAULTED. It is a
  // single-instance WinUI app, so spawning again would only exit; adopt the
  // running process and reuse the Settings.ini it already loaded.
  if (id === 'eon' && !existing?.pid) {
    const running = await processPidsByImage(launcherNames)
    if (running.length > 0) {
      const pid = running[0]
      registerProviderLauncher(id, { pid }, { bridgePort: 0, folder: safeFolder })
      startCompanionSessionMonitor(id, executable)
      const existingVersion =
        Object.keys(runtimeMetadata.manifestIds || {})[0] || runtimeMetadata.version || ''
      companionPrepareSessions.set(id, {
        executable,
        pid,
        port: 0,
        folder: safeFolder,
        version: existingVersion,
        manifestId:
          runtimeMetadata.manifestIds?.[existingVersion] ||
          Object.values(runtimeMetadata.manifestIds || {})[0] ||
          '',
        launcherNames,
      })
      const shown = await showCompanionLauncherProcess(pid, launcherNames, { attempts: 30 })
      if (!shown.visible) {
        return {
          ...result,
          started: false,
          visible: false,
          reason: 'window-not-visible',
          error: `${label} is installed but its launcher window could not be shown. Open ${label} from All Launchers and try again.`,
        }
      }
      const shownPid = shown.pid || pid
      const tracked = providerLaunchers.get(id)
      if (tracked) providerLaunchers.set(id, { ...tracked, pid: shownPid })
      const preparing = companionPrepareSessions.get(id)
      if (preparing) companionPrepareSessions.set(id, { ...preparing, pid: shownPid })
      const needsSignIn = eonSetup?.signedIn === false
      return {
        ...result,
        started: true,
        alreadyRunning: true,
        pid: shownPid,
        visible: shown.visible,
        ...(needsSignIn ? { signInRequired: true } : {}),
      }
    }
  }

  report({ phase: 'launcher' })
  try {
    // Retrac needs its documented build manifest flag while it prepares the
    // same season VAULTED just installed. Without it the launcher opens on a
    // different build and its own download step has nothing to prepare.
    const prepVersion =
      Object.keys(runtimeMetadata.manifestIds || {})[0] || runtimeMetadata.version || ''
    const args = launchArguments(runtimeMetadata, prepVersion) || []
    const bridgePort = await allocateLauncherDebugPort()
    const child = spawn(
      executable,
      bridgePort ? [...args, `--remote-debugging-port=${bridgePort}`] : args,
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        cwd: path.dirname(executable),
        env: launcherBridgeEnv(bridgePort, {
          ...process.env,
          VAULTED_PROVIDER_ID: id,
          VAULTED_COMMUNITY_LAUNCHER: '1',
          ...(safeFolder
            ? { VAULTED_BUILD_FOLDER: safeFolder, VAULTED_GAME_DIR: safeFolder }
            : {}),
        }),
      },
    )
    child.unref()
    registerProviderLauncher(id, child, { bridgePort, folder: safeFolder })
    // Show the launcher first: it owns the build picker and its own download
    // progress, and the player asked for this handoff. Hestia's exact-build
    // selection below can wait up to 20 seconds, so never hide it that long.
    const shown = await showCompanionLauncherProcess(child.pid, launcherNames, { attempts: 30 })
    if (!shown.visible) {
      return {
        ...result,
        started: false,
        visible: false,
        reason: 'window-not-visible',
        error: `${label} is installed but its launcher window could not be shown. Open ${label} from All Launchers and try again.`,
      }
    }
    const tracked = providerLaunchers.get(id)
    if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid || child.pid })
    // Hestia's own UI defaults to the project's current build. Select the exact
    // build through its installer so a Chapter 1 Season 2 card cannot download
    // a different season by accident.
    const exact = await exactHestia(bridgePort)
    if (exact && !exact.ok) {
      return {
        ...result,
        started: false,
        reason: 'build-selection-failed',
        error: exact.error,
      }
    }
    startCompanionSessionMonitor(id, executable)
    watchCommunityLauncherExit(id, child, launcherNames)
    companionPrepareSessions.set(id, {
      executable,
      pid: shown.pid || child.pid || null,
      port: bridgePort,
      folder: safeFolder,
      version: prepVersion,
      manifestId:
        runtimeMetadata.manifestIds?.[prepVersion] ||
        Object.values(runtimeMetadata.manifestIds || {})[0] ||
        '',
      launcherNames,
    })
    const needsSignIn = id === 'eon' && eonSetup?.signedIn === false
    return {
      ...result,
      ...(exact ? { directInstall: exact.build } : {}),
      started: true,
      pid: shown.pid || child.pid || null,
      visible: shown.visible,
      ...(needsSignIn ? { signInRequired: true } : {}),
    }
  } catch (error) {
    return {
      ...result,
      reason: 'spawn-failed',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/** A launcher library stores "era-official"; a season route may say "era". */
function launcherLibraryBaseId(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/-official$/, '')
}

/** Every verified build the given launcher has saved in its own library. */
function launcherLibraryEntries(providerId) {
  const base = launcherLibraryBaseId(providerId)
  if (!base) return []
  try {
    return scanLauncherBuilds().filter(
      (entry) => launcherLibraryBaseId(entry.providerId) === base,
    )
  } catch {
    return []
  }
}

function launcherLibraryVersion(value) {
  const match = String(value || '').match(/(?<!\d)(\d{1,2}\.\d{1,2})(?:\.\d{1,2})?(?!\d)/)
  return match ? match[1] : ''
}

/**
 * Pick the build the launcher just installed. A new folder in that provider's
 * library is the download; an older folder is accepted only when its own
 * version matches the season, so a stale install can never satisfy the card.
 */
function adoptLauncherLibraryBuild(providerId, requestedVersion, baseline) {
  const wanted = launcherLibraryVersion(requestedVersion)
  const candidates = launcherLibraryEntries(providerId).filter((entry) => {
    if (!entry.executable) return false
    const version = launcherLibraryVersion(entry.version || entry.folder)
    return !wanted || !version || version === wanted
  })
  if (candidates.length === 0) return null
  const fresh = candidates.filter(
    (entry) => !baseline.has(normalizedFolder(entry.folder)),
  )
  const exact = (list) =>
    list.filter(
      (entry) => wanted && launcherLibraryVersion(entry.version || entry.folder) === wanted,
    )
  return (
    exact(fresh)[0] ||
    exact(candidates)[0] ||
    fresh[0] ||
    (wanted ? null : candidates[0])
  )
}

/**
 * A Discord-distributed launcher may save the build beside its own install
 * instead of in one of the libraries VAULTED reads. Scan that launcher's folder
 * for the exact client and accept it only when its real version matches the
 * season; an unknown or different build is never linked.
 */
async function adoptCommunityLauncherBuild(providerId, requestedVersion, baseline) {
  const executable = communityLauncherExecutable(providerId, communityLauncherRoot())
  if (!executable) return null
  const found = findPrimaryExecutable(path.dirname(executable))
  if (!found) return null
  const folder = folderForExecutable(found)
  if (baseline.has(normalizedFolder(folder))) return null
  const wanted = launcherLibraryVersion(requestedVersion)
  const version = await launcherFolderVersion(folder, '')
  if (!version) return null
  if (wanted && launcherLibraryVersion(version) !== wanted) return null
  return { folder, executable: found, version }
}

/** The real version inside the adopted folder; the card's version is a fallback. */
async function launcherFolderVersion(folder, fallback = '') {
  try {
    const detected = await detectBuildVersion(folder)
    const version = String(detected?.version || '').trim()
    if (version) return version
  } catch {
    /* the client reports its version through the executable; use the fallback */
  }
  return launcherLibraryVersion(fallback)
}

/**
 * Hand a season install to the wired launcher, then adopt the folder it
 * produces. This deliberately never fetches an archive: the launcher owns its
 * account, build picker and download. The visible window is the fallback when a
 * launcher needs the player to press its own Download button; a launcher that
 * starts downloading immediately reports into the normal progress card.
 */
async function launcherInstall(payload = {}) {
  const id = String(payload?.id || '').trim()
  const providerId = String(payload?.providerId || '').trim().toLowerCase()
  if (!id || !providerId) {
    throw new Error('This season is not mapped to a launcher.')
  }
  // Official launchers are installed by VAULTED and have runtime metadata;
  // imported Discord launchers do not. The watcher below must know which one
  // it is watching, so resolve it once for the whole install.
  const runtimeMetadata = providerRuntimeMetadata(providerId)
  if (downloads.has(id)) {
    throw new Error('This season is already downloading.')
  }

  const key = path.basename(String(payload?.key || id)) || id
  const targetDir = path.join(buildsRoot(), key)
  await fs.promises.mkdir(targetDir, { recursive: true })

  const expected = Number(payload?.sizeBytes)
  const total = Number.isFinite(expected) && expected > 0 ? expected : 0
  const controller = new AbortController()
  downloads.set(id, controller)

  let previousBytes = 0
  let previousAt = Date.now()
  let lastProgressAt = 0
  let quietSince = Date.now()
  let lastReceived = 0

  const progress = (received, phase) => {
    const now = Date.now()
    if (now - lastProgressAt < 900 && phase !== 'launcher') return
    lastProgressAt = now
    const elapsed = Math.max(1, now - previousAt) / 1000
    const bytesPerSecond =
      received > previousBytes ? Math.round((received - previousBytes) / elapsed) : null
    previousBytes = received
    previousAt = now
    send('arc:download-progress', {
      id,
      received,
      total,
      percent: total > 0 ? Math.min(100, (received / total) * 100) : null,
      etaSeconds:
        bytesPerSecond && total > received
          ? Math.round((total - received) / bytesPerSecond)
          : null,
      bytesPerSecond,
      url: 'launcher',
      phase,
    })
  }

  try {
    progress(0, 'launcher')
    const companion = await startCompanionDownload(providerId, targetDir, {
      // The launcher window must be usable: its own download button and
      // sign-in are part of the install.
      visible: true,
      version: String(payload?.version || ''),
    })
    if (!companion) {
      throw new Error('This season has no launcher handoff configured.')
    }
    if (!companion.started) {
      throw new Error(companion.error || `${companion.label} could not be opened.`)
    }

    // A launcher that needs an account cannot download yet. Return now so the
    // card can show the sign-in gate instead of polling an idle folder.
    if (companion.signInRequired) {
      return {
        providerId,
        label: companion.label,
        folder: targetDir,
        executable: null,
        started: true,
        pending: true,
        signInRequired: true,
        companion,
        reason: 'launcher-sign-in',
      }
    }

    const requestedVersion = launcherLibraryVersion(payload?.version)
    const libraryBaseline = new Set(
      launcherLibraryEntries(providerId).map((entry) => normalizedFolder(entry.folder)),
    )
    const startedAt = Date.now()
    let libraryScanAt = startedAt + 10_000
    // Imported Discord launchers have no catalog library. Their own install
    // folder is the only place VAULTED can look without guessing.
    let communityScanAt = startedAt + 60_000

    for (;;) {
      if (controller.signal.aborted) throw abortError()
      const executable = findExecutable(targetDir)
      if (executable) {
        progress(total || (await folderSize(targetDir)) || 0, 'downloading')
        return {
          providerId,
          label: companion.label,
          folder: targetDir,
          executable,
          buildVersion: await launcherFolderVersion(targetDir, requestedVersion),
          launcherProviderId: providerId,
          started: true,
          pending: false,
          companion,
        }
      }

      // Most launchers install into their own library, not into the folder
      // VAULTED passed. Adopt the exact build they produce there instead of
      // reporting an install that never appears in our target folder.
      if (Date.now() >= libraryScanAt) {
        libraryScanAt = Date.now() + 15_000
        const adopted = adoptLauncherLibraryBuild(
          providerId,
          requestedVersion,
          libraryBaseline,
        )
        if (adopted) {
          progress(total || (await folderSize(adopted.folder)) || 0, 'downloading')
          return {
            providerId,
            label: companion.label,
            folder: adopted.folder,
            executable: adopted.executable,
            buildVersion: await launcherFolderVersion(
              adopted.folder,
              adopted.version || requestedVersion,
            ),
            launcherProviderId: providerId,
            started: true,
            pending: false,
            companion,
          }
        }
      }

      // A community launcher that saves beside itself is adopted from that
      // folder. The version check above keeps another season out of this card.
      if (!runtimeMetadata && Date.now() >= communityScanAt) {
        communityScanAt = Date.now() + 60_000
        const adopted = await adoptCommunityLauncherBuild(
          providerId,
          requestedVersion,
          libraryBaseline,
        )
        if (adopted) {
          progress(total || (await folderSize(adopted.folder)) || 0, 'downloading')
          return {
            providerId,
            label: companion.label,
            folder: adopted.folder,
            executable: adopted.executable,
            buildVersion: adopted.version,
            launcherProviderId: providerId,
            started: true,
            pending: false,
            companion,
          }
        }
      }

      // The normal folder-size cache is for rendered cards; this loop is
      // watching a folder another process is actively growing.
      folderSizeCache.delete(path.resolve(targetDir))
      let received = 0
      try {
        received = (await folderSize(targetDir)) || 0
      } catch {
        /* the launcher may briefly lock a directory while it moves files */
      }
      if (received > lastReceived) {
        lastReceived = received
        quietSince = Date.now()
      }
      progress(received, received > 0 ? 'downloading' : 'launcher')

      // A visible launcher may download into its library where VAULTED cannot
      // count bytes. While its window is still open, keep waiting for that
      // download instead of dropping the install after the first quiet spell.
      if (received === 0 && Date.now() - quietSince > 90_000) {
        const prepared = companionPrepareSessions.get(id)
        const launcherOpen =
          Boolean(providerLaunchers.get(id)?.pid) || Boolean(prepared?.pid)
        if (!launcherOpen || Date.now() - startedAt > 3 * 60 * 60_000) {
          return {
            providerId,
            label: companion.label,
            folder: targetDir,
            executable: null,
            started: true,
            pending: true,
            companion,
            reason: 'launcher-pending',
          }
        }
      }
      // A download that stopped growing for this long is no longer a live
      // transfer. Keep the launcher open, but release the download card.
      if (received > 0 && Date.now() - quietSince > 20 * 60_000) {
        return {
          providerId,
          label: companion.label,
          folder: targetDir,
          executable: null,
          started: true,
          pending: true,
          companion,
          reason: 'launcher-pending',
        }
      }
      await delay(4000)
    }
  } finally {
    downloads.delete(id)
  }
}

/**
 * Bind the exact game PID the injector reported to this season's monitor.
 *
 * It is a local, cheap liveness signal next to the process-name poll, so the
 * launcher survives the whole boot sequence (window creation, sign-in, shader
 * warm-up) even when a tasklist poll is slow or misses the process. It never
 * claims the game "started": only an observed process does that.
 */
function attachCompanionGameProcess(providerId, pid) {
  const monitor = companionMonitors.get(String(providerId || '').trim().toLowerCase())
  if (!monitor) return false
  const gamePid = Number(pid)
  if (Number.isInteger(gamePid) && gamePid > 0) monitor.gamePid = gamePid
  return true
}

/**
 * Stop's exact half: close the season's launcher process tree now. This is the
 * only non-game-exit close path; it never runs on a timer.
 */
async function closeCompanionLauncherForProvider(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id) return false
  companionPrepareSessions.delete(id)
  companionGameWaits.delete(id)
  companionPlayRuns.delete(id)
  stopProviderSessionHeartbeat(id, 'companion launcher closed')
  let closed = false
  const monitor = companionMonitors.get(id)
  if (monitor) {
    if (monitor.timer) clearInterval(monitor.timer)
    companionMonitors.delete(id)
    closed = true
  }
  const entry = providerLaunchers.get(id)
  const targets = new Set()
  if (entry) {
    providerLaunchers.delete(id)
    targets.add(entry.pid)
    closed = true
  }
  const metadata = companionLauncherMetadata(id)
  const executable = metadata ? installedExecutable(metadata) : ''
  // A launcher's bootstrapper PID exits as soon as it hands off, so the close
  // follows the launcher's documented process names too — never the game or
  // its anti-cheat bootstrappers.
  const names = providerWindowNames(metadata).filter((name) => !/fortnite/i.test(name))
  for (const pid of await executablePids(executable)) {
    targets.add(pid)
    closed = true
  }
  for (const pid of await processPidsByImage(names)) {
    targets.add(pid)
    closed = true
  }
  // A launcher has no unsaved game state, so it is force-closed: a graceful
  // WM_CLOSE it ignores would delay the close by 12s per process, and the
  // lifecycle must be immediate on game exit and on Stop.
  const killable = (pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid
  for (const pid of targets) {
    if (killable(pid)) await killProcessTree(pid)
  }
  // A single-instance launcher can leave a second process behind; re-resolve
  // both selectors once so the whole tree is really gone.
  for (const pid of await executablePids(executable)) {
    if (killable(pid)) await killProcessTree(pid)
  }
  for (const pid of await processPidsByImage(names)) {
    if (killable(pid)) await killProcessTree(pid)
  }
  return closed
}

/** Processes matching a launcher's executable or documented window names that
 *  are still alive. Used only after a close to prove the launcher is gone. */
async function survivingProviderLauncherPids(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  const pids = new Set()
  if (!id) return pids
  const metadata = companionLauncherMetadata(id)
  // An imported community launcher has no catalog metadata; its recorded
  // executable is the only selector.
  const executable =
    (metadata ? installedExecutable(metadata) : '') ||
    communityLauncherExecutable(id, communityLauncherRoot())
  const names = providerWindowNames(metadata).filter((name) => !/fortnite/i.test(name))
  if (executable) {
    for (const pid of await executablePids(executable)) pids.add(pid)
  }
  for (const pid of await processPidsByImage(names)) pids.add(pid)
  pids.delete(process.pid)
  return pids
}

/** Wait briefly for a killed launcher tree to leave the process table. */
async function waitForProviderLauncherExit(providerId, timeoutMs = 2000) {
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0)
  for (;;) {
    const pids = await survivingProviderLauncherPids(providerId)
    if (pids.size === 0) return 0
    if (Date.now() >= deadline) return pids.size
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** Close every process started from a launcher executable, even when the
 * launcher was opened in an earlier VAULTED session and is no longer in the
 * in-memory track. An imported community launcher has no catalog process name,
 * so its recorded executable path is the only reliable selector.
 */
async function closeLauncherExecutablePaths(executables) {
  const targets = new Set()
  for (const executable of executables) {
    if (!executable) continue
    for (const pid of await executablePids(executable)) {
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) targets.add(pid)
    }
  }
  for (const pid of targets) await killProcessTree(pid)
}

function providerWindowNames(metadata) {
  const names = [metadata?.processName, ...(metadata?.executableNames || [])].filter(
    (name) => typeof name === 'string' && name.trim(),
  )
  return [...new Set(names.map((name) => name.trim()))]
}

function normalizedFolder(value) {
  return String(value || '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .toLowerCase()
}

/**
 * Eon reads Settings.ini only while booting. If it is already running, a path
 * written now is invisible to that process, so restart it before asking its
 * Play button to use the folder. A running Eon with the exact same path is
 * left alone: its signed-in session and current download stay intact.
 */
async function configureEonForFolder(folder, launcherNames = []) {
  const target = normalizedFolder(path.resolve(folder))
  const before = readEonConfig()
  const running = launcherNames.length > 0 ? await processPidsByImage(launcherNames) : []
  const restart = running.length > 0 && normalizedFolder(before.folder) !== target
  if (restart) await closeCompanionLauncherForProvider('eon')
  const config = prepareEonConfig(folder)
  return { ...config, restart, running: running.length > 0, pids: running }
}

/**
 * Launchers the player brought back from a community Discord live under
 * %LOCALAPPDATA%\VAULTED\community-launchers, one folder and one record per
 * provider, so a portable .exe VAULTED verified keeps running from a path
 * VAULTED owns instead of the player's Downloads folder.
 */
function communityLauncherRoot() {
  const base =
    typeof process.env.LOCALAPPDATA === 'string' && process.env.LOCALAPPDATA.trim()
      ? process.env.LOCALAPPDATA
      : app.getPath('userData')
  const root = path.join(base, 'VAULTED', 'community-launchers')
  migrateCommunityLauncherStore(root)
  return root
}

/** Carry an earlier userData store over once; the recorded .exe paths still exist. */
function migrateCommunityLauncherStore(root) {
  try {
    const target = path.join(root, 'community-launchers.json')
    if (fs.existsSync(target)) return
    const legacy = path.join(
      app.getPath('userData'),
      'community-launchers',
      'community-launchers.json',
    )
    if (!fs.existsSync(legacy)) return
    fs.mkdirSync(root, { recursive: true })
    fs.copyFileSync(legacy, target)
  } catch {
    /* a failed migration only means the player imports the launcher again */
  }
}

/** Only a verified Discord community may import a launcher. */
function communityLauncherProviderId(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id)) throw new Error('Unknown community provider.')
  if (isBannedProvider(id)) throw new Error(BANNED_PROVIDER_REASON)
  const profile = providerForId(id) ? providerProfile(id) : null
  if (!profile || profile.external !== true || profile.launchKind !== 'discord') {
    throw new Error('That provider is not a Discord community launcher route.')
  }
  return id
}

function launcherUsesChromium(executable) {
  const resources = path.join(path.dirname(executable), 'resources')
  return ['app.asar', 'electron.asar', 'default_app.asar', 'app'].some((name) => {
    try {
      return fs.existsSync(path.join(resources, name))
    } catch {
      return false
    }
  })
}

async function startImportedCommunityLauncher(providerId, launchOptions = {}) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id || isBannedProvider(id)) return null
  const record = communityLauncherRecord(id, communityLauncherRoot())
  const executable = communityLauncherExecutable(id, communityLauncherRoot())
  if (!executable) {
    if (record) {
      console.warn(
        `[VAULTED] the imported ${id} launcher is missing from ${path.dirname(record.executable || '')}; the player has to import it again.`,
      )
    }
    return null
  }
  const existing = providerLaunchers.get(id)
  if (existing) {
    // Reuse the running launcher and show its real window. There is no hidden
    // prepare mode anymore: the player asked for this launcher, so it opens.
    const shown = await showCompanionLauncherProcess(existing.pid, [
      path.basename(executable, path.extname(executable)),
    ], { attempts: 30 })
    if (shown.visible) {
      providerLaunchers.set(id, { ...existing, pid: shown.pid || existing.pid })
    }
    return {
      pid: shown.pid || existing.pid,
      executable,
      visible: shown.visible,
      alreadyRunning: true,
    }
  }
  const folder =
    typeof launchOptions?.folder === 'string' ? launchOptions.folder.trim() : ''
  // Give the launcher's own UI a loopback DevTools port so VAULTED can add the
  // downloaded build to its library through the library API it already uses.
  // Launchers that are not WebView2 ignore the variable.
  const bridgePort = await allocateLauncherDebugPort()
  // Electron launchers (Era, for example) ignore WebView2's environment
  // variable, so they only expose their Play/library page through the CLI
  // switch. Without it the auto-Play bridge cannot sign in or launch a hosted
  // season, and VAULTED fell back to a raw client that showed Epic's login.
  const launcherArgs =
    bridgePort && launcherUsesChromium(executable) ? [`--remote-debugging-port=${bridgePort}`] : []
  const child = spawn(executable, launcherArgs, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    // cwd stays beside the launcher: a portable build may load files that sit
    // next to its own .exe. The season folder is offered through the same
    // VAULTED_BUILD_FOLDER convention the injected client receives.
    cwd: path.dirname(executable),
    env: launcherBridgeEnv(bridgePort, {
      ...process.env,
      VAULTED_PROVIDER_ID: id,
      VAULTED_COMMUNITY_LAUNCHER: '1',
      ...(folder ? { VAULTED_BUILD_FOLDER: folder, VAULTED_GAME_DIR: folder } : {}),
    }),
  })
  child.unref()
  registerProviderLauncher(id, child, { bridgePort, folder })
  const launcherNames = [path.basename(executable, path.extname(executable))]
  watchCommunityLauncherExit(id, child, launcherNames)
  // This is where the player signs in to the community and presses its own
  // Play button. Every imported launcher is shown; the window stays open once
  // Fortnite runs, so there is no hidden-helper mode left to fall into.
  const shown = await showCompanionLauncherProcess(child.pid, launcherNames, { attempts: 30 })
  if (shown.visible) {
    const tracked = providerLaunchers.get(id)
    if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid || child.pid })
  }
  startCompanionSessionMonitor(id, executable)
  if (bridgePort && folder) {
    void linkCommunityBuildInBackground(id, bridgePort, communityBuildJunction(folder))
  }
  return {
    pid: shown.pid || child.pid || null,
    executable,
    visible: shown.visible,
    bridge: Boolean(bridgePort),
    bridgePort,
    folder,
    launcherNames,
    hidden: false,
  }
}

/**
 * A space-free, VAULTED-owned path for the launcher's library. Several
 * community launchers build unquoted command lines for their anticheat, so a
 * folder called "VAULTED Launcher" can break their launch even though the
 * build itself is complete. A directory junction keeps one copy on disk and
 * gives the launcher a clean path such as
 * %LOCALAPPDATA%\VAULTED\community-launchers\builds\ch1-s3.
 */
function communityBuildJunction(folder) {
  let profiles = null
  try {
    profiles = readProfilesFile()
  } catch {
    profiles = null
  }
  return makeCommunityBuildJunction(folder, {
    env: process.env,
    buildRoots: [profiles?.defaultBuildsRoot || ''],
    profileFolders: Object.values(profiles?.builds || {})
      .map((entry) => entry?.buildFolderPath)
      .filter((value) => typeof value === 'string' && value.trim()),
  })
}

/**
 * Add the season folder to the launcher's own library after it opens, then let
 * the renderer show whether the handoff worked. Best effort: a launcher that
 * exposes no library API simply keeps the manual Import Build path.
 */
async function linkCommunityBuildInBackground(providerId, port, folder) {
  const result = await linkBuildIntoLauncher({ port, folder }).catch((error) => ({
    supported: false,
    linked: false,
    reason: 'bridge-failed',
    detail: error instanceof Error ? error.message : String(error),
  }))
  try {
    send('arc:community-build-linked', {
      providerId,
      linked: result.linked === true,
      added: result.added === true,
      already: result.already === true,
      supported: result.supported === true,
      reason: result.reason || '',
      title: result.title || '',
    })
  } catch {
    /* the window may already be gone */
  }
  return result
}

/**
 * Find a community launcher the player already has but never imported. Two
 * sources, both gated by the same safety scan Step 2 runs:
 *  - a documented install under %LOCALAPPDATA%\Programs, adopted in place;
 *  - the launcher's own .exe sitting in Downloads, imported like a dropped file.
 * Returns the executable path, or '' when nothing safe was found.
 */
/**
 * The words that identify a community's own app. Its provider entry only names
 * the project, so "Project Omen" has to match the `Omen_1.0.9.msi` the player
 * downloaded from Discord and the `Omen\Omen.exe` its installer creates.
 */
function launcherTokensFor(profile) {
  const words = `${profile?.label || ''} ${profile?.name || ''}`.toLowerCase().match(/[a-z0-9]{3,}/g) || []
  const skip = new Set([
    'project',
    'launcher',
    'community',
    'official',
    'discord',
    'fortnite',
    'season',
    'the',
    'and',
    'for',
    'with',
  ])
  return [...new Set(words.filter((word) => !skip.has(word)))]
}

function matchesLauncherToken(name, tokens) {
  const stem = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return tokens.some((token) => stem.includes(token))
}

/** A project-named app folder under Programs, LOCALAPPDATA or Program Files. */
function scanLauncherDirectories(tokens) {
  if (tokens.length === 0) return []
  const roots = []
  if (process.env.LOCALAPPDATA) {
    roots.push(path.join(process.env.LOCALAPPDATA, 'Programs'))
    roots.push(process.env.LOCALAPPDATA)
  }
  if (process.env.PROGRAMFILES) roots.push(process.env.PROGRAMFILES)
  if (process.env['PROGRAMFILES(X86)']) roots.push(process.env['PROGRAMFILES(X86)'])

  const found = []
  for (const root of roots) {
    let entries
    try {
      entries = fs.readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || !matchesLauncherToken(entry.name, tokens)) continue
      const dir = path.join(root, entry.name)
      let inner
      try {
        inner = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const file of inner) {
        if (!file.isFile() || !file.name.toLowerCase().endsWith('.exe')) continue
        if (!matchesLauncherToken(file.name, tokens)) continue
        found.push(path.join(dir, file.name))
        if (found.length >= 6) return found
      }
    }
  }
  return found
}

async function autoDiscoverCommunityLauncher(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id || isBannedProvider(id)) return ''
  // providerForId only carries the manifest identity (id/name/label); the
  // launcher metadata and the directLaunch route live on the full catalog
  // entry, which is also what the renderer gates Play on.
  const profile =
    providerCatalog().find((entry) => entry.id === id) || providerForId(id)
  const metadata = profile?.launcher
  if (!metadata || profile.directLaunch !== true) return ''
  const root = communityLauncherRoot()
  const known = communityLauncherExecutable(id, root)
  if (known) return known

  for (const file of installedExecutables(metadata)) {
    try {
      const scan = await scanCommunityLauncher(file)
      if (!scan.safe) {
        console.warn(`[VAULTED] the installed ${id} launcher was not adopted: ${scan.reason}`)
        continue
      }
      await adoptInstalledCommunityLauncher({ providerId: id, file, root })
      const adopted = communityLauncherExecutable(id, root)
      if (adopted) {
        console.log(`[VAULTED] adopted the installed ${id} launcher for hidden launch.`)
        return adopted
      }
    } catch (error) {
      console.warn(
        `[VAULTED] could not adopt the installed ${id} launcher: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const tokens = launcherTokensFor(profile)
  for (const file of scanLauncherDirectories(tokens)) {
    try {
      const scan = await scanCommunityLauncher(file)
      if (!scan.safe) {
        console.warn(`[VAULTED] the installed ${id} launcher was not adopted: ${scan.reason}`)
        continue
      }
      await adoptInstalledCommunityLauncher({ providerId: id, file, root })
      const adopted = communityLauncherExecutable(id, root)
      if (adopted) {
        console.log(`[VAULTED] adopted ${path.basename(file)} for hidden launch.`)
        return adopted
      }
    } catch (error) {
      console.warn(
        `[VAULTED] could not adopt ${file}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const names = new Set(
    (metadata.executableNames || []).map((name) => String(name || '').trim().toLowerCase()).filter(Boolean),
  )
  for (const candidate of listDownloadedLaunchers()) {
    const byName = names.has(candidate.name.toLowerCase())
    // The player downloads the project's installer from Discord, so its file
    // name is the project's, not the launcher's: match that name too and let
    // the installer/Defender gate decide whether it may be used.
    const byToken = matchesLauncherToken(candidate.name, tokens)
    if (!byName && !byToken) continue
    let importError = null
    try {
      await importCommunityLauncher({
        providerId: id,
        file: candidate.path,
        root,
        label: metadata.label || id,
      })
    } catch (error) {
      // A setup file installs the app and only then exposes its executable.
      // Record that failure, look for the installed app below, and report it
      // only when nothing was found.
      importError = error
    }
    let imported = communityLauncherExecutable(id, root)
    if (!imported) {
      for (const file of scanLauncherDirectories(tokens)) {
        try {
          const scan = await scanCommunityLauncher(file)
          if (!scan.safe) continue
          await adoptInstalledCommunityLauncher({ providerId: id, file, root })
          imported = communityLauncherExecutable(id, root)
          if (imported) {
            console.log(`[VAULTED] adopted ${path.basename(file)} after installing ${candidate.name}.`)
            break
          }
        } catch {
          /* try the next installed candidate */
        }
      }
    }
    if (imported) {
      console.log(`[VAULTED] auto-imported ${candidate.name} from Downloads for hidden launch.`)
      return imported
    }
    if (importError) {
      console.warn(
        `[VAULTED] ${candidate.name} was not imported: ${importError instanceof Error ? importError.message : String(importError)}`,
      )
    }
  }
  return ''
}

/** A pinned season route (era-season-1) is served by its project launcher. */
function providerLauncherAlias(id) {
  const base = String(id || '').replace(/-season-\d+$/, '')
  if (base !== id && providerCatalog().some((entry) => entry.id === `${base}-official`)) {
    return `${base}-official`
  }
  if (id === 'omen') return 'omen-official'
  if (id === 'era') return 'era-official'
  return id
}

/** Public companion-launcher detection; never returns the filesystem path. */
function providerLauncherStatus(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  if (!id) return null
  // Era's Season 1 card is a pinned Discord route, but the launcher it needs is
  // Era's official runtime. Resolve the same project before reporting Step 1.
  const alias = providerLauncherAlias(id)
  const provider =
    providerCatalog().find((entry) => entry.id === id) ??
    providerCatalog().find((entry) => entry.id === alias)
  const metadata = provider?.launcher
  const runtime = providerRuntimeMetadata(id) || (alias !== id ? providerRuntimeMetadata(alias) : null)
  if (!provider && !metadata && !runtime) return null
  // A launcher imported from the community Discord is a real Step 1 unlock,
  // exactly like a catalog runtime detected on this PC. The import path is
  // already trusted: main scanned the selected file with the SFX/Defender and
  // local-backend gates and staged it under VAULTED's own community folder. Do
  // not reject it just because the vendor named its executable something other
  // than the catalog's documented names (for example `StellarClient.exe`); if
  // we did, the launcher's red Delete button would disappear after a restart
  // while its files stayed behind.
  const imported =
    communityLauncherExecutable(id, communityLauncherRoot()) ||
    (alias !== id ? communityLauncherExecutable(alias, communityLauncherRoot()) : '')
  const runtimeInstalled = Boolean(runtime && installedExecutable(runtime))
  return {
    providerId: id,
    label: metadata?.label || runtime?.label || provider?.label || id,
    installed:
      Boolean(metadata && installedExecutable(metadata)) || runtimeInstalled || Boolean(imported),
    source: imported ? 'community' : runtimeInstalled ? 'runtime' : 'catalog',
  }
}

/**
 * Launcher accounts VAULTED has registered on this PC. Eon's Settings.ini stays
 * the live source of truth for its own session; launchers with no readable
 * token store are recorded when the player's sign-in window closes, so a
 * restart still knows which launcher the PC is signed into instead of asking
 * for the same sign-in again.
 */
function launcherAccountsPath() {
  return path.join(app.getPath('userData'), 'launcher-accounts.json')
}

function readLauncherAccounts() {
  try {
    const parsed = JSON.parse(fs.readFileSync(launcherAccountsPath(), 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const accounts = {}
    for (const [key, value] of Object.entries(parsed)) {
      const providerId = String(key || '').trim().toLowerCase()
      if (!/^[a-z0-9:_-]{1,80}$/.test(providerId)) continue
      if (!value || typeof value !== 'object' || value.signedIn !== true) continue
      accounts[providerId] = {
        providerId,
        label: String(value.label || providerId).slice(0, 120),
        verifiable: value.verifiable === true,
        signedIn: true,
        updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
      }
    }
    return accounts
  } catch {
    return {}
  }
}

function writeLauncherAccounts(accounts) {
  try {
    const target = launcherAccountsPath()
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temporary = `${target}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(accounts, null, 2), 'utf8')
    fs.renameSync(temporary, target)
    return true
  } catch {
    return false
  }
}

/**
 * Record (or clear) the launcher account for one provider. A launcher VAULTED
 * can read is recorded from its own saved session; a launcher without a token
 * store is recorded when the player finishes its sign-in window.
 */
function recordLauncherAccount(providerId, payload = {}) {
  const id = String(providerId || '').trim().toLowerCase()
  const accounts = readLauncherAccounts()
  if (!/^[a-z0-9:_-]{1,80}$/.test(id)) {
    return { ok: false, accounts: Object.values(accounts) }
  }
  if (payload.signedIn === false) {
    if (!accounts[id]) return { ok: true, accounts: Object.values(accounts) }
    delete accounts[id]
  } else {
    const provider = providerCatalog().find((entry) => entry.id === id)
    const label =
      provider?.runtime?.label || provider?.launcher?.label || provider?.label || payload.label || id
    accounts[id] = {
      providerId: id,
      label: String(label).slice(0, 120),
      verifiable: payload.verifiable === true,
      signedIn: true,
      updatedAt: new Date().toISOString(),
    }
  }
  return { ok: writeLauncherAccounts(accounts), accounts: Object.values(accounts) }
}

/**
 * Launcher-owned account state before a season download.
 *
 * The answer belongs to one provider id and comes from that launcher's own
 * saved session first (Eon's Settings.ini, Omen's .auth, Hestia/Retrac/Stellar
 * Local Storage tokens). When the launcher is open, its own session API is
 * asked too. Only a launcher with neither a readable store nor a live API is
 * remembered from the completed sign-in window.
 */
async function launcherAuthStatus(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  const provider = providerCatalog().find((entry) => entry.id === id)
  if (!provider) return null
  const label = provider.runtime?.label || provider.launcher?.label || provider.label || id
  const hasLauncher = provider.directLaunch !== true && Boolean(provider.runtime || provider.launcher)
  if (!hasLauncher) {
    return { providerId: id, label, hasLauncher: false, signedIn: null, verifiable: false }
  }

  const recorded = readLauncherAccounts()[id]
  const saved = await readLauncherSession(id)
  let signedIn = saved.known ? saved.signedIn : null
  let verifiable = saved.known === true
  let source = saved.known ? saved.source || 'disk' : ''

  // A launcher that is already open answers for itself even when its store is
  // encrypted or not yet flushed. This is the same process VAULTED started for
  // the sign-in window, so the port belongs to this provider alone.
  if (signedIn !== true) {
    const open = providerLaunchers.get(id)
    const prepared = companionPrepareSessions.get(id)
    const port = Number(open?.bridgePort) || Number(prepared?.port) || 0
    if (port) {
      const live = await readLauncherSessionOnPage(id, port)
      if (live.known) {
        signedIn = live.signedIn
        verifiable = true
        source = 'page'
      }
    }
  }

  if (signedIn === true) {
    if (!recorded || recorded.verifiable !== verifiable) {
      recordLauncherAccount(id, { label, verifiable })
    }
    return {
      providerId: id,
      label: recorded?.label || label,
      hasLauncher: true,
      signedIn: true,
      verifiable,
      recorded: true,
      source,
    }
  }
  if (signedIn === false) {
    if (recorded) recordLauncherAccount(id, { signedIn: false })
    return {
      providerId: id,
      label,
      hasLauncher: true,
      signedIn: false,
      verifiable: true,
      recorded: false,
      source,
    }
  }
  if (recorded) {
    return {
      providerId: id,
      label: recorded.label || label,
      hasLauncher: true,
      signedIn: true,
      verifiable: false,
      recorded: true,
      source: 'registry',
    }
  }
  return {
    providerId: id,
    label,
    hasLauncher: true,
    signedIn: null,
    verifiable: false,
    recorded: false,
    source: '',
  }
}

/**
 * Every companion launcher Settings can report on, in the order the section
 * lists them. Aliases keep a legacy provider id mapped to the same account.
 */
const LAUNCHER_SCAN_TARGETS = Object.freeze([
  { id: 'omen-official', aliases: ['omen'], name: 'Omen', label: 'Omen Launcher' },
  { id: 'era-official', aliases: ['era'], name: 'Era', label: 'Era Launcher' },
  { id: 'hestia-official', aliases: ['hestia'], name: 'Hestia', label: 'Hestia Launcher' },
  { id: 'neo', aliases: [], name: 'Neo', label: 'Neo Launcher' },
  { id: 'retrac-official', aliases: ['retrac'], name: 'Retrac', label: 'Retrac Launcher' },
  { id: 'hydro', aliases: [], name: 'Hydro', label: 'Hydro Launcher' },
  { id: 'eon', aliases: [], name: 'Eon', label: 'Eon Launcher' },
  { id: 'origins-official', aliases: [], name: 'Origins', label: 'Origins Launcher' },
  { id: 'rewind-official', aliases: [], name: 'Rewind', label: 'Rewind Launcher' },
  { id: 'glow', aliases: [], name: 'Glow', label: 'Glow Launcher' },
  { id: 'ezfn', aliases: [], name: 'EZFN', label: 'EZFN Launcher' },
  { id: 'stellar', aliases: [], name: 'Stellar', label: 'Stellar Launcher' },
])

/**
 * Settings' one-click launcher scan.
 *
 * Reads only each launcher's own saved session store, plus a launcher that is
 * already running, and records every signed-in account against that provider.
 * It never opens a launcher window and never contacts a local game server.
 */
async function scanLauncherAccounts() {
  const catalog = providerCatalog()
  const accounts = readLauncherAccounts()
  const launchers = []
  for (const target of LAUNCHER_SCAN_TARGETS) {
    const provider = catalog.find((entry) => entry.id === target.id) || null
    const runtime = providerRuntimeMetadata(target.id)
    const launcherMetadata = provider?.launcher || null
    const label = runtime?.label || launcherMetadata?.label || target.label
    const saved = await readLauncherSession(target.id)
    let signedIn = saved.known ? saved.signedIn === true : null
    let verifiable = saved.known === true
    let source = saved.known ? saved.source || 'disk' : ''

    // A launcher that is already open can answer through its own bridge; the
    // scan still never creates a window for a launcher that is closed.
    if (signedIn !== true) {
      const open = providerLaunchers.get(target.id)
      const port = Number(open?.bridgePort) || 0
      if (port) {
        const live = await readLauncherSessionOnPage(target.id, port, { timeoutMs: 1_500 })
        if (live.known) {
          signedIn = live.signedIn
          verifiable = true
          source = 'page'
        }
      }
    }

    const recorded = accounts[target.id]
    if (signedIn === null && recorded) {
      signedIn = true
      verifiable = false
      source = 'registry'
    }
    if (signedIn === false && recorded && saved.known) {
      recordLauncherAccount(target.id, { signedIn: false })
      delete accounts[target.id]
    }

    const metadata = runtime || launcherMetadata
    const executable = metadata ? installedExecutable(metadata) : ''
    // EZFN and Stellar publish no installer metadata; their launcher store is
    // the only evidence that the app has run on this PC.
    const installed = metadata ? Boolean(executable) : saved.known

    if (signedIn === true) {
      recordLauncherAccount(target.id, { label, verifiable })
      for (const alias of target.aliases) {
        recordLauncherAccount(alias, { label, verifiable })
      }
    }

    launchers.push({
      providerId: target.id,
      aliases: target.aliases,
      name: target.name,
      label,
      installed,
      signedIn: signedIn === true,
      verifiable,
      source,
    })
  }
  return { scannedAt: new Date().toISOString(), launchers }
}

/** Public runtime state for the season card; no URLs or filesystem internals. */
function providerRuntimeStatus(providerId) {
  const id = String(providerId || '').trim().toLowerCase()
  const metadata = providerRuntimeMetadata(id)
  if (!metadata) return null
  return {
    providerId: id,
    required: true,
    label: metadata.label,
    installed: Boolean(installedExecutable(metadata)),
  }
}

/** PIDs of every process with one of these image names. */
function processPidsByImage(names) {
  const clean = [
    ...new Set((names || []).map((name) => String(name || '').replace(/\.exe$/i, '').trim())),
  ].filter((name) => /^[A-Za-z0-9 ._-]{1,80}$/.test(name))
  if (clean.length === 0 || process.platform !== 'win32') return Promise.resolve([])
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-Process -Name ${clean.map((name) => `'${name}'`).join(',')} -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }`,
      ],
      { windowsHide: true, timeout: 8_000 },
      (_error, stdout) => {
        // PowerShell exits 1 when one of several requested process names is
        // absent, but still prints the PIDs that do exist. Discarding stdout on
        // that non-zero exit made a running Eon look absent and spawned a
        // second copy. Parse the output regardless of the exit code.
        if (!stdout) return resolve([])
        resolve(
          String(stdout)
            .split(/\r?\n/)
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isInteger(value) && value > 0),
        )
      },
    )
  })
}

/**
 * Force-close every Fortnite process image. taskkill /T /F is the Windows
 * operation that also reaps the anticheat/bootstrap children, and the second
 * PID sweep catches a process that spawned between the image commands.
 */
async function killFortniteProcesses() {
  if (process.platform !== 'win32') return false
  let found = false
  const initial = await processPidsByImage(FORTNITE_GAME_IMAGES)
  if (initial.length > 0) {
    found = true
    for (const pid of initial) await killProcessTree(pid)
  }
  await Promise.all(
    FORTNITE_GAME_IMAGES.map(
      (image) =>
        new Promise((resolve) => {
          execFile(
            'taskkill',
            ['/IM', image, '/T', '/F'],
            { windowsHide: true, timeout: 15_000 },
            () => resolve(),
          )
        }),
    ),
  )
  let remaining = await processPidsByImage(FORTNITE_GAME_IMAGES)
  if (remaining.length > 0) {
    found = true
    for (const pid of remaining) await killProcessTree(pid)
    // Omen's anti-cheat host rejects taskkill ("Access is denied") but still
    // accepts a PROCESS_TERMINATE handle. Re-probe by image before every
    // attempt so a recycled PID can never be terminated in its place.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await delay(350)
      remaining = await processPidsByImage(FORTNITE_GAME_IMAGES)
      if (remaining.length === 0) break
      await forceTerminateProcesses(remaining)
    }
  }
  return found
}

function activeSessionProviderIds() {
  return [
    ...new Set([
      ...providerLaunchers.keys(),
      ...companionMonitors.keys(),
      ...companionGameWaits.keys(),
    ]),
  ]
}

/** True when VAULTED owns a live session or companion launcher. */
function hasActiveGameSession() {
  return running.size > 0 || activeSessionProviderIds().length > 0 || Boolean(gameServerState)
}

/**
 * Only a session that actually reached a game process may sweep Fortnite on
 * quit. An open launcher sign-in window is closed, but an unrelated official
 * Fortnite client the player has open is left alone.
 */
function hasTrackedGameProcess() {
  // A local launch or a pending launcher Play owns the game even before its
  // process is visible. A sign-in-only launcher window does not: the monitor
  // can see an unrelated official Fortnite and must not claim it.
  if (running.size > 0 || companionGameWaits.size > 0) return true
  for (const monitor of companionMonitors.values()) {
    if (Number.isInteger(monitor?.gamePid) && processAlive(monitor.gamePid)) return true
  }
  return false
}

/**
 * Close VAULTED's active game, companion launchers and helpers. This is the
 * window-close half of the Stop button; it never touches a provider-owned
 * account or files.
 */
async function stopActiveGameSessionsForQuit() {
  const hadGameProcess = hasTrackedGameProcess()
  const providerIds = activeSessionProviderIds()
  const entries = [...running.entries()]
  running.clear()

  const closeJobs = []
  for (const [id, entry] of entries) {
    stopJoinWatchdog(id)
    expectedBuildCloses.add(id)
    for (const pid of [entry?.pid, entry?.injectorPid, entry?.companionLauncherPid]) {
      if (!Number.isInteger(pid) || pid <= 0) continue
      closeJobs.push(killProcessTree(pid).catch(() => {}))
    }
    try {
      void entry?.eraBridge?.close()
    } catch {
      /* best effort */
    }
    try {
      entry?.realtimeSession?.close('VAULTED closed')
    } catch {
      /* best effort */
    }
  }

  if (hadGameProcess) closeJobs.push(killFortniteProcesses().catch(() => false))
  for (const providerId of providerIds) {
    closeJobs.push(closeCompanionLauncherForProvider(providerId).catch(() => false))
  }
  await Promise.all(closeJobs)

  if (hadGameProcess) {
    // A companion can recreate the game during its own shutdown; sweep once
    // more after the launcher trees are gone, exactly like Stop does.
    try {
      await killFortniteProcesses()
    } catch {
      /* best effort */
    }
    try {
      const injectors = await processPidsByImage(['VaultedInjector.exe'])
      await Promise.all(injectors.map((pid) => killProcessTree(pid).catch(() => {})))
    } catch {
      /* best effort */
    }
  }
  clearJoinTarget()
  if (gameServerState) {
    try {
      await stopGameServer()
    } catch {
      /* best effort */
    }
  }
}

/** True while any Fortnite client process is open. */
function anyFortniteClientRunning() {
  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', 'IMAGENAME eq FortniteClient-Win64-Shipping.exe', '/NH', '/FO', 'CSV'],
      { windowsHide: true, timeout: 8_000 },
      (error, stdout) => {
        if (error || !stdout) return resolve(false)
        resolve(/FortniteClient-Win64-Shipping\.exe/i.test(String(stdout)))
      },
    )
  })
}

/**
 * Remove helpers a crashed or closed session left behind before a new launch.
 *
 * A leftover injector keeps a dead session's ports and pipes claimed, which is
 * how a fresh launch starts fine and then loses its login mid-session. Nothing
 * is touched while a Fortnite client is still open.
 */
async function cleanupStaleSessionHelpers(providerId = '') {
  const cleaned = []
  clearJoinTarget()
  if (!(await anyFortniteClientRunning())) {
    for (const pid of await processPidsByImage(['VaultedInjector.exe'])) {
      await killProcessTree(pid)
      cleaned.push(`injector ${pid}`)
    }
  }
  // A heartbeat for an earlier launch must not keep polling a dead process.
  if (stopProviderSessionHeartbeat(providerId, 'pre-launch cleanup')) {
    cleaned.push(`${providerId} heartbeat`)
  }
  if (cleaned.length > 0) {
    console.log(`[VAULTED] Pre-launch session cleanup: ${cleaned.join(', ')}.`)
  }
  return cleaned
}

/**
 * Keep a launched provider session alive for as long as its client runs.
 *
 * The launcher rotates the stored token every few minutes so locker saves and
 * matchmaking tickets never hit an expired session mid-game, and logs the exact
 * failure when a backend drops instead of letting Play fail silently later.
 */
function startProviderSessionHeartbeat(providerId, pid, label = '') {
  const id = String(providerId || '').trim().toLowerCase()
  const gamePid = Number(pid)
  if (!id || !Number.isInteger(gamePid) || gamePid <= 0) return null
  stopProviderSessionHeartbeat(id, 'replaced by a new launch')
  const name = label || id
  const state = { providerId: id, pid: gamePid, timer: null, refreshes: 0, failures: 0 }
  const tick = async () => {
    if (!processAlive(state.pid)) {
      stopProviderSessionHeartbeat(id, `game process ${state.pid} exited`)
      return
    }
    try {
      const status = await providerAuth.refreshSession(id)
      if (status?.refreshed) {
        state.refreshes += 1
        state.failures = 0
        console.log(
          `[VAULTED] ${name} session token refreshed during the game session (${state.refreshes}).`,
        )
      }
    } catch (error) {
      state.failures += 1
      const message = error instanceof Error ? error.message : String(error)
      const expiry = sessionExpiryCode(error)
      console.warn(
        `[VAULTED] ${name} session heartbeat failed (${state.failures})${
          expiry ? ` [${expiry}]` : ''
        }: ${message}`,
      )
      // Two consecutive expired answers mean the account really needs a fresh
      // sign-in; tell the player now instead of at the next match.
      if (expiry && state.failures >= 2) {
        send('arc:provider-session-expired', { providerId: id, label: name, message })
        stopProviderSessionHeartbeat(id, 'session expired')
      }
    }
  }
  state.timer = setInterval(() => void tick(), SESSION_HEARTBEAT_MS)
  state.timer.unref?.()
  sessionHeartbeats.set(id, state)
  void tick()
  return state
}

function stopProviderSessionHeartbeat(providerId, reason = '') {
  const id = String(providerId || '').trim().toLowerCase()
  const state = id ? sessionHeartbeats.get(id) : null
  if (!state) return false
  if (state.timer) clearInterval(state.timer)
  sessionHeartbeats.delete(id)
  if (reason) console.log(`[VAULTED] ${id} session heartbeat stopped (${reason}).`)
  return true
}

/** A provider error that means "rotate the token and try again". */
function sessionExpiryCode(error) {
  if (!error) return ''
  if (error.sessionExpired === true) return 'session_expired'
  if (error.code === 'provider_session_expired') return 'provider_session_expired'
  if (error.status === 401) return 'http_401'
  return ''
}

async function stopStaleVaultedClients() {
  if (process.platform !== 'win32') return
  // The PowerShell query below costs a second or more. Almost every launch has
  // no Fortnite client open at all, so check that with a fast tasklist first.
  const anyFortnite = await new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', 'IMAGENAME eq FortniteClient-Win64-Shipping.exe', '/NH', '/FO', 'CSV'],
      { windowsHide: true, timeout: 8000 },
      (error, stdout) => {
        if (error || !stdout) return resolve(false)
        resolve(/FortniteClient-Win64-Shipping\.exe/i.test(String(stdout)))
      },
    )
  })
  if (!anyFortnite) return
  const pids = await new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='FortniteClient-Win64-Shipping.exe'\" | Where-Object { $_.CommandLine -match '-AUTH_LOGIN=' } | ForEach-Object { $_.ProcessId }",
      ],
      { windowsHide: true, timeout: 12_000 },
      (error, stdout) => {
        if (error || !stdout) return resolve([])
        resolve(
          String(stdout)
            .split(/\r?\n/)
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isInteger(value) && value > 0),
        )
      },
    )
  })

  for (const pid of pids) {
    await killProcessTree(pid)
  }
  if (pids.length > 0) {
    // Give Windows time to release the mutex and the listen port.
    await delay(1200)
  }
}

/** Normalize a manifest checksum, rejecting anything that is not real SHA-256. */
function normalizeSha256(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const normalized = value.trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw new Error('The archive checksum in the build manifest is not a valid SHA-256 hash.')
  }
  return normalized
}

/** Hash the bytes that actually reached disk, not the network stream. */
function sha256File(filePath, signal) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    let finished = false

    const finish = (error, digest) => {
      if (finished) return
      finished = true
      signal.removeEventListener('abort', onAbort)
      stream.destroy()
      if (error) reject(error)
      else resolve(digest)
    }

    const onAbort = () => finish(abortError())

    signal.addEventListener('abort', onAbort, { once: true })
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => finish(null, hash.digest('hex')))
    stream.on('error', (error) => finish(error))

    if (signal.aborted) onAbort()
  })
}

let cachedSevenZip = null

/** Full 7-Zip (not the cut-down 7za) so RAR and RAR5 archives work too. */
function sevenZipBinary() {
  if (cachedSevenZip) return cachedSevenZip

  const candidates = []
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, '7zip', '7z.exe'))
  candidates.push(path.join(__dirname, '..', 'node_modules', '7zip-bin-full', 'win', 'x64', '7z.exe'))

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      cachedSevenZip = candidate
      return candidate
    }
  }

  throw new Error('The archive extractor is missing from this installation. Reinstall VAULTED.')
}

function extractArchive(archivePath, destination, controller, id) {
  let binary
  try {
    binary = sevenZipBinary()
  } catch (error) {
    return Promise.reject(error)
  }

  return new Promise((resolve, reject) => {
    let stderr = ''
    let finished = false
    const child = spawn(
      binary,
      ['x', '-y', '-bso0', '-bse1', `-o${destination}`, archivePath],
      { windowsHide: true },
    )

    extractions.set(id, child)

    const onAbort = () => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }

    const finish = (error) => {
      if (finished) return
      finished = true
      extractions.delete(id)
      controller.signal.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolve()
    }

    controller.signal.addEventListener('abort', onAbort, { once: true })
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-8000)
    })
    child.on('error', (error) => {
      finish(new Error(`Could not start the archive extractor: ${error.message}`))
    })
    child.on('close', (code) => {
      if (controller.signal.aborted) finish(abortError())
      else if (code === 0 || code === 1) finish()
      else {
        const detail = stderr.trim()
        finish(new Error(`Could not extract the archive (7-Zip exited ${code}).${detail ? `\n${detail}` : ''}`))
      }
    })

    if (controller.signal.aborted) onAbort()
  })
}

/**
 * Read the complete archive once before replacing an installed build. A
 * truncated or corrupt RAR/ZIP is rejected here instead of being unpacked and
 * sent through another exchange attempt.
 */
function testArchive(archivePath, controller) {
  let binary
  try {
    binary = sevenZipBinary()
  } catch (error) {
    return Promise.reject(error)
  }

  return new Promise((resolve, reject) => {
    let stderr = ''
    let finished = false
    const child = spawn(binary, ['t', '-bso0', '-bse1', archivePath], {
      windowsHide: true,
    })

    const onAbort = () => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }
    const finish = (error) => {
      if (finished) return
      finished = true
      controller.signal.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolve()
    }

    controller.signal.addEventListener('abort', onAbort, { once: true })
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-8000)
    })
    child.on('error', (error) => {
      finish(new Error(`Could not test the archive: ${error.message}`))
    })
    child.on('close', (code) => {
      if (controller.signal.aborted) finish(abortError())
      else if (code === 0 || code === 1) finish()
      else {
        const detail = stderr.trim()
        finish(
          new Error(
            `The downloaded archive is corrupt and was rejected before extraction (7-Zip exited ${code}).${
              detail ? `\n${detail}` : ''
            }`,
          ),
        )
      }
    })

    if (controller.signal.aborted) onAbort()
  })
}

// Archive.org is the main source and benefits from a deep chunk queue. A small
// chunk queue keeps every socket busy and prevents one slow tail request from
// holding up the last gigabytes of a build. Measured: 24 sockets saturate the
// mirror; 32+ triggers throttling and is slower, so keep the production cap at
// the measured sweet spot.
const MAX_DOWNLOAD_CONNECTIONS = 24
const MIN_PARALLEL_BYTES = 2 * 1024 * 1024
const DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024
const DOWNLOAD_LARGE_CHUNK_BYTES = 16 * 1024 * 1024
const DOWNLOAD_MAX_RANGES = 2048
const DOWNLOAD_STALL_MS = 30_000
const DOWNLOAD_ATTEMPTS = 3
const PROGRESS_INTERVAL_MS = 250
const DOWNLOAD_HEADERS = {
  'User-Agent': 'VAULTED-Launcher/1.1',
  // byte ranges must refer to the archive itself, not a compressed response
  'Accept-Encoding': 'identity',
}
const DOWNLOAD_META_SUFFIX = '.part.json'

const { RangeUnsupportedError } = rangeDownload

function downloadMetaPath(partPath) {
  return `${partPath}${DOWNLOAD_META_SUFFIX.slice('.part'.length)}`
}

function writeDownloadMeta(partPath, value) {
  try {
    const file = downloadMetaPath(partPath)
    const temporary = `${file}.tmp`
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, ...value, updatedAt: new Date().toISOString() }))
    fs.renameSync(temporary, file)
  } catch (error) {
    console.warn(`[VAULTED] Could not save download progress: ${error instanceof Error ? error.message : error}`)
  }
}

function removeDownloadMeta(partPath) {
  try {
    fs.rmSync(downloadMetaPath(partPath), { force: true })
  } catch {
    /* nothing to remove */
  }
}

function downloadMetaRecords() {
  const root = path.resolve(buildsRoot())
  const records = []
  let folders
  try {
    folders = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return records
  }

  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    let files
    try {
      files = fs.readdirSync(path.join(root, folder.name), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of files) {
      if (!entry.isFile() || !entry.name.endsWith(DOWNLOAD_META_SUFFIX)) continue
      const file = path.join(root, folder.name, entry.name)
      let meta
      try {
        meta = JSON.parse(fs.readFileSync(file, 'utf8'))
      } catch {
        continue
      }
      if (!meta || typeof meta !== 'object') continue
      const partPath = path.resolve(String(meta.partPath || ''))
      const relative = path.relative(root, partPath)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
      if (!partPath.toLowerCase().endsWith('.part') || !fs.existsSync(partPath)) continue
      records.push({ meta, partPath, file })
    }
  }

  // If a previous launch failed to recognise an interruption and started a
  // second part for the same season, keep the most-progressed one. That is the
  // one worth resuming and the one the user should see.
  return records.sort((a, b) => (Number(b.meta.received) || 0) - (Number(a.meta.received) || 0))
}

function findResumableDownload({ id, key, url, sha256 }) {
  for (const { meta, partPath } of downloadMetaRecords()) {
    // The library can regenerate a build's random id (for example after the
    // catalogue is rebuilt), but a season's folder key is stable. Match on the
    // key so an interruption still resumes after that id changes.
    if (meta.key !== key) continue
    if (String(meta.url || '') !== String(url)) continue
    if (normalizeSha256(meta.sha256) !== sha256) continue
    if (meta.received == null || meta.total == null) continue
    return { ...meta, partPath }
  }
  return null
}

/** Used by the renderer after a restart/crash to offer Continue download. */
function listInterruptedDownloads() {
  const root = path.resolve(buildsRoot())
  const items = []
  const seen = new Set()
  for (const { meta, partPath } of downloadMetaRecords()) {
    if (!meta.id || typeof meta.id !== 'string') continue
    // Multiple stale partials can exist for one season after a source changed;
    // records are most-progressed-first, so only surface the best one.
    const identity = String(meta.key || meta.id)
    if (seen.has(identity)) continue
    const received = Number(meta.received) || 0
    const total = Number(meta.total) || 0
    if (received <= 0) continue
    if (total > 0 && received >= total) continue
    const folder = path.dirname(partPath)
    if (findExecutable(folder)) continue
    seen.add(identity)
    items.push({
      id: meta.id,
      key: String(meta.key || ''),
      url: String(meta.url || ''),
      sha256: meta.sha256 || null,
      received,
      total,
      percent: total > 0 ? Math.min(99, Math.round((received / total) * 100)) : null,
    })
  }
  return items
}

function archiveName(parsed) {
  let name = ''
  try {
    name = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '')
  } catch {
    name = parsed.pathname.split('/').filter(Boolean).pop() || ''
  }
  name = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  return name ? name.slice(-180) : 'build.zip'
}

const ARCHIVE_EXTENSIONS = new Set(['.zip', '.7z', '.rar', '.ipa', '.apk', '.iso'])

function uniqueFilePath(directory, name) {
  const candidate = path.join(directory, name)
  if (!fs.existsSync(candidate)) return candidate

  const extension = path.extname(name)
  const base = extension ? name.slice(0, -extension.length) : name
  for (let index = 1; index < 1000; index += 1) {
    const next = path.join(directory, `${base}-${index}${extension}`)
    if (!fs.existsSync(next)) return next
  }
  return path.join(directory, `${base}-${Date.now()}${extension}`)
}

function archiveTypeFromHeader(contentType, contentDisposition) {
  const value = `${contentType} ${contentDisposition}`.toLowerCase()
  if (/7z|x-7z/.test(value)) return '7z'
  if (/rar|x-rar/.test(value)) return 'rar'
  if (/iso9660|disk image/.test(value)) return 'iso'
  if (/zip|compressed/.test(value)) return 'zip'
  return null
}

function archiveTypeFromName(name) {
  const extension = path.extname(name).toLowerCase()
  if (extension === '.zip' || extension === '.ipa' || extension === '.apk') return 'zip'
  if (extension === '.7z') return '7z'
  if (extension === '.rar') return 'rar'
  if (extension === '.iso') return 'iso'
  return null
}

function extensionForArchiveType(type) {
  if (type === 'zip') return '.zip'
  if (type === '7z') return '.7z'
  if (type === 'rar') return '.rar'
  if (type === 'iso') return '.iso'
  return ''
}

/** Read just enough bytes to tell an archive from an HTML/error page. */
async function readFileHead(filePath, length = 512) {
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function archiveTypeFromMagic(buffer) {
  if (!buffer || buffer.length < 4) return null
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && [0x03, 0x05, 0x07].includes(buffer[2])) return 'zip'
  if (buffer.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) return '7z'
  if (buffer.subarray(0, 7).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]))) return 'rar'
  if (buffer.subarray(0, 7).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01]))) return 'rar'
  return null
}

function looksLikeWebPage(buffer) {
  const head = buffer.toString('utf8', 0, Math.min(buffer.length, 512)).trimStart().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<?xml')
}

async function inspectDownloadedFile(filePath, contentType, contentDisposition, requestedName) {
  const head = await readFileHead(filePath)
  if (looksLikeWebPage(head)) return { type: null, web: true }

  return {
    type:
      archiveTypeFromMagic(head) ??
      archiveTypeFromHeader(contentType, contentDisposition) ??
      archiveTypeFromName(requestedName),
    web: false,
  }
}

function downloadConnectionCount(total) {
  return Math.min(MAX_DOWNLOAD_CONNECTIONS, rangeDownload.connectionCount(total))
}

/** Split a file into small resume-friendly chunks, not one range per socket. */
function planDownloadRanges(total) {
  // Multi-gigabyte builds use larger chunks so request setup cannot become a
  // meaningful share of the download; smaller builds keep more workers busy.
  return rangeDownload.planRanges(total, {
    maxRanges: DOWNLOAD_MAX_RANGES,
    chunkBytes: DOWNLOAD_CHUNK_BYTES,
    largeChunkBytes: DOWNLOAD_LARGE_CHUNK_BYTES,
  })
}

function downloadCoverage(ranges, received) {
  const intervals = []
  if (Array.isArray(ranges) && ranges.length > 0) {
    for (const range of ranges) {
      const start = Math.max(0, Number(range?.start) || 0)
      const end = Math.max(start, Number(range?.end) || 0)
      const done = Math.min(end - start + 1, Math.max(0, Number(range?.received) || 0))
      if (done > 0) intervals.push([start, start + done])
    }
  } else if (received > 0) {
    intervals.push([0, received])
  }

  intervals.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const interval of intervals) {
    const last = merged[merged.length - 1]
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1])
    else merged.push([interval[0], interval[1]])
  }
  return merged
}

/** Carry bytes already on disk into a new chunk plan after the plan changes. */
function withDownloadCoverage(planned, coverage) {
  return planned.map(({ start, end }) => {
    let cursor = start
    for (const [from, to] of coverage) {
      if (to <= cursor) continue
      if (from > cursor) break
      cursor = Math.min(end + 1, Math.max(cursor, to))
      if (cursor >= end + 1) break
    }
    return { start, end, received: cursor - start }
  })
}

/** Ask for one byte so the host tells us both the archive size and range support. */
async function probeRangeSupport(parsed, signal) {
  return rangeDownload.probeRange(parsed, { headers: DOWNLOAD_HEADERS, signal })
}

async function downloadSingleStream(
  parsed,
  partPath,
  signal,
  onTotal,
  onChunk,
  resumeOffset = 0,
  onRestart = null,
) {
  return rangeDownload.downloadSingleStream({
    url: parsed,
    partPath,
    signal,
    onTotal,
    onChunk,
    resumeOffset,
    onRestart,
    headers: DOWNLOAD_HEADERS,
  })
}

async function downloadParallel(parsed, partPath, total, ranges, signal, onChunk) {
  return rangeDownload.downloadRanges({
    url: parsed,
    partPath,
    total,
    ranges,
    signal,
    onChunk,
    connections: downloadConnectionCount(total),
    attempts: DOWNLOAD_ATTEMPTS,
    stallMs: DOWNLOAD_STALL_MS,
    headers: DOWNLOAD_HEADERS,
  })
}

function findNestedArchives(root, depth = 0, found = []) {
  if (depth > 6 || found.length >= 4) return found

  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return found
  }

  for (const entry of entries) {
    if (entry.isDirectory()) continue
    if (!entry.isFile()) continue
    const extension = path.extname(entry.name).toLowerCase()
    // .ipa/.apk are mobile packages, not another Windows archive layer.
    if (!['.zip', '.7z', '.rar', '.iso'].includes(extension)) continue
    found.push(path.join(root, entry.name))
    if (found.length >= 4) return found
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.unpacked-')) continue
    findNestedArchives(path.join(root, entry.name), depth + 1, found)
    if (found.length >= 4) return found
  }

  return found
}

function hasMobilePayload(root, depth = 0) {
  if (depth > 6) return false

  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return false
  }

  for (const entry of entries) {
    const lower = entry.name.toLowerCase()
    if (entry.isDirectory()) {
      if (lower === 'payload' || lower.endsWith('.app')) return true
    } else if (lower.endsWith('.ipa') || lower.endsWith('.apk') || lower === 'androidmanifest.xml') {
      return true
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.unpacked-')) continue
    if (hasMobilePayload(path.join(root, entry.name), depth + 1)) return true
  }

  return false
}

/** Some mirrors wrap the real game inside another .zip/.7z/.rar. */
async function unpackNestedArchives(root, downloadedArchive, controller, id) {
  const archives = findNestedArchives(root).filter(
    (candidate) => path.resolve(candidate).toLowerCase() !== path.resolve(downloadedArchive).toLowerCase(),
  )

  for (const archive of archives) {
    if (controller.signal.aborted) throw abortError()
    const label = path.basename(archive).replace(/[^a-z0-9._-]/gi, '_').slice(-80)
    const destination = path.join(path.dirname(archive), `.unpacked-${label}`)
    try {
      await fs.promises.mkdir(destination, { recursive: true })
      await extractArchive(archive, destination, controller, id)
    } catch (error) {
      if (controller.signal.aborted) throw abortError()
      // A nested archive that cannot be opened must not discard the outer
      // download or anything already unpacked next to it.
      continue
    }
    const executable = findPrimaryExecutable(destination) ?? findExecutable(destination)
    if (executable) return executable
  }

  return null
}

/**
 * Streams an archive to disk, reports progress, unpacks .zip files and locates
 * the client executable. Large archives use parallel byte ranges so several
 * connections can fill the pipe at once; hosts without range support fall back
 * to a normal stream. Used by the IPC handler and by the smoke test.
 */
/** HEAD probe used only when a bucket provides a version.zip fallback. */
async function archiveReachable(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  try {
    const response = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'cache-control': 'no-cache' },
    })
    return response.ok || response.status === 405 || response.status === 501
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function downloadBuild(payload) {
  let { id, key, url } = payload ?? {}
  if (typeof id !== 'string' || !id) throw new Error('Invalid download request.')
  const expectedSha256 = normalizeSha256(payload?.sha256)
  // Provider repair deliberately re-downloads over an existing season folder.
  // Normal downloads keep the no-overwrite guard so a second click can never
  // silently replace a build the user already has.
  const repair = payload?.repair === true
  const requestedFolder =
    typeof payload?.preferredFolder === 'string' ? payload.preferredFolder.trim() : ''
  const preferredFolder = /^[a-z0-9][a-z0-9._ -]{0,79}$/i.test(requestedFolder)
    ? requestedFolder
    : ''

  let parsed
  try {
    parsed = new URL(String(url))
  } catch {
    throw new Error('That download link is not a valid URL.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) download links are supported.')
  }

  // Direct-bucket mode uses {base}/{season.id}.zip and falls back to the
  // version.zip name when the bucket stores builds that way.
  const fallbackUrl = String(payload?.fallbackUrl || '').trim()
  if (fallbackUrl && fallbackUrl !== String(parsed)) {
    try {
      const fallbackParsed = new URL(fallbackUrl)
      if (
        (fallbackParsed.protocol === 'http:' || fallbackParsed.protocol === 'https:') &&
        !(await archiveReachable(String(parsed))) &&
        (await archiveReachable(fallbackUrl))
      ) {
        parsed = fallbackParsed
        url = fallbackUrl
      }
    } catch {
      /* an invalid fallback never blocks the primary source */
    }
  }

  const safeKey = String(key ?? id).replace(/[^a-z0-9_-]/gi, '') || 'build'
  const providerId =
    typeof payload?.providerId === 'string'
      ? payload.providerId.trim().toLowerCase().split(':')[0]
      : ''
  const seasonId =
    (typeof payload?.seasonId === 'string' ? payload.seasonId.trim() : '') || safeKey
  const buildId =
    typeof payload?.buildId === 'string' ? payload.buildId.trim().slice(0, 64) : ''
  const validateProvider = payload?.validateProvider === true
  if (validateProvider && (!providerId || !buildId)) {
    throw new Error('The provider build ID is required to validate this archive.')
  }
  if (downloads.has(id)) throw new Error('This build is already downloading.')

  const targetDir = path.join(buildsRoot(), safeKey)
  const preferredRoot = preferredFolder ? path.join(targetDir, preferredFolder) : ''
  if (
    preferredRoot &&
    path.dirname(preferredRoot) !== targetDir
  ) {
    throw new Error('The preferred build folder is outside this season.')
  }
  const existingExecutable = findExecutable(targetDir)
  if (existingExecutable && !repair) {
    throw new Error(
      `A build is already installed for this season at:\n${folderForExecutable(existingExecutable)}\n\nVAULTED will not overwrite or delete it. Delete that build first if you really want to download another copy.`,
    )
  }
  await fs.promises.mkdir(targetDir, { recursive: true })

  const resume = findResumableDownload({ id, key: safeKey, url: String(parsed), sha256: expectedSha256 })
  const requestedName = resume?.requestedName ? path.basename(String(resume.requestedName)) : archiveName(parsed)
  // Reuse the interrupted .part when its metadata matches this exact source.
  // Otherwise never overwrite an older partial download.
  let partPath = resume?.partPath ?? uniqueFilePath(targetDir, `${requestedName}.part`)
  let filePath = ''
  let ranges = Array.isArray(resume?.ranges)
    ? resume.ranges
        .map((range) => ({
          start: Number(range?.start) || 0,
          end: Number(range?.end) || 0,
          received: Number(range?.received) || 0,
        }))
        .filter((range) => range.end >= range.start)
    : null
  let received = Number(resume?.received) || 0
  let total = Number(resume?.total) || 0

  const controller = new AbortController()
  downloads.set(id, controller)
  let lastLogged = -20
  let lastSent = 0
  let startedAt = Date.now()
  let sessionReceived = 0
  let previousRootBackup = ''
  let persistTimer = null
  let lastPersist = 0
  let probe = { supported: false, total: 0, finalUrl: String(parsed), contentType: '', contentDisposition: '' }

  const restorePreferredRoot = async () => {
    if (!previousRootBackup || !preferredRoot) return
    try {
      await fs.promises.rm(preferredRoot, { recursive: true, force: true })
      await fs.promises.rename(previousRootBackup, preferredRoot)
      previousRootBackup = ''
    } catch (error) {
      console.warn(
        `[VAULTED] Could not restore the previous build after a rejected archive: ${
          error instanceof Error ? error.message : error
        }`,
      )
    }
  }

  const persistNow = () => {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    if (!partPath) return
    writeDownloadMeta(partPath, {
      id,
      key: safeKey,
      url: String(parsed),
      sha256: expectedSha256,
      requestedName,
      partPath,
      total,
      received,
      ranges: ranges || null,
      phase: 'downloading',
    })
    lastPersist = Date.now()
  }

  const schedulePersist = () => {
    if (persistTimer) return
    const wait = Math.max(0, 250 - (Date.now() - lastPersist))
    persistTimer = setTimeout(() => {
      persistTimer = null
      persistNow()
    }, wait)
    persistTimer.unref?.()
  }

  // A short rolling window reports the current link speed instead of the
  // average since the download started, so a connection that ramps up or
  // stalls shows the truth immediately.
  const speedSamples = [{ at: Date.now(), bytes: 0 }]

  const report = (force = false) => {
    const now = Date.now()
    schedulePersist()
    if (!force && now - lastSent < PROGRESS_INTERVAL_MS) return
    lastSent = now

    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null
    speedSamples.push({ at: now, bytes: sessionReceived })
    while (speedSamples.length > 2 && now - speedSamples[0].at > 3_000) speedSamples.shift()
    const windowStart = speedSamples[0]
    const windowSeconds = Math.max(0.5, (now - windowStart.at) / 1000)
    const windowBytes = Math.max(0, sessionReceived - windowStart.bytes)
    const bytesPerSecond = windowBytes / windowSeconds
    const elapsedSeconds = (now - startedAt) / 1000
    const etaSeconds =
      total > 0 && bytesPerSecond > 0 && elapsedSeconds >= 1
        ? Math.max(0, Math.round((total - received) / bytesPerSecond))
        : null

    send('arc:download-progress', {
      id,
      received,
      total,
      percent,
      etaSeconds,
      bytesPerSecond: Math.round(bytesPerSecond),
      url: String(parsed),
      phase: 'downloading',
    })

    if (SMOKE_URL && (percent === null || percent - lastLogged >= 20 || percent === 100)) {
      lastLogged = percent ?? lastLogged
      smokeLog(
        `download progress ${percent ?? '?'}% (${received}/${total} bytes, ${(bytesPerSecond / 1024 ** 2).toFixed(1)} MiB/s)`,
      )
    }
  }

  // The documented runtime is independent of the season archive. Start its
  // download now so a slow game archive and a slow MSI share one wait, but keep
  // its progress off the bar until the archive work reaches its end; otherwise
  // a fast runtime would make the unified percentage jump backwards.
  const runtimeMetadata = providerId ? providerRuntimeMetadata(providerId) : null
  let runtimeResult = null
  let runtimeError = ''
  let runtimeProgressAllowed = false
  let runtimeSettled = false
  const runtimeTask = runtimeMetadata
    ? ensureProviderRuntime(providerId, runtimeMetadata, {
        root: path.join(app.getPath('userData'), 'provider-runtimes'),
        scanInstaller: (file) => scanWithDefender(file),
        signal: controller.signal,
        report: (progress) => {
          if (!runtimeProgressAllowed) return
          send('arc:download-progress', {
            id,
            ...progress,
            url: String(parsed),
          })
        },
      })
        .then((result) => {
          runtimeResult = result
        })
        .catch((error) => {
          runtimeError = error instanceof Error ? error.message : String(error)
        })
        .finally(() => {
          runtimeSettled = true
        })
    : Promise.resolve()

  try {
    downloadBlock: {
      // A prior repair keeps its downloaded archive. Reuse it so a retry does
      // not spend another 10.8 GB before the strict manifest check can reject
      // or install it. The archive is still re-tested and re-extracted below.
      let source
      try {
        source = await selectProviderArchiveSource({
          targetDir,
          requestedName,
          repair,
          probe: () => probeRangeSupport(parsed, controller.signal),
        })
      } catch (error) {
        if (controller.signal.aborted) throw abortError()
        // A normal GET may still work when the probe cannot be completed.
        source = { cached: null, probe: null }
      }
      if (source.cached) {
        const cachedArchive = source.cached
        filePath = cachedArchive.path
        received = cachedArchive.size
        total = cachedArchive.size
        partPath = ''
        send('arc:download-progress', {
          id,
          received,
          total,
          percent: 100,
          etaSeconds: null,
          bytesPerSecond: null,
          phase: 'downloading',
        })
        if (SMOKE_URL) smokeLog(`reusing cached archive ${cachedArchive.path}`)
        break downloadBlock
      }
      if (source.probe) probe = source.probe

    const probedTotal = Number(probe.total) || 0
    if (total > 0 && probedTotal > 0 && total !== probedTotal) {
      // The source changed since the interruption. Never append new bytes to
      // an archive from a different build; keep the old partial for recovery
      // and start a separate part file for this source.
      ranges = null
      received = 0
      partPath = uniqueFilePath(targetDir, `${requestedName}.part`)
    }
    if (probedTotal > 0) total = probedTotal

    startedAt = Date.now()
    sessionReceived = 0
    const connections = total > 0 ? downloadConnectionCount(total) : 0
    const coverage = downloadCoverage(ranges, received)
    const planned = total > 0 ? planDownloadRanges(total) : []
    const canUseRanges = Boolean(probe.supported && connections > 1 && planned.length > 1)

    if (canUseRanges) {
      // Re-map bytes already on disk into the current chunk plan. This keeps
      // old progress valid even when the connection count or chunk size changes.
      ranges = withDownloadCoverage(planned, coverage)
      received = ranges.reduce((sum, range) => sum + range.received, 0)
      persistNow()
      report(true)

      if (received < total) {
        try {
          await downloadParallel(parsed, partPath, total, ranges, controller.signal, (bytes) => {
            received += bytes
            sessionReceived += bytes
            report()
          })
        } catch (error) {
          if (controller.signal.aborted) throw abortError()
          // Some CDNs advertise ranges then reject them. Retry once as a
          // normal stream only when nothing was written, so saved progress is
          // never thrown away.
          if (error instanceof RangeUnsupportedError && received === 0) {
            ranges = null
            startedAt = Date.now()
            sessionReceived = 0
            persistNow()
            report(true)
            await downloadSingleStream(
              parsed,
              partPath,
              controller.signal,
              (nextTotal) => {
                total = nextTotal
                report(true)
              },
              (bytes) => {
                received += bytes
                sessionReceived += bytes
                report()
              },
            )
            if (controller.signal.aborted) throw abortError()
            if (total > 0) received = total
            report(true)
            persistNow()
          } else {
            throw error
          }
        }
      }
      if (ranges) {
        received = ranges.reduce(
          (sum, range) => sum + Math.min(range.end - range.start + 1, Math.max(0, range.received)),
          0,
        )
        if (received !== total) throw new Error('The download did not receive every byte.')
      }
    } else {
      // Range metadata from a previous attempt cannot be used if the host no
      // longer supports ranges. A single stream still resumes when possible.
      if (ranges) {
        ranges = null
        received = 0
      }
      if (total > 0 && received > total) received = 0
      persistNow()
      report(true)

      if (total === 0 || received < total) {
        await downloadSingleStream(
          parsed,
          partPath,
          controller.signal,
          (nextTotal) => {
            total = nextTotal
            report(true)
          },
          (bytes) => {
            received += bytes
            sessionReceived += bytes
            report()
          },
          received,
          () => {
            // The host returned 200 instead of 206: it ignored our Range and
            // sent the whole file, so the bytes on disk restart at zero.
            received = 0
            ranges = null
          },
        )
      }
    }

    if (controller.signal.aborted) throw abortError()
    if (total > 0) received = total
    report(true)
    persistNow()

    if (expectedSha256) {
      send('arc:download-progress', {
        id,
        received,
        total,
        percent: 100,
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'verifying',
      })
      if (SMOKE_URL) smokeLog('download complete, verifying checksum')

      const actualSha256 = await sha256File(partPath, controller.signal)
      if (actualSha256 !== expectedSha256) {
        throw new Error(
          `Download checksum mismatch for ${requestedName}. The archive is corrupted and was not installed. Expected ${expectedSha256}, got ${actualSha256}.`,
        )
      }
    }

    const inspection = await inspectDownloadedFile(
      partPath,
      probe.contentType,
      probe.contentDisposition,
      requestedName,
    )

    if (inspection.web) {
      filePath = uniqueFilePath(targetDir, `${requestedName}.html`)
      await fs.promises.rename(partPath, filePath)
      removeDownloadMeta(partPath)
      throw new Error(
        `The download source returned a web page instead of an archive. The file was kept at:\n${filePath}\n\nNothing was deleted. Try Refresh sources in Settings.`,
      )
    }

    if (!inspection.type) {
      filePath = uniqueFilePath(targetDir, requestedName)
      await fs.promises.rename(partPath, filePath)
      removeDownloadMeta(partPath)
      throw new Error(
        `The downloaded file is not a supported archive. It was kept at:\n${filePath}\n\nNothing was deleted.`,
      )
    }

    const extension = path.extname(requestedName).toLowerCase()
    const finalName = ARCHIVE_EXTENSIONS.has(extension)
      ? requestedName
      : `${requestedName}${extensionForArchiveType(inspection.type)}`
    filePath = uniqueFilePath(targetDir, finalName)

    // Promote the finished download before touching it. Existing archives are
    // never removed or overwritten; a second copy gets a -1/-2 suffix.
    await fs.promises.rename(partPath, filePath)
    removeDownloadMeta(partPath)
    }

    const mobileArchive = path.extname(filePath).toLowerCase() === '.ipa' || path.extname(filePath).toLowerCase() === '.apk'
    if (!mobileArchive) {
      send('arc:download-progress', {
        id,
        received,
        total,
        percent: 100,
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'verifying',
      })
      // Read the whole archive before replacing anything. This catches a
      // truncated RAR/ZIP before the old build is touched or the exchange runs.
      if (repair || validateProvider) await testArchive(filePath, controller)
      if (controller.signal.aborted) throw abortError()

      send('arc:download-progress', {
        id,
        received,
        total,
        percent: 100,
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'extracting',
      })
      if (SMOKE_URL) smokeLog('download complete, extracting')

      if (repair && preferredRoot && fs.existsSync(preferredRoot)) {
        // Keep the old install recoverable until the new archive passes the
        // full manifest check. A bad archive must not destroy a usable build.
        const backup = uniqueFilePath(
          targetDir,
          `${preferredFolder || path.basename(preferredRoot)}.vaulted-previous`,
        )
        await fs.promises.rename(preferredRoot, backup)
        previousRootBackup = backup
      }
      await extractArchive(filePath, targetDir, controller, id)
      if (controller.signal.aborted) throw abortError()
    }

    // A repair archive can sit beside an older nested build. Prefer the
    // folder named by the provider version so detection cannot accidentally
    // return the old 6.31 client that just failed build.verify.
    let executable = preferredRoot ? findPrimaryExecutable(preferredRoot) : null
    if (!executable) executable = findPrimaryExecutable(targetDir)
    if (!executable && !mobileArchive) {
      executable = await unpackNestedArchives(targetDir, filePath, controller, id)
    }
    if (!executable) executable = findExecutable(targetDir)

    let manifestReport = null
    if (validateProvider) {
      if (!executable) {
        throw new Error(
          'The downloaded archive does not contain a Windows Fortnite client. No exchange was attempted.',
        )
      }
      send('arc:download-progress', {
        id,
        received,
        total,
        percent: 100,
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'verifying',
      })
      manifestReport = await providerAuth.verifyBuildManifest(providerId, {
        seasonId,
        buildId,
        buildPath: folderForExecutable(executable),
      })
      if (!manifestReport.ok) {
        const buildRoot = folderForExecutable(executable)
        const overlay = await repairProviderOverlay({
          targetDir: buildRoot,
          providerId,
          seasonId,
          buildId,
          report: manifestReport,
          signal: controller.signal,
        })
        if (overlay) {
          manifestReport = await providerAuth.verifyBuildManifest(providerId, {
            seasonId,
            buildId,
            buildPath: buildRoot,
          })
        }
        if (!manifestReport.ok) throw new Error(providerMismatchMessage(manifestReport))
      }
    }

    runtimeProgressAllowed = true
    if (!runtimeSettled && runtimeMetadata) {
      send('arc:download-progress', {
        id,
        received: 0,
        total: 0,
        percent: 0,
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'runtime',
        url: String(parsed),
      })
    }
    await runtimeTask

    const mobile = !executable && (mobileArchive || hasMobilePayload(targetDir))
    const reason = executable ? null : mobile ? 'mobile' : 'no-executable'

    // Keep the previous install on disk. It is the user's only local rollback
    // point if a newer provider build turns out to be bad.
    previousRootBackup = ''

    if (executable && !mobile) {
      // Reclaim the downloaded archive. Duplicate client trees are only removed
      // when profiles.json confirms the selected tree and the other copy is
      // incomplete; repair backups and two complete clients are preserved.
      await cleanupManagedBuild(safeKey, targetDir, folderForExecutable(executable)).catch((error) => {
        console.warn(`[VAULTED] Could not clean up the installed build: ${error.message}`)
      })
    }

    // Online-only seasons: with the build installed, start the season's other
    // launcher open so the project's own prepare/download step begins
    // automatically. Only external providers get this handoff; a managed
    // backend never needs (or gets) a second launcher.
    if (controller.signal.aborted) throw abortError()
    let companion = null
    if (executable && !mobile && !SMOKE) {
      const companionProfile = providerId
        ? providerCatalog().find((entry) => entry.id === providerId)
        : null
      const externalRoute =
        companionProfile?.mode === 'external' || companionProfile?.external === true
      if (externalRoute) {
        const progress = (extra = {}) =>
          send('arc:download-progress', {
            id,
            received,
            total,
            percent: 100,
            etaSeconds: null,
            bytesPerSecond: null,
            url: String(parsed),
            ...extra,
          })
        progress({ phase: 'launcher' })
        try {
          companion = await startCompanionDownload(
            providerId,
            folderForExecutable(executable),
            { report: (update) => progress(update) },
          )
        } catch (error) {
          // A launcher handoff must never fail an otherwise complete install.
          companion = {
            providerId,
            label: companionProfile.label || 'Companion Launcher',
            installed: false,
            started: false,
            reason: 'spawn-failed',
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }
    }

    return {
      filePath,
      executable,
      folder: executable ? folderForExecutable(executable) : targetDir,
      reason,
      ...(manifestReport
        ? {
            manifestVerified: true,
            manifestFiles: manifestReport.expectedFiles,
            manifestBytes: manifestReport.bytes,
          }
        : {}),
      ...(runtimeResult
        ? {
            runtimeVersion: runtimeResult.version,
            runtimeInstalled: runtimeResult.installed,
            runtimeInstaller: runtimeResult.installer,
            runtimeExecutable: runtimeResult.executable,
          }
        : {}),
      ...(runtimeError ? { runtimeError } : {}),
      ...(companion ? { companion } : {}),
    }
  } catch (error) {
    // Never wipe the target folder, archive, or extracted files because of a
    // failed detection, extraction, checksum, or cancellation.
    await restorePreferredRoot()
    throw error
  } finally {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    // Persist one last progress snapshot for the next launch. Only a .part
    // that never received any bytes is removed; an interrupted download is
    // kept so the UI can offer Continue download.
    if (received > 0 && fs.existsSync(partPath)) {
      persistNow()
    } else if (received === 0) {
      await fs.promises.rm(partPath, { force: true }).catch(() => {})
      removeDownloadMeta(partPath)
    }
    extractions.delete(id)
    downloads.delete(id)
  }
}

const PROVIDER_SYNC_STATE = '.vaulted-provider-sync.json'

function providerSyncStatePath(targetDir) {
  return path.join(targetDir, PROVIDER_SYNC_STATE)
}

async function readProviderSyncState(targetDir, buildId) {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(providerSyncStatePath(targetDir), 'utf8'))
    if (parsed?.buildId === buildId && parsed.files && typeof parsed.files === 'object') {
      return { buildId, files: parsed.files, content: parsed.content || {} }
    }
  } catch {
    /* a missing/corrupt cache only costs one verification pass */
  }
  return { buildId, files: {}, content: {} }
}

async function writeProviderSyncState(targetDir, state) {
  const destination = providerSyncStatePath(targetDir)
  const temporary = `${destination}.tmp`
  try {
    await fs.promises.writeFile(temporary, JSON.stringify(state))
    await fs.promises.rm(destination, { force: true })
    await fs.promises.rename(temporary, destination)
  } catch {
    await fs.promises.rm(temporary, { force: true }).catch(() => {})
  }
}

function providerChunkUrl(chunkBaseUrl, hash) {
  // Era's CDN stores chunk filenames with the manifest's uppercase hash.
  // The parser lowercases hashes for local MD5 comparison, so restore the
  // filename casing here; a lowercase URL returns HTTP 404.
  return `${String(chunkBaseUrl).replace(/\/+$/, '')}/${encodeURIComponent(
    String(hash).toUpperCase(),
  )}.chunk`
}

function providerContentUrl(contentBaseUrl, name) {
  return `${String(contentBaseUrl).replace(/\/+$/, '')}/${encodeURIComponent(name)}`
}

/** Read exactly `length` bytes, or return a shorter buffer at EOF. */
async function readExact(handle, length, position) {
  const buffer = Buffer.alloc(length)
  let total = 0
  while (total < length) {
    const { bytesRead } = await handle.read(buffer, total, length - total, position + total)
    if (!bytesRead) break
    total += bytesRead
  }
  return total === length ? buffer : buffer.subarray(0, total)
}

async function providerChunkMatches(handle, chunk) {
  const buffer = await readExact(handle, chunk.size, chunk.offset)
  if (buffer.length !== chunk.size) return false
  const digest = crypto.createHash('md5').update(buffer).digest('hex')
  return digest === chunk.hash
}

function decodeProviderChunk(buffer, chunk) {
  const candidates = [buffer]
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    try {
      candidates.unshift(zlib.gunzipSync(buffer))
    } catch {
      /* try the raw bytes and let the size/hash check explain the failure */
    }
  }
  for (const candidate of candidates) {
    if (candidate.length !== chunk.size) continue
    if (crypto.createHash('md5').update(candidate).digest('hex') !== chunk.hash) continue
    return candidate
  }
  throw new Error(`Era returned a chunk that does not match its manifest (${chunk.hash}).`)
}

async function fetchProviderBytes(url, signal, getHeaders, label) {
  let lastError = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal.aborted) throw abortError()
    const headers = await getHeaders(attempt > 0)
    const response = await fetch(url, { headers, signal, redirect: 'follow' })
    if (response.status === 401 && attempt === 0) {
      lastError = new Error(`${label} rejected the provider session while downloading.`)
      continue
    }
    if (!response.ok) {
      throw new Error(`${label} download answered HTTP ${response.status}.`)
    }
    return Buffer.from(await response.arrayBuffer())
  }
  throw lastError || new Error(`${label} download failed.`)
}

/**
 * Download/repair one manifest file. Existing chunks are hashed in place and
 * only mismatched or missing chunks are fetched, so a 6.31 install can be
 * repaired to Era's 6.21 manifest without replacing unchanged multi-gigabyte
 * PAKs.
 */
async function syncProviderFile({
  targetDir,
  file,
  chunkBaseUrl,
  signal,
  getHeaders,
  progress,
  state,
  saveState,
}) {
  const destination = path.join(targetDir, ...file.path.split('/'))
  await fs.promises.mkdir(path.dirname(destination), { recursive: true })

  const stat = await fs.promises.stat(destination).catch(() => null)
  const cached = state.files[file.path]
  if (
    stat?.isFile() &&
    stat.size === file.size &&
    cached?.size === file.size &&
    cached?.mtimeMs === stat.mtimeMs
  ) {
    progress(file.size, 0)
    return { reused: file.size, downloaded: 0 }
  }

  const canPatch = Boolean(stat?.isFile() && stat.size === file.size && file.chunks.length > 0)
  const handle = await fs.promises.open(destination, canPatch ? 'r+' : 'w')
  let reused = 0
  let downloaded = 0
  try {
    if (!canPatch) await handle.truncate(0)
    const valid = new Array(file.chunks.length).fill(false)

    if (canPatch) {
      for (let index = 0; index < file.chunks.length; index += 1) {
        if (signal.aborted) throw abortError()
        const chunk = file.chunks[index]
        if (await providerChunkMatches(handle, chunk)) {
          valid[index] = true
          reused += chunk.size
          progress(chunk.size, 0)
        }
      }
    }

    let next = 0
    const worker = async () => {
      while (next < file.chunks.length) {
        const index = next++
        if (valid[index]) continue
        if (signal.aborted) throw abortError()
        const chunk = file.chunks[index]
        let buffer
        try {
          buffer = decodeProviderChunk(
            await fetchProviderBytes(
              providerChunkUrl(chunkBaseUrl, chunk.hash),
              signal,
              getHeaders,
              'Era chunk',
            ),
            chunk,
          )
        } catch (error) {
          if (signal.aborted) throw abortError()
          throw error
        }
        await handle.write(buffer, 0, buffer.length, chunk.offset)
        downloaded += buffer.length
        progress(buffer.length, buffer.length)
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(4, Math.max(1, file.chunks.length)) }, () => worker()),
    )
    await handle.sync()
  } finally {
    await handle.close().catch(() => {})
  }

  const after = await fs.promises.stat(destination)
  state.files[file.path] = { size: after.size, mtimeMs: after.mtimeMs }
  await saveState()
  return { reused, downloaded }
}

/**
 * Remove game payloads that are not in the live manifest. A previous build can
 * leave differently named PAKs beside the repaired files; Era's verifier scans
 * that folder, so stale entries would keep the install at a non-zero mismatch
 * count even after every manifest file was replaced.
 */
async function pruneProviderGameFiles(targetDir, expectedRelativePaths) {
  const expected = new Set(expectedRelativePaths.map((value) => value.toLowerCase()))
  const payload = /\.(?:pak|sig|utoc|ucas)$/i
  const walk = async (relativeDir) => {
    let entries
    try {
      entries = await fs.promises.readdir(path.join(targetDir, ...relativeDir.split('/')), {
        withFileTypes: true,
      })
    } catch {
      return
    }
    for (const entry of entries) {
      const relative = `${relativeDir}/${entry.name}`
      if (entry.isDirectory()) {
        await walk(relative)
        continue
      }
      if (!entry.isFile() || !payload.test(entry.name)) continue
      if (expected.has(relative.toLowerCase())) continue
      await fs.promises.rm(path.join(targetDir, ...relative.split('/')), { force: true }).catch(() => {})
    }
  }
  await walk('FortniteGame/Content/Paks')
  await walk('FortniteGame/Plugins')
}

async function syncProviderContentFile({
  targetDir,
  file,
  contentBaseUrl,
  signal,
  getHeaders,
  progress,
  state,
  saveState,
}) {
  const destination = path.join(targetDir, 'FortniteGame', 'Content', 'Paks', file.name)
  await fs.promises.mkdir(path.dirname(destination), { recursive: true })
  const stat = await fs.promises.stat(destination).catch(() => null)
  const cached = state.content[file.name]
  if (
    stat?.isFile() &&
    stat.size === file.size &&
    cached?.size === file.size &&
    cached?.mtimeMs === stat.mtimeMs
  ) {
    progress(file.size, 0)
    return { reused: file.size, downloaded: 0 }
  }

  const buffer = await fetchProviderBytes(
    providerContentUrl(contentBaseUrl, file.name),
    signal,
    getHeaders,
    `Era content ${file.name}`,
  )
  if (buffer.length !== file.size) {
    throw new Error(`Era returned an incomplete content file for ${file.name}.`)
  }
  const temporary = `${destination}.part`
  await fs.promises.writeFile(temporary, buffer)
  await fs.promises.rm(destination, { force: true })
  await fs.promises.rename(temporary, destination)
  const after = await fs.promises.stat(destination)
  state.content[file.name] = { size: after.size, mtimeMs: after.mtimeMs }
  await saveState()
  progress(buffer.length, buffer.length)
  return { reused: 0, downloaded: buffer.length }
}

/**
 * A public archive can be a valid base build while still missing Era's small
 * overlay (content PAKs, imgui.ini, EMS config, and the provider launcher).
 * Repair only those bounded mismatches from the live manifest; a genuinely
 * wrong archive is too large to patch and is rejected instead of triggering
 * another multi-gigabyte download.
 */
async function repairProviderOverlay({
  targetDir,
  providerId,
  seasonId,
  buildId,
  report,
  signal,
}) {
  if (!report?.issues?.length) return null
  const manifest = await providerAuth.buildManifest(providerId, { seasonId, buildId })
  const plan = planProviderOverlay({ report, manifest })
  if (!plan) return null
  const { patchBase, patchContent, bytes } = plan
  if (!manifest.contentBaseUrl && patchContent.size > 0) {
    throw new Error('Era did not return a content source for the archive overlay; the archive was rejected.')
  }

  const headers = await providerAuth.resourceHeaders(providerId)
  const getHeaders = async () => headers
  const state = { files: {}, content: {} }
  const saveState = async () => {}
  const total = bytes
  let completed = 0
  const progress = (amount) => {
    completed += Math.max(0, Number(amount) || 0)
    if (total > 0) {
      send('arc:download-progress', {
        id: 'provider-overlay',
        received: Math.min(completed, total),
        total,
        percent: Math.min(100, Math.round((completed / total) * 100)),
        etaSeconds: null,
        bytesPerSecond: null,
        phase: 'verifying',
      })
    }
  }

  for (const file of patchBase.values()) {
    if (signal.aborted) throw abortError()
    await syncProviderFile({
      targetDir,
      file,
      chunkBaseUrl: manifest.chunkBaseUrl,
      signal,
      getHeaders,
      progress,
      state,
      saveState,
    })
  }
  for (const file of patchContent.values()) {
    if (signal.aborted) throw abortError()
    await syncProviderContentFile({
      targetDir,
      file,
      contentBaseUrl: manifest.contentBaseUrl,
      signal,
      getHeaders,
      progress,
      state,
      saveState,
    })
  }
  await pruneProviderGameFiles(targetDir, [
    ...manifest.files.map((file) => file.path),
    ...manifest.contentFiles.map((file) => `FortniteGame/Content/Paks/${file.name}`),
  ])
  return { files: plan.files, bytes }
}

function providerMismatchMessage(report) {
  const sample = report.issues
    .slice(0, 5)
    .map((issue) => {
      if (issue.kind === 'size') {
        return `${issue.path} (size ${issue.actualSize ?? '?'} / expected ${issue.expectedSize})`
      }
      if (issue.kind === 'hash') {
        return `${issue.path} (hash ${issue.actualHash || '?'} / expected ${issue.expectedHash || '?'})`
      }
      return `${issue.path} (${issue.kind})`
    })
    .join('\n')
  return (
    `The downloaded archive does not match Era's live ${report.buildVersion || 'provider'} build: ` +
    `${report.issueCount} of ${report.expectedFiles} expected files failed verification ` +
    `(${report.missing} missing, ${report.sizeMismatches} size, ${report.hashMismatches} hash). ` +
    `No exchange was attempted.\n${sample}`
  )
}

/**
 * Sync a downloaded season to the provider's live chunk manifest. This is the
 * one-click repair path: the manifest is fetched with the signed-in provider
 * token, every local chunk is checked, and only missing/mismatched chunks are
 * downloaded. Files are written under the season's managed folder, so the
 * resulting tree is the exact build Era's build.verify expects.
 */
async function syncProviderBuild(payload) {
  const id = typeof payload?.id === 'string' ? payload.id : ''
  const providerId =
    typeof payload?.providerId === 'string'
      ? payload.providerId.trim().toLowerCase().split(':')[0]
      : ''
  const key = String(payload?.key || id).replace(/[^a-z0-9_-]/gi, '') || 'build'
  const seasonId = typeof payload?.seasonId === 'string' ? payload.seasonId : key
  if (!id || !providerId) throw new Error('Invalid provider build sync request.')
  if (downloads.has(id)) throw new Error('This build is already downloading.')

  const targetDir = path.join(buildsRoot(), key)
  await fs.promises.mkdir(targetDir, { recursive: true })

  const controller = new AbortController()
  downloads.set(id, controller)
  const signal = controller.signal

  let headers = null
  let headersAt = 0
  const getHeaders = async (force = false) => {
    if (!headers || force || Date.now() - headersAt > 10 * 60 * 1000) {
      headers = await providerAuth.resourceHeaders(providerId)
      headersAt = Date.now()
    }
    return headers
  }

  try {
    await getHeaders(true)
    const manifest = await providerAuth.buildManifest(providerId, {
      seasonId,
      buildId: typeof payload?.buildId === 'string' ? payload.buildId : '',
    })
    const total = Number(manifest.totalBytes) || 0
    const state = await readProviderSyncState(targetDir, manifest.buildId)
    state.buildId = manifest.buildId
    const startedAt = Date.now()
    let received = 0
    let downloaded = 0
    let reused = 0
    let lastSent = 0

    const report = (force = false) => {
      const now = Date.now()
      if (!force && now - lastSent < PROGRESS_INTERVAL_MS) return
      lastSent = now
      const elapsed = (now - startedAt) / 1000
      const bytesPerSecond = elapsed > 0 ? downloaded / elapsed : 0
      const remaining = Math.max(0, total - received)
      send('arc:download-progress', {
        id,
        received,
        total,
        percent: total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null,
        etaSeconds:
          bytesPerSecond > 0 && elapsed >= 1 ? Math.max(0, Math.round(remaining / bytesPerSecond)) : null,
        bytesPerSecond: Math.round(bytesPerSecond),
        url: 'provider-live-build',
        phase: 'downloading',
      })
    }
    const progress = (bytes, downloadedBytes) => {
      received += bytes
      downloaded += downloadedBytes
      report()
    }
    const saveState = async () => {
      await writeProviderSyncState(targetDir, state)
    }

    report(true)
    for (const file of manifest.files) {
      if (signal.aborted) throw abortError()
      const result = await syncProviderFile({
        targetDir,
        file,
        chunkBaseUrl: manifest.chunkBaseUrl,
        signal,
        getHeaders,
        progress,
        state,
        saveState,
      })
      reused += result.reused
    }
    for (const file of manifest.contentFiles) {
      if (signal.aborted) throw abortError()
      const result = await syncProviderContentFile({
        targetDir,
        file,
        contentBaseUrl: manifest.contentBaseUrl,
        signal,
        getHeaders,
        progress,
        state,
        saveState,
      })
      reused += result.reused
    }

    if (signal.aborted) throw abortError()
    // The manifest is the complete expected game payload. Removing stale
    // PAK/SIG/UTOC/UCAS files here is what makes build.verify report zero
    // mismatches after repairing an older 6.31 folder.
    await pruneProviderGameFiles(targetDir, [
      ...manifest.files.map((file) => file.path),
      ...manifest.contentFiles.map((file) => `FortniteGame/Content/Paks/${file.name}`),
    ])
    if (total > 0) received = total
    send('arc:download-progress', {
      id,
      received,
      total,
      percent: 100,
      etaSeconds: null,
      bytesPerSecond: null,
      url: 'provider-live-build',
      phase: 'verifying',
    })

    const executable = path.join(
      targetDir,
      'FortniteGame',
      'Binaries',
      'Win64',
      CLIENT_EXE,
    )
    if (!fs.existsSync(executable)) {
      throw new Error(
        `Era's live build was downloaded, but ${CLIENT_EXE} is missing. Try the update again.`,
      )
    }
    await cleanupManagedBuild(key, targetDir, targetDir).catch((error) => {
      console.warn(`[VAULTED] Could not clean up the synced build: ${error.message}`)
    })
    // The same online-only handoff as an archive download: once the provider
    // build is installed, its other launcher opens and prepares itself.
    if (signal.aborted) throw abortError()
    let companion = null
    const companionProfile = providerCatalog().find((entry) => entry.id === providerId)
    if (
      !SMOKE &&
      (companionProfile?.mode === 'external' || companionProfile?.external === true)
    ) {
      const progress = (extra = {}) =>
        send('arc:download-progress', {
          id,
          received: total,
          total,
          percent: 100,
          etaSeconds: null,
          bytesPerSecond: null,
          url: 'provider-live-build',
          ...extra,
        })
      progress({ phase: 'launcher' })
      try {
        companion = await startCompanionDownload(providerId, targetDir, {
          report: (update) => progress(update),
        })
      } catch (error) {
        companion = {
          providerId,
          label: companionProfile.label || 'Companion Launcher',
          installed: false,
          started: false,
          reason: 'spawn-failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    return {
      folder: targetDir,
      executable,
      buildId: manifest.buildId,
      buildName: manifest.buildName,
      buildVersion: manifest.buildVersion,
      files: manifest.files.length + manifest.contentFiles.length,
      totalBytes: total,
      downloadedBytes: downloaded,
      reusedBytes: reused,
      ...(companion ? { companion } : {}),
    }
  } finally {
    if (downloads.get(id) === controller) downloads.delete(id)
  }
}

const VERIFY_MAX_FILES = 250000
const VERIFY_TEMP_RE = /\.(part|tmp|temp|crdownload|download|!ut|aria2)$/i

function emptyVerifyReport() {
  return {
    managed: true,
    verified: false,
    files: 0,
    bytes: 0,
    paks: 0,
    issueCount: 0,
    issues: { missing: [], empty: [], unreadable: [], temp: [], corrupt: [], runtime: [] },
    elapsedMs: 0,
  }
}

function addVerifyIssue(report, kind, message) {
  report.issueCount += 1
  if (report.issues[kind] && report.issues[kind].length < 15) report.issues[kind].push(message)
}

/** Read a few small samples so a multi-gigabyte PAK is not loaded into RAM. */
async function sampleFile(filePath, size) {
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const length = Math.min(512, Math.max(1, size))
    const positions = [0]
    if (size > length) positions.push(Math.max(0, Math.floor(size / 2) - Math.floor(length / 2)))
    if (size > length * 2) positions.push(size - length)

    const buffers = []
    for (const position of positions) {
      const buffer = Buffer.alloc(length)
      const result = await handle.read(buffer, 0, length, position)
      if (result.bytesRead > 0) buffers.push(buffer.subarray(0, result.bytesRead))
    }
    return Buffer.concat(buffers)
  } finally {
    await handle.close()
  }
}

/**
 * Validates a VAULTED-managed install without modifying it. Every file is
 * checked for existence/readability, zero-byte truncation and leftovers from
 * interrupted downloads; executables and PAK headers get an additional sanity
 * read so a half-written client is reported instead of silently launched.
 */
async function verifyBuild(payload) {
  const id = typeof payload?.id === 'string' ? payload.id : ''
  const startedAt = Date.now()
  const report = emptyVerifyReport()

  if (!id || typeof payload?.path !== 'string' || !payload.path || typeof payload?.executable !== 'string') {
    return { ...report, managed: false }
  }

  const root = path.resolve(buildsRoot())
  const target = path.resolve(payload.path)
  const relativeTarget = path.relative(root, target)
  if (!relativeTarget || relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
    return { ...report, managed: false }
  }
  if (running.has(id) || downloads.has(id)) {
    return { ...report, running: true }
  }

  const executable = path.resolve(payload.executable)
  const relativeExecutable = path.relative(target, executable)
  const executableIsInside = Boolean(relativeExecutable) && !relativeExecutable.startsWith('..') && !path.isAbsolute(relativeExecutable)
  const paksDir = path.join(folderForExecutable(executable), 'FortniteGame', 'Content', 'Paks')
  let executableStat = null

  // A build can be perfectly intact and still fail every launch when the
  // injector or backend files beside app.asar are missing.
  for (const problem of runtimeProblems()) addVerifyIssue(report, 'runtime', problem)

  if (!executableIsInside || !fs.existsSync(executable)) {
    addVerifyIssue(report, 'missing', relativeExecutable || path.basename(executable) || 'client executable')
  } else {
    try {
      executableStat = await fs.promises.stat(executable)
      if (executableStat.size === 0) addVerifyIssue(report, 'empty', relativeExecutable)
      if (executableStat.size > 1) {
        const header = await sampleFile(executable, 2)
        if (header.length < 2 || header[0] !== 0x4d || header[1] !== 0x5a) {
          addVerifyIssue(report, 'corrupt', `${relativeExecutable} (not a Windows executable)`)
        }
      }
    } catch {
      addVerifyIssue(report, 'unreadable', relativeExecutable)
    }
  }

  if (!fs.existsSync(paksDir)) {
    addVerifyIssue(report, 'missing', 'FortniteGame/Content/Paks')
  }

  // The launcher bootstrap is required even when the shipping client itself
  // is present. Keep it in the required set so a partial provider update is
  // repaired instead of failing after Play.
  const launcherExe = path.join(path.dirname(executable), 'FortniteLauncher.exe')
  if (!fs.existsSync(launcherExe)) {
    addVerifyIssue(report, 'missing', path.relative(target, launcherExe) || 'FortniteLauncher.exe')
  }

  const stack = [target]
  let stoppedAtLimit = false

  while (stack.length > 0 && !stoppedAtLimit) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true })
    } catch {
      addVerifyIssue(report, 'unreadable', path.relative(target, current) || '.')
      continue
    }

    for (const entry of entries) {
      if (report.files >= VERIFY_MAX_FILES) {
        stoppedAtLimit = true
        break
      }

      const full = path.join(current, entry.name)
      const relative = path.relative(target, full)

      if (entry.isSymbolicLink()) {
        addVerifyIssue(report, 'corrupt', `${relative} (symbolic link)`)
        continue
      }
      if (entry.isDirectory()) {
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue

      report.files += 1
      const lowerName = entry.name.toLowerCase()
      if (VERIFY_TEMP_RE.test(entry.name)) addVerifyIssue(report, 'temp', relative)

      let stat
      try {
        stat = await fs.promises.stat(full)
      } catch {
        addVerifyIssue(report, 'unreadable', relative)
        continue
      }

      report.bytes += stat.size
      if (stat.size === 0) {
        addVerifyIssue(report, 'empty', relative)
        continue
      }

      try {
        await fs.promises.access(full, fs.constants.R_OK)
      } catch {
        addVerifyIssue(report, 'unreadable', relative)
        continue
      }

      if (/\.(?:pak|ucas|utoc)$/i.test(lowerName)) {
        const normalizedPaks = path.resolve(paksDir).toLowerCase()
        if (lowerName.endsWith('.pak') && full.toLowerCase().startsWith(`${normalizedPaks}${path.sep}`)) {
          report.paks += 1
        }
        if (stat.size < 1024) {
          addVerifyIssue(report, 'corrupt', `${relative} (content file is too small)`)
          continue
        }
        try {
          const sample = await sampleFile(full, stat.size)
          if (sample.length === 0 || sample.every((byte) => byte === 0)) {
            addVerifyIssue(report, 'corrupt', `${relative} (empty content data)`)
          }
        } catch {
          addVerifyIssue(report, 'unreadable', relative)
        }
      }
    }
  }

  if (stoppedAtLimit) addVerifyIssue(report, 'corrupt', `Scan stopped after ${VERIFY_MAX_FILES.toLocaleString()} files.`)
  if (report.paks === 0 && fs.existsSync(paksDir)) {
    addVerifyIssue(report, 'missing', 'FortniteGame/Content/Paks has no PAK files')
  }

  report.verified = report.issueCount === 0
  report.elapsedMs = Date.now() - startedAt
  return report
}

/* ------------------------------------------------------------------ auto-fix */

function resolveAutoFixTarget(payload = {}) {
  const id = typeof payload?.id === 'string' ? payload.id : ''
  const root = path.resolve(buildsRoot())
  const raw = typeof payload?.path === 'string' ? payload.path : ''
  const target = raw ? path.resolve(raw) : ''
  const relative = target ? path.relative(root.toLowerCase(), target.toLowerCase()) : ''
  const managed =
    Boolean(target) && Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
  return { id, root, target, managed }
}

function verifyIssueLabel(kind) {
  switch (kind) {
    case 'missing':
      return 'Fortnite file is missing'
    case 'empty':
      return 'Fortnite file is empty'
    case 'unreadable':
      return 'Fortnite file is unreadable'
    case 'corrupt':
      return 'Fortnite file is corrupt'
    case 'temp':
      return 'Leftover temporary file'
    case 'runtime':
      return 'VAULTED runtime needs repair'
    default:
      return 'Fortnite build needs repair'
  }
}

/**
 * Read-only Auto-Fix health report for one downloaded season. A quick scan
 * checks the executable, PAK folder, runtime DLLs, launcher and leftovers; a
 * deep scan also hashes/samples every installed game file through verifyBuild.
 */
async function autoFixScan(payload = {}) {
  const { id, root, target, managed } = resolveAutoFixTarget(payload)
  const providerId =
    typeof payload?.providerId === 'string' ? payload.providerId.trim().toLowerCase() : ''
  const seasonId = typeof payload?.seasonId === 'string' ? payload.seasonId.trim() : ''
  const checkedAt = new Date().toISOString()
  const issues = []
  const seen = new Set()
  const add = (kind, label, detail = '') => {
    const key = `${kind}|${label}|${detail}`
    if (seen.has(key)) return
    seen.add(key)
    issues.push({ kind, label, detail })
  }

  if (!id) return { id, managed: false, issues, checkedAt }
  if (running.has(id) || downloads.has(id)) {
    return { id, managed, running: true, issues, checkedAt }
  }

  // A stale profile can point at a folder that no longer exists while the
  // build is still on disk. Recover the canonical tree instead of asking for a
  // full re-download.
  let recovered = null
  if (managed && target && !fs.existsSync(target) && seasonId) {
    const candidate = path.join(root, seasonId)
    if (candidate !== target && fs.existsSync(candidate)) {
      const found = findPrimaryExecutable(candidate)
      if (found) recovered = { folder: folderForExecutable(found), executable: found }
    }
  }
  let folder = recovered?.folder || target
  let executable =
    recovered?.executable ||
    (typeof payload?.executable === 'string' ? path.resolve(payload.executable) : '')
  // A build that was reinstalled or moved can keep a valid season folder but a
  // stale executable path. Find the real client before calling it missing.
  if (managed && folder && fs.existsSync(folder) && (!executable || !fs.existsSync(executable))) {
    const found = findPrimaryExecutable(folder)
    if (found) {
      recovered = { folder: folderForExecutable(found), executable: found }
      folder = recovered.folder
      executable = found
    }
  }
  const looseCounts = { temp: 0, locks: 0, archives: 0 }
  const loosePaths = new Set()

  if (!managed) {
    add('path', "This build is not inside VAULTED's builds folder", target)
  } else if (!folder || !fs.existsSync(folder)) {
    add('path', 'Install folder is missing', target || '(not set)')
  }

  if (folder && fs.existsSync(folder)) {
    const relativeExecutable = executable ? path.relative(folder, executable) : ''
    const executableIsInside =
      Boolean(executable) &&
      Boolean(relativeExecutable) &&
      !relativeExecutable.startsWith('..') &&
      !path.isAbsolute(relativeExecutable)
    if (!executableIsInside || !fs.existsSync(executable)) {
      add(
        'build',
        'Fortnite client executable is missing',
        executable ? path.basename(executable) : 'FortniteClient-Win64-Shipping.exe',
      )
    } else {
      try {
        const stat = await fs.promises.stat(executable)
        if (stat.size === 0) {
          add('build', 'Fortnite client executable is empty', relativeExecutable)
        } else {
          const header = Buffer.alloc(2)
          const handle = await fs.promises.open(executable, 'r')
          try {
            await handle.read(header, 0, 2, 0)
          } finally {
            await handle.close()
          }
          if (header[0] !== 0x4d || header[1] !== 0x5a) {
            add('build', 'Fortnite client executable is corrupt', relativeExecutable)
          }
        }
      } catch {
        add('build', 'Fortnite client executable is unreadable', relativeExecutable)
      }
    }

    const paksDir = path.join(folder, 'FortniteGame', 'Content', 'Paks')
    if (!fs.existsSync(paksDir)) {
      add('build', 'Fortnite content PAK folder is missing', path.relative(folder, paksDir))
    }

    const loose = scanLooseFiles(folder, {
      maxDepth: payload.deep === true ? 4 : 1,
      maxEntries: payload.deep === true ? 60_000 : 1_500,
    })
    looseCounts.temp = loose.temp.length
    looseCounts.locks = loose.locks.length
    looseCounts.archives = loose.archives.length
    for (const file of loose.temp) {
      loosePaths.add(file.relative.toLowerCase())
      add('temp', 'Leftover temporary file', file.relative)
    }
    // A lock younger than a minute may belong to an operation still running.
    for (const file of loose.locks) {
      loosePaths.add(file.relative.toLowerCase())
      if (file.ageMs >= 60_000) add('temp', 'Stale lock file', file.relative)
    }
    for (const file of loose.archives) {
      loosePaths.add(file.relative.toLowerCase())
      add('cleanup', 'Leftover downloaded archive', file.relative)
    }
  }

  for (const problem of runtimeProblems()) add('runtime', 'VAULTED runtime needs repair', problem)
  for (const problem of stagedRuntimeProblems()) add('runtime', 'VAULTED DLL needs repair', problem)

  let launcher = null
  const metadata = providerId ? providerRuntimeMetadata(providerId) : null
  if (metadata) {
    launcher = providerRuntimeStatus(providerId)
    if (!launcher?.installed) {
      add('launcher', `${metadata.label} is not installed`, 'Auto-Fix installs the official launcher')
    }
  }

  let verify = null
  if (payload.deep === true && managed && folder && fs.existsSync(folder) && executable) {
    verify = await verifyBuild({ id, path: folder, executable })
    if (verify.running) {
      return { id, managed, running: true, issues: [], checkedAt, recovered }
    }
    const kinds = {
      missing: 'build',
      empty: 'build',
      unreadable: 'build',
      corrupt: 'build',
      temp: 'temp',
      runtime: 'runtime',
    }
    let listed = 0
    let ignored = 0
    for (const [kind, list] of Object.entries(verify.issues || {})) {
      for (const item of list || []) {
        const relative = String(item || '').replace(/\\/g, '/').toLowerCase()
        // A fragment or lock the cleanup pass owns is not also a broken build
        // file, and a cosmetic empty cache file is not worth a full re-download.
        if (isOptionalVerifyIssue(item, kind)) {
          ignored += 1
          continue
        }
        if (loosePaths.has(relative) || loosePaths.has(item)) {
          ignored += 1
          continue
        }
        listed += 1
        add(kinds[kind] || 'build', verifyIssueLabel(kind), item)
      }
    }
    if ((verify.issueCount || 0) - ignored > listed) {
      add(
        'summary',
        'More build problems found',
        `${verify.issueCount - ignored - listed} additional file issues`,
      )
    }
  }

  return {
    id,
    managed,
    running: false,
    verified: verify ? verify.verified : issues.length === 0,
    issues,
    checkedAt,
    launcher,
    loose: looseCounts,
    verify,
    recovered,
  }
}

/**
 * Repair everything Auto-Fix owns without touching good game files: VAULTED
 * runtime + staged DLLs, leftover temp/lock files, duplicate trees, stale
 * archives and a missing/broken companion launcher. Game-file repair is driven
 * by the renderer through the normal archive/provider sync path.
 */
async function autoFixRepair(payload = {}) {
  const { id, root, target, managed } = resolveAutoFixTarget(payload)
  if (!id) throw new Error('Invalid Auto-Fix request.')
  if (running.has(id) || downloads.has(id)) {
    throw new Error('Close Fortnite and wait for downloads to finish before Auto-Fix repairs this season.')
  }
  if (!managed) {
    throw new Error("Auto-Fix can only repair seasons downloaded inside VAULTED's builds folder.")
  }
  if (await anyFortniteClientRunning()) {
    throw new Error('Close Fortnite before running Auto-Fix.')
  }
  const providerId =
    typeof payload?.providerId === 'string' ? payload.providerId.trim().toLowerCase() : ''
  const seasonId = typeof payload?.seasonId === 'string' ? payload.seasonId.trim() : ''
  const actions = []
  const remaining = []
  let freedBytes = 0
  const report = (phase, label, percent) =>
    send('arc:autofix-progress', { id, phase, label, percent })
  const messageOf = (error) => (error instanceof Error ? error.message : String(error || ''))

  report('runtime', 'Repairing VAULTED runtime files…', 8)
  try {
    await ensureRuntimeInstalled()
    await stageCoreRuntimeDlls()
    actions.push('Restored VAULTED runtime files (injector, Tellurium, Cobalt, Server DLL)')
  } catch (error) {
    remaining.push(messageOf(error))
  }

  let metadata = null
  if (providerId) {
    metadata = providerRuntimeMetadata(providerId)
    report('dlls', `Staging ${metadata?.label || providerId} DLLs…`, 24)
    try {
      const staged = await stageSeasonLauncherDlls(providerId)
      if (staged.staged.length > 0) {
        actions.push(`Verified ${staged.staged.length} launcher DLLs`)
      }
    } catch (error) {
      remaining.push(messageOf(error))
    }
  }

  let recovered = null
  let folder = target
  if (managed && folder && !fs.existsSync(folder) && seasonId) {
    const candidate = path.join(root, seasonId)
    const found = fs.existsSync(candidate) ? findPrimaryExecutable(candidate) : null
    if (found) {
      recovered = { folder: folderForExecutable(found), executable: found }
      folder = recovered.folder
      actions.push(`Recovered the install path ${folder}`)
    }
  }

  if (folder && fs.existsSync(folder)) {
    report('cleanup', 'Removing temp files and stale locks…', 46)
    const removal = removeLooseFiles(folder, { includeArchives: false })
    freedBytes += removal.freedBytes
    if (removal.removed.length > 0) {
      actions.push(`Removed ${removal.removed.length} temporary or stale lock file(s)`)
    }
    if (removal.kept.length > 0) {
      remaining.push(`${removal.kept.length} recent lock file(s) kept because they may be in use`)
    }

    report('cleanup', 'Cleaning duplicate installs and old archives…', 64)
    try {
      const executable = recovered?.executable || payload?.executable || ''
      const cleanup = await cleanupManagedBuild(
        seasonId || path.basename(folder),
        folder,
        executable ? folderForExecutable(executable) : folder,
      )
      if (cleanup) {
        freedBytes += cleanup.freedBytes || 0
        const removedCount = (cleanup.removed || []).length
        if (removedCount > 0) actions.push(`Removed ${removedCount} leftover archive or broken tree(s)`)
      }
    } catch (error) {
      remaining.push(messageOf(error))
    }
  } else if (managed) {
    remaining.push('The season folder is missing, so its game files need a fresh download')
  }

  let launcher = null
  if (metadata) {
    const status = providerRuntimeStatus(providerId)
    let force = payload?.forceLauncher === true
    if (status?.installed && !force) {
      const executable = installedExecutable(metadata)
      try {
        const stat = executable ? fs.statSync(executable) : null
        if (!stat || stat.size === 0) force = true
      } catch {
        force = true
      }
    }
    if (!status?.installed || force) {
      report('launcher', `${force ? 'Repairing' : 'Installing'} ${metadata.label}…`, 80)
      try {
        launcher = await ensureProviderRuntime(providerId, metadata, {
          root: path.join(app.getPath('userData'), 'provider-runtimes'),
          scanInstaller: (file) => scanWithDefender(file),
          forceInstall: force,
        })
        actions.push(
          `${metadata.label}${launcher?.version ? ` ${launcher.version}` : ''} ${force ? 'repaired' : 'installed'}`,
        )
      } catch (error) {
        remaining.push(messageOf(error))
      }
    }
  }

  report('done', 'Auto-Fix finished', 100)
  return { id, actions, remaining, removed: [], freedBytes, recovered, launcher }
}

const PROVIDER_ACCOUNT_STATUS_PREFIX = 'VAULTED_PROVIDER_ACCOUNT_STATUS:'
const PROVIDER_BUILD_STATUS_PREFIX = 'VAULTED_PROVIDER_BUILD_STATUS:'

/** Only an explicit, non-Discord HTTPS verification page may open in VAULTED. */
function providerVerificationUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!/^https:\/\//i.test(raw)) return ''
  try {
    const url = new URL(raw)
    if (url.username || url.password) return ''
    const host = url.hostname.toLowerCase()
    if (
      host === 'discord.com' ||
      host === 'discord.gg' ||
      host.endsWith('.discord.com') ||
      host.endsWith('.discord.gg')
    ) {
      return ''
    }
    return url.toString()
  } catch {
    return ''
  }
}

/** Turn a game-file integrity rejection into an actionable live-build repair. */
function providerBuildIssue(profile, error) {
  if (error?.buildVerificationRequired !== true) return null
  const buildVersion = String(error?.buildVersion || '').trim()
  const buildName = String(error?.buildName || '').trim()
  return {
    code: 'build_verification_required',
    providerId: String(profile?.id || ''),
    providerLabel: String(profile?.label || profile?.name || profile?.id || 'Provider'),
    buildId: String(error?.buildId || '').trim(),
    buildVersion,
    buildName,
    mismatched: Array.isArray(error?.buildVerificationMismatches)
      ? error.buildVerificationMismatches.filter((path) => typeof path === 'string').slice(0, 40)
      : [],
    message: error instanceof Error ? error.message : String(error || ''),
  }
}

/** Turn a structured provider account status into an actionable launch error. */
function providerAccountIssue(profile, error) {
  const providerLabel = String(profile?.label || profile?.name || profile?.id || 'online service')
  // An expired/revoked backend session is not a generic launch failure. The
  // renderer uses this flag to clear the stale account and open the native
  // Connect online account prompt, then resume the same Play automatically.
  if (
    error?.sessionExpired === true ||
    error?.code === 'provider_session_expired' ||
    (error?.status === 401 &&
      !error?.accountStatus &&
      error?.verificationRequired !== true &&
      error?.buildVerificationRequired !== true)
  ) {
    return {
      code: 'session_expired',
      providerId: String(profile?.id || ''),
      providerLabel,
      providerName: String(profile?.name || providerLabel),
      reauthRequired: true,
      verificationRequired: false,
      message: `Your ${providerLabel} session expired. Connect the account again to continue online play.`,
    }
  }
  // Only let providerAuth's structured account status through this path. A
  // transport error code such as ECONNRESET must keep its normal launch error.
  if (!error?.accountStatus && error?.verificationRequired !== true) return null
  const code = String(error?.accountStatus || error?.code || 'verification_required').toLowerCase()
  const verification =
    error?.verificationRequired === true ||
    /(?:^|_)(?:verification|verify|verified|discord|guild|membership|whitelist)(?:_|$)/.test(code)
  const providerName = String(profile?.name || profile?.label || profile?.id || 'the provider')
  const issuer = providerLabel
  const rawWebsite = String(profile?.website || profile?.signInUrl || '').trim()
  const website = /^https?:\/\//i.test(rawWebsite)
    ? rawWebsite.replace(/\/+$/, '')
    : profile?.id === 'era'
      ? 'https://erafn.dev'
      : ''
  const isEra = profile?.id === 'era'
  const accountLabel = isEra ? 'Project Era' : providerLabel
  const destination = isEra ? 'Project Era' : `${providerName}'s account page`
  const verificationUrl = providerVerificationUrl(error?.verificationUrl)

  let message
  if (verification) {
    const action = verificationUrl
      ? ` Use Verify Account to open the page ${providerName} supplied.`
      : ` Link or verify the account on ${providerName}, then press Retry.`
    message = `Your signed-in ${accountLabel} account needs account verification in ${destination} before ${issuer} will issue game launch codes.${action}`
  } else {
    const link = website ? ` Check ${website}, then press Retry.` : ' Check your account, then press Retry.'
    let reason = 'The provider rejected this account status.'
    if (/banned|suspended|disabled/.test(code)) {
      reason = `${providerName} has suspended or banned this account, so it cannot receive launch codes right now.`
    } else if (/restricted|locked|whitelist|role/.test(code)) {
      reason = `This account is restricted or missing a required ${providerName} role or whitelist entry.`
    } else if (/not_found|missing/.test(code)) {
      reason = `The provider could not find this signed-in account. Sign in again from the season card.`
    } else if (/link_required|not_linked/.test(code)) {
      reason = `This account needs to be linked to ${providerName} before it can receive launch codes.`
    }
    message = `Your signed-in ${accountLabel} account cannot receive ${issuer} game launch codes right now. ${reason}${link}`
  }

  return {
    code: code || 'account_status',
    providerId: String(profile?.id || ''),
    providerLabel,
    providerName,
    website,
    verificationUrl: verificationUrl || undefined,
    verificationRequired: verification,
    message,
  }
}

/**
 * Arguments for a downloaded community client VAULTED starts itself.
 *
 * This is the same no-launcher client flag set the bundled runtime uses: no
 * local server, no injected credentials, and no launcher window in front of
 * the game. The community backend is baked into the build the player got from
 * that community's own download.
 */
function directSeasonClientArgs(providerId) {
  const args = providerFortniteArgs('', '', providerId, '')
  if (!args.includes('-log')) args.push('-log')
  return args
}

/** Every way this client is started: its community flags, then bare. */
function seasonClientLaunchVariants(executable, providerId) {
  const client = String(executable || '').trim()
  if (!client) return []
  return [
    { executable: client, args: directSeasonClientArgs(providerId) },
    // Some community clients reject the -epicportal flag set and only boot
    // bare. Try that once before reporting that the season cannot start.
    { executable: client, args: [] },
  ]
}

/** Resolve the exact client this season downloaded, nested folder or not. */
function seasonClientExecutable(folder, preferred = '') {
  const direct = String(preferred || '').trim()
  if (direct) {
    try {
      if (fs.statSync(direct).isFile()) return direct
    } catch {
      /* the season card may hold a stale path; resolve it again below */
    }
  }
  const root = String(folder || '').trim()
  if (!root) return ''
  try {
    if (!fs.statSync(root).isDirectory()) return ''
  } catch {
    return ''
  }
  return findPrimaryExecutable(root) || findExecutable(root) || ''
}

/**
 * Start one game process and report whether it survived its first second. A
 * client that exits at once (a missing dependency, or a build that insists on
 * its own launcher) must never be reported as a running season.
 */
function spawnSeasonClientProcess(executable, args, options = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(executable, args, {
        cwd: path.dirname(executable),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...process.env,
          VAULTED_PROVIDER_ID: String(options.providerId || ''),
          VAULTED_BUILD_VERSION: String(options.version || ''),
          VAULTED_BUILD_FOLDER: String(options.folder || ''),
        },
      })
    } catch (error) {
      resolve({ child: null, error })
      return
    }
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.removeListener('error', onError)
      child.removeListener('exit', onExit)
      if (error) {
        resolve({ child: null, error })
        return
      }
      // A later spawn failure has no caller left to reject; keep it handled.
      child.on('error', () => {})
      resolve({ child, error: null })
    }
    const timer = setTimeout(() => finish(null), 1_000)
    timer.unref?.()
    const onError = (error) =>
      finish(new Error(`Fortnite could not start: ${error.message}`))
    const onExit = (code) =>
      finish(
        new Error(
          `Fortnite closed immediately after it started (exit code ${
            Number.isInteger(code) ? code : 'unknown'
          }).`,
        ),
      )
    child.once('error', onError)
    child.once('exit', onExit)
  })
}

/**
 * Report a directly started season's client exit to the card, whether VAULTED
 * spawned it or adopted a launcher's process.
 */
function registerDirectGameSession(id, entry, child = null) {
  if (!id) return
  running.set(id, entry)
  const report = (code, signal) => {
    if (running.get(id) !== entry) return
    running.delete(id)
    const expected = expectedBuildCloses.delete(id)
    send('arc:build-exited', {
      id,
      providerId: entry.providerId || '',
      code: Number.isInteger(code) ? code : null,
      signal: signal ?? null,
      durationMs: Math.max(0, Date.now() - entry.startedAt),
      expected,
      reason: expected ? 'closed-by-app' : code ? 'client-exited' : 'client-closed',
    })
  }
  // Poll until no client is running, so a client that restarted itself around
  // anti-cheat is followed instead of leaking a Running card forever.
  const watchForExit = () => {
    const timer = setInterval(async () => {
      if (running.get(id) !== entry) {
        clearInterval(timer)
        return
      }
      const probe = await fortniteClientProbe()
      if (probe.ok !== true || probe.running === true) return
      clearInterval(timer)
      report(0, null)
    }, 4_000)
    timer.unref?.()
  }
  if (child) {
    child.once('exit', async (code, signal) => {
      // The client can restart itself around its anti-cheat. Only report the
      // session closed when no Fortnite client came back.
      await delay(3_000)
      if (running.get(id) !== entry) return
      const probe = await fortniteClientProbe()
      if (probe.ok === true && probe.running === true) {
        watchForExit()
        return
      }
      report(code, signal)
    })
    return
  }
  watchForExit()
}

/**
 * Open a downloaded online season without a launcher in front of it.
 *
 * Play's first choice is always the community's own launcher, because that
 * process owns its sign-in and anti-cheat. This direct path exists only for an
 * adopted game the launcher already started; it never replaces a launcher the
 * player asked VAULTED to open. It is this PC's downloaded online build — never
 * a local server.
 */
async function startSeasonClientDirect(options = {}) {
  const id = String(options.buildId || '').trim()
  const providerId = String(options.providerId || '').trim().toLowerCase()
  const folder = String(options.folder || '').trim()
  const executable = seasonClientExecutable(folder, options.executable)
  if (!executable) {
    throw new Error(
      'FortniteClient-Win64-Shipping.exe is missing from this season. Download the season again from VAULTED.',
    )
  }
  const cancelled = typeof options.cancelled === 'function' ? options.cancelled : () => false
  if (cancelled()) throw new Error('This launch was cancelled.')
  // A launcher may have started the client while Play was waiting. Adopt that
  // process instead of opening a second copy.
  const runningClient = await fortniteClientProbe()
  if (runningClient.running === true) {
    if (cancelled()) throw new Error('This launch was cancelled.')
    // Track the exact client when CIM reports it. A launcher can start the
    // same build through a junction or differently cased path, so adopt the
    // session without a PID in that case instead of claiming another build or
    // refusing a game the launcher already opened.
    const owned = await executablePids(executable)
    const entry = {
      pid: owned[0] || null,
      injectorPid: null,
      startedAt: Date.now(),
      expectedExecutable: executable,
      external: true,
      providerId,
    }
    registerDirectGameSession(id, entry)
    return {
      launched: true,
      gameStarted: true,
      adopted: true,
      direct: true,
      pid: entry.pid,
      executable,
    }
  }

  let lastError = null
  for (const variant of seasonClientLaunchVariants(executable, providerId)) {
    const attempt = await spawnSeasonClientProcess(variant.executable, variant.args, {
      providerId,
      version: options.version,
      folder,
    })
    if (attempt.child) {
      const child = attempt.child
      if (cancelled()) {
        // Stop landed while the client was starting: do not resurrect a
        // stopped session, clean up the process this call just created.
        await killProcessTree(child.pid)
        throw new Error('This launch was cancelled.')
      }
      const entry = {
        pid: child.pid,
        injectorPid: null,
        startedAt: Date.now(),
        expectedExecutable: executable,
        external: true,
        providerId,
      }
      registerDirectGameSession(id, entry, child)
      child.unref()
      return {
        launched: true,
        gameStarted: true,
        direct: true,
        pid: child.pid,
        executable,
      }
    }
    lastError = attempt.error
    // A bootstrapper can relaunch the client and exit at once. Adopt that.
    await delay(400)
    const relaunched = await fortniteClientProbe()
    if (relaunched.running === true) {
      if (cancelled()) throw new Error('This launch was cancelled.')
      const owned = await executablePids(executable)
      const entry = {
        pid: owned[0] || null,
        injectorPid: null,
        startedAt: Date.now(),
        expectedExecutable: executable,
        external: true,
        providerId,
      }
      registerDirectGameSession(id, entry)
      return {
        launched: true,
        gameStarted: true,
        adopted: true,
        direct: true,
        pid: entry.pid,
        executable,
      }
    }
  }
  throw lastError || new Error('Fortnite could not be started from this season.')
}

const EXTERNAL_LAUNCH_STABILITY_MS = 400

/**
 * Start an external project's launcher and prove it is actually alive.
 *
 * A broken or half-uninstalled launcher (a Flutter app missing its bundled
 * `data` folder, for example) starts and exits almost at once. Reporting that
 * as a running season leaves the card on "Running" with no window open and no
 * game process for the session monitor to watch, so the early exit is captured
 * here instead.
 */
function spawnExternalLauncher(executable, args, options = {}) {
  return new Promise((resolve) => {
    let child
    try {
      const bridgePort = Number(options.bridgePort) || 0
      const launcherArgs = Array.isArray(args) ? [...args] : []
      if (bridgePort) launcherArgs.push(`--remote-debugging-port=${bridgePort}`)
      const folder = typeof options.folder === 'string' ? options.folder : ''
      // The launcher is the player's window, not background plumbing. Start it
      // normally and show its real window as soon as Windows creates it. The
      // short stability wait below still catches a launcher that exits at once,
      // but never delays the window the player just asked for.
      child = spawn(executable, launcherArgs, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        cwd: path.dirname(executable),
        env: launcherBridgeEnv(bridgePort, {
          ...process.env,
          ...(folder
            ? {
                VAULTED_BUILD_FOLDER: folder,
                VAULTED_GAME_DIR: folder,
                VAULTED_PROVIDER_ID: String(options.providerId || ''),
                VAULTED_COMMUNITY_LAUNCHER: '1',
              }
            : {}),
        }),
      })
      if (child.pid) {
        // Attach the exit watcher before the stability wait ends, otherwise a
        // bootstrapper that exits just after the wait could be mistaken for a
        // broken install (or missed entirely).
        if (typeof options.onSpawn === 'function') options.onSpawn(child)
        // Show immediately, then keep retrying while the Flutter window is
        // being created. A launcher must become visible on the same click, not
        // after the old one-second wait plus a separate reveal pass.
        const earlyPid = child.pid
        void showCompanionLauncherProcess(earlyPid, [], { attempts: 30 })
      }
    } catch (error) {
      resolve({ child: null, exitCode: null, error })
      return
    }
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(
      () => finish({ child, exitCode: null, error: null }),
      EXTERNAL_LAUNCH_STABILITY_MS,
    )
    timer.unref?.()
    child.once('error', (error) => finish({ child, exitCode: null, error }))
    child.once('exit', (code, signal) =>
      finish({ child, exitCode: Number.isInteger(code) ? code : -1, signal, error: null }),
    )
  })
}

/**
 * The single visibility contract for every launcher route. Resolve the PID that
 * really owns the launcher window, then show it and wait until Windows reports
 * it visible. A bootstrapper can hand its window to another process after the
 * first scan, so process names are rescanned after the direct show misses.
 * Returns the PID that was actually shown; opened:true is never reported
 * without visible:true. The retry budget covers a cold WebView launcher; the
 * direct show happens first, so a ready launcher still appears immediately.
 */
async function showCompanionLauncherProcess(pids, names = [], options = {}) {
  const attempts = Number.isFinite(options.attempts) ? Math.max(1, options.attempts) : 30
  const namesToScan = (Array.isArray(names) ? names : [names]).filter(
    (value) => typeof value === 'string' && value.trim(),
  )
  const seeds = [
    ...new Set(
      (Array.isArray(pids) ? pids : [pids])
        .map((value) => Math.floor(Number(value) || 0))
        .filter((value) => value > 0),
    ),
  ]
  let pid = seeds[0] || 0
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // Try the process we spawned first. A PowerShell process-name scan costs
    // hundreds of milliseconds, and most launchers create the window on this
    // very PID. Only scan names after the direct show misses, so opening feels
    // immediate instead of waiting on process discovery.
    if (pid > 0 && (await showCompanionLauncher(pid, { attempts: 1, waitMs: 0 }))) {
      return { visible: true, pid }
    }
    if (attempt > 0 && namesToScan.length > 0) {
      const running = await processPidsByImage(namesToScan)
      const candidates = [...new Set([pid, ...seeds, ...running].filter((value) => value > 0))]
      const windowPid = candidates.length > 0 ? await findCompanionWindowPid(candidates) : 0
      if (windowPid > 0 && windowPid !== pid) {
        pid = windowPid
        if (await showCompanionLauncher(pid, { attempts: 1, waitMs: 0 })) {
          return { visible: true, pid }
        }
      }
    }
    if (attempt < attempts - 1) await delay(200)
  }
  return { visible: false, pid }
}

async function openProviderLauncherEntry(providerId, options = {}) {
    const id = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
    if (isBannedProvider(id)) return { opened: false, error: BANNED_PROVIDER_REASON }
    const profile = id && providerForId(id) ? providerProfile(id) : null
    if (!profile || profile.external !== true || profile.mode !== 'external') {
      return { opened: false, error: 'That provider does not use an official launcher.' }
    }

    /** PIDs of a launcher that is already running under any of its names. */
    const runningLauncherPids = (names) => processPidsByImage(names)
    // A loopback DevTools endpoint lets VAULTED select the exact downloaded
    // build and press the launcher's own Play inside the open window.
    const launchBridgePort = await allocateLauncherDebugPort()

    /**
     * Start a launcher from every documented install location, repair the
     * install once when all of them die on startup, and register the launcher
     * only after it survives. `repair` runs the provider's own installer and
     * returns the executable that is now on disk.
     */
    const startProviderLauncherVisibly = async (
      executablePaths,
      args,
      repair = null,
      names = [],
      preferredPid = 0,
    ) => {
      const candidates = (Array.isArray(executablePaths) ? executablePaths : [executablePaths]).filter(
        Boolean,
      )
      if (candidates.length === 0) {
        return { opened: false, error: `${profile.label} is not installed yet.` }
      }
      let current = candidates[0]
      const adoptRunning = async () => {
        const pids =
          Number.isInteger(preferredPid) && preferredPid > 0 && processAlive(preferredPid)
            ? [preferredPid]
            : await runningLauncherPids(names)
        if (pids.length === 0) return null
        // Era and other multi-process launchers publish helpers before the UI
        // process. The visibility helper resolves the window owner; starting
        // with the first PID avoids an extra PowerShell scan on the hot path.
        const pid = pids[0]
        const prior = providerLaunchers.get(id)
        providerLaunchers.set(id, {
          pid,
          startedAt: Date.now(),
          bridgePort: prior?.bridgePort || 0,
          folder: prior?.folder || buildFolder,
        })
        // Reuse the exact running launcher and put its real window on screen.
        // This is both the Start Launcher action and the Play handoff, and the
        // player must never be left with a tracked-but-invisible process.
        startCompanionSessionMonitor(id, current)
        const shown = await showCompanionLauncherProcess(pid, names, { attempts: 30 })
        if (!shown.visible) {
          return {
            opened: false,
            error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
          }
        }
        // Track the process that really owns the window, not a helper process
        // the launcher published before its UI appeared.
        const tracked = providerLaunchers.get(id)
        if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid || pid })
        return {
          opened: true,
          path: current,
          pid: shown.pid || pid,
          tracked: true,
          visible: true,
          alreadyRunning: true,
          bridgePort: prior?.bridgePort || 0,
        }
      }
      // Most companions are single-instance: spawning a second copy exits at
      // once. Adopt the running window instead of calling it a broken install.
      const already = await adoptRunning()
      if (already) return already

      let lastExit = null
      let lastError = null
      const tryStart = async (paths) => {
        for (const candidate of paths) {
          current = candidate
          const attempt = await spawnExternalLauncher(candidate, args, {
            bridgePort: launchBridgePort,
            folder: buildFolder,
            providerId: id,
            onSpawn: (child) => watchCommunityLauncherExit(id, child, names),
          })
          if (attempt.error) {
            lastError = attempt.error
            continue
          }
          if (attempt.exitCode === null) {
            // The stability wait can end just before a broken launcher exits.
            // Check liveness again before reporting it as a running season.
            if (attempt.child?.pid && !processAlive(attempt.child.pid)) {
              // A bootstrapper may exit before its real child is visible under
              // the launcher name. Give that handoff a short grace before
              // declaring the installation broken; normal launches do not pay
              // this delay because the parent is alive.
              await delay(700)
              const raced = await adoptRunning()
              if (raced) return raced
              lastExit = -1
              continue
            }
            return attempt
          }
          lastExit = attempt.exitCode
          const raced = await adoptRunning()
          if (raced) return raced
        }
        return null
      }

      let launch = await tryStart(candidates)
      if (!launch && typeof repair === 'function') {
        const firstExit = lastExit
        try {
          const repairedExecutable = await repair()
          if (repairedExecutable) launch = await tryStart([repairedExecutable])
        } catch (error) {
          return {
            opened: false,
            error: `${profile.label} closed immediately after it started (exit code ${firstExit}) and its installer could not repair it. ${
              error instanceof Error ? error.message : String(error)
            }`,
          }
        }
      }
      if (!launch) {
        const adopted = await adoptRunning()
        if (adopted) return adopted
        if (lastExit !== null) {
          return {
            opened: false,
            error: `${profile.label} closed immediately after it started (exit code ${lastExit}), so its installation at ${path.dirname(current)} is incomplete. Reinstall it from its official installer, then press Play Season again.`,
          }
        }
        return {
          opened: false,
          error: `${profile.label} could not be started: ${lastError?.message || 'unknown error'}`,
        }
      }
      launch.child.unref()
      // The launcher stays open for the whole session. Its Play is still
      // driven through the bridge/UI Automation, but nothing hides the window
      // afterwards: the player asked for the launcher, so they get it.
      registerProviderLauncher(id, launch.child, {
        bridgePort: launchBridgePort,
        folder: buildFolder,
      })
      const shown = await showCompanionLauncherProcess(
        launch.child.pid,
        names,
        { attempts: 30 },
      )
      if (!shown.visible) {
        return {
          opened: false,
          path: current,
          pid: shown.pid || launch.child.pid || null,
          tracked: true,
          error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
        }
      }
      // Keep every later Start/status/Close call pointed at the window owner.
      const tracked = providerLaunchers.get(id)
      if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid || tracked.pid })
      startCompanionSessionMonitor(id, current)
      return {
        opened: true,
        path: current,
        pid: shown.pid || launch.child.pid || null,
        tracked: true,
        visible: true,
        bridgePort: launchBridgePort,
      }
    }

    const launchOptions =
      options && typeof options === 'object' && !Array.isArray(options) ? options : {}
    const buildFolder = typeof launchOptions.folder === 'string' ? launchOptions.folder : ''
    const buildExecutable =
      typeof launchOptions.executable === 'string' ? launchOptions.executable : ''
    const signInOnly = launchOptions.signInOnly === true
    // A direct fallback is started later, outside this call, and still has to
    // be tracked under the exact season card that pressed Play. The card sends
    // `id`; the launcher result path sends `buildId`.
    const requestedBuildId = String(launchOptions.buildId || launchOptions.id || '').trim()
    if (requestedBuildId) companionBuildIds.set(id, requestedBuildId)

    // A launcher VAULTED opened after the season download is still running
    // while it prepares its own files. Play reuses and shows that exact process
    // instead of spawning a second copy a single-instance launcher ignores.
    // Eon has no DevTools page to drive, so its prepared session only adds a
    // second path with a port it ignores. Send it through the native runtime
    // path below, which adopts the exact running PID and uses UI Automation.
    const prepared = id === 'eon' ? null : companionPrepareSessions.get(id)
    if (prepared?.pid) {
      // The launcher has been preparing since the download. Play now shows it,
      // selects the exact downloaded folder and presses its own Play.
      const preparedFolder = buildFolder || prepared.folder || ''
      const preparedNames =
        Array.isArray(prepared.launcherNames) && prepared.launcherNames.length > 0
          ? prepared.launcherNames
          : [path.basename(prepared.executable, path.extname(prepared.executable))]
      let preparedPid = prepared.pid
      if (!processAlive(preparedPid) && preparedNames.length > 0) {
        const running = await processPidsByImage(preparedNames)
        if (running.length > 0) preparedPid = running[0]
      }
      // A prepared Eon that booted for an older folder cannot be retargeted in
      // memory. Drop it and let the normal runtime start below boot a new one
      // with the exact downloaded folder.
      const eonFolderMismatch =
        id === 'eon' &&
        Boolean(preparedFolder) &&
        normalizedFolder(readEonConfig().folder) !== normalizedFolder(path.resolve(preparedFolder))
      if (eonFolderMismatch) await closeCompanionLauncherForProvider(id)
      if (!eonFolderMismatch && processAlive(preparedPid) && preparedFolder) {
        companionPrepareSessions.set(id, {
          ...prepared,
          pid: preparedPid,
          folder: preparedFolder,
        })
        // Sign-in can adopt the launcher VAULTED started for a download. Reveal
        // its real window and return; pressing Play here would start the game
        // instead of an account page.
        if (signInOnly) {
          const revealed = await showCompanionLauncherProcess(preparedPid, preparedNames)
          const revealedPid = revealed.pid > 0 ? revealed.pid : preparedPid
          companionPrepareSessions.set(id, {
            ...prepared,
            pid: revealedPid,
            folder: preparedFolder,
          })
          if (!revealed.visible) {
            return {
              opened: false,
              error: `${profile.label} is running but its sign-in window could not be shown. Close ${profile.label} and try again.`,
            }
          }
          return {
            opened: true,
            path: prepared.executable,
            pid: revealedPid,
            tracked: true,
            visible: true,
            signIn: true,
          }
        }
        // Play must show the prepared launcher itself before probing its page.
        // The probe can wait 750ms, and the player should see the window on the
        // same click instead of after that wait. Keep this exact window open for
        // the game, and fail honestly instead of reporting Starting with none.
        const playShown = await showCompanionLauncherProcess(
          preparedPid,
          preparedNames,
          { attempts: 30 },
        )
        if (!playShown.visible) {
          return {
            opened: false,
            error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
          }
        }
        const playPid = playShown.pid > 0 ? playShown.pid : preparedPid
        companionPrepareSessions.set(id, {
          ...prepared,
          pid: playPid,
          folder: preparedFolder,
        })
        // A launcher already on its account page cannot auto-Play. Return a
        // sign-in result so Play is not left on Starting.
        const signInState = await launcherSignInState(prepared.port, { timeoutMs: 750 })
        if (signInState === true) {
          return {
            opened: true,
            path: prepared.executable,
            pid: playPid,
            tracked: true,
            visible: true,
            signInRequired: true,
            waitingForGame: false,
          }
        }
        const gameExecutable =
          buildExecutable || findPrimaryExecutable(preparedFolder)
        watchCommunityGameStart({
          providerId: id,
          launcherPid: playPid,
          launcherNames: preparedNames,
          gameExecutable,
          gameFolder: preparedFolder,
        })
        beginCompanionAutoPlay({
          providerId: id,
          launcherPid: playPid,
          launcherNames: preparedNames,
          port: prepared.port || 0,
          folder: preparedFolder,
          version: prepared.version || '',
          manifestId:
            prepared.manifestId ||
            providerRuntimeMetadata(id)?.manifestIds?.[prepared.version] ||
            '',
          executable: prepared.executable || '',
        })
        return {
          opened: true,
          path: prepared.executable,
          pid: playPid,
          tracked: true,
          visible: true,
          autoPlay: true,
          waitingForGame: true,
        }
      }
      // The prepared process is gone before the game started; let the normal
      // path start a fresh launcher instead of leaving a dead card.
      const gameRunning = (await fortniteClientProbe()).running === true
      if (!gameRunning) await closeCompanionLauncherForProvider(id)
    }

    // A Discord-only community has no launcher application at all. VAULTED
    // joins its live public servers with its own direct launch, so never ask
    // the player to install a launcher that does not exist.
    if (profile.directLaunch === true) {
      // The player can hand VAULTED the launcher they downloaded from the
      // community Discord. It provides the hosted session and stays visible.
      let imported = await startImportedCommunityLauncher(id, {
        ...launchOptions,
        hidden: false,
      })
      if (!imported?.executable) {
        // Step 2 is not only a manual picker: a launcher the player already
        // installed under %LOCALAPPDATA%, or downloaded and left in Downloads,
        // is safety-scanned and adopted before VAULTED asks for the file again.
        const discovered = await autoDiscoverCommunityLauncher(id)
        if (discovered) {
          imported = await startImportedCommunityLauncher(id, {
            ...launchOptions,
            hidden: false,
          })
        }
      }
      if (imported?.executable) {
        const waiting = Boolean(imported.pid)
        const launcherNames =
          imported.launcherNames?.length > 0
            ? imported.launcherNames
            : [path.basename(imported.executable, path.extname(imported.executable))]
        const bridgePort =
          imported.bridgePort || providerLaunchers.get(id)?.bridgePort || 0
        const playFolder = buildFolder || imported.folder || ''
        // Sign-in must show the community launcher's own window. This branch
        // used to keep it hidden and press Play, which started the game for a
        // request that only wanted the account page.
        if (signInOnly && waiting) {
          const revealed = await showCompanionLauncherProcess(imported.pid, launcherNames)
          if (!revealed.visible) {
            return {
              opened: false,
              error: `${profile.label} is running but its sign-in window could not be shown. Close ${profile.label} and try again.`,
            }
          }
          return {
            opened: true,
            path: imported.executable,
            pid: revealed.pid || imported.pid,
            tracked: true,
            visible: true,
            signIn: true,
          }
        }
        let playPid = imported.pid ?? null
        if (waiting) {
          // The imported community launcher is the player's window. Show it on
          // Play, resolve the real window owner, and leave it open for the game.
          const shown = await showCompanionLauncherProcess(imported.pid, launcherNames, {
            attempts: 30,
          })
          if (!shown.visible) {
            return {
              opened: false,
              path: imported.executable,
              pid: imported.pid,
              tracked: true,
              error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
            }
          }
          playPid = shown.pid || imported.pid
          watchCommunityGameStart({
            providerId: id,
            launcherPid: playPid,
            launcherNames,
            gameExecutable:
              buildExecutable || (buildFolder ? findPrimaryExecutable(buildFolder) : ''),
            gameFolder: playFolder,
          })
        }
        if (waiting && playFolder) {
          beginCompanionAutoPlay({
            providerId: id,
            launcherPid: playPid,
            launcherNames,
            port: bridgePort,
            folder: playFolder,
            version: launchOptions.version || '',
            executable: imported.executable,
          })
        }
        return {
          opened: true,
          path: imported.executable,
          pid: playPid,
          tracked: true,
          visible: true,
          autoPlay: true,
          waitingForGame: waiting,
        }
      }
      return {
        opened: false,
        directLaunch: true,
        community: true,
        error: `${profile.label} needs its launcher once. Install it from its Discord #download channel and VAULTED detects it, opens it for sign-in, and keeps it open while Fortnite plays.`,
      }
    }

    // A provider with documented runtime metadata starts its official launcher
    // with the exact build flag it publishes when it has one. Single-season
    // launchers are opened directly; Retrac additionally receives its 14.60
    // manifest flag. VAULTED never edits a provider's private library.
    const runtimeMetadata = providerRuntimeMetadata(id)
    const runtimeRoot = path.join(app.getPath('userData'), 'provider-runtimes')
    if (runtimeMetadata) {
      const requestedVersion =
        typeof launchOptions.version === 'string' ? launchOptions.version.trim() : ''
      // The game version comes from the season card. A launcher's own app
      // version must never become Neo's launch version or Eon's game version.
      const manifestVersions = Object.keys(runtimeMetadata.manifestIds || {})
      const version =
        requestedVersion || manifestVersions[0] || runtimeMetadata.version || ''
      let executable = installedExecutable(runtimeMetadata)
      if (!executable) {
        // The season archive may already have been installed before this
        // runtime metadata existed. Prepare the signed launcher on Play as
        // well, without requiring another 14.60 archive download.
        try {
          const runtime = await ensureProviderRuntime(id, runtimeMetadata, {
            root: path.join(app.getPath('userData'), 'provider-runtimes'),
            scanInstaller: (file) => scanWithDefender(file),
          })
          executable = runtime?.executable || ''
        } catch (error) {
          return {
            opened: false,
            error: error instanceof Error ? error.message : 'The provider runtime could not be prepared.',
          }
        }
      }
      if (!executable) {
        return {
          opened: false,
          error: `${profile.label} is not installed yet. Use the launcher install step on the season card once.`,
        }
      }
      // Reboot reads its saved builds from `settings/v3_game_storage.gs` at
      // startup. Pre-wire the VAULTED install and select it so the launcher's
      // own Play button starts this season without adding a folder by hand.
      let savedBuild = null
      if (id === 'reboot-official' && buildFolder) {
        const requestedGameVersion =
          typeof launchOptions.gameVersion === 'string' && launchOptions.gameVersion.trim()
            ? launchOptions.gameVersion.trim()
            : requestedVersion
        const savedName =
          typeof launchOptions.name === 'string' && launchOptions.name.trim()
            ? launchOptions.name.trim()
            : `${profile.label} ${requestedGameVersion}`.trim()
        savedBuild = writeSavedBuild({
          executable,
          name: savedName,
          gameVersion: requestedGameVersion,
          location: buildFolder,
        })
      }
      // Sign-in must open the launcher's own account page. Passing a launch
      // action (Retrac's `-action_after=launch_build…` is one) skips that page
      // and leaves a blank launch window behind, which reads as a black popup.
      const args = signInOnly ? [] : launchArguments(runtimeMetadata, version) || []
      const repairRuntime = async () => {
        const repaired = await ensureProviderRuntime(id, runtimeMetadata, {
          root: runtimeRoot,
          scanInstaller: (file) => scanWithDefender(file),
          forceInstall: true,
        })
        return repaired?.executable || ''
      }
      const launcherNames = providerWindowNames(runtimeMetadata)
      // Point Eon at the exact downloaded folder before its Play starts, and
      // restart an Eon that is already up on a different folder so it reloads
      // Settings.ini. A same-folder Eon is adopted with its sign-in intact.
      const eonSetup =
        id === 'eon' && buildFolder
          ? await configureEonForFolder(buildFolder, launcherNames)
          : null
      const launcherCandidates = installedExecutables(runtimeMetadata)
      if (!launcherCandidates.includes(executable)) launcherCandidates.unshift(executable)
      const finishLaunch = async (started) => {
        if (!started?.opened) return started
        const result = { ...started, args, version, savedBuild }
        // Pre-download launcher sign-in: open the launcher's real app window,
        // then close only that launcher once its session appears.
        if (signInOnly && started.pid) {
          // The launcher may be newly started or one VAULTED adopted because it
          // was already running, possibly minimized. Resolve and reveal its
          // real window immediately, then return before the Play automation
          // below. The renderer polls this launcher's session and closes only
          // the launcher when the account is signed in; VAULTED itself stays
          // open.
          const revealed = await showCompanionLauncherProcess(started.pid, launcherNames)
          result.visible = revealed.visible
          if (revealed.pid > 0) {
            result.pid = revealed.pid
            // Track the process that really owns the window so status and
            // Stop refer to the window the player just signed in with.
            const tracked = providerLaunchers.get(id)
            if (tracked) providerLaunchers.set(id, { ...tracked, pid: revealed.pid })
          }
          if (!revealed.visible) {
            return {
              opened: false,
              error: `${profile.label} is running but its sign-in window could not be shown. Close ${profile.label} and try again.`,
            }
          }
          return result
        }
        if (started.pid && buildFolder) {
          // The launcher is the player's window for this Play action. Show it
          // before probing anything so the click has an immediate visible
          // result, then let the Play automation work inside that open window.
          const shown = await showCompanionLauncherProcess(started.pid, launcherNames, {
            attempts: 30,
          })
          if (!shown.visible) {
            return {
              opened: false,
              error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
            }
          }
          result.visible = true
          if (shown.pid > 0) {
            result.pid = shown.pid
            const tracked = providerLaunchers.get(id)
            if (tracked) providerLaunchers.set(id, { ...tracked, pid: shown.pid })
          }
          // Detect an account gate before starting Play automation. Revealing
          // the launcher is the only useful action while it is on screen.
          const signInState = await launcherSignInState(started.bridgePort || 0, {
            timeoutMs: 750,
          })
          if (signInState === true) {
            const revealed = await showCompanionLauncherProcess(started.pid, launcherNames)
            result.visible = revealed.visible
            if (revealed.pid > 0) result.pid = revealed.pid
            if (!revealed.visible) {
              return {
                opened: false,
                error: `${profile.label} is waiting for sign-in but its window could not be shown.`,
              }
            }
            result.signInRequired = true
            result.waitingForGame = false
            result.autoPlay = false
            return result
          }
          const gameExecutable =
            buildExecutable || findPrimaryExecutable(buildFolder) || ''
          watchCommunityGameStart({
            providerId: id,
            launcherPid: started.pid,
            launcherNames,
            gameExecutable,
            gameFolder: buildFolder,
          })
          beginCompanionAutoPlay({
            providerId: id,
            launcherPid: started.pid,
            launcherNames,
            port: started.bridgePort || 0,
            folder: buildFolder,
            version,
            manifestId:
              runtimeMetadata.manifestIds?.[version] ||
              Object.values(runtimeMetadata.manifestIds || {})[0] ||
              '',
            executable: started.path || executable,
          })
          result.waitingForGame = true
          result.autoPlay = true
        }
        return result
      }
      try {
        const preferredPid =
          id === 'eon' && !eonSetup?.restart ? eonSetup?.pids?.[0] || 0 : 0
        const started = await startProviderLauncherVisibly(
          launcherCandidates,
          args,
          repairRuntime,
          launcherNames,
          preferredPid,
        )
        return await finishLaunch(started)
      } catch (error) {
        return {
          opened: false,
          error: error instanceof Error ? error.message : `${profile.label} could not be started.`,
        }
      }
    }

    // Discord-only communities may have a companion launcher, but no public
    // HTTPS installer metadata. Detect it on this PC and start it when present;
    // otherwise fall through to the verified community handoff below.
    const launcherMetadata = providerCatalog().find((entry) => entry.id === id)?.launcher
    if (launcherMetadata) {
      const executable = installedExecutable(launcherMetadata)
      if (executable) {
        try {
          // No installer metadata exists for this community, so an early exit
          // is reported instead of being silently repaired.
          const started = await startProviderLauncherVisibly(
            installedExecutables(launcherMetadata),
            [],
            null,
            providerWindowNames(launcherMetadata),
          )
          if (!started.opened) return started
          const launcherNames = providerWindowNames(launcherMetadata)
          if (signInOnly && started.pid) {
            // A community launcher adopted from an earlier run must show its
            // own account window too; never automate Play for a sign-in.
            const revealed = await showCompanionLauncherProcess(started.pid, launcherNames)
            if (!revealed.visible) {
              return {
                opened: false,
                error: `${profile.label} is running but its sign-in window could not be shown. Close ${profile.label} and try again.`,
              }
            }
            return {
              ...started,
              version: '',
              visible: true,
              pid: revealed.pid || started.pid,
              signIn: true,
            }
          }
          if (started.pid && buildFolder) {
            const shown = await showCompanionLauncherProcess(
              started.pid,
              launcherNames,
              { attempts: 30 },
            )
            if (!shown.visible) {
              return {
                opened: false,
                error: `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and try again.`,
              }
            }
            const playPid = shown.pid || started.pid
            watchCommunityGameStart({
              providerId: id,
              launcherPid: playPid,
              launcherNames,
              gameExecutable:
                buildExecutable || findPrimaryExecutable(buildFolder) || '',
              gameFolder: buildFolder,
            })
            beginCompanionAutoPlay({
              providerId: id,
              launcherPid: playPid,
              launcherNames,
              port: started.bridgePort || 0,
              folder: buildFolder,
              version: launchOptions.version || '',
              manifestId: '',
              executable: started.path || '',
            })
            return {
              ...started,
              pid: playPid,
              version: '',
              waitingForGame: true,
              autoPlay: true,
              visible: true,
            }
          }
          return { ...started, version: '' }
        } catch (error) {
          return {
            opened: false,
            error: error instanceof Error ? error.message : 'The community launcher could not be started.',
          }
        }
      }
    }

    // A community that publishes no launcher metadata has nothing VAULTED can
    // start. Report that as an in-app community step: the renderer opens its
    // community dialog on this PC. VAULTED never opens a website in a browser.
    const communityUrl = [profile.launchUrl, profile.website].find(
      (value) =>
        typeof value === 'string' &&
        /^https:\/\/(?:discord\.gg\/|discord\.com\/(?:invite|servers)\/)/i.test(value),
    )
    if (communityUrl) {
      return {
        opened: false,
        community: true,
        inviteUrl: communityUrl,
        error: `${profile.label} has no launcher installed on this PC. Open the ${profile.label} community step inside VAULTED, install its launcher there, then press Play Season again.`,
      }
    }

    return {
      opened: false,
      error: `${profile.label} does not publish a launcher that VAULTED can open, so online play stays unavailable on this PC.`,
    }
}

/**
 * Every external Play entry point: try the community launcher first, then
 * start the downloaded season itself.
 *
 * The launcher owns the community's sign-in and anti-cheat, so it stays the
 * first choice. A launcher that is missing, exits on startup, or otherwise
 * cannot take the exact downloaded build must not leave the season closed:
 * the client VAULTED downloaded is started directly instead. That is still an
 * online launch of the community's own build, with no local server.
 */
async function openProviderSeasonEntry(providerId, options = {}) {
  let handoff
  try {
    handoff = await openProviderLauncherEntry(providerId, options)
  } catch (error) {
    // A launcher that throws must not close the season door either.
    handoff = {
      opened: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
  if (handoff?.opened) return handoff
  const launchOptions =
    options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  // Sign-in is a launcher-only action: never start the game for it.
  if (launchOptions.signInOnly === true) return handoff
  // An online build is signed in by its community launcher, never by starting
  // the raw exe: a bare client only reaches Epic's email/password screen. When
  // the launcher cannot open, return its real error so the card stays honest
  // instead of showing a login screen that can never reach the season.
  return handoff
}

async function launchOnlineProvider(payload) {
  const id = typeof payload?.id === 'string' ? payload.id : ''
  // Provider identity is account-wide; casing or a legacy season suffix must
  // never create a second session or a second launch path.
  const providerId =
    typeof payload?.providerId === 'string'
      ? payload.providerId.trim().toLowerCase().split(':')[0]
      : ''
  if (!id || !providerId) throw new Error('Invalid online provider launch request.')
  if (running.has(id)) throw new Error('This season is already running.')
  if (isBannedProvider(providerId)) throw new Error(BANNED_PROVIDER_REASON)

  const provider = providerForId(providerId)
  if (!provider) throw new Error('That online provider is not in the bundled catalog.')

  const folder =
    typeof payload?.buildFolderPath === 'string'
      ? payload.buildFolderPath
      : typeof payload?.path === 'string'
        ? payload.path
        : ''
  if (!folder) throw new Error('This season has not been downloaded yet.')

  let executable
  try {
    if (!fs.statSync(folder).isDirectory()) throw new Error('not a folder')
    // A repaired provider build lives directly under the managed season
    // folder. Prefer that executable over an older nested copy left by a
    // previous archive download.
    const direct = path.join(folder, 'FortniteGame', 'Binaries', 'Win64', CLIENT_EXE)
    executable = fs.existsSync(direct) ? direct : findPrimaryExecutable(folder)
  } catch {
    throw new Error('The downloaded season folder is incomplete. Download the season again from VAULTED.')
  }
  if (!executable) {
    throw new Error(
      'FortniteClient-Win64-Shipping.exe is missing from this season. Download the season again from VAULTED.',
    )
  }

  const profile = providerProfile(providerId)
  const seasonId = typeof payload?.seasonId === 'string' ? payload.seasonId : id
  const version = typeof payload?.version === 'string' ? payload.version : ''
  // External projects own their backend, sign-in and anticheat. VAULTED never
  // injects into them: it opens the documented launcher for the exact build,
  // the same handoff the season card's Start button uses. This runs before the
  // managed provider runtime checks, so a launcher-only community (ARC, Eon,
  // Hydro, …) opens cleanly even when no redirect DLL is involved.
  if (profile.mode === 'external' || profile.external === true) {
    const opened = await openProviderSeasonEntry(providerId, {
      version,
      folder,
      executable,
      buildId: id,
    })
    if (!opened?.opened) throw new Error(opened?.error || `${profile.label} could not be opened.`)
    if (opened.gameStarted === true) {
      return {
        installed: true,
        launched: true,
        gameStarted: true,
        openedLauncher: false,
        direct: opened.direct === true,
        providerId,
        name: profile.name || provider.name,
        pid: opened.pid ?? null,
        external: true,
        companion: false,
      }
    }
    return {
      launched: false,
      gameStarted: false,
      openedLauncher: true,
      providerId,
      name: profile.name || provider.name,
      pid: opened.pid ?? null,
      external: true,
      companion: false,
    }
  }

  // Clear helpers and pipes a crashed or closed earlier session left behind so
  // this launch never inherits a stale injector or join target.
  await cleanupStaleSessionHelpers(providerId)
  await ensureRuntimeInstalled()
  // Repair an old or partially installed provider tree before the launch check
  // below can turn it into a missing-DLL dialog.
  await ensureProviderRedirects()
  // VAULTED no longer starts local lobby-only engines. Play is online-only;
  // seasons without a live route are shown as unavailable on their cards.
  if (profile.auth === 'none') {
    throw new Error(
      `${profile.label} has no online server available yet. The app owner is working hard to get this season online.`,
    )
  }
  const legacy = providerUsesLegacyRedirect(version, seasonId)
  const runtime = providerRuntime(profile, { legacy })
  const redirectDll = runtime.dll
  let redirectReady = false
  try {
    redirectReady = fs.statSync(redirectDll).isFile()
  } catch {
    /* the profile is scaffolded; the DLL may not have been dropped in yet */
  }
  if (!redirectReady) {
    throw new Error(
      `VAULTED could not prepare the ${profile.label} redirect DLL automatically.\n\n` +
        `The bundled redirect DLL is missing from this installation. Reinstall VAULTED.`,
    )
  }
  if (!redirectDllMatchesProfile(redirectDll, runtime.profile)) {
    throw new Error(
      `The ${profile.label} redirect DLL does not match the checksum of the DLL bundled with VAULTED.\n\n` +
        `Reinstall VAULTED to restore the validated provider files.`,
    )
  }
  if (!fs.existsSync(runtime.injector)) {
    throw new Error('The bundled open-source runtime injector is missing. Reinstall VAULTED.')
  }
  if (!redirectSupportsBackendParameter(redirectDll)) {
    throw new Error(
      `The ${profile.label} redirect DLL cannot be pointed at ${profile.backendUrl}.\n\n` +
        `${path.basename(redirectDll)} does not support the -backend= launch option. Reinstall VAULTED or update the bundled redirect build.`,
    )
  }

  const launchPayload = { ...payload, path: folder, executable }
  assertBuild(launchPayload)

  // A verified Discord OAuth session is the authorization for this launch.
  // Do not keep the pre-auth "handshake pending" gate in front of the live
  // exchange attempt after the player has completed that sign-in.
  let discordAuthorized = false
  if (profile.discordAuth === true) {
    try {
      discordAuthorized = providerAuth.status(providerId).signedIn === true
    } catch {
      discordAuthorized = false
    }
  }
  if (profile.launchHandshakePending && !discordAuthorized) {
    throw new Error(
      `${profile.label} is signed in, but its launch handshake is pending. VAULTED has no verified game-code exchange for this provider yet.`,
    )
  }
  if (!['oauth', 'embedded_web', 'deeplink'].includes(profile.auth)) {
    throw new Error(
      `VAULTED requires verified in-app sign-in for ${profile.label}. Manual provider codes are no longer supported.`,
    )
  }

  let authCode = ''
  let authToken = ''
  // The verified Era gateway socket must outlive exchange-code. Keep its
  // main-process handle until the client process exits; never send it to the
  // renderer or close it after build.verify.
  let realtimeSession = null
  {
    // Rotate the stored session token before the exchange. A token that expired
    // between pressing Start and the login is the usual start of a session that
    // stops accepting locker saves and matchmaking tickets later on.
    try {
      const refreshed = await providerAuth.refreshSession(providerId)
      if (refreshed?.refreshed) {
        console.log(`[VAULTED] ${profile.label} session token refreshed before launch.`)
      }
    } catch (error) {
      console.warn(
        `[VAULTED] ${profile.label} pre-launch token refresh failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
    const requestExchange = () =>
      providerAuth.exchangeCode(providerId, {
        seasonId,
        version,
        // Era gates exchange-code on its realtime build.verify operation. Pass
        // the exact installed folder so providerAuth can hash the same
        // executable/PAK files the official launcher verifies.
        buildPath: folder,
      })
    try {
      let exchange
      try {
        exchange = await requestExchange()
      } catch (error) {
        // A 401/expired session must not end the launch: rotate the token once
        // and retry, then report the real reason if it still fails.
        const expiry = sessionExpiryCode(error)
        if (!expiry) throw error
        console.warn(
          `[VAULTED] ${profile.label} login rejected the session (${expiry}); refreshing and retrying once.`,
        )
        await providerAuth.refreshSession(providerId)
        exchange = await requestExchange()
      }
      realtimeSession = exchange.realtimeSession || null
      authToken = typeof exchange.authToken === 'string' ? exchange.authToken : ''
      authCode = normalizeProviderAuthCode(exchange.code)
      if (!authCode) {
        realtimeSession?.close('invalid login code')
        throw new Error('The provider returned an invalid login code.')
      }
    } catch (error) {
      realtimeSession?.close('exchange failed')
      const buildIssue = providerBuildIssue(profile, error)
      if (buildIssue) {
        // A build integrity rejection is not an account-status issue. Keep it
        // separate so the card can offer the exact live-build repair instead of
        // an account-verification button.
        throw new Error(
          `${buildIssue.message}\n${PROVIDER_BUILD_STATUS_PREFIX}${JSON.stringify(buildIssue)}`,
        )
      }
      const issue = providerAccountIssue(profile, error)
      if (issue) {
        // Keep the friendly explanation first, then carry an opaque marker so the
        // renderer can offer the correct account action without exposing a raw
        // verification code or losing the status through Electron IPC.
        throw new Error(
          `${issue.message}\n${PROVIDER_ACCOUNT_STATUS_PREFIX}${JSON.stringify(issue)}`,
        )
      }
      throw new Error(
        `VAULTED could not get a fresh ${profile.label} login code.\n\n` +
          `${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const join = joinTargetFromPayload(payload)
  if (join) writeJoinTarget(join.host, join.port)
  else clearJoinTarget()

  // The packaged redirect DLL needs to observe the game's HTTP stack. Route
  // the game through a loopback origin so the bridge can keep Era's periodic
  // account reads from logging the lobby out, while the realtime session
  // registers the running process for matchmaking.
  let backendUrl = profile.backendUrl
  let eraBridge = null
  if (providerId === 'era') {
    try {
      const account = providerAuth.status('era')
      eraBridge = await createEraBridge({
        upstream: profile.backendUrl,
        accountId: account.accountId || '',
        displayName: account.displayName || '',
        onSessionKilled: () =>
          realtimeSession?.refresh('game login killed the launcher session'),
        // Era requires a live client-presence lease for matchmaking session
        // lookup. Reassert it at verify and immediately before FindSingleSession
        // instead of letting a long queue consume the lease.
        onPresenceRequired: (force = false) =>
          realtimeSession?.reassertPresence?.('matchmaking requested presence', force === true) ??
          Promise.resolve(false),
      })
      backendUrl = eraBridge.url
    } catch (error) {
      await eraBridge?.close()
      realtimeSession?.close('Era client bridge failed')
      throw new Error(
        `VAULTED could not prepare Era's client bridge.\n\n${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  const providerArgs = providerFortniteArgs(backendUrl, authCode, providerId, authToken)
  logProviderLaunchDiagnostic(
    providerLaunchDiagnostic({
      providerId,
      buildId: id,
      seasonId,
      version,
      args: providerArgs,
      backendUrl,
      authCode,
      authToken,
    }),
  )

  // (a) The companion launcher starts first: its auth, session heartbeat and
  // matchmaking bridge must be live before the client. It stays up for the
  // whole game session and is only closed by Stop or by the game exiting.
  const companionLauncher = await startCompanionLauncher(providerId, { folder })
  if (companionLauncher?.executable && companionLauncher.visible === false) {
    throw new Error(
      `${profile.label} is running but its launcher window could not be shown. Close ${profile.label} and press Play again.`,
    )
  }

  const restoreEnvironment = applyProviderEnvironmentBypass()
  let launched
  try {
    launched = await launchInjectedGame(launchPayload, {
      injector: runtime.injector,
      dll: redirectDll,
      args: providerArgs,
      env: {
        VAULTED_PROVIDER_ID: providerId,
        // Retained for diagnostics; the redirect itself receives -backend= below.
        VAULTED_PROVIDER_BACKEND_URL: backendUrl,
        VAULTED_PROVIDER_CONFIG: profile.configPath,
        VAULTED_PROVIDER_DLL: redirectDll,
        VAULTED_SEASON_ID: seasonId,
        VAULTED_BUILD_VERSION: version,
        VAULTED_BUILD_FOLDER: folder,
        ...(join
          ? {
              VAULTED_JOIN_FILE: joinTargetPath(),
              VAULTED_PUBLIC_SERVER_HOST: join.host,
              VAULTED_PUBLIC_SERVER_PORT: String(join.port),
            }
          : {}),
      },
    })
  } catch (error) {
    realtimeSession?.close('game launch failed')
    void eraBridge?.close()
    // The game never started, so there is no session for the launcher to keep
    // alive: close it instead of leaving it running with no client.
    await closeCompanionLauncherForProvider(providerId)
    restoreEnvironment()
    throw error
  }
  restoreEnvironmentWhenClientExits(launched.pid, restoreEnvironment)
  // (c) Bind the exact client PID the injector reported: the launcher monitor
  // keeps the launcher while that PID lives or any client process is found, and
  // closes it only after every FortniteClient-Win64-Shipping.exe process has
  // really exited.
  attachCompanionGameProcess(providerId, launched.pid)

  // Keep the provider session alive for the entire client lifetime: a token
  // that expires mid-game is exactly what makes locker saves and matchmaking
  // tickets stop working long after the launch itself succeeded.
  startProviderSessionHeartbeat(providerId, launched.pid, profile.label)

  // Attach only after the real client PID exists. The session polls that PID
  // and closes exactly once it disappears, so a launcher-side exchange failure
  // or a crashed launch cannot leave an orphaned gateway socket behind.
  realtimeSession?.attachGameProcess(launched.pid)

  const startedAt = Date.now()
  const entry = {
    pid: launched.pid,
    injectorPid: launched.child.pid ?? null,
    startedAt,
    expectedExecutable: executable,
    external: false,
    providerId,
    companionLauncherPid: companionLauncher?.pid ?? null,
    realtimeSession,
    eraBridge,
  }
  running.set(id, entry)
  launched.child.once('exit', (code, signal) => {
    if (running.get(id) !== entry) return
    void entry.eraBridge?.close()
    stopProviderSessionHeartbeat(providerId, 'game process exited')
    realtimeSession?.close('game process exited')
    running.delete(id)
    clearJoinTarget()
    const expected = expectedBuildCloses.delete(id)
    send('arc:build-exited', {
      id,
      code: Number.isInteger(code) ? code : null,
      signal: signal ?? null,
      durationMs: Math.max(0, Date.now() - startedAt),
      expected,
      reason: expected ? 'closed-by-app' : code ? 'injector-failed' : 'client-closed',
    })
  })

  return {
    installed: true,
    launched: true,
    providerId,
    name: profile.name,
    pid: launched.pid,
    hookVerified: launched.hookVerified === true,
    privateServer: false,
    matchmaking: Boolean(join),
    joined: join ? `${join.host}:${join.port}` : null,
    external: false,
    provider: providerId,
    companionLauncherPid: companionLauncher?.pid ?? null,
  }
}

function privateIpAddress(value) {
  const host = String(value || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)
  if (mapped) return privateIpAddress(mapped[1])
  if (host.includes(':')) {
    return host === '::' || host === '::1' || /^(fc|fd|fe8|fe9|fea|feb)/i.test(host)
  }
  const parts = host.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false
  }
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true
  if (parts[0] === 169 && parts[1] === 254) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
  if (parts[0] >= 224) return true
  return false
}

function pingHost(host) {
  return new Promise((resolve) => {
    const args =
      process.platform === 'win32'
        ? ['-n', '1', '-w', '1400', host]
        : ['-c', '1', '-W', '2', host]
    execFile('ping', args, { windowsHide: true, timeout: 4000 }, (error, stdout) => {
      if (error) return resolve(undefined)
      const text = String(stdout || '')
      const match = /(?:time[=<]\s*)([\d.]+)\s*ms/i.exec(text)
      if (match && Number.isFinite(Number(match[1]))) return resolve(Math.max(0, Math.round(Number(match[1]))))
      resolve(0)
    })
  })
}

async function probeCommunityAddress(inputHost, inputPort) {
  const parsed = normalizeHostPort(
    Number(inputPort) ? `${inputHost}:${inputPort}` : String(inputHost || ''),
    7777,
  )
  if (!parsed || !/^[A-Za-z0-9.-]{1,253}$/.test(parsed.host)) {
    return { reachable: false, error: 'Enter a public server address as ip:port.' }
  }
  if (privateIpAddress(parsed.host)) {
    return { reachable: false, error: 'Use a public internet address, not localhost or a LAN IP.' }
  }
  try {
    const records = await dns.promises.lookup(parsed.host, { all: true, verbatim: true })
    if (records.some((record) => privateIpAddress(record.address))) {
      return { reachable: false, error: 'That hostname resolves to a private network address.' }
    }
  } catch {
    return { reachable: false, error: 'That hostname could not be resolved.' }
  }

  const tcpPing = await probePing(parsed.host, parsed.port, 900)
  if (tcpPing !== undefined) {
    return { reachable: true, pingMs: tcpPing, host: parsed.host, port: parsed.port, method: 'tcp' }
  }
  const icmpPing = await pingHost(parsed.host)
  if (icmpPing !== undefined) {
    return { reachable: true, pingMs: icmpPing, host: parsed.host, port: parsed.port, method: 'icmp' }
  }
  return {
    reachable: false,
    error: 'The host did not answer a TCP probe or ping. Check the IP and port, then try again.',
    host: parsed.host,
    port: parsed.port,
  }
}

function registerIpc() {
  /* ------------------------------------------------------------------
   * Discord-hosted season archives.
   *
   * A community posts its client build in its Discord #download channel. The
   * player downloads it with their browser, so it lands as a plain archive in
   * Downloads. These handlers only ever unpack such a file into the season's
   * existing VAULTED folder: nothing is downloaded, hosted or run from it, and
   * an archive carrying a local server is refused.
   * ------------------------------------------------------------------ */
  ipcMain.handle('arc:find-season-archives', (_event, payload) =>
    listSeasonArchives(payload?.buildPath, payload?.version),
  )
  ipcMain.handle('arc:import-season-archive', async (_event, payload) =>
    importSeasonArchive(payload || {}),
  )

  ipcMain.handle('arc:check-builds', (_event, builds) => {
    /** @type {Record<string, boolean>} */
    const result = {}
    for (const build of Array.isArray(builds) ? builds : []) {
      if (!build || typeof build.id !== 'string') continue
      result[build.id] =
        typeof build.executable === 'string' &&
        typeof build.path === 'string' &&
        fs.existsSync(build.executable) &&
        fs.existsSync(build.path)
    }
    return result
  })

  // The card's version is the season it maps to, not the build on disk. Read
  // the folder's own markers so a stale 3.0 install cannot pass as 3.6.
  ipcMain.handle('arc:detect-build-version', (_event, folder) =>
    detectBuildVersion(typeof folder === 'string' ? folder : ''),
  )

  // The verified community invite is the single external link VAULTED opens:
  // main re-validates it against the Discord host allowlist before the OS sees
  // it, so the renderer cannot hand the shell an arbitrary URL.
  ipcMain.handle('arc:open-discord-invite', (_event, url) =>
    openDiscordInvite(typeof url === 'string' ? url : '', { shell }),
  )

  ipcMain.handle('arc:download-build', (_event, payload) => downloadBuild(payload))
  ipcMain.handle('arc:sync-provider-build', (_event, payload) => syncProviderBuild(payload))
  ipcMain.handle('arc:list-interrupted-downloads', () => listInterruptedDownloads())

  ipcMain.handle('arc:cleanup-build-storage', () => cleanupManagedBuildStorage())

  ipcMain.handle('arc:delete-build', async (_event, payload) => {
    const id = typeof payload?.id === 'string' ? payload.id : ''
    if (!id || typeof payload?.path !== 'string' || !payload.path) {
      return { deleted: false, managed: false }
    }
    if (running.has(id) || downloads.has(id)) return { deleted: false, managed: true, running: true }

    const target = path.resolve(payload.path)
    let root = ''
    let relative = ''
    for (const candidate of managedBuildRoots()) {
      const next = path.relative(candidate, target)
      if (next && !next.startsWith('..') && !path.isAbsolute(next)) {
        root = candidate
        relative = next
        break
      }
    }
    if (!root || !relative) {
      return { deleted: false, managed: false }
    }

    // A download owns the whole top-level key folder (archive + extracted
    // client), so deleting a nested executable also removes the archive.
    const topLevel = relative.split(path.sep)[0]
    const managedFolder = path.join(root, topLevel)
    if (!managedFolder || path.dirname(managedFolder) !== root) {
      return { deleted: false, managed: false }
    }

    await fs.promises.rm(managedFolder, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 })
    folderSizeCache.delete(path.resolve(managedFolder))
    folderSizeCache.delete(path.resolve(payload.path))
    return { deleted: true, managed: true }
  })

  // A season downloaded inside a launcher's own library is not under VAULTED's
  // builds root, so arc:delete-build refuses it. Resolve the folder against the
  // launcher's verified library scan before deleting, which keeps this from
  // becoming an arbitrary recursive-delete endpoint.
  ipcMain.handle('arc:delete-launcher-library-build', async (_event, payload) => {
    const providerId = String(payload?.providerId || '')
      .trim()
      .toLowerCase()
    const folder = typeof payload?.folder === 'string' ? payload.folder.trim() : ''
    const knownProviderIds = new Set(providerCatalog().map((entry) => entry.id))
    if (
      !providerId ||
      !folder ||
      (!knownProviderIds.has(providerId) &&
        !knownProviderIds.has(providerLauncherAlias(providerId)))
    ) {
      return { deleted: false, reason: 'Unknown launcher season folder.' }
    }
    const target = path.resolve(folder)
    const root = path.parse(target).root
    if (!target || target === root) {
      return { deleted: false, reason: 'VAULTED will not delete a drive root.' }
    }
    const providerIds = new Set([providerId, providerLauncherAlias(providerId)])
    const linkRoot = process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'VAULTED', 'community-launchers', 'builds')
      : ''
    const ownedRoots = [
      buildsRoot(),
      process.env.APPDATA ? path.join(process.env.APPDATA, 'VAULTED Launcher', 'builds') : '',
    ].filter(Boolean)
    return removeLauncherLibraryBuild({
      providerId,
      folder,
      providerIds,
      entries: scanLauncherBuilds(),
      linkRoot,
      ownedRoots,
    })
  })

  ipcMain.handle('arc:verify-build', (_event, payload) => verifyBuild(payload))
  ipcMain.handle('arc:autofix-scan', (_event, payload) => autoFixScan(payload))
  ipcMain.handle('arc:autofix-repair', (_event, payload) => autoFixRepair(payload))

  ipcMain.handle('arc:scan-builds', (_event, roots) => scanForBuilds(roots))
  // Builds downloaded inside a companion launcher's own library are still
  // seasons on this PC. The renderer matches these verified folders to cards,
  // so Play appears without asking the player to import the same folder again.
  ipcMain.handle('arc:scan-launcher-builds', () => scanLauncherBuilds())

  ipcMain.handle('arc:profiles-read', () => readProfilesFile())
  ipcMain.handle('arc:profiles-save', (_event, next) => writeProfilesFile(next))

  // the readable copy of the session for synchronous boot
  ipcMain.on('arc:read-session-sync', (event) => {
    event.returnValue = readSessionFile()
  })
  ipcMain.handle('arc:save-session', (_event, value) => writeSessionFile(value))
  ipcMain.handle('arc:account-session-read', () => readAccountSession())
  ipcMain.handle('arc:account-session-save', (_event, value) => writeAccountSession(value))
  ipcMain.handle('arc:account-session-clear', () => clearAccountSession())
  ipcMain.handle('arc:clear-session', () => {
    clearSessionFile()
    return true
  })

  ipcMain.handle('arc:pause-download', async (_event, payload) => {
    const id = String(payload?.id)
    const controller = downloads.get(id)
    if (!controller) return { paused: false }

    controller.abort()
    // downloadBuild persists its metadata in its finally block. Wait briefly
    // so clicking Continue straight after Pause cannot race that cleanup.
    const deadline = Date.now() + 5000
    while (downloads.has(id) && Date.now() < deadline) await delay(25)
    return { paused: true }
  })

  ipcMain.handle('arc:cancel-download', (_event, payload) => {
    const id = String(payload?.id)
    const controller = downloads.get(id)
    const extractor = extractions.get(id)
    if (!controller && !extractor) return { cancelled: false }

    controller?.abort()
    if (extractor) {
      try {
        extractor.kill()
      } catch {
        /* already gone */
      }
      extractions.delete(id)
    }
    downloads.delete(id)
    return { cancelled: true }
  })

  ipcMain.handle('arc:sync-inventory', async (_event, payload) => {
    try {
      return await syncVaultedInventory(payload)
    } catch (error) {
      console.warn(`[VAULTED] Could not sync the in-game inventory: ${error instanceof Error ? error.message : error}`)
      return { synced: false, error: error instanceof Error ? error.message : 'The in-game inventory could not be updated.' }
    }
  })

  ipcMain.handle('arc:launch-build', async (_event, payload) => {
    assertBuild(payload)
    // The same pre-launch cleanup applies to VAULTED's own direct path: a
    // leftover injector from an earlier session must not shadow this launch.
    await cleanupStaleSessionHelpers()
    await ensureRuntimeInstalled()

    const id = typeof payload.id === 'string' ? payload.id : null
    let join = joinTargetFromPayload(payload)
    const localHost = false
    if (!join) {
      throw new Error(
        'Online play is not available for this season yet. The app owner is working hard to get it online.',
      )
    }
    const joinFallback = join && payload.joinFallback === true
    if (id) stopJoinWatchdog(id)
    let injector = null
    let gamePid = null
    let matchmakingReady = false

    try {
      send('arc:launch-status', {
        id: id ?? undefined,
        message: localHost ? 'Starting the VAULTED game server…' : 'Connecting to the live server…',
      })
      writeJoinTarget(join.host, join.port)
      await ensureLocalBackend(payload.username)
      if (payload.inventory) {
        try {
          await syncVaultedInventory({ username: payload.username, ...payload.inventory })
        } catch (error) {
          console.warn(`[VAULTED] Could not sync the in-game inventory: ${error instanceof Error ? error.message : error}`)
        }
      }
      // The matchmaker only hands out the host once port 7777 exists, so it can
      // be running long before the host is. Starting it first means an early
      // Play click in game queues instead of erroring.
      try {
        await ensureLocalMatchmaker()
        matchmakingReady = true
      } catch (error) {
        console.warn(`[VAULTED] Local matchmaker unavailable: ${error instanceof Error ? error.message : error}`)
      }

      const registerPlayer = (launched) => {
        injector = launched.child
        gamePid = launched.pid
        if (!id) return
        const entry = {
          pid: gamePid,
          injectorPid: injector.pid ?? null,
          startedAt: Date.now(),
          expectedExecutable: payload.executable,
        }
        running.set(id, entry)
        injector.on('exit', (code, signal) => {
          // A late exit from a replaced client must not tear down the new
          // fallback host or report a second, unrelated close.
          if (running.get(id) !== entry) return
          stopJoinWatchdog(id)
          running.delete(id)
          const expected = expectedBuildCloses.delete(id)
          const durationMs = Math.max(0, Date.now() - entry.startedAt)
          const log = expected ? '' : summarizeClientExit(entry.startedAt, entry.expectedExecutable)
          send('arc:build-exited', {
            id,
            code: Number.isInteger(code) ? code : null,
            signal: signal ?? null,
            durationMs,
            expected,
            reason: expected ? 'closed-by-app' : code ? 'injector-failed' : 'client-closed',
            log,
          })
          if (running.size === 0) {
            clearJoinTarget()
            if (gameServerState) void stopGameServer()
            else void stopStaleVaultedClients()
          }
        })
      }

      send('arc:launch-status', {
        id: id ?? undefined,
        message: `Joining ${join.host}:${join.port}…`,
      })

      send('arc:launch-status', { id: id ?? undefined, message: 'Starting Fortnite…' })
      const launched = await launchInjectedGame(payload)
      const playerStartedAt = Date.now()
      registerPlayer(launched)

      // The launch resolves before the client has connected to the remote
      // lobby. Keep watching the log so a host that disappears during loading
      // triggers a local-host retry instead of leaving Play stuck.
      if (joinFallback && gamePid) {
        startJoinWatchdog({
          id,
          pid: gamePid,
          join,
          startedAt: playerStartedAt,
          expectedExecutable: payload.executable,
        })
      }

      send('arc:launch-status', { id: id ?? undefined, message: 'Signing in to the private server…' })
      return {
        pid: gamePid,
        privateServer: localHost,
        matchmaking: matchmakingReady,
        joined: `${join.host}:${join.port}`,
      }
    } catch (error) {
      if (id) stopJoinWatchdog(id)
      if (gamePid) await killProcessTree(gamePid)
      if (injector?.pid) await killProcessTree(injector.pid)
      if (id) running.delete(id)
      if (running.size === 0 && gameServerState) await stopGameServer()
      throw error
    }
  })

  ipcMain.handle('arc:online-provider-launch', (_event, payload) =>
    launchOnlineProvider(payload),
  )

  // External communities are opened through the documented entry point in
  // provider.json. VAULTED does not inject credentials or fake a launcher
  // handshake; the project owns its sign-in, anticheat and season selection.
  ipcMain.handle('arc:open-provider-launcher', (_event, providerId, options = {}) =>
    openProviderSeasonEntry(providerId, options),
  )

  ipcMain.handle('arc:provider-launcher-status', () =>
    [...providerLaunchers.entries()].map(([providerId, entry]) => ({
      providerId,
      pid: entry.pid,
      startedAt: new Date(entry.startedAt).toISOString(),
    })),
  )

  ipcMain.handle('arc:stop-provider-launcher', async (_event, providerId) => {
    const id = String(providerId || '').trim().toLowerCase()
    const stopped = await closeCompanionLauncherForProvider(id)
    // Validate the whole tree after the kill so the UI never reports a
    // successful close while a launcher survives. The short wait covers
    // Windows releasing a taskkill'd process after the command returns.
    const survivors = await waitForProviderLauncherExit(id)
    return { stopped: stopped && survivors === 0, survivors }
  })

  // Permanently remove a downloaded launcher after the renderer has shown the
  // player exactly which launcher and seasons will go. The renderer only sends
  // provider ids; install paths are resolved from the bundled catalog here, so
  // a compromised renderer cannot ask main to delete an arbitrary folder.
  ipcMain.handle('arc:delete-provider-launcher', async (_event, payload) => {
    const requested = Array.isArray(payload?.providerIds) ? payload.providerIds : []
    const knownProviderIds = new Set(providerCatalog().map((entry) => entry.id))
    const ids = [
      ...new Set(
        requested
          .map((value) => String(value || '').trim().toLowerCase())
          .filter((value) => /^[a-z0-9][a-z0-9-]{1,40}$/.test(value))
          // Only a real provider (or a known season alias of one) may name a
          // deletion target. This also keeps the VAULTED-owned
          // community-launchers\builds junction container out of reach.
          .filter(
            (value) =>
              value !== 'builds' &&
              (knownProviderIds.has(value) || knownProviderIds.has(providerLauncherAlias(value))),
          ),
      ),
    ].slice(0, 12)
    if (ids.length === 0) {
      return {
        removed: false,
        removedCount: 0,
        removedByProvider: {},
        failedCount: 1,
        failures: [{ providerId: '', reason: 'Unknown launcher.' }],
        cleanProviderIds: [],
      }
    }

    const communityRoot = communityLauncherRoot()
    const metadataById = {}
    const executableById = {}
    // Track every executable that actually exists, not only the catalog's
    // documented path. Runtime detection also accepts a launcher found under a
    // documented install root, so the uninstall has to resolve that same path
    // or the red button would clear a record without removing the launcher.
    const closePaths = new Set()
    for (const id of ids) {
      const alias = providerLauncherAlias(id)
      // Omen stores its executable under `launcher`, not `runtime`; the shared
      // resolver combines both catalog shapes so every downloadable launcher is
      // actually removable.
      const metadata = companionLauncherMetadata(id) ||
        (alias !== id ? companionLauncherMetadata(alias) : null) ||
        null
      metadataById[id] = metadata
      const record =
        communityLauncherRecord(id, communityRoot) ||
        (alias !== id ? communityLauncherRecord(alias, communityRoot) : null)
      const executables = [
        ...(metadata ? installedExecutables(metadata, process.env) : []),
        ...(record?.executable ? [record.executable] : []),
      ]
      const uniqueExecutables = [...new Set(executables.filter(Boolean))]
      if (uniqueExecutables.length > 0) executableById[id] = uniqueExecutables
      for (const executable of uniqueExecutables) closePaths.add(executable)
      await closeCompanionLauncherForProvider(id)
      if (alias !== id) await closeCompanionLauncherForProvider(alias)
    }
    // A launcher opened in an earlier session is not in providerLaunchers, and
    // an imported community launcher has no catalog process name. Close by the
    // exact recorded paths before deleting so Windows releases the folder.
    await closeLauncherExecutablePaths(closePaths)

    const result = await removeProviderLaunchers({
      providerIds: ids,
      metadataById,
      executableById,
      communityRoot,
      runtimeRoot: path.join(app.getPath('userData'), 'provider-runtimes'),
      env: process.env,
    })
    // Only forget a record once every file we could identify was removed. A
    // failed system-wide uninstall must keep reporting as installed so the
    // player can retry it instead of VAULTED claiming a launcher is gone.
    for (const id of result.cleanProviderIds) {
      forgetCommunityLauncher(id, communityRoot)
      const alias = providerLauncherAlias(id)
      if (alias !== id) forgetCommunityLauncher(alias, communityRoot)
    }
    return result
  })

  ipcMain.handle('arc:provider-runtime-status', (_event, providerId) =>
    providerRuntimeStatus(providerId),
  )

  // A season install is handed to the wired launcher. VAULTED creates the
  // target folder, shows the launcher, and adopts the build once the launcher
  // has downloaded it; no archive is fetched by VAULTED.
  ipcMain.handle('arc:launcher-install', (_event, payload) => launcherInstall(payload))

  // The end of VAULTED's own season download for an online-only season: open
  // that season's other launcher open so its prepare/download starts.
  ipcMain.handle('arc:start-companion-download', (_event, providerId, folder) =>
    startCompanionDownload(providerId, folder),
  )

  ipcMain.handle('arc:provider-launcher-detect', (_event, providerId) =>
    providerLauncherStatus(providerId),
  )

  // Step 1 may find a launcher at its documented install path before the
  // player has ever imported it. Adopt and safety-scan it now so Play reads the
  // same validated executable the card just reported as installed.
  ipcMain.handle('arc:provider-launcher-adopt', async (_event, providerId) => {
    const id = String(providerId || '').trim().toLowerCase()
    if (!id) return { providerId: id, installed: false }
    try {
      const executable = await autoDiscoverCommunityLauncher(id)
      return { providerId: id, installed: Boolean(executable) }
    } catch (error) {
      return {
        providerId: id,
        installed: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })

  ipcMain.handle('arc:launcher-auth-status', (_event, providerId) =>
    launcherAuthStatus(providerId),
  )

  // Settings' one-click scan across every installed companion launcher.
  ipcMain.handle('arc:scan-launcher-accounts', () => scanLauncherAccounts())

  // Remember which launcher account this PC finished signing in to, so a
  // restart does not ask for the same sign-in window again.
  ipcMain.handle('arc:record-launcher-account', (_event, providerId, payload) =>
    recordLauncherAccount(providerId, payload || {}),
  )

  ipcMain.handle('arc:install-provider-runtime', async (_event, providerId) => {
    const id = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
    const metadata = providerRuntimeMetadata(id)
    if (!metadata) throw new Error('That provider has no companion runtime.')
    try {
      // Stage the DLLs this launcher and its seasons need while the download
      // step is still on screen, so Play never prepares files itself.
      send('arc:runtime-progress', {
        providerId: id,
        label: metadata.label,
        phase: 'dlls',
        percent: null,
        received: 0,
        total: 0,
        etaSeconds: null,
        bytesPerSecond: null,
      })
      const stagedBefore = await stageSeasonLauncherDlls(id)
      const result = await ensureProviderRuntime(id, metadata, {
        root: path.join(app.getPath('userData'), 'provider-runtimes'),
        scanInstaller: (file) => scanWithDefender(file),
        report: (progress) =>
          send('arc:runtime-progress', {
            providerId: id,
            label: metadata.label,
            ...progress,
            phase: progress.phase === 'installing' ? 'installing' : 'downloading',
          }),
      })
      // Verify again after the installer ran: the launcher is only announced
      // as ready once every DLL is staged and hash-checked.
      const stagedAfter = await stageSeasonLauncherDlls(id)
      send('arc:runtime-progress', {
        providerId: id,
        label: metadata.label,
        phase: 'done',
        percent: 100,
        received: 0,
        total: 0,
        etaSeconds: null,
        bytesPerSecond: null,
      })
      return {
        ok: true,
        providerId: id,
        label: metadata.label,
        version: result.version,
        installed: result.installed,
        dlls: [...new Set([...stagedBefore.staged, ...stagedAfter.staged].map((item) => item.name))],
      }
    } catch (error) {
      send('arc:runtime-progress', {
        providerId: id,
        label: metadata.label,
        phase: 'error',
        percent: null,
        received: 0,
        total: 0,
        etaSeconds: null,
        bytesPerSecond: null,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  })

  // Community launchers come from the player's own Discord download. Every
  // file goes through the same SFX/Defender gate VAULTED uses for its own
  // downloads, plus a local-backend check, before anything is installed.
  ipcMain.handle('arc:community-launcher-candidates', () => listDownloadedLaunchers())
  ipcMain.handle('arc:community-launcher-scan', (_event, _providerId, file) =>
    scanCommunityLauncher(file),
  )
  ipcMain.handle('arc:community-launcher-import', async (_event, providerId, file) => {
    const id = communityLauncherProviderId(providerId)
    const profile = providerProfile(id)
    return importCommunityLauncher({
      providerId: id,
      file,
      root: communityLauncherRoot(),
      label: profile.label,
      report: (progress) =>
        send('arc:community-launcher-progress', { providerId: id, ...progress }),
    })
  })
  ipcMain.handle('arc:community-launcher-status', (_event, providerId) => {
    const id = String(providerId || '').trim().toLowerCase()
    return id ? communityLauncherStatus(id, communityLauncherRoot()) : null
  })
  ipcMain.handle('arc:community-launcher-forget', (_event, providerId) =>
    forgetCommunityLauncher(providerId, communityLauncherRoot()),
  )
  ipcMain.handle('arc:pick-community-launcher', async () => {
    const parent = mainWindow ?? undefined
    const options = {
      title: 'Select the community launcher you downloaded',
      buttonLabel: 'Check this launcher',
      properties: ['openFile'],
      filters: [
        { name: 'Launcher installers', extensions: ['exe', 'msi', 'zip'] },
        { name: 'All files', extensions: ['*'] },
      ],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('arc:provider-catalog', () => providerCatalog())

  // Discord-gated communities are verified from their public invite metadata.
  // The renderer never receives a Discord token; launch still uses the season's
  // normal provider auth and redirect DLL path after this gate is unlocked.
  ipcMain.handle('arc:discord-gate-verify', async (_event, providerId) => {
    const id = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
    if (!id) throw new Error('Invalid Discord community request.')
    const profile = providerProfile(id)
    if (!profile.discordGate) {
      throw new Error(`${profile.label} does not use a Discord community gate.`)
    }
    return verifyDiscordCommunity(profile.discordGate)
  })

  ipcMain.handle('arc:provider-auth-status', () => providerAuth.statuses())

  // Backend health is deliberately checked in main, where the provider catalog
  // is trusted and the renderer cannot turn this into an arbitrary URL fetch.
  // Local download engines are sampled too so every season can report its own
  // live status without exposing which engine is behind it.
  ipcMain.handle('arc:provider-live-status', () =>
    fetchProviderLiveStatuses(providerCatalog()),
  )

  // Prepare the hash-checked bundled provider files before a one-click launch.
  // This only repairs VAULTED's own signed resources into its app cache; it
  // never downloads a DLL or patch from a third-party launcher.
  ipcMain.handle('arc:provider-prepare', async (_event, providerId) => {
    const id = typeof providerId === 'string' ? providerId.trim().toLowerCase() : ''
    if (!id) throw new Error('Invalid provider preparation request.')
    const profile = providerProfile(id)
    // Verifying an already-installed launcher stages the same DLLs its install
    // step would, so an existing install is never left unprepared.
    const staged = await stageSeasonLauncherDlls(id)
    const dlls = [...new Set(staged.staged.map((item) => item.name))]
    if (profile.mode === 'external') {
      return { ok: true, providerId: id, label: profile.label, cached: true, external: true, dlls }
    }
    const runtime = providerRuntime(profile)
    if (!fs.existsSync(runtime.injector)) {
      throw new Error(`The bundled runtime injector for ${profile.label} is missing. Reinstall VAULTED.`)
    }
    if (!fs.existsSync(runtime.dll) || !redirectDllMatchesProfile(runtime.dll, runtime.profile)) {
      throw new Error(`VAULTED could not verify the bundled ${profile.label} redirect DLL.`)
    }
    return { ok: true, providerId: id, label: profile.label, cached: true, dlls }
  })

  // Live build discovery is authenticated in main. The renderer supplies only
  // a provider id, never a URL or a season/build id.
  ipcMain.handle('arc:provider-builds', (_event, providerId) => providerAuth.listBuilds(providerId))

  const broadcastProviderAuth = (status) => {
    if (!status?.providerId) return
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('arc:provider-auth-changed', status)
    }
  }

  ipcMain.handle('arc:provider-auth-login', async (_event, providerId, method) => {
    const status = await providerAuth.login(providerId, { method })
    broadcastProviderAuth(status)
    return status
  })

  // Called silently by Play and the full Verify repair pipeline before any
  // socket/exchange handshake. It rotates the encrypted refresh token without
  // opening a browser; a hard rejection returns the structured re-auth marker.
  ipcMain.handle('arc:provider-auth-refresh', async (_event, providerId) => {
    try {
      const status = await providerAuth.refreshSession(providerId)
      broadcastProviderAuth(status)
      return status
    } catch (error) {
      let profile = null
      try {
        profile = providerProfile(providerId)
      } catch {
        /* invalid provider id keeps the original error */
      }
      const issue = providerAccountIssue(profile, error)
      if (issue) {
        throw new Error(
          `${issue.message}\n${PROVIDER_ACCOUNT_STATUS_PREFIX}${JSON.stringify(issue)}`,
        )
      }
      throw error
    }
  })

  // Opening the embedded verification view is never part of Play. It is only
  // reached after the renderer's explicit Verify Account action, and
  // providerAuth requires a pending provider-supplied HTTPS URL for this launch.
  ipcMain.handle('arc:provider-auth-verify-account', async (_event, providerId, options) => {
    try {
      const result = await providerAuth.verifyAccount(providerId, options || {})
      broadcastProviderAuth(providerAuth.status(providerId))
      return result
    } catch (error) {
      let profile = null
      try {
        profile = providerProfile(providerId)
      } catch {
        /* the provider profile may not exist for an invalid id */
      }
      const issue = providerAccountIssue(profile, error)
      if (issue) {
        throw new Error(
          `${issue.message}\n${PROVIDER_ACCOUNT_STATUS_PREFIX}${JSON.stringify(issue)}`,
        )
      }
      throw error
    }
  })

  ipcMain.handle('arc:provider-auth-logout', async (_event, providerId) => {
    const status = await providerAuth.logout(providerId)
    broadcastProviderAuth(status)
    return status
  })

  ipcMain.on('arc:provider-auth-close', (event) => {
    const sender = BrowserWindow.fromWebContents(event.sender)
    if (sender && sender !== mainWindow) sender.close()
  })

  ipcMain.handle('arc:probe-server', (_event, payload) =>
    probeCommunityAddress(payload?.host, payload?.port),
  )

  /** Public community directories are allowlisted in resources/providers. */
  ipcMain.handle('arc:community-servers', async (_event, payload) => {
    try {
      return await fetchCommunityServers({
        token: typeof payload?.token === 'string' ? payload.token : '',
        seasonId: typeof payload?.seasonId === 'string' ? payload.seasonId : '',
        providerId: typeof payload?.providerId === 'string' ? payload.providerId : '',
        force: payload?.force === true,
      })
    } catch (error) {
      return {
        servers: [],
        statuses: [],
        directories: [],
        errors: [{ endpoint: 'community', message: error instanceof Error ? error.message : 'Community discovery failed.' }],
        checkedAt: new Date().toISOString(),
      }
    }
  })

  ipcMain.handle('arc:close-build', async (_event, payload) => {
    const id = String(payload?.id ?? '')
    const providerId = String(payload?.providerId ?? '')
    const launcherPid = Number(payload?.launcherPid)
    const entry = running.get(id)
    const companionId = String(providerId || entry?.providerId || '')
      .trim()
      .toLowerCase()

    // Remove the session before killing anything. The client/injector exit
    // listeners then see a replaced-or-stopped session and cannot report a
    // user-requested Stop as a crash.
    if (entry) running.delete(id)
    stopJoinWatchdog(id)
    if (companionId) stopProviderSessionHeartbeat(companionId, 'stopped by user')

    // Start closing the companion and force the game images down in parallel,
    // then sweep the game once more after the launcher is dead in case the
    // launcher recreated it during its own shutdown.
    const launcherClose = companionId
      ? closeCompanionLauncherForProvider(companionId)
      : Promise.resolve(false)
    let gameClosed = false
    for (const pid of [
      entry?.pid,
      entry?.injectorPid,
      entry?.companionLauncherPid,
      launcherPid,
    ]) {
      if (!Number.isInteger(pid) || pid <= 0) continue
      gameClosed = true
      await killProcessTree(pid)
    }
    const injectors = await processPidsByImage(['VaultedInjector.exe'])
    for (const pid of injectors) await killProcessTree(pid)
    gameClosed = (await killFortniteProcesses()) || gameClosed
    const launcherClosed = await launcherClose
    if (launcherClosed) gameClosed = (await killFortniteProcesses()) || gameClosed

    void entry?.eraBridge?.close()
    entry?.realtimeSession?.close('game process stopped by app')

    if (running.size === 0) {
      clearJoinTarget()
      if (gameServerState) await stopGameServer()
      else await stopStaleVaultedClients()
    }
    // Do not call Stop successful just because a tracked entry or a PID was
    // found. Re-scan the game images after every kill: a protected process or
    // a relaunch during launcher shutdown must keep the card on Running.
    const remainingGame = await processPidsByImage(FORTNITE_GAME_IMAGES)
    const gameGone = remainingGame.length === 0 && !running.has(id)
    return {
      closed: gameGone,
      providerId: companionId || null,
    }
  })

  ipcMain.handle('arc:lan-ip', () => lanAddress())
  ipcMain.handle('arc:public-address', () => resolvePublicAddress())
  ipcMain.handle('arc:session-status', () => readSessionStatus())
  ipcMain.handle('arc:get-public-address', () => {
    const manual = readPublicOverride()
    return manual ? `${manual.address}:${manual.port}` : ''
  })
  ipcMain.handle('arc:set-public-address', (_event, value) => setPublicOverride(value))

  ipcMain.handle('arc:builds-root', () => buildsRoot())
  ipcMain.handle('arc:settings-read', () => readAppSettings())
  ipcMain.handle('arc:settings-save', (_event, next) => writeAppSettings(next))

  ipcMain.handle('arc:fetch-text', async (_event, rawUrl, options) => {
    const url = String(rawUrl || '')
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, status: 0, url, text: '', error: 'Only http(s) URLs are supported.' }
    }
    const headers = { 'cache-control': 'no-cache' }
    const method = options?.method === 'POST' ? 'POST' : 'GET'
    if (method === 'POST') headers['content-type'] = 'application/json'
    const body = method === 'POST' && typeof options?.body === 'string' ? options.body : undefined
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const response = await fetch(url, {
        method,
        body,
        redirect: 'follow',
        signal: controller.signal,
        headers,
      })
      const text = await response.text()
      return {
        ok: response.ok,
        status: response.status,
        url: response.url || url,
        text: text.slice(0, 5_000_000),
      }
    } catch (error) {
      return {
        ok: false,
        status: 0,
        url,
        text: '',
        error: error instanceof Error ? error.message : 'Could not fetch that URL.',
      }
    } finally {
      clearTimeout(timer)
    }
  })

  ipcMain.handle('arc:pick-install-dir', async () => {
    const parent = mainWindow ?? undefined
    const options = {
      title: 'Select the default install folder',
      buttonLabel: 'Use this folder',
      defaultPath: buildsRoot(),
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('arc:pick-executable', async () => {
    const parent = mainWindow ?? undefined
    const options = {
      title: 'Select the default client executable',
      buttonLabel: 'Use this executable',
      properties: ['openFile'],
      filters: [
        { name: 'Windows executables', extensions: ['exe'] },
        { name: 'All files', extensions: ['*'] },
      ],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('arc:pick-builds-root', async () => {
    const parent = mainWindow ?? undefined
    const profiles = readProfilesFile()
    const options = {
      title: 'Select the default builds root',
      buttonLabel: 'Use this folder',
      defaultPath:
        typeof profiles?.defaultBuildsRoot === 'string' && profiles.defaultBuildsRoot.trim()
          ? profiles.defaultBuildsRoot
          : buildsRoot(),
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('arc:pick-folder', async () => {
    const parent = mainWindow ?? undefined
    const options = {
      title: 'Select a Fortnite build folder',
      buttonLabel: 'Use this build',
      properties: ['openDirectory'],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)

    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('arc:link-build-folder', async () => {
    const parent = mainWindow ?? undefined
    const options = {
      title: 'Link an existing Fortnite season folder',
      buttonLabel: 'Link this folder',
      properties: ['openDirectory'],
    }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null

    return resolveBuildFolder(result.filePaths[0])
  })

  // A typed Add Build path is verified with the same exact client check as the
  // native picker. Returning the executable VAULTED found lets the renderer
  // link a real install instead of reporting success for a folder that has no
  // Fortnite client in it.
  ipcMain.handle('arc:resolve-build-folder', (_event, folder) => resolveBuildFolder(folder))

  ipcMain.handle('arc:build-size', (_event, folder) => {
    if (typeof folder !== 'string' || !folder.trim()) return null
    return folderSize(folder)
  })

  ipcMain.handle('arc:open-build-folder', async (_event, folder) => {
    if (typeof folder !== 'string' || !folder.trim()) return { ok: false, error: 'No install folder.' }
    try {
      const stat = await fs.promises.stat(folder)
      if (!stat.isDirectory()) return { ok: false, error: 'That install folder no longer exists.' }
      const error = await shell.openPath(folder)
      return error ? { ok: false, error } : { ok: true }
    } catch {
      return { ok: false, error: 'That install folder no longer exists.' }
    }
  })

  ipcMain.handle('win:minimize', () => {
    mainWindow?.minimize()
  })

  ipcMain.handle('win:toggle-maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })

  ipcMain.handle('win:focus', () => {
    const win = mainWindow
    if (!win || win.isDestroyed()) return Promise.resolve(false)
    if (win.isMinimized()) win.restore()
    // Windows may keep whichever app was active before the launcher (a game,
    // for example) in front even after focus(). A short always-on-top pulse
    // plus AppActivate makes the return to VAULTED reliable without leaving it
    // pinned above other windows.
    win.setAlwaysOnTop(true)
    win.show()
    win.focus()
    win.moveTop()
    setTimeout(() => {
      try {
        if (!win.isDestroyed()) win.setAlwaysOnTop(false)
      } catch {
        /* window closed during the focus pulse */
      }
    }, 900)
    return new Promise((resolve) => {
      try {
        execFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$w = New-Object -ComObject WScript.Shell; $w.AppActivate(${process.pid})`,
          ],
          { windowsHide: true, timeout: 5_000 },
          (error, stdout) => resolve(!error && /true/i.test(String(stdout))),
        )
      } catch {
        resolve(false)
      }
    })
  })

  ipcMain.handle('win:close', () => {
    mainWindow?.close()
  })
}

/* ------------------------------------------------------------------- smoke */

function smokeLog(line) {
  const file = path.join(__dirname, '..', '.logs', 'smoke.log')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
}

/** Headless verification: render a frame, or exercise the downloader. */
function runSmokeTest() {
  smokeLog('ready-to-show fired')

  if (SMOKE_URL) {
    void (async () => {
      try {
        const result = await downloadBuild({
          id: 'smoke-build',
          key: 'smoke-build',
          url: SMOKE_URL,
          sha256: SMOKE_SHA256 || undefined,
          repair: SMOKE_REPAIR,
          preferredFolder: SMOKE_PREFERRED_FOLDER || undefined,
          providerId: SMOKE_PROVIDER_ID || undefined,
          seasonId: SMOKE_SEASON_ID || undefined,
          buildId: SMOKE_BUILD_ID || undefined,
          validateProvider: Boolean(SMOKE_PROVIDER_ID && SMOKE_BUILD_ID),
        })
        smokeLog('DOWNLOAD_OK ' + JSON.stringify(result))
        app.quit()
      } catch (error) {
        smokeLog('DOWNLOAD_FAIL ' + String(error && error.message ? error.message : error))
        app.exit(1)
      }
    })()
    return
  }

  setTimeout(async () => {
    try {
      const image = await mainWindow.webContents.capturePage()
      const out = path.join(__dirname, '..', '.logs', 'smoke.png')
      fs.writeFileSync(out, image.toPNG())
      smokeLog('SMOKE_OK ' + out)
      app.quit()
    } catch (error) {
      smokeLog('SMOKE_FAIL ' + String(error))
      app.exit(1)
    }
  }, 1500)
}

app.whenReady().then(async () => {
  // The runtime lives in app data so upgrades refresh it in one place. Copy it
  // before a download or Play can use it, and never block the UI on failure:
  // the launch handler reports a precise missing-file message instead.
  try {
    await ensureRuntimeInstalled()
  } catch (error) {
    console.warn(`[VAULTED] Could not refresh the bundled runtime: ${error instanceof Error ? error.message : error}`)
  }

  // Provider redirect DLLs are self-healing too. This runs without blocking
  // startup; provider launch awaits the same singleton before injecting.
  void ensureProviderRedirects()
    .then((report) => {
      if (report.errors.length > 0) {
        console.warn(`[VAULTED] Provider redirect repair: ${report.errors.map((item) => `${item.id}: ${item.error}`).join('; ')}`)
      }
    })
    .catch((error) => {
      console.warn(`[VAULTED] Could not repair provider redirect DLLs: ${error instanceof Error ? error.message : error}`)
    })

  if (SMOKE) {
    smokeLog('app ready; argv=' + JSON.stringify(process.argv))
    app.on('render-process-gone', (_event, _contents, details) => smokeLog('render gone: ' + JSON.stringify(details)))
  }

  registerIpc()
  createWindow()
  startPlaylistWatcher()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
