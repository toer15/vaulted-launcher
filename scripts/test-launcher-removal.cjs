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
  const shared = path.join(local, 'Programs', 'Misc', 'Shared.exe')
  const outside = path.join(root, 'Downloads', 'Other.exe')
  const discovered = path.join(local, 'Programs', 'Era Discovered', 'Era.exe')
  const staged = path.join(communityRoot, 'crystal', 'Crystal.exe')
  const cache = path.join(runtimeRoot, 'era', 'Era-Setup.exe')
  const keep = path.join(local, 'Programs', 'Keep', 'Keep.exe')
  for (const file of [era, neo, omen, shared, outside, discovered, staged, cache, keep]) write(file)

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
    label: 'Shared Launcher',
    executableNames: ['Shared.exe'],
    installedExecutables: ['%LOCALAPPDATA%/Programs/Misc/Shared.exe'],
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
    installFolderForExecutable(shared, sharedMetadata, 'other', { env }),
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
  assert.ok(!targets.includes(path.join(local, 'Programs', 'Misc')))
  assert.ok(
    targetCheck.providerFileTargets.get('other').has(shared),
    'a shared-folder executable must be an exact-file target, never a folder target',
  )

  // A shared-folder executable is removed by exact file so the red button
  // uninstalls the launcher without ever deleting the shared container.
  const sharedResult = await removeProviderLaunchers({
    providerIds: ['other'],
    metadataById: { other: sharedMetadata },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(sharedResult.removed, true)
  assert.equal(sharedResult.failedCount, 0)
  assert.ok(!fs.existsSync(shared), 'the shared executable must be removed')
  assert.ok(fs.existsSync(path.dirname(shared)), 'the shared container must stay')

  // A verified import record can name its executable anything. Main supplies
  // that exact path; the fallback must trust it while still refusing a shared
  // container as a folder target.
  const custom = path.join(local, 'Programs', 'Misc', 'VendorClient.exe')
  write(custom)
  const customResult = await removeProviderLaunchers({
    providerIds: ['custom'],
    metadataById: { custom: null },
    executableById: { custom: [custom] },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(customResult.removed, true)
  assert.ok(!fs.existsSync(custom), 'the imported executable must be removed')
  assert.ok(fs.existsSync(path.dirname(custom)), 'the shared container must stay')

  // A path outside every known install container is still refused: exact-file
  // cleanup must not become an arbitrary-file deletion primitive.
  const outsideMetadata = {
    label: 'Other App',
    installedExecutables: [outside],
  }
  const outsideCheck = removalTargets({
    providerIds: ['other'],
    metadataById: { other: outsideMetadata },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(outsideCheck.providerFileTargets.get('other').size, 0)
  const outsideResult = await removeProviderLaunchers({
    providerIds: ['other'],
    metadataById: { other: outsideMetadata },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(outsideResult.removed, false)
  assert.equal(outsideResult.failedCount, 1)
  assert.ok(fs.existsSync(outside), 'an unrecognized outside file must stay')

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

  // Runtime detection accepts a launcher found under a documented install root
  // even when the vendor chose a folder that is not in the catalog. The main
  // process passes that discovered path to removal; it must resolve to the
  // same folder and actually remove it.
  const discoveredMetadata = { label: 'Era Launcher', executableNames: ['Era.exe'] }
  const discoveredCheck = removalTargets({
    providerIds: ['era'],
    metadataById: { era: discoveredMetadata },
    executableById: { era: [discovered] },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.ok(
    discoveredCheck.providerTargets.get('era').has(path.dirname(discovered)),
    'a detected executable outside the documented path must still resolve',
  )
  const discoveredResult = await removeProviderLaunchers({
    providerIds: ['era'],
    metadataById: { era: discoveredMetadata },
    executableById: { era: [discovered] },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(discoveredResult.removed, true)
  assert.ok(!fs.existsSync(path.dirname(discovered)), 'the discovered install must be removed')

  // A provider can have more than one installed copy (for example a leftover
  // old launcher next to the current one). The delete must remove both, not
  // only the first path `installedExecutable` would have returned.
  const olderCopy = path.join(local, 'Programs', 'Era Old', 'Era.exe')
  const currentCopy = path.join(local, 'Programs', 'Era Current', 'Era.exe')
  write(olderCopy)
  write(currentCopy)
  const multiMetadata = { label: 'Era Launcher', executableNames: ['Era.exe'] }
  const multiResult = await removeProviderLaunchers({
    providerIds: ['era'],
    metadataById: { era: multiMetadata },
    executableById: { era: [olderCopy, currentCopy] },
    communityRoot,
    runtimeRoot,
    env,
  })
  assert.equal(multiResult.removed, true)
  assert.equal(multiResult.removedCount, 2)
  assert.ok(!fs.existsSync(path.dirname(olderCopy)))
  assert.ok(!fs.existsSync(path.dirname(currentCopy)))

  // Every catalog launcher that advertises an installed executable must resolve
  // to a removal target. This covers all provider cards, including those whose
  // metadata only uses `launcher` (Omen) and those with several executable
  // aliases.
  const catalog = require('../resources/providers/provider.json')
  const catalogRoot = path.join(root, 'catalog')
  const catalogEnv = {
    LOCALAPPDATA: path.join(catalogRoot, 'Local'),
    APPDATA: path.join(catalogRoot, 'Roaming'),
    PROGRAMFILES: path.join(catalogRoot, 'Program Files'),
  }
  const expand = (value, environment) =>
    String(value).replace(/%([A-Z0-9_()]+)%/gi, (match, name) =>
      environment[name.toUpperCase()] || match,
    )
  let catalogLaunchers = 0
  for (const provider of catalog.providers) {
    const metadata = provider.runtime || provider.launcher
    if (!metadata?.installedExecutables?.length) continue
    catalogLaunchers += 1
    const file = expand(metadata.installedExecutables[0], catalogEnv)
    write(file)
    const expected = installFolderForExecutable(file, metadata, provider.id, {
      env: catalogEnv,
    })
    const check = removalTargets({
      providerIds: [provider.id],
      metadataById: { [provider.id]: metadata },
      communityRoot: path.join(catalogRoot, 'community'),
      runtimeRoot: path.join(catalogRoot, 'runtimes'),
      env: catalogEnv,
    })
    assert.ok(expected, `${provider.id} must resolve a catalog install folder`)
    assert.ok(
      check.providerTargets.get(provider.id).has(expected),
      `${provider.id} must expose its catalog install folder to removal`,
    )
    assert.equal(
      check.unresolvedExecutablesByProvider.get(provider.id).size,
      0,
      `${provider.id} must not be reported as an unresolved shared-folder install`,
    )
    const removed = await removeProviderLaunchers({
      providerIds: [provider.id],
      metadataById: { [provider.id]: metadata },
      communityRoot: path.join(catalogRoot, 'community'),
      runtimeRoot: path.join(catalogRoot, 'runtimes'),
      env: catalogEnv,
    })
    assert.equal(removed.removed, true, `${provider.id} must uninstall cleanly`)
    assert.ok(!fs.existsSync(expected), `${provider.id} install folder must be gone`)
  }
  assert.ok(catalogLaunchers >= 10, 'the catalog coverage check must see launcher metadata')

  // The renderer only sends provider ids; main resolves both documented and
  // detected executables, then closes those exact paths before removal.
  const mainSource = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8')
  const deleteHandler = mainSource.slice(
    mainSource.indexOf("ipcMain.handle('arc:delete-provider-launcher'"),
  )
  assert.match(deleteHandler, /installedExecutables\(metadata, process\.env\)/)
  assert.match(deleteHandler, /closeLauncherExecutablePaths\(closePaths\)/)
  const statusSource = mainSource.slice(
    mainSource.indexOf('function providerLauncherStatus'),
    mainSource.indexOf('function launcherAccountsPath'),
  )
  assert.match(statusSource, /const imported =\s*communityLauncherExecutable\(id, communityLauncherRoot\(\)\)/)
  assert.doesNotMatch(
    statusSource,
    /expectedNames/,
    'an imported community launcher must stay detectable when its executable name differs from the catalog',
  )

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
    'launcher removal checks passed: documented installs, Omen launcher metadata, staged community launchers, cache cleanup, shared-folder exact-file cleanup, outside-folder refusal, library folders, owned junctions and player-linked junctions',
  )
}

process.on('exit', () => {
  fs.rmSync(root, { recursive: true, force: true })
})

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
