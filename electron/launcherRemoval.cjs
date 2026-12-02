'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

/**
 * Remove a provider launcher and VAULTED's cached installer for it.
 *
 * The renderer never hands this module a folder to delete. It receives only
 * provider ids and the documented executable paths from the bundled catalog.
 * Every removal target is then reduced to a top-level install folder inside a
 * known per-user container (LocalAppData, Programs, Program Files) or to
 * VAULTED's own community-launcher staging folder. A launcher executable that
 * sits directly in a shared container is removed by exact file only: the
 * shared container itself is never a deletion target.
 */

const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{1,40}$/
const SENSITIVE_FOLDER =
  /^(?:windows|system32|syswow64|program files|program files \(x86\)|programdata|users|appdata|local|locallow|roaming|programs|temp|tmp|desktop|documents|downloads|vaulted)$/i

function normalizeId(value) {
  const id = String(value || '')
    .trim()
    .toLowerCase()
  return PROVIDER_ID.test(id) ? id : ''
}

function environmentValue(env, name) {
  const wanted = String(name || '').toUpperCase()
  if (typeof env[wanted] === 'string' && env[wanted]) return env[wanted]
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === wanted && typeof env[key] === 'string' && env[key]) return env[key]
  }
  return ''
}

function expandEnvironmentPath(value, env = process.env) {
  return String(value || '').replace(/%([A-Z0-9_()]+)%/gi, (match, name) => {
    const replacement = environmentValue(env, name)
    return replacement || match
  })
}

function resolved(value) {
  return path.normalize(path.resolve(String(value || '')))
}

function isInside(parent, child) {
  const relative = path.relative(resolved(parent), resolved(child))
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function safeFolder(folder) {
  const target = resolved(folder)
  const parsed = path.parse(target)
  if (!parsed.root || target === parsed.root) return false
  // Keep a hard floor on depth so a drive root or a broad container can never
  // become a removal target. Program Files\Vendor is a valid install folder.
  if (target.split(path.sep).filter(Boolean).length < 3) return false
  return !SENSITIVE_FOLDER.test(path.basename(target))
}

function programFilesRoots(env) {
  return [environmentValue(env, 'PROGRAMFILES'), environmentValue(env, 'PROGRAMFILES(X86)')].filter(
    (root) => root && path.isAbsolute(root),
  )
}

function isProgramFilesFolder(folder, env) {
  return programFilesRoots(env).some((root) => isInside(root, folder))
}

function installContainers(env) {
  const localAppData = environmentValue(env, 'LOCALAPPDATA')
  const candidates = [
    localAppData ? path.join(localAppData, 'Programs') : '',
    localAppData,
    environmentValue(env, 'APPDATA'),
    environmentValue(env, 'PROGRAMFILES'),
    environmentValue(env, 'PROGRAMFILES(X86)'),
    environmentValue(env, 'PROGRAMW6432'),
  ]
  const unique = new Set()
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue
    unique.add(resolved(candidate))
  }
  return [...unique].sort((left, right) => right.length - left.length)
}

function providerTokens(metadata, providerId) {
  const names = [
    providerId,
    metadata?.label,
    ...(metadata?.executableNames || []).map((name) =>
      path.basename(String(name || ''), path.extname(String(name || ''))),
    ),
  ]
  const tokens = new Set()
  for (const name of names) {
    for (const token of String(name || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)) {
      if (token.length >= 3) tokens.add(token)
    }
  }
  return tokens
}

function folderMatchesProvider(folder, metadata, providerId) {
  const name = path.basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (!name) return false
  for (const token of providerTokens(metadata, providerId)) {
    if (name.includes(token) || token.includes(name)) return true
  }
  return false
}

/**
 * The one folder an executable belongs to. `metadata` is catalog metadata, so
 * its documented executable path is trusted inside a known container. An
 * adopted community executable without catalog metadata must also match the
 * provider id/label before its folder is eligible.
 */
function installFolderForExecutable(executable, metadata, providerId, options = {}) {
  const env = options.env || process.env
  const file = expandEnvironmentPath(executable, env)
  if (!file || !path.isAbsolute(file)) return ''
  const communityRoot = options.communityRoot ? resolved(options.communityRoot) : ''
  if (communityRoot && isInside(communityRoot, file)) {
    const relative = path.relative(communityRoot, resolved(file)).split(path.sep).filter(Boolean)
    if (relative.length < 2) return ''
    return path.join(communityRoot, relative[0])
  }

  for (const container of installContainers(env)) {
    if (!isInside(container, file)) continue
    const relative = path.relative(container, resolved(file)).split(path.sep).filter(Boolean)
    // The executable must be in a child folder, never directly in the shared
    // container (for example %LOCALAPPDATA%\Programs\Launcher.exe).
    if (relative.length < 2) return ''
    const top = path.join(container, relative[0])
    if (!safeFolder(top)) return ''
    if (installContainers(env).includes(resolved(top))) return ''
    if (!folderMatchesProvider(top, metadata, providerId)) return ''
    return top
  }
  return ''
}

function addTarget(targets, folder, providerId, elevated = false) {
  if (!folder) return
  const target = resolved(folder)
  if (!safeFolder(target)) return
  const current = targets.get(target)
  if (current) {
    current.providerIds.add(providerId)
    current.elevated = current.elevated || elevated
    return
  }
  targets.set(target, { folder: target, providerIds: new Set([providerId]), elevated })
}

/**
 * The exact executable is the safe fallback when its folder is shared. It is
 * still resolved from catalog metadata or a VAULTED-owned import record, never
 * from the renderer, and only a file inside a known install container or the
 * community staging root is eligible. The container itself is never deleted.
 */
function safeExecutableFile(file, metadata, providerId, env, communityRoot, options = {}) {
  const target = resolved(file)
  if (!/\.exe$/i.test(target)) return false
  const roots = [...installContainers(env), communityRoot].filter(Boolean)
  if (!roots.some((root) => isInside(root, target))) return false
  // The main process supplies an exact path only after resolving it from the
  // bundled catalog or a VAULTED-owned import record. That record path is
  // trusted for exact-file removal because an installer can choose a launcher
  // name unrelated to its provider id. Paths that came only from catalog
  // metadata still have to carry the provider's name.
  if (options.trusted === true) return true
  const name = path.basename(target).toLowerCase()
  if (
    (metadata?.executableNames || []).some(
      (executableName) => String(executableName || '').toLowerCase() === name,
    )
  ) {
    return true
  }
  const base = path.basename(target, path.extname(target)).toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (!base) return false
  for (const token of providerTokens(metadata, providerId)) {
    if (base.includes(token) || token.includes(base)) return true
  }
  return false
}

function addFileTarget(fileTargets, providerFileTargets, file, providerId, elevated = false) {
  const target = resolved(file)
  if (!fileTargets.has(target)) {
    fileTargets.set(target, { file: target, providerIds: new Set([providerId]), elevated })
  } else {
    const current = fileTargets.get(target)
    current.providerIds.add(providerId)
    current.elevated = current.elevated || elevated
  }
  providerFileTargets.get(providerId).add(target)
}

function psLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/** Remove a folder or exact file Windows protects with one UAC-approved PowerShell. */
function elevatedRemove(folder, options = {}) {
  const recursive = options.recursive !== false
  const scriptPath = path.join(
    os.tmpdir(),
    `vaulted-remove-${process.pid}-${crypto.randomBytes(6).toString('hex')}.ps1`,
  )
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$target = ${psLiteral(folder)}`,
    `if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target ${recursive ? '-Recurse ' : ''}-Force }`,
  ].join('\n')
  try {
    fs.writeFileSync(scriptPath, `${script}\n`, 'utf8')
  } catch {
    return Promise.reject(
      Object.assign(new Error('VAULTED could not prepare the administrator removal helper.'), {
        code: 'ELEVATION',
      }),
    )
  }
  const childArgs = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
  ]
  const wrapper =
    "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @(" +
    childArgs.map(psLiteral).join(', ') +
    ') -Verb RunAs -WindowStyle Hidden -PassThru; ' +
    'if ($null -eq $p) { exit 1 }; $p.WaitForExit(); exit $p.ExitCode'
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', wrapper],
      { windowsHide: true, timeout: 300_000 },
      (error, _stdout, stderr) => {
        fs.promises.unlink(scriptPath).catch(() => {})
        if (!error) {
          resolve(true)
          return
        }
        const detail = String(stderr || '').trim()
        reject(
          Object.assign(
            new Error(
              detail && !/canceled|cancelled/i.test(detail)
                ? `Windows could not remove this launcher: ${detail.slice(-240)}`
                : 'Administrator approval was declined, so the system-wide launcher was not removed.',
            ),
            { code: 'ELEVATION' },
          ),
        )
      },
    )
  })
}

async function removeFolder(folder, elevated) {
  try {
    await fs.promises.rm(folder, {
      recursive: true,
      force: false,
      // A just-closed launcher can keep a DLL or log handle for a moment.
      // Give Windows a few hundred milliseconds, not one failed click.
      maxRetries: 4,
      retryDelay: 250,
    })
  } catch (error) {
    const code = String(error?.code || '')
    if (
      elevated &&
      process.platform === 'win32' &&
      (code === 'EPERM' || code === 'EACCES')
    ) {
      await elevatedRemove(folder)
      return
    }
    throw error
  }
}

async function removeFile(file, elevated) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fs.promises.unlink(file)
      return
    } catch (error) {
      const code = String(error?.code || '')
      if (attempt < 3 && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        continue
      }
      if (
        elevated &&
        process.platform === 'win32' &&
        (code === 'EPERM' || code === 'EACCES')
      ) {
        await elevatedRemove(file, { recursive: false })
        return
      }
      throw error
    }
  }
}

function removalTargets(options = {}) {
  const providerIds = [...new Set((options.providerIds || []).map(normalizeId).filter(Boolean))]
  const communityRoot = options.communityRoot ? resolved(options.communityRoot) : ''
  const runtimeRoot = options.runtimeRoot ? resolved(options.runtimeRoot) : ''
  const env = options.env || process.env
  const targets = new Map()
  const fileTargets = new Map()
  const providerTargets = new Map()
  const providerFileTargets = new Map()
  const cacheFolders = new Map()
  // Keep the exact executable paths that could not be reduced to a safe
  // install folder. A later provider in the same group may remove the folder
  // that contains one of these, so the removal pass re-checks existence
  // instead of failing immediately.
  const unresolvedExecutablesByProvider = new Map()

  for (const providerId of providerIds) {
    providerTargets.set(providerId, new Set())
    providerFileTargets.set(providerId, new Set())
    unresolvedExecutablesByProvider.set(providerId, new Set())
    const metadata = options.metadataById?.[providerId] || null
    const executables = new Set()
    for (const executable of metadata?.installedExecutables || []) {
      if (typeof executable !== 'string') continue
      const expanded = expandEnvironmentPath(executable, env)
      if (path.isAbsolute(expanded)) executables.add(expanded)
    }
    const provided = options.executableById?.[providerId]
    const trustedPaths = new Set()
    for (const executable of Array.isArray(provided) ? provided : [provided]) {
      if (typeof executable !== 'string') continue
      const expanded = expandEnvironmentPath(executable, env)
      if (!path.isAbsolute(expanded)) continue
      executables.add(expanded)
      trustedPaths.add(resolved(expanded))
    }
    for (const executable of executables) {
      const exists = fs.existsSync(executable)
      const folder = installFolderForExecutable(executable, metadata, providerId, {
        communityRoot,
        env,
      })
      if (!folder) {
        // A real executable in a shared or unrecognized folder cannot be
        // reduced to a whole-folder target. Remove that exact verified .exe
        // instead of leaving the red button unable to uninstall anything; the
        // shared container itself is never selected as a target.
        if (exists) {
          if (
            safeExecutableFile(executable, metadata, providerId, env, communityRoot, {
              trusted: trustedPaths.has(resolved(executable)),
            })
          ) {
            addFileTarget(
              fileTargets,
              providerFileTargets,
              executable,
              providerId,
              isProgramFilesFolder(resolved(executable), env),
            )
          } else {
            unresolvedExecutablesByProvider.get(providerId).add(resolved(executable))
          }
        }
        continue
      }
      addTarget(targets, folder, providerId, isProgramFilesFolder(folder, env))
      providerTargets.get(providerId).add(resolved(folder))
    }

    // VAULTED's staged copy of an imported portable community launcher.
    if (communityRoot) {
      const staged = path.join(communityRoot, providerId)
      if (isInside(communityRoot, staged)) {
        addTarget(targets, staged, providerId)
        providerTargets.get(providerId).add(resolved(staged))
      }
    }

    // VAULTED's downloaded installer and verification record for this runtime.
    // This is a cache, not the launcher: its removal is best effort and must
    // never make a successfully removed launcher keep reporting as installed.
    if (runtimeRoot) {
      const cache = path.join(runtimeRoot, providerId)
      if (isInside(runtimeRoot, cache)) cacheFolders.set(providerId, resolved(cache))
    }
  }

  return {
    providerIds,
    targets,
    fileTargets,
    providerTargets,
    providerFileTargets,
    cacheFolders,
    unresolvedExecutablesByProvider,
  }
}

function friendlyRemovalError(error) {
  const code = String(error?.code || '')
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return 'Windows would not remove this launcher. Close it, then try again. If it was installed system-wide, run VAULTED as administrator or uninstall it from Windows Settings.'
  }
  return 'VAULTED could not remove this launcher folder. Close the launcher and try again.'
}

async function removeProviderLaunchers(options = {}) {
  const {
    providerIds,
    targets,
    fileTargets,
    providerTargets,
    providerFileTargets,
    cacheFolders,
    unresolvedExecutablesByProvider,
  } = removalTargets(options)
  const failures = []
  const cleanProviderIds = []
  const removedTargets = new Set()
  const removedByProvider = {}

  for (const providerId of providerIds) {
    let failed = false
    let removedCount = 0
    for (const folder of providerTargets.get(providerId) || []) {
      const target = targets.get(folder)
      if (!target) continue
      try {
        if (fs.existsSync(folder)) {
          await removeFolder(folder, target.elevated)
          removedTargets.add(folder)
          removedCount += 1
        }
      } catch (error) {
        failed = true
        failures.push({
          providerId,
          reason:
            error?.code === 'ELEVATION'
              ? error instanceof Error
                ? error.message
                : 'Administrator approval was required to remove this launcher.'
              : friendlyRemovalError(error),
        })
        break
      }
    }
    // A provider can expose more than one executable (a newly installed path
    // next to an old leftover). Remove every safe install folder first, then
    // remove any exact executable whose folder was shared or unrecognized.
    if (!failed) {
      for (const file of providerFileTargets.get(providerId) || []) {
        const target = fileTargets.get(file)
        if (!target || !fs.existsSync(file)) continue
        try {
          const stat = await fs.promises.lstat(file)
          if (!stat.isFile()) {
            throw Object.assign(new Error('The launcher executable is not a file.'), {
              code: 'ENOTFILE',
            })
          }
          await removeFile(file, target.elevated)
          removedTargets.add(file)
          removedCount += 1
        } catch (error) {
          failed = true
          failures.push({
            providerId,
            reason:
              error?.code === 'ELEVATION'
                ? error instanceof Error
                  ? error.message
                  : 'Administrator approval was required to remove this launcher.'
                : 'Windows would not remove this launcher executable. Close it, then try again.',
          })
          break
        }
      }
    }
    // Check only the truly unresolved executables that were not scheduled for
    // exact-file removal. A file inside a folder we just removed is gone and
    // must not keep a successfully deleted launcher looking installed.
    const unresolvedLeftover = [...(unresolvedExecutablesByProvider.get(providerId) || [])].some(
      (executable) => fs.existsSync(executable),
    )
    if (unresolvedLeftover) {
      failures.push({
        providerId,
        reason:
          'Windows found the launcher executable in a location VAULTED will not delete automatically. Uninstall it from Windows Settings, then try again.',
      })
      continue
    }
    if (!failed) {
      const cache = cacheFolders.get(providerId)
      if (cache) {
        try {
          if (fs.existsSync(cache)) {
            await fs.promises.rm(cache, {
              recursive: true,
              force: true,
              maxRetries: 2,
              retryDelay: 200,
            })
          }
        } catch {
          // The installer cache is disposable. A locked cache file must not
          // leave a removed launcher looking installed forever.
        }
      }
      cleanProviderIds.push(providerId)
      removedByProvider[providerId] = removedCount
    }
  }

  return {
    removed: failures.length === 0,
    removedCount: removedTargets.size,
    removedByProvider,
    failedCount: failures.length,
    failures,
    cleanProviderIds,
  }
}

/**
 * Remove one season folder that a launcher's own verified library reports.
 * A VAULTED junction is unlinked, and its target is deleted only when that
 * target is inside a VAULTED-owned builds root. A player-made link keeps its
 * target; only the library entry itself is removed.
 */
async function removeLauncherLibraryBuild(options = {}) {
  const providerId = normalizeId(options.providerId)
  const folder = typeof options.folder === 'string' ? options.folder.trim() : ''
  if (!providerId || !folder) {
    return { deleted: false, reason: 'Unknown launcher season folder.' }
  }
  const target = resolved(folder)
  if (!target || target === path.parse(target).root) {
    return { deleted: false, reason: 'VAULTED will not delete a drive root.' }
  }
  const providerIds = new Set(
    [...(options.providerIds || [providerId])].map(normalizeId).filter(Boolean),
  )
  const entries = Array.isArray(options.entries) ? options.entries : []
  const match = entries.find(
    (entry) =>
      entry &&
      providerIds.has(normalizeId(entry.providerId)) &&
      resolved(entry.folder).toLowerCase() === target.toLowerCase(),
  )
  if (!match) {
    return {
      deleted: false,
      reason:
        'That season folder is not currently listed in the launcher\'s verified library. Refresh the launcher, then try again.',
    }
  }

  const removeTree = (directory) =>
    fs.promises.rm(directory, {
      recursive: true,
      force: false,
      maxRetries: 2,
      retryDelay: 200,
    })
  const failure = (error) => {
    const code = String(error?.code || '')
    return {
      deleted: false,
      reason:
        code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
          ? 'Windows would not delete that season. Close the launcher and its game client, then try again.'
          : 'VAULTED could not delete that launcher season folder.',
    }
  }

  try {
    const stat = await fs.promises.lstat(target)
    if (!stat.isSymbolicLink()) {
      await removeTree(target)
      return { deleted: true }
    }
    let linked = ''
    try {
      linked = await fs.promises.realpath(target)
    } catch {
      linked = ''
    }
    const linkRoot = options.linkRoot ? resolved(options.linkRoot) : ''
    const ownedRoots = (options.ownedRoots || [])
      .filter((root) => typeof root === 'string' && root)
      .map(resolved)
    const ownsLink = Boolean(linkRoot && isInside(linkRoot, target))
    const removeTarget = Boolean(
      linked && ownsLink && ownedRoots.some((root) => isInside(root, linked)),
    )
    if (removeTarget) await removeTree(linked)
    // A directory junction is removed with unlink; this never follows it.
    await fs.promises.unlink(target)
    return { deleted: true, keptTarget: !removeTarget }
  } catch (error) {
    return failure(error)
  }
}

module.exports = {
  installFolderForExecutable,
  normalizeId,
  removeLauncherLibraryBuild,
  removeProviderLaunchers,
  removalTargets,
}
