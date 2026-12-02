'use strict'

/**
 * Finding the executable that actually launches a Fortnite build.
 *
 * A folder can keep its FortniteGame data after the client executable is
 * removed. That folder is not playable, so the plain build scan must not treat
 * it as installed. FortniteLauncher.exe is deliberately not accepted here:
 * it is a bootstrapper/process image, not the Shipping client Play launches.
 * Launcher libraries that store a build elsewhere are read by their own
 * scanners, not by the plain folder scan.
 */

const fs = require('fs')
const path = require('path')

const CLIENT_EXE = 'fortniteclient-win64-shipping.exe'

/** Newer builds also ship bootstrapper copies next to the real client. */
function isClientExecutableName(name) {
  const lower = String(name).toLowerCase()
  return lower === CLIENT_EXE || lower.startsWith(`${CLIENT_EXE}_`)
}

function findClientExecutable(root, accept) {
  const visited = new Set()

  const walk = (dir, depth) => {
    if (depth > 16) return null

    let real
    try {
      real = fs.realpathSync(dir).toLowerCase()
    } catch {
      return null
    }
    if (visited.has(real)) return null
    visited.add(real)

    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return null
    }

    for (const entry of entries) {
      if (entry.isDirectory() || !accept(entry.name)) continue
      const full = path.join(dir, entry.name)
      try {
        if (fs.statSync(full).size > 0) return full
      } catch {
        /* unreadable entry, keep looking */
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const found = walk(path.join(dir, entry.name), depth + 1)
      if (found) return found
    }

    return null
  }

  return walk(root, 0)
}

function findPrimaryExecutable(root) {
  return findClientExecutable(root, (name) => name.toLowerCase() === CLIENT_EXE)
}

function findExecutable(root) {
  // Prefer the real client. Only fall back to an EAC/EOS/BattlEye bootstrapper
  // when an archive genuinely has no plain Shipping.exe.
  return (
    findPrimaryExecutable(root) ??
    findClientExecutable(root, (name) => name.toLowerCase().startsWith(`${CLIENT_EXE}_`))
  )
}

/** strips the standard "...\\FortniteGame\\Binaries\\Win64\\exe" tail to get the build root */
function folderForExecutable(executable) {
  const match = String(executable).match(
    /^(.*?)[\\/]FortniteGame[\\/]Binaries[\\/]Win64[\\/][^\\/]+$/i,
  )
  return match ? match[1] : path.dirname(executable)
}

/**
 * Verify a folder for Add Build / Settings. Success returns the canonical build
 * root and the exact client executable; failure is a real reason, never a
 * guessed path. Both the native picker and typed paths use this one check.
 */
function resolveBuildFolder(folder) {
  if (typeof folder !== 'string' || !folder.trim() || folder.length > 4096) {
    return { ok: false, error: 'No build folder was supplied.' }
  }
  const cleaned = path.resolve(folder.trim().replace(/^["']|["']$/g, ''))
  let stat
  try {
    stat = fs.statSync(cleaned)
  } catch {
    return { ok: false, error: 'That build folder does not exist on this PC.' }
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: 'That path is not a build folder.' }
  }
  const executable = findExecutable(cleaned)
  if (!executable) {
    return {
      ok: false,
      error:
        'FortniteClient-Win64-Shipping.exe was not found in that folder. Pick the build root or its FortniteGame\\Binaries\\Win64 folder.',
    }
  }
  return { ok: true, folder: folderForExecutable(executable), executable }
}

module.exports = {
  CLIENT_EXE,
  isClientExecutableName,
  findClientExecutable,
  findPrimaryExecutable,
  findExecutable,
  folderForExecutable,
  resolveBuildFolder,
}
