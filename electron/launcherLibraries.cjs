'use strict'

/**
 * Detect seasons the player downloaded inside a companion launcher.
 *
 * VAULTED knows the folder it downloaded, but players also install builds
 * directly in Omen, Era, Hydro, Eon, Hestia and Retrac. Each of those projects
 * persists its library in a different place:
 *
 *   Omen    %APPDATA%\launcher.omenmp.mp\.library          JSON
 *   Era     %APPDATA%\Era Launcher\library.json            JSON
 *   Hydro   %LOCALAPPDATA%\Hydro\LauncherV4\seasons.json   JSON
 *   Eon     %LOCALAPPDATA%\EonLauncherV2\Settings.ini      INI
 *   Hestia  %LOCALAPPDATA%\xyz.hestia.launcher\...         Local Storage
 *   Retrac  %LOCALAPPDATA%\launcher.retrac.site\...        Local Storage
 *
 * Only a folder that really contains the Fortnite client is returned, so a
 * stale or half-written library entry can never make a season look playable.
 */

const fs = require('node:fs')
const path = require('node:path')

const CLIENT_RELATIVE = path.join(
  'FortniteGame',
  'Binaries',
  'Win64',
  'FortniteClient-Win64-Shipping.exe',
)
const MAX_STORE_FILES = 8
const MAX_STORE_BYTES = 4 * 1024 * 1024

function envPath(env, key) {
  const value = env && typeof env[key] === 'string' ? env[key].trim() : ''
  return value
}

function readText(file) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_STORE_BYTES) return ''
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function readJson(file) {
  try {
    const parsed = JSON.parse(readText(file))
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function gameRoot(value) {
  let folder = String(value || '').trim()
  if (!folder) return ''
  // A library occasionally saves the client executable instead of its root.
  const nested = folder.match(
    /^(.*?)[\\/]FortniteGame[\\/]Binaries[\\/]Win64[\\/][^\\/]+$/i,
  )
  if (nested) folder = nested[1]
  return path.resolve(folder)
}

function clientIn(folder) {
  const root = gameRoot(folder)
  if (!root) return ''
  const direct = path.join(root, CLIENT_RELATIVE)
  try {
    if (fs.statSync(direct).isFile()) return direct
  } catch {
    /* fall through to one nested game root */
  }
  // Some launchers put the game inside a version-named child folder.
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (/^(?:FortniteGame|Engine|Content|Binaries)$/i.test(entry.name)) continue
      const candidate = path.join(root, entry.name, CLIENT_RELATIVE)
      if (fs.statSync(candidate).isFile()) return candidate
    }
  } catch {
    /* not a readable build folder */
  }
  return ''
}

function versionFrom(value) {
  const match = String(value || '').match(/(?<!\d)(\d{1,2}\.\d{1,2})(?:\.\d{1,2})?(?!\d)/)
  return match ? match[1] : ''
}

function addBuild(found, seen, providerId, folder, version = '') {
  const root = gameRoot(folder)
  if (!root) return
  const executable = clientIn(root)
  if (!executable) return
  const key = root.toLowerCase()
  if (seen.has(key)) return
  seen.add(key)
  found.push({
    providerId,
    folder: root,
    executable,
    version: String(version || versionFrom(root)),
    source: 'library',
  })
}

function addJsonPath(found, seen, providerId, folder, version = '') {
  if (typeof folder !== 'string' || !folder.trim()) return
  addBuild(found, seen, providerId, folder, version)
}

/* ---------------------------------------------------------------- Omen --- */

function omenBuilds(found, seen, env) {
  const file = path.join(envPath(env, 'APPDATA'), 'launcher.omenmp.mp', '.library')
  const parsed = readJson(file)
  const entries = Array.isArray(parsed?.libraryDiskEntries)
    ? parsed.libraryDiskEntries
    : []
  for (const entry of entries) {
    addJsonPath(found, seen, 'omen-official', entry?.path, entry?.version)
  }
}

/* ----------------------------------------------------------------- Era --- */

function eraBuilds(found, seen, env) {
  const file = path.join(envPath(env, 'APPDATA'), 'Era Launcher', 'library.json')
  const parsed = readJson(file)
  const entries = Array.isArray(parsed?.builds) ? parsed.builds : []
  for (const entry of entries) {
    addJsonPath(found, seen, 'era-official', entry?.directory, entry?.version)
  }
}

/* --------------------------------------------------------------- Hydro --- */

function hydroBuilds(found, seen, env) {
  const file = path.join(envPath(env, 'LOCALAPPDATA'), 'Hydro', 'LauncherV4', 'seasons.json')
  const parsed = readJson(file)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
  for (const entry of Object.values(parsed)) {
    addJsonPath(
      found,
      seen,
      'hydro',
      entry?.path || entry?.exe_path,
      entry?.version,
    )
  }
}

/* ----------------------------------------------------------------- Eon --- */

/** Eon escapes both backslashes and newlines in Settings.ini. */
function unescapeIni(value) {
  return String(value || '').replace(/\\(\\|n)/g, (_match, escaped) =>
    escaped === 'n' ? '\n' : '\\',
  )
}

function eonBuilds(found, seen, env) {
  const file = path.join(envPath(env, 'LOCALAPPDATA'), 'EonLauncherV2', 'Settings.ini')
  const text = readText(file)
  if (!text) return
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/)
    if (header) {
      section = header[1].trim().toLowerCase()
      continue
    }
    const value = line.match(/^\s*([^=]+?)\s*=\s*(.*)$/)
    if (!value || section !== 'game' || value[1].trim().toLowerCase() !== 'fortnitepath') {
      continue
    }
    addJsonPath(found, seen, 'eon', unescapeIni(value[2].trim()))
  }
}

/* ---------------------------------------------- Electron local storage --- */

function levelDbTexts(directory) {
  let files = []
  try {
    files = fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:log|ldb)$/i.test(entry.name))
      .map((entry) => {
        const file = path.join(directory, entry.name)
        try {
          return { file, modified: fs.statSync(file).mtimeMs }
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
  files.sort((left, right) => right.modified - left.modified)
  return files.slice(0, MAX_STORE_FILES).map((entry) => {
    try {
      const stat = fs.statSync(entry.file)
      if (stat.size > MAX_STORE_BYTES) return ''
      return fs.readFileSync(entry.file).toString('latin1')
    } catch {
      return ''
    }
  })
}

/** Decode every JSON string value saved under one Local Storage key. */
function jsonStringValues(text, field) {
  const values = []
  if (!text) return values
  const expression = new RegExp(
    `"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`,
    'g',
  )
  let match = expression.exec(text)
  while (match) {
    try {
      values.push(JSON.parse(`"${match[1]}"`))
    } catch {
      /* a torn LevelDB record is ignored */
    }
    match = expression.exec(text)
  }
  return values
}

function localStoreBuilds(found, seen, env, options) {
  const directory = path.join(
    envPath(env, options.base),
    ...options.relative,
  )
  for (const text of levelDbTexts(directory)) {
    for (const folder of jsonStringValues(text, options.field)) {
      addJsonPath(found, seen, options.providerId, folder)
    }
  }
}

function hestiaBuilds(found, seen, env) {
  localStoreBuilds(found, seen, env, {
    base: 'LOCALAPPDATA',
    relative: [
      'xyz.hestia.launcher',
      'EBWebView',
      'Default',
      'Local Storage',
      'leveldb',
    ],
    field: 'path',
    providerId: 'hestia-official',
  })
}

function retracBuilds(found, seen, env) {
  localStoreBuilds(found, seen, env, {
    base: 'LOCALAPPDATA',
    relative: [
      'launcher.retrac.site',
      'EBWebView',
      'Default',
      'Local Storage',
      'leveldb',
    ],
    field: 'rootLocation',
    providerId: 'retrac-official',
  })
}

/**
 * Every verified build a companion launcher has saved on this PC.
 * The caller matches folders to VAULTED's season cards; this module never
 * downloads, launches or edits a launcher's library.
 */
function scanLauncherBuilds(options = {}) {
  const env = options.env && typeof options.env === 'object' ? options.env : process.env
  const found = []
  const seen = new Set()
  for (const reader of [
    omenBuilds,
    eraBuilds,
    hydroBuilds,
    eonBuilds,
    hestiaBuilds,
    retracBuilds,
  ]) {
    try {
      reader(found, seen, env)
    } catch {
      /* one launcher's damaged store must not hide the others */
    }
  }
  return found
}

module.exports = {
  scanLauncherBuilds,
}
