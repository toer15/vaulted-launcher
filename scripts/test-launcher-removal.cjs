'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {
  installFolderForExecutable,
  removeLauncherLibraryBuild,
  removalTargets,
  removeProviderLaunchers,
} = require('../electron/launcherRemoval.cjs')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-removal-'))
const local = path.join(root, 'Local')
const roaming = path.join(root, 'Roaming')
const programFiles = path.join(root, 'Program Files')
const communityRoot = path.join(local, 'VAULTED', 'community-launchers')
const runtimeRoot = path.join(roaming, 'provider-runtimes')
// Lower/mixed-case keys exercise the same case-insensitive lookup Windows
// process.env uses in the packaged app.
const env = {
  LocalAppData: local,
  AppData: roaming,
  ProgramFiles: programFiles,
}

function write(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'fixture')
}

async function main() {
  const era = path.join(local, 'Programs', 'Era', 'Era.exe')
  const neo = path.join(local, 'NeoLauncher', 'current', 'NeoLauncher.exe')
  const omen = path.join(programFiles, 'Omen', 'OmenLauncher.exe')
  const shared = path.join(local, 'Programs', 'Shared', 'Shared.exe')
  const staged = path.join(communityRoot, 'crystal', 'Crystal.exe')
  const cache = path.join(runtimeRoot, 'era', 'Era-Setup.exe')
  const keep = path.join(local, 'Programs', 'Keep', 'Keep.exe')
  for (const file of [era, neo, omen, shared, staged, cache, keep]) write(file)

  const eraMetadata = {
    label: 'Era Launcher',
    installedExecutables: ['%LOCALAPPDATA%/Programs/Era/Era.exe'],
  }
  const neoMetadata = {
    label: 'Neo Launcher',
    installedExecutables: ['%LOCALAPPDATA%/NeoLauncher/current/NeoLauncher.exe'],
  }
  // Omen only has `launcher` metadata (no runtime metadata) in the catalog.
  const omenMetadata = {
    label: 'Omen Launcher',
    installedExecutables: ['%PROGRAMFILES%/Omen/OmenLauncher.exe'],
  }
  const sharedMetadata = {
    label: 'Other App',
    installedExecutables: ['%LOCALAPPDATA%/Programs/Shared/Shared.exe'],
  }

  assert.equal(
    installFolderForExecutable('%LOCALAPPDATA%/Programs/Era/Era.exe', eraMetadata, 'era', { env }),
    path.join(local, 'Programs', 'Era'),
  )
  assert.equal(
    installFolderForExecutable(
      '%LOCALAPPDATA%/NeoLauncher/current/NeoLauncher.exe',
      neoMetadata,
      'neo',
      { env },
    ),
    path.join(local, 'NeoLauncher'),
  )
  assert.equal(
    installFolderForExecutable('%PROGRAMFILES%/Omen/OmenLauncher.exe', omenMetadata, 'omen-official', {
      env,
    }),
    path.join(programFiles, 'Omen'),
  )
  assert.equal(
    installFolderForExecutable('%LOCALAPPDATA%/Programs/Shared/Shared.exe', sharedMetadata, 'other', {
      env,
    }),
    '',
    'a shared folder whose name does not match the provider must not be removable',
  )

  const targetCheck = removalTargets({
    providerIds: ['era', 'omen-official', 'crystal', 'other'],
    metadataById: {
      era: eraMetadata,
      'omen-official': omenMetadata,
      other: sharedMetadata,
    },
    executableById: { crystal: staged },
    communityRoot,
    runtimeRoot,
    env,
  })
  const targets = [...targetCheck.targets.keys()]
  assert.ok(targets.includes(path.join(local, 'Programs', 'Era')))
  assert.ok(targets.includes(path.join(programFiles, 'Omen')))
  assert.ok(targets.includes(path.join(communityRoot, 'crystal')))
  assert.ok(!targets.includes(path.join(local, 'Programs', 'Shared')))
  assert.ok(targetCheck.unresolvedProviderIds.has('other'))

  const result = await removeProviderLaunchers({
    providerIds: ['era', 'omen-official', 'crystal'],
    metadataById: { era: eraMetadata, 'omen-official': omenMetadata },
    executableById: { crystal: staged },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(result.removed, true)
  assert.equal(result.failedCount, 0)
  assert.equal(result.removedCount, 3)
  assert.ok(!fs.existsSync(path.dirname(era)))
  assert.ok(!fs.existsSync(path.dirname(omen)))
  assert.ok(!fs.existsSync(path.dirname(staged)))
  assert.ok(!fs.existsSync(path.dirname(cache)), 'the installer cache should be cleared')
  assert.ok(fs.existsSync(path.dirname(keep)), 'an unrelated install folder must stay')
  assert.ok(fs.existsSync(path.dirname(shared)), 'a shared folder must stay')

  const linkRoot = path.join(local, 'VAULTED', 'community-launchers', 'builds')
  const ownedRoot = path.join(roaming, 'VAULTED Launcher', 'builds')
  const normalSeason = path.join(local, 'Programs', 'EraLibrary', 'normal-season')
  const ownedTarget = path.join(ownedRoot, 'owned-season')
  const externalTarget = path.join(root, 'External', 'linked-season')
  const ownedLink = path.join(linkRoot, 'owned-season')
  const externalLink = path.join(linkRoot, 'linked-season')
  for (const folder of [normalSeason, ownedTarget, externalTarget]) {
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'FortniteClient-Win64-Shipping.exe'), 'fixture')
  }
  fs.mkdirSync(linkRoot, { recursive: true })
  fs.symlinkSync(ownedTarget, ownedLink, 'junction')
  fs.symlinkSync(externalTarget, externalLink, 'junction')

  const normal = await removeLauncherLibraryBuild({
    providerId: 'era-official',
    folder: normalSeason,
    entries: [{ providerId: 'era-official', folder: normalSeason }],
  })
  assert.equal(normal.deleted, true)
  assert.ok(!fs.existsSync(normalSeason))

  const owned = await removeLauncherLibraryBuild({
    providerId: 'era-official',
    folder: ownedLink,
    entries: [{ providerId: 'era-official', folder: ownedLink }],
    linkRoot,
    ownedRoots: [ownedRoot],
  })
  assert.equal(owned.deleted, true)
  assert.equal(owned.keptTarget, false)
  assert.ok(!fs.existsSync(ownedLink), 'the owned junction should be removed')
  assert.ok(!fs.existsSync(ownedTarget), 'the owned target should be removed')

  const external = await removeLauncherLibraryBuild({
    providerId: 'era-official',
    folder: externalLink,
    entries: [{ providerId: 'era-official', folder: externalLink }],
    linkRoot,
    ownedRoots: [ownedRoot],
  })
  assert.equal(external.deleted, true)
  assert.equal(external.keptTarget, true)
  assert.ok(!fs.existsSync(externalLink), 'the player-linked junction should be removed')
  assert.ok(fs.existsSync(externalTarget), 'the player-linked target must stay')

  console.log(
    'launcher removal checks passed: documented installs, Omen launcher metadata, staged community launchers, cache cleanup, shared-folder refusal, library folders, owned junctions and player-linked junctions',
  )
}

process.on('exit', () => {
  fs.rmSync(root, { recursive: true, force: true })
})

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
