'use strict'

/**
 * A space-free, VAULTED-owned path for a community launcher's library.
 *
 * Several launchers build unquoted command lines for their anticheat, so the
 * real folder under "VAULTED Launcher" can break them even though the build is
 * complete. A directory junction keeps one copy on disk and gives the launcher
 * a clean path such as %LOCALAPPDATA%\VAULTED\community-launchers\builds\ch1-s3.
 *
 * The helper is idempotent: a launcher library may hand VAULTED the junction
 * path back on the next Play. Re-pointing that junction at itself would create
 * a symbolic-link loop, hiding the real build from the launcher. When an older
 * build already left such a loop, the real season folder is recovered from
 * VAULTED's own builds root instead of failing the launch.
 */

const fs = require('node:fs')
const path = require('node:path')

const CLIENT_RELATIVE = path.join(
  'FortniteGame',
  'Binaries',
  'Win64',
  'FortniteClient-Win64-Shipping.exe',
)

function normalize(value) {
  return path.resolve(String(value || '')).replace(/[\\/]+$/, '').toLowerCase()
}

function clientIn(folder) {
  try {
    return fs.statSync(path.join(folder, CLIENT_RELATIVE)).isFile()
  } catch {
    return false
  }
}

function communityRoots(env) {
  const roots = new Set()
  if (env.APPDATA) roots.add(path.join(env.APPDATA, 'VAULTED Launcher', 'builds'))
  return roots
}

/** The real season folder behind a broken/self-referential junction. */
function recoverBuildFolder(folder, options = {}) {
  const env = options.env && typeof options.env === 'object' ? options.env : process.env
  const name = path.basename(path.resolve(folder))
  const roots = communityRoots(env)
  for (const root of options.buildRoots || []) {
    if (typeof root === 'string' && root.trim()) roots.add(root.trim())
  }
  for (const candidate of options.profileFolders || []) {
    if (typeof candidate === 'string' && candidate.trim()) {
      roots.add(path.dirname(path.resolve(candidate)))
    }
  }
  for (const root of roots) {
    const candidate = path.join(root, name)
    if (normalize(candidate) === normalize(folder)) continue
    if (clientIn(candidate)) return candidate
  }
  return ''
}

/**
 * Return the launcher-facing build path for `folder`.
 *
 * - a real folder gets a junction under the VAULTED community root;
 * - an existing valid junction is returned unchanged;
 * - a junction handed back as `folder` is never re-pointed at itself;
 * - a self-referential junction is replaced with the real build folder.
 */
function communityBuildJunction(folder, options = {}) {
  let target = path.resolve(folder)
  const env = options.env && typeof options.env === 'object' ? options.env : process.env
  const base = env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, 'VAULTED', 'community-launchers', 'builds')
    : ''
  if (!base) return target
  const link = path.join(base, path.basename(target))

  if (normalize(link) === normalize(target)) {
    let existing = null
    try {
      existing = fs.lstatSync(link)
    } catch {
      existing = null
    }
    if (!existing?.isSymbolicLink()) return link
    let current = ''
    try {
      current = fs.readlinkSync(link)
    } catch {
      current = ''
    }
    // A valid junction already owned by VAULTED. Return it as-is; recreating
    // it here is what previously produced a self-referential link.
    if (current && normalize(current) !== normalize(target)) return link
    const recovered = recoverBuildFolder(target, options)
    if (!recovered) return target
    target = recovered
  }

  try {
    fs.mkdirSync(base, { recursive: true })
    let existing = null
    try {
      existing = fs.lstatSync(link)
    } catch {
      existing = null
    }
    if (existing) {
      if (existing.isSymbolicLink()) {
        const current = fs.readlinkSync(link)
        if (normalize(current) === normalize(target)) return link
        fs.unlinkSync(link)
      } else {
        return target
      }
    }
    fs.symlinkSync(target, link, 'junction')
    return link
  } catch (error) {
    console.warn(
      `[VAULTED] could not create the launcher build junction: ${
        error instanceof Error ? error.message : error
      }`,
    )
    return target
  }
}

module.exports = {
  communityBuildJunction,
  recoverBuildFolder,
}
