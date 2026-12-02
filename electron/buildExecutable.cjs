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

module.exports = {
  CLIENT_EXE,
  isClientExecutableName,
  findClientExecutable,
  findPrimaryExecutable,
  findExecutable,
}
