#!/usr/bin/env node
'use strict'

/**
 * Season regressions. Run with `npm run test:regression` (also part of
 * `npm run build`, so `npm run dist` runs it too).
 *
 * It locks two things that previously broke live play:
 *
 *   1. The merged companion launcher lifecycle. The launcher is started before
 *      the client, kept for the entire game session, and closed only after
 *      every FortniteClient-Win64-Shipping.exe process exits or the player
 *      presses Stop. No timer may close it early.
 *   2. Every working season keeps its exact route, DLL profile, login mode and
 *      card state, so fixing one provider can never silently change another.
 */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { buildSync, transformSync } = require('esbuild')

const root = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const loadTsModule = (file) => {
  const source = read(file)
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2020' })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', code)(module, module.exports, require)
  return module.exports
}
const loadBundledTsModule = (file) => {
  const result = buildSync({
    entryPoints: [path.join(root, file)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent',
  })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(
    module,
    module.exports,
    require,
  )
  return module.exports
}
const builds = require('../src/assets/builds.json')
const {
  EXIT_GRACE_MS,
  GAME_POLL_MS,
  GAME_PROCESS_NAME,
  createCompanionSessionState,
  observeCompanionSession,
  shouldCloseCompanionLauncher,
} = require('../electron/companionLifecycle.cjs')
const { mergeSavedBuild } = require('../electron/rebootLauncher.cjs')
const { probeProviderStatus } = require('../electron/providerStatus.cjs')
const {
  BANNED_PROVIDER_IDS,
  isBannedProvider,
  providerCatalog,
  providerProfile,
  providerRuntime,
  providerRuntimeMetadata,
  providerUsesLegacyRedirect,
} = require('../electron/onlineProviders.cjs')
const {
  COMPANION_PLAY_ADAPTERS,
} = require('../electron/companionPlay.cjs')
const { scanLauncherBuilds } = require('../electron/launcherLibraries.cjs')
const { communityBuildJunction } = require('../electron/communityJunction.cjs')
const { resolveBuildFolder } = require('../electron/buildExecutable.cjs')

const MAIN = read('electron/main.cjs')
const APP = read('src/App.tsx')

function season(id) {
  const value = builds.seasons[id]
  assert.ok(value, `${id} is missing from builds.json`)
  return value
}

function routeIds(value) {
  return [value.onlineProvider, ...(value.onlineProviders || [])]
    .filter(Boolean)
    .map((entry) => entry.id)
}

function testLifecycleRule() {
  // While the game runs, the launcher stays — before or after the first poll.
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: true, sawGame: true }),
    false,
    'launcher must stay alive while the client is running',
  )
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: true, sawGame: false }),
    false,
    'launcher must stay alive while the client is still booting',
  )
  // A launcher is never closed by an idle timer before the game appears.
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: false, sawGame: false }),
    false,
    'launcher must not be closed before the game has run',
  )
  // Closing the game closes the launcher.
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: false, sawGame: true }),
    true,
    'launcher must close after the game exits',
  )
  // Stop closes it even mid-session.
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: true, sawGame: true, requestedStop: true }),
    true,
    'Stop must close the launcher immediately',
  )
  assert.equal(
    shouldCloseCompanionLauncher({ gameRunning: false, sawGame: false, requestedStop: true }),
    true,
    'Stop must close a launcher whose game never appeared',
  )
}

function testLaunchWiring() {
  assert.match(
    MAIN,
    /\} = require\('\.\/companionLifecycle\.cjs'\)/,
    'main must use the shared lifecycle rule',
  )
  for (const symbol of [
    'GAME_POLL_MS,',
    'createCompanionSessionState,',
    'observeCompanionSession,',
  ]) {
    assert.ok(MAIN.includes(symbol), `main must import ${symbol.replace(',', '')}`)
  }

  const startAt = MAIN.indexOf('await startCompanionLauncher(providerId, { folder })')
  const launchAt = MAIN.indexOf('await launchInjectedGame(launchPayload')
  assert.ok(startAt > 0, 'the managed launch must start the companion launcher')
  assert.ok(launchAt > 0, 'the managed launch must inject the client')
  assert.ok(startAt < launchAt, 'the companion launcher must start before Fortnite')

  assert.match(
    MAIN,
    /attachCompanionGameProcess\(providerId, launched\.pid\)/,
    'the client start must bind the real client PID to the launcher monitor',
  )
  assert.equal(
    /markProviderLauncherGameStarted/.test(MAIN),
    false,
    'nothing may claim the game started before its process exists',
  )

  const closeAt = MAIN.indexOf("ipcMain.handle('arc:close-build'")
  assert.ok(closeAt > 0, 'the Stop handler is missing')
  const closeBody = MAIN.slice(
    closeAt,
    MAIN.indexOf("ipcMain.handle('arc:lan-ip'", closeAt),
  )
  assert.match(
    closeBody,
    /closeCompanionLauncherForProvider\(companionId\)/,
    'Stop must close the season companion launcher',
  )
  assert.match(
    closeBody,
    /killFortniteProcesses\(\)/,
    'Stop must force the complete Fortnite process set, not only one PID',
  )
  assert.match(
    closeBody,
    /running\.delete\(id\)[\s\S]*killFortniteProcesses\(\)/,
    'Stop must detach the session before closing so the exit is not a crash',
  )
  assert.match(
    closeBody,
    /closeCompanionLauncherForProvider\(companionId\)[\s\S]*killFortniteProcesses\(\)/,
    'Stop must close the companion before the game so it cannot relaunch it',
  )

  const imagesAt = MAIN.indexOf('const FORTNITE_GAME_IMAGES')
  assert.ok(imagesAt > 0, 'the Fortnite image list is missing')
  const imagesBody = MAIN.slice(imagesAt, MAIN.indexOf('])', imagesAt))
  for (const image of [
    'FortniteClient-Win64-Shipping.exe',
    'FortniteClient-Win64-Shipping_BE.exe',
    'FortniteClient-Win64-Shipping_EAC.exe',
    'FortniteLauncher.exe',
    // Omen runs the client inside its oAC anti-cheat host.
    'oAC.exe',
  ]) {
    assert.ok(imagesBody.includes(image), `Stop must include ${image}`)
  }
  const killAt = MAIN.indexOf('async function killFortniteProcesses()')
  assert.ok(killAt > 0, 'the Fortnite force-close helper is missing')
  const killBody = MAIN.slice(
    killAt,
    MAIN.indexOf('function activeSessionProviderIds()', killAt),
  )
  assert.match(killBody, /'\/IM', image, '\/T', '\/F'/, 'Stop must taskkill every Fortnite image with /T /F')
  // Omen's oAC.exe is protected: taskkill reports "Access is denied", but a
  // handle opened with PROCESS_TERMINATE alone still ends it. Without this
  // fallback Stop closes Omen and leaves the running game alive.
  assert.match(
    MAIN,
    /function forceTerminateProcesses\(pids\)[\s\S]{0,700}TERMINATE_SCRIPT/,
    'a protected anti-cheat game host must be ended by the minimal-handle helper',
  )
  assert.match(
    MAIN,
    /OpenProcess\(0x0001, false, pid\)[\s\S]{0,200}TerminateProcess\(handle, 1\)/,
    'the fallback must ask for PROCESS_TERMINATE only, which the protection allows',
  )
  assert.match(
    killBody,
    /forceTerminateProcesses\(remaining\)/,
    'the game sweep must retry a denied taskkill with the minimal handle',
  )
  assert.match(
    killBody,
    /processPidsByImage\(FORTNITE_GAME_IMAGES\)[\s\S]{0,300}forceTerminateProcesses\(remaining\)/,
    'the protected-host fallback must re-probe the image before terminating a PID',
  )

  // Stop resets the card before it waits for Windows and sends the provider to
  // the same close path for every external/managed route.
  const primaryAt = APP.indexOf('const handlePrimary = useCallback')
  assert.ok(primaryAt > 0, 'the renderer primary action is missing')
  const appStopAt = APP.indexOf('Stop is one action for every route', primaryAt)
  assert.ok(appStopAt > primaryAt, 'the renderer Stop branch is missing')
  const appStopBody = APP.slice(appStopAt, appStopAt + 2200)
  assert.match(
    appStopBody,
    /externalLauncherRef\.current = null[\s\S]*setRunningId\(null\)[\s\S]*setPhase\('idle'\)/,
    'Stop must clear the active session and return the button to Play before IPC waits',
  )
  assert.match(
    appStopBody,
    /closeBuildProcess\(build\.id, providerId, launcherPid\)/,
    'Stop must send the game and its external launcher to the combined close path',
  )
  assert.equal(
    /stopProviderLauncher\(/.test(appStopBody),
    false,
    'Stop must not close only the launcher and leave Fortnite running',
  )

  // Closing VAULTED is the same stop for every active launcher-backed season.
  const windowCloseAt = MAIN.indexOf("mainWindow.on('close'")
  assert.ok(windowCloseAt > 0, 'the VAULTED window close handler is missing')
  const windowCloseBody = MAIN.slice(windowCloseAt, windowCloseAt + 900)
  assert.match(
    windowCloseBody,
    /hasActiveGameSession\(\)[\s\S]*stopActiveGameSessionsForQuit\(\)/,
    'closing VAULTED must stop an active game session before the window goes away',
  )
  const quitStopAt = MAIN.indexOf('async function stopActiveGameSessionsForQuit()')
  assert.ok(quitStopAt > 0, 'the window-close session teardown is missing')
  const quitStopBody = MAIN.slice(quitStopAt, quitStopAt + 2600)
  assert.match(
    quitStopBody,
    /killFortniteProcesses\(\)[\s\S]*closeCompanionLauncherForProvider\(providerId\)/,
    'window close must stop the game and every companion launcher',
  )
  assert.match(
    quitStopBody,
    /hasTrackedGameProcess\(\)/,
    'a launcher sign-in window alone must not kill an unrelated Fortnite client',
  )

  // No timer or startup timeout may close a companion launcher.
  assert.equal(
    /setTimeout\([\s\S]{0,200}closeCompanionLauncherForProvider/.test(MAIN),
    false,
    'a timer must never close a companion launcher',
  )
  const monitorAt = MAIN.indexOf('function startCompanionSessionMonitor(')
  assert.ok(monitorAt > 0, 'the launcher session monitor is missing')
  const monitorBody = MAIN.slice(monitorAt, MAIN.indexOf('/** Resolve every process started', monitorAt))
  assert.match(
    monitorBody,
    /observeCompanionSession\(state\.session, \{/,
    'the session monitor must ask the shared rule',
  )
  assert.match(
    monitorBody,
    /\}, GAME_POLL_MS\)/,
    'the session monitor must poll the game every GAME_POLL_MS (3s)',
  )
  assert.match(
    monitorBody,
    /closeCompanionLauncherForProvider\(id\)/,
    'the session monitor must close the whole launcher tree',
  )
  assert.match(
    monitorBody,
    /state\.gamePid \? processAlive\(state\.gamePid\) : false/,
    'the monitor must keep the exact client PID as a liveness signal',
  )
  assert.equal(
    /\bchild\.(?:pid|on|once|exit|kill)\b/.test(monitorBody),
    false,
    'the session monitor must never depend on the spawned launcher child (its bootstrapper PID exits early)',
  )
  assert.equal(
    /setTimeout\(|killProcessTree\(|taskkill/.test(monitorBody),
    false,
    'the session monitor must close through the shared close helper only',
  )

  // The close has to follow the launcher's process names, because the PID a
  // bootstrapper spawned from is gone long before the session ends.
  const launcherCloseAt = MAIN.indexOf('async function closeCompanionLauncherForProvider(')
  assert.ok(launcherCloseAt > 0, 'the companion launcher close helper is missing')
  const launcherCloseBody = MAIN.slice(
    launcherCloseAt,
    MAIN.indexOf('function providerWindowNames(', launcherCloseAt),
  )
  assert.match(
    launcherCloseBody,
    /processPidsByImage\(names\)/,
    'the close must target the launcher process names, not only the spawn PID',
  )
  assert.match(
    launcherCloseBody,
    /pid !== process\.pid/,
    'the close must never target VAULTED itself',
  )
}

/**
 * The exact failure this suite exists for: a companion launcher whose
 * bootstrapper PID exits (single-instance handoff, or a loader that spawns the
 * real process and quits) must NOT be cleaned up while
 * FortniteClient-Win64-Shipping.exe is alive — and it must never be closed one
 * second before the client has actually been seen running and really exited.
 */
function testLauncherOutlivesBootstrapper() {
  assert.equal(GAME_PROCESS_NAME, 'FortniteClient-Win64-Shipping.exe')
  assert.equal(GAME_POLL_MS, 3_000, 'the lifecycle must poll the game every three seconds')
  assert.ok(EXIT_GRACE_MS >= 12_000, 'closing must be delayed, never advanced')

  const t0 = 1_000_000
  const poll = (state, running, extra = {}) =>
    observeCompanionSession(state, { running, probeOk: true, now: t0 + extra.ticks * GAME_POLL_MS, ...extra })

  // 1. The bootstrapper PID exits before the client appears: nothing closes.
  let state = createCompanionSessionState()
  let decision = poll(state, false, { ticks: 0 })
  assert.equal(decision.close, false, 'a launcher must survive its bootstrapper exiting before the game appears')
  state = decision.state

  // 2. The client appears: the launcher stays.
  decision = poll(state, true, { ticks: 1 })
  assert.equal(decision.close, false)
  state = decision.state
  assert.equal(state.sawGame, true, 'seeing the client must arm the after-exit close')

  // 3. A failed probe is unknown, never an exit.
  decision = observeCompanionSession(state, {
    running: false,
    probeOk: false,
    now: t0 + 2 * GAME_POLL_MS,
  })
  assert.equal(decision.close, false, 'a failed tasklist probe must never close the launcher')
  state = decision.state

  // 4. One missed poll inside the grace window is not an exit either.
  decision = poll(state, false, { ticks: 3 })
  assert.equal(decision.close, false, 'the launcher must survive a single missed poll')
  state = decision.state

  // 5. The client comes back (EAC/launcher restart): still open, grace reset.
  decision = poll(state, true, { ticks: 4 })
  assert.equal(decision.close, false)
  state = decision.state

  // 6. The client exits and stays gone: the launcher closes exactly once, and
  //    only after the whole grace window has passed.
  decision = poll(state, false, { ticks: 5 })
  assert.equal(decision.close, false, 'closing must wait for the grace window')
  state = decision.state
  const justBefore = observeCompanionSession(state, {
    running: false,
    probeOk: true,
    now: t0 + 5 * GAME_POLL_MS + EXIT_GRACE_MS - 1,
  })
  assert.equal(justBefore.close, false, 'the launcher must not close one millisecond early')
  const afterGrace = observeCompanionSession(justBefore.state, {
    running: false,
    probeOk: true,
    now: t0 + 5 * GAME_POLL_MS + EXIT_GRACE_MS,
  })
  assert.equal(afterGrace.close, true, 'the launcher must close once the game has really exited')
  assert.equal(afterGrace.reason, 'game-exited')

  // 7. Stop is the only immediate close.
  const stop = observeCompanionSession(createCompanionSessionState(), {
    running: true,
    probeOk: true,
    requestedStop: true,
  })
  assert.equal(stop.close, true, 'Stop must close the launcher immediately')

  // 8. A launcher whose game never appears is never closed by the poll, however
  //    long it waits.
  state = createCompanionSessionState()
  for (let tick = 0; tick < 200; tick += 1) {
    decision = poll(state, false, { ticks: tick })
    assert.equal(decision.close, false, 'a launcher must never be closed before the game has run')
    state = decision.state
  }
}

function testWorkingSeasons() {
  // Chapter 1 Season 6 runs on Project Era's official launcher. Era's own
  // installer (Era-Setup-4.0.42.exe, 115 MB NSIS) passed the installer safety
  // gate and a Defender scan, installs silently to
  // %LOCALAPPDATA%\Programs\era-launcher\Era.exe, and Era's public API reports
  // the live season number, which is 6 today.
  const ch1s6 = season('ch1-s6')
  assert.equal(ch1s6.version, '6.21')
  assert.ok(ch1s6.downloadUrl, 'ch1-s6 must keep its real 6.21 season build download')
  assert.equal(ch1s6.runtimeProfile, 'legacy')
  assert.equal(ch1s6.onlineProvider?.id, 'era-official', 'ch1-s6 must route through Era')
  assert.deepEqual(
    [...new Set(routeIds(ch1s6))],
    ['era-official'],
    'ch1-s6 must have exactly one verified launcher route',
  )
  const eraOfficial = providerCatalog().find((entry) => entry.id === 'era-official')
  assert.ok(eraOfficial?.runtime, 'Era must ship its launcher runtime')
  assert.deepEqual(
    eraOfficial.supportedSeasons,
    ['ch1-s6'],
    'Era may only claim the season its live API currently hosts',
  )
  assert.equal(eraOfficial.mode, 'external')
  // Era hosts one Chapter 1 season at a time and reports it, so it follows that
  // season instead of pinning ch1-s6 forever.
  assert.equal(eraOfficial.liveSeason?.path, 'data.season.number')
  assert.equal(eraOfficial.liveSeason?.seasonPrefix, 'ch1-s')
  assert.equal(eraOfficial.liveSeason?.equals, undefined, 'Era must follow, not pin a season')
  for (const value of Object.values(builds.seasons)) {
    if (value.id === 'ch1-s6') continue
    assert.equal(
      routeIds(value).includes('era-official'),
      false,
      `${value.id} must not advertise Era when its live service only runs Season 6`,
    )
  }
  // Era has rotated past Chapter 1 Season 1. Its launcher only exposes the
  // current 6.21 build, so the 1.10 card must stay honestly offline instead of
  // offering a dead Era Play/login route.
  const ch1s1 = season('ch1-s1')
  assert.deepEqual([...new Set(routeIds(ch1s1))], [], 'ch1-s1 must not advertise a dead online route')
  assert.equal(ch1s1.onlineProvider, undefined, 'ch1-s1 must not map to a provider that rejects 1.10')
  assert.equal(ch1s1.servers, undefined, 'ch1-s1 must not offer local Reboot/Carbon fallbacks')
  assert.equal(ch1s1.archiveInstallable, true, 'ch1-s1 must keep its archive installable')
  assert.match(
    ch1s1.onlineUnavailableMessage || '',
    /Project Era has moved to Season 6/,
    'ch1-s1 must explain the real provider rotation instead of the generic placeholder',
  )
  // Era's live rotation is Season 6. Seasons 8 and 9 no longer have a live
  // build host, so they get the same offline archive treatment as Season 1.
  for (const number of [8, 9]) {
    const value = season(`ch1-s${number}`)
    assert.deepEqual(routeIds(value), [], `ch1-s${number} must not advertise a dead Era route`)
    assert.equal(value.onlineProvider, undefined, `ch1-s${number} must stay offline`)
    assert.equal(value.archiveInstallable, true, `ch1-s${number} must keep its archive`)
    assert.equal(value.servers, undefined, `ch1-s${number} must not expose local routes`)
    assert.match(
      value.onlineUnavailableMessage || '',
      /Project Era currently hosts Chapter 1 Season 6/,
      `ch1-s${number} must explain the rotation`,
    )
  }
  // A dedicated community's route must stay the primary one. Era is not an
  // alternate here: its live service currently only carries Season 6.
  for (const [seasonId, primaryId] of Object.entries({
    // Project Hestia hosts 1.11 from its own launcher, so it leads Season 2;
    // SunSet stays attached as the community route behind it.
    'ch1-s2': 'hestia-official',
    'ch1-s3': 'omen-official',
    'ch1-s4': 'arc',
    'ch1-s5': 'sunset',
    'ch1-s7': 'vex-official',
  })) {
    assert.equal(
      season(seasonId).onlineProvider?.id,
      primaryId,
      `${seasonId} must keep ${primaryId} as its dedicated provider`,
    )
    assert.equal(season(seasonId).onlineProviders?.[0]?.id, primaryId)
  }
  assert.equal(
    routeIds(season('ch1-s10')).includes('era-official'),
    false,
    'Season X belongs to Neo, so Era must not claim it',
  )
  const eraRuntime = providerRuntimeMetadata('era-official')
  assert.equal(eraRuntime?.processName, 'Era.exe')
  assert.equal(eraRuntime?.silentArgs?.[0], '/S')
  assert.ok(
    eraRuntime?.installedExecutables?.includes('%LOCALAPPDATA%/Programs/era-launcher/Era.exe'),
    'the verified Era install path must be first-class',
  )
  assert.match(eraRuntime?.downloadUrl || '', /^https:\/\/api\.erafn\.dev\//)
  const rebootOnline = providerCatalog().find((entry) => entry.id === 'reboot-official')
  assert.equal(rebootOnline, undefined, 'Reboot must not be exposed as an online provider')
  assert.equal(isBannedProvider('reboot-official'), true, 'Reboot must be banned')
  assert.equal(isBannedProvider('reboot'), true, 'the local Reboot profile must be banned')
  assert.match(
    providerRuntimeMetadata('reboot-official')?.label || '',
    /Reboot Launcher/,
    'the old Reboot runtime stays only as a repair source',
  )
  // Era keeps its launcher runtime for DLL staging and repair, but owns no
  // season and may not re-claim one from its live build list.
  const eraCatalog = providerCatalog().find((entry) => entry.id === 'era')
  assert.ok(eraCatalog, 'Era must stay in the provider catalog')
  assert.equal(eraCatalog.dynamicSeasons, false, 'Era must not discover season routes at runtime')
  assert.deepEqual(eraCatalog.supportedSeasons, [], 'Era must not claim any season')
  assert.ok(providerRuntimeMetadata('era'), 'Era must keep its launcher metadata')
  for (const value of Object.values(builds.seasons)) {
    assert.equal(routeIds(value).includes('era'), false, `${value.id} still routes through Era`)
  }

  // Stellar/EZFN keep 12.41 and their sign-in modes.
  const ch2s2 = season('ch2-s2')
  assert.equal(ch2s2.version, '12.41')
  assert.equal(ch2s2.onlineProvider?.id, 'ezfn')
  for (const id of ['ezfn', 'stellar']) {
    assert.ok(routeIds(ch2s2).includes(id), `ch2-s2 lost ${id}`)
  }
  assert.equal(providerProfile('stellar').auth, 'deeplink')
  assert.equal(providerProfile('ezfn').auth, 'embedded_web')

  // Two more live communities host compatible Ch2 S2 builds. They are
  // alternates to EZFN, not replacements: each pins the guild behind its
  // invite and launches directly into that project's server with no installer.
  for (const [id, guildId, invite] of [
    ['chapter-og', '1236746454232600776', 'https://discord.gg/project-chapter-og-1236746454232600776'],
    ['evo', '1226780728277205073', 'https://discord.gg/Evolvegg'],
  ]) {
    const provider = providerCatalog().find((entry) => entry.id === id)
    assert.ok(provider, `${id} is missing from the provider catalog`)
    assert.equal(provider.communityVerified, true, `${id} hosts a compatible Ch2 S2 build`)
    assert.equal(provider.directLaunch, true, `${id} launches directly`)
    assert.equal(provider.runtime, undefined, `${id} ships no installer VAULTED runs`)
    assert.equal(provider.discordGate?.guildId, guildId, `${id} guild must stay pinned`)
    assert.equal(provider.discordGate?.inviteUrl, invite, `${id} invite must stay pinned`)
    assert.equal(provider.discordGate?.communityVerified, true, `${id} gate must be marked verified`)
    assert.ok(provider.supportedSeasons.includes('ch2-s2'), `${id} must cover ch2-s2`)
    assert.ok(routeIds(ch2s2).includes(id), `ch2-s2 must list ${id}`)
  }
  // The card must list every verified community for a season, even when live
  // servers exist, and each row opens that community's own pinned invite.
  const communityCard = read('src/components/ActiveBuildCard.tsx')
  assert.match(communityCard, /const communityGates = Array\.from\(/)
  assert.match(communityCard, /gate\.communityVerified === true/)
  assert.match(communityCard, /\{communityGates\.map\(\(gate\) => \(/)
  assert.match(
    APP,
    /gate\.providerId\}\|\$\{gate\.inviteUrl\}\|\$\{gate\.communityVerified === true\}/,
    'a persisted gate must refresh when its verified flag changes',
  )
  assert.match(communityCard, /openDiscordInvite\(gate\.inviteUrl\)/)
  assert.match(communityCard, /gate\.label\.replace\(\/ Discord\$\/i, ''\)/)

  // Retrac keeps its 14.60 official launcher route.
  const retrac = season('ch2-s4')
  assert.equal(retrac.version, '14.60')
  assert.equal(retrac.onlineProvider?.id, 'retrac-official')
  assert.ok(providerRuntimeMetadata('retrac-official')?.label === 'Retrac Launcher')

  // Discord-gated communities keep their gate route.
  for (const [id, seasonId] of Object.entries({
    arc: 'ch1-s4',
    eon: 'ch2-s7',
    hydro: 'ch2-s5',
    interloop: 'ch2-s2',
  })) {
    const provider = providerCatalog().find((entry) => entry.id === id)
    assert.ok(provider?.discordGate, `${id} lost its Discord gate`)
    assert.ok(provider.supportedSeasons.includes(seasonId), `${id} lost ${seasonId}`)
    assert.ok(routeIds(season(seasonId)).includes(id), `${seasonId} lost ${id}`)
  }

  // Reboot-only seasons and seasons without any public backend stay unavailable.
  for (const id of [
    'ch2-s3',
    'ch2-s6',
    'ch2-s8',
    'ch3-s2',
    'ch3-s3',
    'ch3-s4',
    'ch4-s1',
    'ch4-s3',
    'ch4-s5',
  ]) {
    const value = season(id)
    assert.equal(value.onlineProvider, undefined, `${id} must stay unavailable`)
    assert.equal(value.onlineProviders, undefined, `${id} must stay unavailable`)
  }

  // Project Rewind is a live 2026 Chapter 4 community (Discord guild pinned
  // and verified: 45k members, 5k online). Its season routes through the
  // two-step community unlock, never through an installer VAULTED runs.
  const ch4s2 = season('ch4-s2')
  assert.equal(ch4s2.version, '24.20')
  assert.equal(ch4s2.onlineProvider?.id, 'rewind-official', 'ch4-s2 must route through Rewind')
  assert.deepEqual([...new Set(routeIds(ch4s2))], ['rewind-official'])
  const rewind = providerCatalog().find((entry) => entry.id === 'rewind-official')
  assert.ok(rewind?.discordGate, 'Rewind needs its Discord gate')
  assert.equal(rewind.discordGate.guildId, '1419395512121032879', 'Rewind guild must stay pinned')
  assert.equal(rewind.discordGate.inviteUrl, 'https://discord.gg/rewindmp')
  assert.equal(rewind.runtime, undefined, 'Rewind ships no installer VAULTED runs')
  assert.equal(rewind.directLaunch, true, 'Rewind unlocks through the community launcher import')

  // Origins' pinned invite is expired and BlueOG has no verified public
  // launcher. Chapter 3 Season 1 therefore has no live host and uses the same
  // archive-only treatment as Season 1.
  const ch3s1 = season('ch3-s1')
  assert.deepEqual(routeIds(ch3s1), [], 'ch3-s1 must not advertise a dead Discord route')
  assert.equal(ch3s1.onlineProvider, undefined, 'ch3-s1 must stay offline')
  assert.equal(ch3s1.archiveInstallable, true, 'ch3-s1 must keep its archive installable')
  assert.equal(ch3s1.servers, undefined, 'ch3-s1 must not expose local server routes')
  assert.match(ch3s1.onlineUnavailableMessage || '', /Origins.*invite has expired/i)
  assert.equal(
    providerCatalog().find((entry) => entry.id === 'origins-official'),
    undefined,
    'the dead Origins project must not remain in the live catalog',
  )

  // Project Venom is the verified current 26.30 host. The previous Glow pin
  // resolved to a 21-member French art server, not the Project Glow community.
  const ch4s4 = season('ch4-s4')
  assert.equal(ch4s4.version, '26.30')
  assert.equal(ch4s4.onlineProvider?.id, 'venom', 'Venom must be the primary Ch4 S4 route')
  assert.deepEqual([...new Set(routeIds(ch4s4))], ['venom'], 'Glow must not remain an alternate')
  assert.equal(
    providerCatalog().find((entry) => entry.id === 'glow'),
    undefined,
    'the unrelated Glow | FR invite must not stay in the catalog',
  )
  const venom = providerCatalog().find((entry) => entry.id === 'venom')
  assert.ok(venom, 'Project Venom is missing from the provider catalog')
  assert.equal(venom.communityVerified, true, 'Venom hosts the 26.30 build')
  assert.equal(venom.directLaunch, true, 'Venom launches directly')
  assert.equal(venom.runtime, undefined, 'Venom ships no installer VAULTED runs')
  assert.equal(venom.discordGate?.guildId, '1555650268505313370', 'Venom guild must stay pinned')
  assert.equal(venom.discordGate?.inviteUrl, 'https://discord.gg/projectvenom', 'Venom invite must stay pinned')
  assert.equal(venom.discordGate?.communityVerified, true, 'Venom gate must be marked verified')
  assert.ok(venom.supportedSeasons.includes('ch4-s4'), 'Venom must cover ch4-s4')
  assert.ok(routeIds(ch4s4).includes('venom'), 'ch4-s4 must list Venom')

  // Project Omen hosts Chapter 1 Season 3 on 3.6 (CL-4019403). The card
  // installs that exact build from Omen's own archive, the same file its
  // Discord #download channel links, with the archive.org item kept as the
  // mirror fallback; a v3.x client hooks through the Cobalt legacy redirect.
  const ch1s3 = season('ch1-s3')
  assert.equal(ch1s3.version, '3.6', 'ch1-s3 must install the build Omen runs')
  assert.equal(ch1s3.buildVersion, '3.6')
  assert.equal(
    ch1s3.downloadUrl,
    'https://cdn.omen.mp/archives/++Fortnite+Release-3.6-CL-4019403.zip',
  )
  assert.match(
    ch1s3.fallbackDownloadUrl,
    /3\.6-CL-4019403\.7z$/,
    'the fallback URL must serve the same build',
  )
  assert.equal(ch1s3.sizeBytes, 7899794896, 'the card must state the archive size it fetches')
  assert.equal(ch1s3.runtimeProfile, 'legacy', 'a v3.x client needs the Cobalt redirect')
  assert.deepEqual(
    [...new Set(routeIds(ch1s3))],
    ['omen-official'],
    'ch1-s3 must route through Omen without a stale Era alternate',
  )
  const omen = providerCatalog().find((entry) => entry.id === 'omen-official')
  assert.equal(omen?.discordGate?.guildId, '1510765844404109332', 'Omen guild must stay pinned')
  assert.equal(omen?.discordGate?.inviteUrl, 'https://discord.gg/omenmp')
  assert.deepEqual(
    omen?.launcher?.executableNames,
    ['OmenLauncher.exe'],
    'Omen must name the launcher it expects, not accept oAC.exe',
  )
  assert.ok(
    omen?.launcher?.installedExecutables?.includes('%PROGRAMFILES%/Omen/OmenLauncher.exe'),
    'an installed Omen must be detected without a prior VAULTED import',
  )
  assert.equal(
    omen?.communityVerified,
    true,
    'Omen runs 3.6 (CL-4019403) and ch1-s3 now installs it, so the community is verified',
  )
  assert.equal(omen?.directLaunch, true, 'Omen keeps its community launcher route')
  assert.equal(omen?.launcherDeclared, true, 'Omen has an explicit launcher descriptor')
  assert.equal(omen?.runtime, undefined, 'Omen ships no installer VAULTED runs')
  const arc = providerCatalog().find((entry) => entry.id === 'arc')
  assert.equal(arc?.runtime, undefined)
  assert.equal(
    arc?.launcherDeclared,
    false,
    'an archive/direct-launch community must not be forced into Install Launcher',
  )
  // The served copy of the manifest must not disagree with the bundled one.
  const servedSeasons = JSON.parse(read('server/assets/builds.json')).seasons
  const servedCh1s3 = servedSeasons['ch1-s3']
  assert.equal(servedCh1s3.version, ch1s3.version, 'server/assets must serve the same build')
  assert.equal(servedCh1s3.downloadUrl, ch1s3.downloadUrl)
  assert.equal(servedCh1s3.sizeBytes, ch1s3.sizeBytes)
  const servedCh1s1 = servedSeasons['ch1-s1']
  const bundledCh1s1 = season('ch1-s1')
  assert.equal(servedCh1s1.version, bundledCh1s1.version, 'server/assets must serve the same S1 build')
  assert.equal(servedCh1s1.downloadUrl, bundledCh1s1.downloadUrl)
  assert.equal(servedCh1s1.sizeBytes, bundledCh1s1.sizeBytes)
  assert.equal(servedCh1s1.servers, undefined, 'server/assets must not serve local S1 fallbacks')
  assert.equal(servedCh1s1.onlineProvider, undefined, 'server/assets must not serve an S1 provider')
  assert.equal(servedCh1s1.archiveInstallable, true, 'server/assets must keep the S1 archive')
  assert.equal(
    servedCh1s1.onlineUnavailableMessage,
    bundledCh1s1.onlineUnavailableMessage,
    'server/assets must serve the same S1 offline explanation',
  )

  // ARC (Season 4: v4.5), SunSet (Season 5: 5.10) and VYNX (Season 11: 11.31)
  // now install the exact archive each live community runs. Their invites are
  // pinned and verified, so each card downloads and launches without the old
  // build-mismatch lock.
  for (const [seasonId, providerId, guildId, invite, version, archiveToken, primaryId] of [
    ['ch1-s4', 'arc', '1538872114537562163', 'https://discord.gg/arcogfn', '4.5', '4.5-CL-4159770', 'arc'],
    ['ch1-s5', 'sunset', '1202689889468944444', 'https://discord.gg/HRrjapjcCR', '5.10', '5.10-CL-4240749', 'sunset'],
    ['ch2-s1', 'vynx-official', '1366960510699831306', 'https://discord.gg/vynxzy', '11.31', '11.31-CL-10800459', 'eclipse-official'],
  ]) {
    const value = season(seasonId)
    assert.equal(value.version, version, `${seasonId} must install the live build`)
    assert.equal(value.buildVersion, version)
    assert.ok(value.downloadUrl.includes(archiveToken), `${seasonId} archive must match its build`)
    assert.ok(value.sizeBytes > 0, `${seasonId} needs the archive size`)
    assert.equal(value.onlineProvider?.id, primaryId, `${seasonId} must lead with ${primaryId}`)
    assert.equal(value.onlineProviders?.[0]?.id, primaryId)
    assert.ok(
      (value.onlineProviders || []).some((entry) => entry.id === providerId),
      `${seasonId} must keep ${providerId} as an alternate`,
    )
    const provider = providerCatalog().find((entry) => entry.id === providerId)
    assert.equal(provider?.discordGate?.guildId, guildId, `${providerId} guild must stay pinned`)
    assert.equal(provider?.discordGate?.inviteUrl, invite, `${providerId} invite must stay pinned`)
    assert.equal(provider?.communityVerified, true, `${providerId} must unlock its matched build`)
    assert.equal(provider?.directLaunch, true, `${providerId} keeps its community launcher route`)
    assert.equal(provider?.runtime, undefined, `${providerId} ships no installer VAULTED runs`)
  }

  // Rewind's own site now runs Chapter 4 Season 2 only. Its old Chapter 5
  // Season 1 claim was stale, so 28.30 becomes an offline archive card instead
  // of opening a server that no longer exists.
  const ch5s1 = season('ch5-s1')
  assert.equal(ch5s1.version, '28.30')
  assert.deepEqual(routeIds(ch5s1), [], 'ch5-s1 must not route to a retired Rewind season')
  assert.equal(ch5s1.onlineProvider, undefined)
  assert.equal(ch5s1.archiveInstallable, true, 'ch5-s1 must keep its archive')
  assert.equal(ch5s1.servers, undefined, 'ch5-s1 must not expose local routes')
  assert.match(ch5s1.onlineUnavailableMessage || '', /Rewind now hosts Chapter 4 Season 2/)
  assert.deepEqual(rewind.supportedSeasons, ['ch4-s2'], 'Rewind must only claim its live season')

  // Chapter 1 Season X runs on Project Neo's verified launcher. The launcher
  // installs to %LOCALAPPDATA%\NeoLauncher\current\NeoLauncher.exe (confirmed on
  // this PC, Neo 1.1.7), and its own log reports the live service build 9380822,
  // which is exactly this season's 10.40 build.
  const ch1s10 = season('ch1-s10')
  assert.equal(ch1s10.version, '10.40')
  assert.equal(ch1s10.onlineProvider?.id, 'neo', 'ch1-s10 must route through Neo')
  assert.deepEqual(
    [...new Set(routeIds(ch1s10))],
    ['neo'],
    'ch1-s10 must have exactly one verified launcher route',
  )
  assert.match(ch1s10.downloadUrl || '', /10\.40-CL-9380822/, 'Neo runs the 10.40 build')
  const neo = providerCatalog().find((entry) => entry.id === 'neo')
  assert.ok(neo?.runtime, 'Neo must ship its launcher runtime')
  assert.deepEqual(neo.supportedSeasons, ['ch1-s10'])
  assert.equal(neo.mode, 'external')
  const neoRuntime = providerRuntimeMetadata('neo')
  assert.equal(neoRuntime?.processName, 'NeoLauncher.exe')
  assert.ok(
    neoRuntime?.installedExecutables?.includes(
      '%LOCALAPPDATA%/NeoLauncher/current/NeoLauncher.exe',
    ),
    'the verified Neo install path must be first-class',
  )
  assert.match(neoRuntime?.downloadUrl || '', /^https:\/\/projectneofn\.dev\//)
  assert.equal(neoRuntime?.silentArgs?.length, 0, 'Neo shows its own setup UI; /S is ignored')

  // The old Neo/Neonite backend routes stay removed; only the verified launcher
  // may answer to a neo route id.
  for (const value of Object.values(builds.seasons)) {
    assert.equal(
      routeIds(value).some((id) => /^(?:neo-official|neonite)$/i.test(id)),
      false,
      `${value.id} routes through the removed Neo backend`,
    )
  }

  // ARC's 4.5 build uses Tellurium; only 3.x and older stay on Cobalt.
  assert.equal(providerUsesLegacyRedirect('4.5', 'ch1-s4'), false)
  assert.match(providerRuntime(providerProfile('reboot'), { legacy: true }).dll, /Cobalt\.dll$/)
}

function testEclipseAddsChapter2Season1Route() {
  // Project Eclipse is a live Chapter 2 Season 1 service (11.31). Its official
  // launcher release, status page and Discord were verified before wiring it;
  // VYNX and the verified Discord communities stay as alternates.
  const value = season('ch2-s1')
  assert.equal(value.version, '11.31')
  assert.equal(value.onlineProvider?.id, 'eclipse-official')
  assert.deepEqual(
    [...new Set(routeIds(value))],
    ['eclipse-official', 'vynx-official', 'reef', 'legacy-mp'],
    'ch2-s1 must keep Eclipse first and its verified alternates behind it',
  )
  const eclipse = providerCatalog().find((entry) => entry.id === 'eclipse-official')
  assert.ok(eclipse, 'Project Eclipse must be in the provider catalog')
  assert.equal(eclipse.mode, 'external')
  assert.equal(eclipse.launchKind, 'official')
  assert.equal(eclipse.communityVerified, true)
  assert.equal(eclipse.discordGate?.guildId, '1308064289613021245')
  assert.equal(eclipse.discordGate?.inviteUrl, 'https://discord.gg/6K6ErfMBaH')
  assert.deepEqual(eclipse.supportedSeasons, ['ch2-s1'])
  const runtime = providerRuntimeMetadata('eclipse-official')
  assert.ok(runtime, 'Eclipse must ship its official launcher runtime')
  assert.equal(runtime.processName, 'Project Eclipse.exe')
  assert.equal(runtime.installerName, 'ProjectEclipse-Setup.exe')
  assert.deepEqual(runtime.silentArgs, ['/S'])
  assert.match(
    runtime.downloadUrl,
    /^https:\/\/github\.com\/EclipseFN-dev\/launcher\/releases\/latest\/download\/ProjectEclipse-Setup\.exe$/,
  )
  assert.ok(runtime.downloadHosts.includes('github.com'))
  assert.ok(
    runtime.installedExecutables.includes('%LOCALAPPDATA%/Programs/Project Eclipse/Project Eclipse.exe'),
    'the Electron-builder per-user install path must be detected',
  )
}

function testResearchedLaunchersStayUnwired() {
  // 2026-11-23 research sweep. The community index (awesome-ogfn) lists six
  // hosted OG Fortnite projects: Stellar, Retrac, EZFN, Era, Eon and Neo.
  // Everything else found online was rejected on evidence, and none of it may
  // quietly become a green online route or an installer VAULTED runs.
  assert.equal(isBannedProvider('legacy-official'), true, 'Project Legacy must stay banned')
  assert.equal(
    providerCatalog().some((entry) => entry.id === 'legacy-official'),
    false,
    'a banned launcher must never reach the renderer',
  )
  const legacy = JSON.parse(read('resources/providers/provider.json')).providers.find(
    (entry) => entry.id === 'legacy-official',
  )
  assert.equal(legacy?.banned, true, 'Project Legacy must be marked banned in the catalog')
  assert.deepEqual(legacy?.seasons, [], 'Project Legacy owns no season')
  assert.equal(legacy?.runtime, undefined, 'Project Legacy must have no installable runtime')
  assert.match(
    legacy?.bannedReason || '',
    /Trojan:Win32\/Suschil|Defender/i,
    'the Defender detection must stay documented',
  )
  assert.ok(
    !providerRuntimeMetadata('legacy-official'),
    'no installer metadata may revive the flagged Legacy download',
  )
  for (const value of Object.values(builds.seasons)) {
    assert.equal(
      routeIds(value).includes('legacy-official'),
      false,
      `${value.id} must not route through the flagged Project Legacy launcher`,
    )
  }

  // Prototypes that only ship a Discord invite, a dead host, or an installer we
  // could not verify stay locked instead of gaining a launcher by accident.
  for (const id of ['ch1-s1', 'ch1-s3', 'ch1-s4', 'ch1-s7', 'ch3-s1', 'ch4-s4']) {
    for (const routeId of routeIds(season(id))) {
      // Era is the one verified, scanned, season-gated launcher allowed to sit
      // behind a locked Chapter 1 card: it only unlocks the season its API says
      // is live today.
      if (routeId === 'era-official') continue
      const entry = providerCatalog().find((provider) => provider.id === routeId)
      assert.ok(!entry?.runtime, `${id} must not gain an unverified installer through ${routeId}`)
    }
  }
  // Eclipse is the newly verified Chapter 2 Season 1 launcher. It is allowed a
  // runtime because its official installer, release feed and 11.31 build were
  // all checked; the other Season 1 communities stay launcherless alternates.
  const eclipse = providerCatalog().find((provider) => provider.id === 'eclipse-official')
  assert.ok(eclipse?.runtime, 'Project Eclipse must keep its verified launcher runtime')
  for (const value of Object.values(builds.seasons)) {
    assert.equal(
      routeIds(value).includes('echo') || routeIds(value).includes('legacy-official'),
      false,
      `${value.id} must not revive a banned provider`,
    )
  }

  // Only the four verified online seasons ship a companion launcher. A new
  // provider without a live status sample and a clean installer must fail here.
  const runtimeSeasons = new Set()
  for (const entry of providerCatalog()) {
    if (!entry.runtime) continue
    for (const seasonId of entry.supportedSeasons || []) runtimeSeasons.add(seasonId)
  }
  assert.deepEqual(
    [...runtimeSeasons].sort(),
    [
      'ch1-s10',
      'ch1-s2',
      'ch1-s6',
      'ch2-s1',
      'ch2-s2',
      'ch2-s4',
      'ch2-s5',
      'ch2-s7',
    ],
    'runtime metadata may only claim seasons that a live provider actually hosts',
  )
}

function testLawinServerBan() {
  // Reboot runs its own launcher and default local backend outside VAULTED,
  // even though its server browser can join remote game servers. No season may
  // offer it as an online route, and no launch entry point may start it.
  assert.equal(BANNED_PROVIDER_IDS.has('reboot-official'), true)
  assert.equal(BANNED_PROVIDER_IDS.has('reboot'), true)
  assert.equal(BANNED_PROVIDER_IDS.has('echo'), true, 'the malicious Echo installer must stay banned')

  // Echo's SFX embeds echo.vbs/echo.bat. The batch disables Defender,
  // downloads a payload and creates a SYSTEM scheduled task; it must never run.
  const echoCatalog = JSON.parse(read('resources/providers/provider.json')).providers.find(
    (entry) => entry.id === 'echo',
  )
  assert.equal(echoCatalog?.banned, true)
  assert.deepEqual(echoCatalog?.seasons, [])
  assert.match(echoCatalog?.bannedReason || '', /WinRAR SFX|malicious|SYSTEM scheduled task/i)
  assert.match(echoCatalog?.bannedReason || '', /Malwarebytes/i, 'the Malwarebytes report must stay documented')
  assert.match(
    echoCatalog?.bannedReason || '',
    /prl-us\.kryptex\.network/i,
    'the observed Kryptex mining pool must stay documented',
  )
  assert.deepEqual(
    [...new Set(routeIds(season('ch1-s3')))],
    ['omen-official'],
    'ch1-s3 routes through Omen without a stale Era alternate',
  )
  const sunset = providerCatalog().find((entry) => entry.id === 'sunset')
  assert.ok(sunset, 'the SunSet replacement is missing from the provider catalog')
  assert.equal(sunset.launchKind, 'discord')
  assert.equal(sunset.runtime, undefined, 'SunSet must not install a companion launcher')
  assert.equal(
    /(?:^|[/:@])(?:127\.0\.0\.1|localhost|\[::1\])(?:[/:]|$)/i.test(sunset.backendUrl || ''),
    false,
    'SunSet must be hosted online, never loopback/local',
  )
  const community = JSON.parse(read('resources/providers/community.json'))
  const communityProviders = community.endpoints.flatMap((endpoint) =>
    Object.values(endpoint.providerMap || {}),
  )
  assert.equal(
    communityProviders.some((entry) => entry.id === 'echo'),
    false,
    'the community directory must not advertise Echo',
  )
  const safety = read('electron/installerSafety.cjs')
  assert.match(safety, /Setup\\s\*=\\s\*/, 'the SFX scanner must read the WinRAR Setup command')
  assert.match(safety, /assertInstallerSafe/)
  assert.match(safety, /RarSFX|WinRAR SFX/, 'the block must identify script-driven SFX installers')
  const wshSample = "Add-MpPreference -ExclusionPath 'C:\\ProgramData\\System'; schtasks /Create"
  const installerSafety = require('../electron/installerSafety.cjs')
  assert.match(wshSample, installerSafety.DANGEROUS_SCRIPT)
  assert.match(
    installerSafety.inspectionFailureReason('ERROR: contains a virus or potentially unwanted software'),
    /Defender.*malicious/i,
    'a Defender-blocked installer must report a real security reason',
  )
  assert.match(read('electron/providerRuntime.cjs'), /assertInstallerSafe\(installer/, 'installers must be inspected before execution')
  assert.match(read('electron/providerRuntime.cjs'), /startWindowsScriptHostGuard\(wshLog/, 'installer spawns must guard Windows Script Host')
  assert.match(read('electron/hiddenWindows.cjs'), /blocked ' \+ \$_\.ProcessName/, 'the WSH guard must log blocked scripts')
  assert.equal(
    providerCatalog().some((provider) => isBannedProvider(provider.id)),
    false,
    'the UI catalog must not expose a banned provider',
  )
  assert.equal(
    providerCatalog().some((provider) =>
      /(?:^|[/:@])(?:127\.0\.0\.1|localhost|\[::1\])(?:[/:]|$)/i.test(provider.backendUrl || ''),
    ),
    false,
    'no online provider may point at a loopback backend',
  )

  for (const value of Object.values(builds.seasons)) {
    for (const id of routeIds(value)) {
      assert.equal(isBannedProvider(id), false, `${value.id} still routes through banned ${id}`)
    }
  }
  const serverBuilds = JSON.parse(read('server/assets/builds.json')).seasons || {}
  for (const value of Object.values(serverBuilds)) {
    for (const id of routeIds(value)) {
      assert.equal(isBannedProvider(id), false, `${value.id} still routes through banned ${id}`)
    }
  }

  const catalog = JSON.parse(read('resources/providers/provider.json')).providers || []
  const reboot = catalog.find((entry) => entry.id === 'reboot-official')
  assert.equal(reboot?.banned, true, 'Reboot must be marked banned in the catalog')
  assert.deepEqual(reboot?.seasons, [], 'Reboot must not advertise any season')
  assert.match(
    reboot?.bannedReason || '',
    /does not launch|outside VAULTED|server browser/i,
    'the Reboot ban must describe its real backend without claiming local-only matchmaking',
  )
  for (const entry of catalog) {
    assert.equal(
      /(?:^|[/:@])(?:127\.0\.0\.1|localhost|\[::1\])(?:[/:]|$)/i.test(entry.backendUrl || ''),
      false,
      `${entry.id} points at a loopback backend`,
    )
  }

  assert.match(
    MAIN,
    /if \(isBannedProvider\(id\)\) return \{ opened: false, error: BANNED_PROVIDER_REASON \}/,
    'the external launcher handoff must reject banned providers',
  )
  assert.match(
    MAIN,
    /if \(isBannedProvider\(providerId\)\) throw new Error\(BANNED_PROVIDER_REASON\)/,
    'the managed provider launch must reject banned providers',
  )
  assert.match(
    MAIN,
    /if \(isBannedProvider\(id\)\) return null/,
    'the companion launcher must reject banned providers',
  )
  const automation = read('electron/companionAutomation.cjs')
  assert.equal(
    /dismissCompanionServerPrompt|start a local game server/i.test(MAIN + automation),
    false,
    'the local-server prompt must not be clicked or accepted anywhere',
  )
  assert.equal(
    /lawinserver|127\.0\.0\.1|localhost/i.test(automation),
    false,
    'companion automation must never interact with a local backend',
  )

  // Strict project scan: no runtime source may mention or launch the private
  // local server executable, and no prompt handler may reintroduce it.
  const runtimeRoots = ['electron', 'src', 'resources/providers', 'runtime', 'server/assets']
  const textExtensions = /\.(?:cjs|mjs|js|ts|tsx|json|ps1|cs|html|css|md)$/i
  const walk = (dir) => {
    const absolute = path.join(root, dir)
    const entries = fs.readdirSync(absolute, { withFileTypes: true, recursive: true })
    return entries
      .filter((entry) => entry.isFile() && textExtensions.test(entry.name))
      .map((entry) => path.join(entry.parentPath, entry.name))
  }
  const forbidden = []
  for (const dir of runtimeRoots) {
    for (const file of walk(dir)) {
      if (/lawinserver|start a local game server/i.test(fs.readFileSync(file, 'utf8'))) {
        forbidden.push(path.relative(root, file))
      }
    }
  }
  assert.deepEqual(forbidden, [], `local-server prompt/lawinserver remains in: ${forbidden.join(', ')}`)
  assert.equal(/lawinserver\.exe/i.test(MAIN), false, 'main must never spawn the local server')
  assert.match(
    read('src/lib/onlinePolicy.ts'),
    /'reboot-official', 'reboot', 'echo'/,
    'the renderer must keep the same ban list',
  )
}

function testOnlineRoutes() {
  // Reboot is not an online route any more: every season keeps only its live
  // public provider (EZFN, Stellar, Retrac, or a Discord community), never the
  // embedded LawinServer launcher.
  const rebootSeasons = Object.values(builds.seasons).filter((value) =>
    routeIds(value).some((id) => isBannedProvider(id)),
  )
  assert.equal(rebootSeasons.length, 0, 'a season still routes through Reboot/LawinServer')

  // EZFN and Stellar both exchange a real one-time game code, so a stale
  // pre-auth handshake gate must never block their online launch again.
  for (const id of ['ezfn', 'stellar']) {
    const provider = providerCatalog().find((entry) => entry.id === id)
    assert.ok(provider, `${id} is missing from the catalog`)
    assert.notEqual(
      provider.launchHandshakePending,
      true,
      `${id} must not be gated before its exchange-code launch`,
    )
    assert.ok(['deeplink', 'embedded_web', 'oauth'].includes(provider.auth))
  }
  // Every online season installs its real Fortnite season build. An official
  // launcher with a build API fetches its own; verified communities and
  // EZFN/Stellar use their exact official build archive.
  const retracCatalog = providerCatalog().find((entry) => entry.id === 'retrac-official')
  assert.equal('ownsBuild' in (retracCatalog?.runtime || {}), false)
  assert.ok(
    !read('electron/onlineProviders.cjs').includes('ownsBuild'),
    'the catalog must not expose an ownsBuild shortcut',
  )
  const app = read('src/App.tsx')
  assert.ok(!app.includes('ownsBuild'), 'Start must not consult an ownsBuild shortcut')
  assert.match(
    app,
    /if \(!installed\[build\.id\]\) \{\r?\n\s*if \(activeRuntime\?\.required && !activeRuntime\.installed\)/,
    'every online season must install its runtime and download its build first',
  )
  assert.match(
    app,
    /if \(automaticExternal && !installed\[build\.id\]\)/,
    'an auto-selected external launcher must wait for the season build',
  )
  // Data lock: every online card has a real archive or provider build to fetch,
  // so requiring that download can never strand an online season.
  const onlineSeasons = Object.values(
    JSON.parse(read('src/assets/builds.json')).seasons || {},
  ).filter((season) => season.onlineProvider || season.onlineProviders)
  assert.ok(onlineSeasons.length > 0, 'no online seasons were found')
  for (const season of onlineSeasons) {
    assert.ok(
      season.downloadUrl || season.providerBuild,
      `${season.id} is online but has no real build source to download`,
    )
  }
  assert.ok(
    !read('src/components/ActiveBuildCard.tsx').includes('ownsBuild'),
    'the card must always show the download step for a missing build',
  )

  const auth = read('electron/providerAuth.cjs')
  assert.match(auth, /config\.id === 'ezfn'/, 'EZFN lost its exchange-code handshake')
  assert.match(auth, /config\.id === 'stellar'/, 'Stellar lost its exchange-code handshake')

  // Every companion launcher opens visibly and stays open after Play. The
  // Play click itself still posts mouse messages straight to its Flutter view,
  // so no synthetic cursor or foreground input is used.
  const openAt = MAIN.indexOf('async function openProviderLauncherEntry(')
  const launchAt = MAIN.indexOf('async function launchOnlineProvider(', openAt)
  assert.ok(openAt > 0 && launchAt > openAt, 'the external launcher handoff is missing')
  const externalHandoff = MAIN.slice(openAt, launchAt)
  assert.match(
    externalHandoff,
    /registerProviderLauncher\(id, launch\.child, \{[\s\S]{0,300}?\}\)[\s\S]{0,900}?showCompanionLauncherProcess\(\s*launch\.child\.pid[\s\S]{0,900}?startCompanionSessionMonitor\(id, current\)/,
    'an external launcher must be shown and tracked for the game session',
  )
  assert.doesNotMatch(
    MAIN,
    /startCompanionWindowHider|stopCompanionWindowHider|companionWindowHiders/,
    'there must be no hidden-launcher machinery left',
  )
  const companionAt = MAIN.indexOf('async function startCompanionLauncher(')
  assert.ok(companionAt > 0, 'the managed companion launcher start is missing')
  assert.match(
    MAIN.slice(companionAt, companionAt + 2600),
    /showCompanionLauncherProcess\(child\.pid/,
    'a managed companion launcher must open visibly',
  )
  assert.match(
    MAIN.slice(companionAt, companionAt + 2600),
    /visible: shown\.visible/,
    'a managed companion launcher must report whether its window is visible',
  )
  assert.doesNotMatch(
    MAIN.slice(companionAt, companionAt + 2200),
    /startHiddenWindowWatcher/,
    'a managed companion launcher must never be hidden again',
  )

  // A launcher that dies on startup (half-uninstalled) must never be reported
  // as a running season: Start has to notice the early exit and repair the
  // install once through the provider's own setup.
  assert.match(MAIN, /const EXTERNAL_LAUNCH_STABILITY_MS = 400/)
  assert.match(
    MAIN,
    /function spawnExternalLauncher\(executable, args, options = \{\}\)/,
    'the external launcher must receive the hidden bridge/folder handoff',
  )
  const handoff = MAIN.slice(
    MAIN.indexOf('async function openProviderLauncherEntry('),
    MAIN.indexOf('async function launchOnlineProvider(', MAIN.indexOf('async function openProviderLauncherEntry(')),
  )
  assert.equal(
    /child\.once\('spawn', \(\) => resolve\(true\)\)/.test(handoff),
    false,
    'an external launcher must be verified alive instead of assumed started',
  )
  assert.match(
    handoff,
    /startProviderLauncherVisibly\(\s*launcherCandidates,\s*args,\s*repairRuntime,\s*launcherNames,\s*preferredPid,?\s*\)/,
    'the runtime handoff must pass the already-running Eon PID so Play adopts it',
  )
  assert.match(
    handoff,
    /const launcherCandidates = installedExecutables\(runtimeMetadata\)/,
    'a broken leftover install must not hide the working one',
  )
  assert.match(handoff, /const already = await adoptRunning\(\)/)
  const spawnHelper = MAIN.slice(
    MAIN.indexOf('function spawnExternalLauncher('),
    MAIN.indexOf('async function openProviderLauncherEntry('),
  )
  assert.match(
    spawnHelper,
    /windowsHide: true/,
    'an external launcher must launch without a flashing console window',
  )
  assert.match(
    spawnHelper,
    /void showCompanionLauncherProcess\(earlyPid/,
    'the launcher window must be shown on spawn',
  )
  assert.doesNotMatch(
    spawnHelper,
    /hideCompanionLauncher\(earlyPid\)/,
    'the launcher must never be hidden during its startup wait',
  )
  const automation = read('electron/companionAutomation.cjs')
  assert.match(
    automation,
    /ShowWindow\(\$top, 9\)[\s\S]{0,300}?SetForegroundWindow\(\$top\)/,
    'showing a launcher must restore it on screen and focus it',
  )
  assert.doesNotMatch(
    automation,
    /ShowWindow\(\$top, 0\)|Hide-VaultedTopWindow|GetWindowLong/,
    'there must be no code path that hides a launcher window',
  )
  assert.match(automation, /GetClassName/, 'the automation must target the Flutter view')
  assert.match(automation, /FLUTTERVIEW/, 'mouse messages must go to FLUTTERVIEW')
  assert.match(automation, /PostMessage\(\$view, 0x0201/, 'Play must be a direct message click')
  for (const banned of ['SetCursorPos', 'mouse_event', 'SetWindowPos($h, [IntPtr]::new(-1)']) {
    assert.equal(
      automation.includes(banned),
      false,
      `companion automation must not use visible input: ${banned}`,
    )
  }
  // The hidden Play click must never take focus. Only the explicit community
  // launch (showScript) may foreground the launcher for its one-time sign-in.
  const clickBody = automation.slice(
    automation.indexOf('function clickScript('),
    automation.indexOf('/**\n * A launcher can restore', automation.indexOf('function clickScript(')),
  )
  assert.equal(
    clickBody.includes('SetForegroundWindow'),
    false,
    'the Play click must not steal foreground with synthetic input',
  )
  assert.doesNotMatch(
    clickBody,
    /Hide-VaultedTopWindow|hideCompanionLauncher|ShowWindow/,
    'the Play click must not hide the launcher the player opened',
  )
  assert.match(read('electron/providerRuntime.cjs'), /\n  installedExecutables,\n/)
  assert.match(handoff, /alreadyRunning: true/)
  assert.match(handoff, /forceInstall: true/)
  assert.match(
    handoff,
    /closed immediately after it started/,
    'an early launcher exit must be reported to the player',
  )
  assert.match(read('electron/providerRuntime.cjs'), /options\.forceInstall !== true/)
  assert.match(
    read('src/App.tsx'),
    /setLaunchFailure\(\{ id: build\.id, message \}\)/,
    'a failed launcher handoff must surface on the card',
  )

  // Every DLL a launcher needs is staged inside that launcher's own download
  // step, so Play never prepares files at launch time.
  const providers = read('electron/onlineProviders.cjs')
  assert.match(providers, /async function stageProviderDlls\(options = \{\}\)/)
  assert.match(providers, /const STAGED_RUNTIME_DLLS = \['Tellurium\.dll', 'Cobalt\.dll', 'Memory\.dll'\]/)
  assert.match(providers, /\n  stageProviderDlls,\n/)
  const prepareHandler = MAIN.slice(
    MAIN.indexOf("ipcMain.handle('arc:provider-prepare'"),
    MAIN.indexOf("ipcMain.handle('arc:provider-builds'"),
  )
  assert.match(prepareHandler, /const staged = await stageSeasonLauncherDlls\(id\)/)
  assert.match(
    prepareHandler,
    /cached: true, dlls \}/,
    'prepare must report the DLLs it staged',
  )
  const installHandler = MAIN.slice(
    MAIN.indexOf("ipcMain.handle('arc:install-provider-runtime'"),
    MAIN.indexOf("ipcMain.handle('arc:provider-catalog'"),
  )
  assert.ok(
    installHandler.indexOf("phase: 'dlls'") < installHandler.indexOf('await ensureProviderRuntime('),
    'the launcher download must stage DLLs before the installer runs',
  )
  assert.match(
    installHandler,
    /const stagedAfter = await stageSeasonLauncherDlls\(id\)/,
    'a launcher may only be ready after its DLLs are verified',
  )
  assert.ok(
    installHandler.indexOf('stagedAfter') < installHandler.indexOf("phase: 'done'"),
    'the done event must follow the DLL verification',
  )
  assert.match(MAIN, /async function stageSeasonLauncherDlls\(providerId = ''\)/)
  assert.match(
    MAIN,
    /async function stageCoreRuntimeDlls\(\)/,
    'Cobalt lives in the shared providers runtime and must be staged too',
  )
  assert.match(MAIN, /await stageCoreRuntimeDlls\(\)/)
  assert.match(MAIN, /if \(report\.missing\.length > 0\) \{/)
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /Staging required DLLs \(Tellurium, Cobalt, Memory\)…/,
    'the launcher download card must show the DLL staging step',
  )

  // Hub rule: a local profile is never a season destination. EZFN Hybrid is a
  // lobby-only cosmetic tool, so its former seasons are Online Unavailable: the
  // archive stays known, but the card greys and locks Download/Play.
  const hybridCatalog = providerCatalog().find((entry) => entry.id === 'ezfn-hybrid')
  assert.equal(hybridCatalog?.mode, 'download', 'ezfn-hybrid must stay a local profile')
  assert.equal(hybridCatalog?.auth, 'none')
  const localOnlySeasons = [
    'ch5-s2',
    'ch5-s3',
    'ch5-s4',
    'ch5-remix',
    'ch6-s1',
    'ch6-s2',
    'ch6-s3',
    'ch6-s4',
    'ch6-mini1',
    'ch6-mini2',
    'ch7-s1',
    'ch7-s2',
    'ch7-s3',
    'ch7-s4',
    'ch7-mini1',
  ]
  for (const id of localOnlySeasons) {
    const value = season(id)
    assert.equal(value.onlineProvider, undefined, `${id} must not route to a local profile`)
    assert.equal(value.onlineProviders, undefined, `${id} must not route to a local profile`)
    assert.ok(value.downloadUrl, `${id} must keep its archive for a future real launcher`)
  }

  // No season may route through a local/download engine at all. Every route is
  // a real remote project: a live backend or an official launcher.
  for (const value of Object.values(builds.seasons)) {
    for (const id of routeIds(value)) {
      const provider = providerCatalog().find((entry) => entry.id === id)
      assert.ok(provider, `${value.id} routes to ${id}, which is not a bundled provider`)
      assert.notEqual(provider.mode, 'download', `${value.id} routes through the local ${id} profile`)
      assert.equal(provider.global, true, `${value.id} routes through a non-global ${id} profile`)
    }
  }

  // Hub availability: a verified launcher-backed season is playable (and its
  // download unlocks) even though its badge stays LAUNCHER rather than ONLINE.
  const appHub = read('src/App.tsx')
  const playModeSource = read('src/lib/playMode.ts')
  assert.match(playModeSource, /export function onlineIsPlayable\(/)
  assert.match(playModeSource, /export function onlineHasRoute\(/)
  assert.match(
    playModeSource,
    /mode\.availability !== 'unsupported' && mode\.availability !== 'directory'/,
    'the Online tab must not count a directory-only row as an online route',
  )
  assert.match(
    playModeSource,
    /configuredRoute \|\| onlineIsPlayable\(mode\)/,
    'the Online tab must still count configured routes and playable routes',
  )
  assert.match(
    playModeSource,
    /export function onlineHasRoute[\s\S]{0,400}?onlineIsUnavailable\(mode\)\) return false/,
    'the Online tab must not list a season whose only card state is ONLINE UNAVAILABLE',
  )
  assert.match(
    playModeSource,
    /hasLiveStatus\s*\?\s*'directory'/,
    'a directory may only become an availability route when it reports live players or servers',
  )
  assert.match(playModeSource, /onlineIsLive\(mode\) \|\|/)
  assert.match(
    playModeSource,
    /mode\.externalAvailable === true \|\|\r?\n\s*mode\.communityAvailable === true/,
    'a verified community route is playable too',
  )
  const card = read('src/components/ActiveBuildCard.tsx')
  assert.match(card, /onlineIsPlayable\(playMode\)/, 'a launcher-backed season must unlock its download')
  assert.match(
    appHub,
    /onlineIsPlayable\(playModes\[build\.id\]\)/,
    'Start must treat a real launcher route as a playable online season',
  )
  // Picking a launcher-backed season prepares that launcher automatically.
  assert.match(appHub, /const autoRuntimePrep = useRef<Set<string>>\(new Set\(\)\)/)
  assert.match(
    appHub,
    /autoRuntimePrep\.current\.add\(activeCompanionProviderId\)[\s\S]{0,80}void handleInstallRuntime\(\)/,
    'selecting a launcher-backed season must install its real launcher',
  )
  // Launcher downloads retry transient failures with the same headers.
  const runtimeSource = read('electron/providerRuntime.cjs')
  const downloadSource = read('electron/installerDownload.cjs')
  assert.match(runtimeSource, /require\('\.\/installerDownload\.cjs'\)/, 'launcher downloads use the resilient transport')
  assert.match(downloadSource, /const DOWNLOAD_ATTEMPTS = 8/)
  assert.match(downloadSource, /for \(let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt \+= 1\)/)
  assert.match(downloadSource, /'user-agent': USER_AGENT/, 'launcher downloads keep a browser identity header')
  assert.match(downloadSource, /headers\.range = `bytes=\$\{offset\}-/, 'launcher retries request only the missing bytes')
}

function testProviderIsolation() {
  const catalog = providerCatalog()
  const ids = catalog.map((provider) => provider.id)
  assert.equal(new Set(ids).size, ids.length, 'duplicate provider ids would merge two seasons')
  const managed = catalog.filter(
    (provider) => provider.mode !== 'external' && provider.auth && provider.auth !== 'none',
  )
  const backends = managed.map((provider) => provider.backendUrl).filter(Boolean)
  assert.equal(
    new Set(backends).size,
    backends.length,
    'two managed providers share one backend URL; their login paths would collide',
  )
  // Every managed provider keeps its own auth mode and no inherited value.
  for (const provider of managed) {
    assert.ok(
      ['oauth', 'deeplink', 'embedded_web'].includes(provider.auth),
      `${provider.id} lost a supported login mode`,
    )
  }
}

/**
 * Discord-only communities ship no launcher application. Their seasons must
 * launch through VAULTED's own direct path (redirect DLL + live public server)
 * instead of stopping on "has no launcher installed on this PC".
 */
function testDiscordOnlyDirectLaunch() {
  const catalog = providerCatalog()
  const directIds = [
    'arc',
    'slurp',
    'reef',
    'legacy-mp',
    'horizon',
    'sunset',
    'rewind-official',
    'omen-official',
    'vynx-official',
    'chapter-og',
    'evo',
    'venom',
    'era-season-1',
  ]
  for (const id of directIds) {
    const entry = catalog.find((provider) => provider.id === id)
    assert.ok(entry, `${id} is missing from the provider catalog`)
    assert.equal(entry.directLaunch, true, `${id} must launch directly instead of opening a launcher`)
    assert.equal(entry.mode, 'external', `${id} mode changed`)
    assert.ok(!entry.runtime, `${id} must not require a companion runtime`)
    assert.ok(entry.discordGate, `${id} lost its Discord gate`)
    const profile = providerProfile(id)
    assert.equal(profile.directLaunch, true, `${id} profile lost its direct-launch flag`)
  }
  // Launcher-backed and managed communities keep their existing route.
  for (const id of [
    'eon',
    'hydro',
    'interloop',
    'retrac-official',
    'era',
    'ezfn',
    'stellar',
  ]) {
    const entry = catalog.find((provider) => provider.id === id)
    assert.ok(entry, `${id} is missing from the provider catalog`)
    assert.notEqual(entry.directLaunch, true, `${id} must keep its existing launch route`)
  }

  const APP = read('src/App.tsx')
  assert.match(APP, /provider\.directLaunch !== true/, 'Auto must not hand a launcherless season to a launcher')
  assert.match(
    APP,
    /if \(provider\.directLaunch === true\) \{/,
    'the external branch must join a live server for these communities',
  )
  assert.match(APP, /globalTarget && globalTarget\.directLaunch !== true \? globalTarget : null/)
  assert.match(
    APP,
    /No live \$\{build\.season\.label\} server is online right now\./,
    'the failure for these seasons must be about live servers, not a launcher',
  )
  const guardAt = MAIN.indexOf('if (profile.directLaunch === true) {')
  assert.ok(guardAt > 0, 'main has no direct-launch guard')
  assert.doesNotMatch(
    MAIN.slice(guardAt, guardAt + 500),
    /install its launcher/,
    'the direct-launch guard must not ask the player to install a launcher',
  )

  // A verified, installed Discord-only season runs the ordinary VAULTED direct
  // path: the injector plus the redirect DLL selected for ARC's 4.5 build and
  // the live public server as its join target.
  assert.equal(season('ch1-s4').onlineProvider.id, 'arc')
  assert.equal(
    routeIds(season('ch1-s4')).includes('era-official'),
    false,
    'Era may only be attached to the one season its live service hosts',
  )
  assert.match(MAIN, /ipcMain\.handle\('arc:launch-build'/, 'the direct launch IPC is missing')
  assert.match(MAIN, /legacy \? legacyRedirectDllPath\(\) : path\.join\(runtimeRoot\(\), 'Tellurium\.dll'\)/)
  assert.match(APP, /await launchBuild\(/, 'the direct launch is not reachable from Play')
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /Ready — Play Season joins a live \$\{season\.label\} server\./,
    'the card still promises a launcher for these seasons',
  )
}

/**
 * The session stability layer: stale helpers are cleared before a launch, the
 * account token is rotated at launch and during the whole game session, and a
 * backend drop is logged with its exact close code.
 */
function testSessionStability() {
  assert.match(MAIN, /async function cleanupStaleSessionHelpers\(providerId = ''\)/)
  assert.match(
    MAIN,
    /if \(!\(await anyFortniteClientRunning\(\)\)\) \{\r?\n\s*for \(const pid of await processPidsByImage\(\['VaultedInjector\.exe'\]\)\)/,
    'a stale injector must only be cleaned while no client is running',
  )
  assert.match(
    MAIN,
    /if \(cleaned\.length > 0\) \{\r?\n\s*console\.log\(`\[VAULTED\] Pre-launch session cleanup/,
  )
  const providerLaunch = MAIN.slice(
    MAIN.indexOf('async function launchOnlineProvider('),
    MAIN.indexOf('function privateIpAddress('),
  )
  assert.match(
    providerLaunch,
    /attachCompanionGameProcess\(providerId, launched\.pid\)/,
    'the managed launch must bind the real client PID to the launcher monitor',
  )
  assert.match(
    providerLaunch,
    /await cleanupStaleSessionHelpers\(providerId\)/,
    'the managed launch must clear stale helpers first',
  )
  const directLaunchStart = MAIN.indexOf("ipcMain.handle('arc:launch-build'")
  const directLaunch = MAIN.slice(directLaunchStart, directLaunchStart + 1500)
  assert.match(
    directLaunch,
    /await cleanupStaleSessionHelpers\(\)/,
    'the direct launch path must clear stale helpers too',
  )

  // Token rotation at launch, plus one retry after a 401/expired exchange.
  assert.match(providerLaunch, /const refreshed = await providerAuth\.refreshSession\(providerId\)/)
  assert.match(providerLaunch, /const requestExchange = \(\) =>/)
  assert.match(providerLaunch, /const expiry = sessionExpiryCode\(error\)/)
  assert.match(
    providerLaunch,
    /await providerAuth\.refreshSession\(providerId\)\r?\n\s*exchange = await requestExchange\(\)/,
  )
  assert.match(MAIN, /function sessionExpiryCode\(error\) \{/)

  // In-session heartbeat: alive for the whole client, refreshed, logged, and
  // stopped when the client exits.
  assert.match(MAIN, /const SESSION_HEARTBEAT_MS = 4 \* 60_000/)
  assert.match(MAIN, /function startProviderSessionHeartbeat\(providerId, pid, label = ''\)/)
  const heartbeat = MAIN.slice(
    MAIN.indexOf('function startProviderSessionHeartbeat('),
    MAIN.indexOf('function stopProviderSessionHeartbeat('),
  )
  assert.match(heartbeat, /await providerAuth\.refreshSession\(id\)/)
  assert.match(heartbeat, /if \(!processAlive\(state\.pid\)\)/)
  assert.match(heartbeat, /send\('arc:provider-session-expired'/, 'an expired session must be reported')
  assert.match(heartbeat, /state\.timer = setInterval\(\(\) => void tick\(\), SESSION_HEARTBEAT_MS\)/)
  assert.match(providerLaunch, /startProviderSessionHeartbeat\(providerId, launched\.pid, profile\.label\)/)
  assert.match(
    providerLaunch,
    /attachCompanionGameProcess\(providerId, launched\.pid\)[\s\S]{0,700}startProviderSessionHeartbeat\(providerId, launched\.pid/,
  )
  assert.match(providerLaunch, /stopProviderSessionHeartbeat\(providerId, 'game process exited'\)/)

  // Exact WebSocket close codes are always logged.
  assert.match(
    read('electron/providerAuth.cjs'),
    /gateway socket closed: code=\$\{code \?\? 'none'\} reason=\$\{closeReason \|\| 'none'\}/,
  )

  // The renderer hears about an expired session instead of silently failing.
  assert.match(read('electron/preload.cjs'), /onProviderSessionExpired: \(callback\) =>/)
  assert.match(read('src/lib/launch.ts'), /export function subscribeProviderSessionExpired\(/)
  assert.match(read('src/App.tsx'), /subscribeProviderSessionExpired\(\(payload\) => \{/)
  assert.match(read('src/App.tsx'), /session expired`/)
}

function testAutoFixWiring() {
  const app = read('src/App.tsx')
  const main = read('electron/main.cjs')
  const topbar = read('src/components/TopBar.tsx')
  const view = read('src/components/AutoFixView.tsx')
  assert.match(main, /ipcMain\.handle\('arc:autofix-scan'/, 'Auto-Fix scan IPC is missing')
  assert.match(main, /ipcMain\.handle\('arc:autofix-repair'/, 'Auto-Fix repair IPC is missing')
  assert.match(main, /await ensureRuntimeInstalled\(\)/, 'Auto-Fix must restore runtime files')
  assert.match(main, /await stageSeasonLauncherDlls\(providerId\)/, 'Auto-Fix must stage DLLs')
  assert.match(main, /ensureProviderRuntime\(providerId, metadata,/, 'Auto-Fix must repair launchers')
  assert.match(app, /const preLaunchAutoFix = useCallback/, 'the pre-launch check is missing')
  assert.match(
    app,
    /if \(!\(await preLaunchAutoFix\(build\)\)\) return/,
    'Play must use the pre-launch Auto-Fix check',
  )
  assert.match(app, /<AutoFixView/, 'the Auto-Fix tab is not rendered')
  assert.match(app, /view === 'autofix'/, 'the Auto-Fix view state is missing')
  assert.match(topbar, /Auto-Fix<\/span>/, 'the top navigation lost Auto-Fix')
  assert.match(view, /Auto-Fix Everything/, 'Auto-Fix must offer one-click repair')
  assert.match(view, /Fix season/, 'Auto-Fix must repair a single season')
  // Local play stays removed: Auto-Fix only repairs real online seasons.
  assert.match(app, /onlineIsPlayable\(playModes\[build\.id\]\)/)
  assert.equal(/127\.0\.0\.1|localhost/i.test(view), false, 'Auto-Fix must not add a local route')
  const autoFix = require('../electron/autoFix.cjs')
  assert.equal(autoFix.isTempFile('build.7z.part'), true)
  assert.equal(autoFix.isTempFile('build.7z.part.json'), true, 'resume metadata is a temp file')
  assert.equal(autoFix.isTempFile('pakchunk0-WindowsClient.pak'), false)
  assert.equal(autoFix.isLockFile('Fortnite.lock'), true)
  assert.equal(autoFix.isLockFile('pakchunk0.sig'), false)
}

function testCardStates() {
  const playMode = read('src/lib/playMode.ts')
  assert.match(playMode, /ONLINE_UNAVAILABLE_LABEL = 'ONLINE UNAVAILABLE'/)
  assert.match(playMode, /availability === 'launcher'/)
  const card = read('src/components/ActiveBuildCard.tsx')
  assert.match(card, /onlineIsUnavailable/)

  // The setup is an explicit three-stage gate: install the launcher, install
  // the season, then play. The launcher step must replace Download/Play when
  // the executable is missing, including for an already-installed build.
  assert.match(card, /launcherSetup && !launcherSetup\.installed/, 'the launcher step must have its own action')
  assert.match(
    card,
    /`Install \$\{launcherSetup\.label\}`/,
    'the launcher action must name the launcher',
  )
  assert.equal(
    (card.match(/launcherSetup\??\.onInstall\(\)/g) || []).length,
    1,
    'only the primary action may open the launcher installer',
  )
  assert.match(card, /1 · Launcher/, 'the card must show step 1 as the launcher')
  assert.match(card, /2 · Season/, 'the card must show step 2 as the season')
  assert.match(card, /3 · Play/, 'the card must show step 3 as play')
  assert.match(
    card,
    /!archived &&[\s\S]{0,160}launcherGateActive[\s\S]{0,120}launcherChecking[\s\S]{0,120}\(state === 'ready' \|\| state === 'error'\)/,
    'a ready build with a missing launcher must keep the setup gate visible',
  )
  assert.match(
    card,
    /const launcherGateActive =\r?\n\s*launcherRequired &&\r?\n\s*!launcherReady &&\r?\n\s*!launcherChecking &&\r?\n\s*\(state === 'missing' \|\| state === 'ready' \|\| state === 'error'\)/,
    'the launcher gate must never replace Stop or an in-flight download',
  )
  assert.match(
    card,
    /launcherReady && isInstalled \? 'text-emerald-300' : 'text-fog'/,
    'step 2 cannot complete before the launcher does',
  )
  assert.match(
    card,
    /Checking launcher…/,
    'the setup action must show a checking state before detection answers',
  )
  assert.match(card, /label: 'Play Season'/, 'the final stage must be named Play Season')
  assert.match(
    card,
    /if \(!launcherBusy && !launcherChecking\) launcherSetup\.onInstall\(\)/,
    'the setup rail must own the single launcher-install action',
  )
  assert.match(
    read('src/App.tsx'),
    /launcherSetup=\{activeLauncherSetup\}/,
    'the season card must receive the resolved launcher step',
  )
  assert.match(
    read('src/App.tsx'),
    /const handleInstallLauncher = useCallback/,
    'the launcher step must be wired to a real install handler',
  )
  assert.match(
    read('src/App.tsx'),
    /if \(activeLauncherSetup && !activeLauncherSetup\.installed\)[\s\S]{0,120}activeLauncherSetup\.onInstall\(\)/,
    'Play must not run before the launcher exists',
  )
  assert.match(
    read('electron/main.cjs'),
    /function providerLauncherAlias\(id\)/,
    'pinned season routes must resolve their project launcher',
  )

  // A verified Discord community hosts its season on its own launcher, so the
  // card may never fall back to the "working hard to get this season online"
  // copy for it and its dropdown keeps a green ONLINE · DISCORD pill.
  assert.match(
    playMode,
    /mode\.externalAvailable \|\| mode\.communityAvailable/,
    'a verified community must not be reported as unavailable',
  )
  assert.match(playMode, /export function communityHostedMessage/)
  assert.match(card, /communityHostedMessage\(communityHostLabel\)/)
  assert.match(card, /communityHosted\s*\?\s*'ONLINE · DISCORD'/)
  assert.match(card, /serverBadge === 'ONLINE · DISCORD'/, 'the dropdown community pill must be green')
  assert.match(card, /Discord communities · this season/, 'every mapped community must be listed')
  assert.match(card, /communityGates\.map/, 'alternate communities must render individually')
  assert.match(card, /openDiscordInvite\(gate\.inviteUrl\)/, 'each row must open its own invite')

  // The card's version is the season it maps to; the folder may still hold an
  // older build. Play must read the folder's own marker and refuse a launch
  // until the season is reinstalled on the build the card installs.
  const detector = read('electron/buildVersion.cjs')
  assert.match(detector, /'Engine', 'Build', 'Build\.version'/, 'Build.version must be read')
  assert.match(detector, /FortniteClient-Win64-Shipping\.exe/, 'the client FileVersion is the fallback')
  assert.match(detector, /async function detectBuildVersion/)
  const appSource = read('src/App.tsx')
  assert.match(appSource, /detectInstalledVersion/)
  assert.match(appSource, /sameBuildVersion\(detectedVersion, build\.version\)/)
  assert.match(appSource, /Reinstall this season to play online/)
  assert.match(appSource, /handleReinstallSeason/)
  assert.match(card, /versionMismatch/)
  assert.match(card, /onReinstallSeason/)
  assert.match(card, /Play is blocked until it is reinstalled/)
  assert.match(
    card,
    /!onlineUnavailable && communityHosted &&/,
    'the hero must show the community host, not the unavailable banner',
  )
  // Omen, ARC and VYNX host real seasons on builds VAULTED cannot install yet.
  // They keep the red pill, but the copy must name the host instead of saying
  // the owner is still working on it.
  assert.match(playMode, /export function communityLockedMessage/)
  assert.match(playMode, /communityRouteLocked =\r?\n\s*routedCommunityLabels\.length > 0/)
  assert.match(card, /playMode\?\.communityRouteLocked === true/)
  assert.match(card, /communityLockedMessage\(communityLockedLabel\)/)
  assert.match(read('src/components/BuildList.tsx'), /communityRouteLocked/)

  // The library can be reduced to every online season that is actually
  // available, including launcher-backed routes without a player-count sample.
  // A season whose card reads ONLINE UNAVAILABLE is not an online season: it
  // stays in All Seasons but must never appear in the Online tab.
  const rail = read('src/components/LibraryRail.tsx')
  assert.match(rail, /type LibraryFilter = 'all' \| 'online' \| 'installed' \| 'active'/)
  assert.match(rail, /builds\.filter\(\(build\) => onlineHasRoute\(playModes\[build\.id\]\)\)/)
  assert.match(rail, /aria-label={`Online seasons \(\$\{onlineBuilds\.length\}\)`}/)
  assert.match(rail, /filter === 'online' && visibleBuilds\.length === 0/)

  // The saved library can outlive a manifest update. Placeholders are blank
  // slots, so they must follow the current bundled build version; installed and
  // hand-linked builds keep their real version and folder.
  const sampleBuilds = read('src/lib/sampleBuilds.ts')
  assert.match(sampleBuilds, /function manifestBuildVersion\(/, 'the manifest version lookup must exist')
  assert.match(
    sampleBuilds,
    /current\.placeholder === true && version && current\.version !== version/,
    'stale saved placeholders must refresh from the bundled manifest',
  )
}

function testHestiaAddsChapter1Season2Route() {
  // Project Hestia hosts Chapter 1 Season 2 (1.11) from its own launcher.
  // SunSet advertises only the 5.10 build, so it must not unlock this card.
  const builds = JSON.parse(read('src/assets/builds.json'))
  const season = builds.seasons['ch1-s2']
  assert.equal(season.version, '1.11')
  const ids = (season.onlineProviders || []).map((provider) => provider.id)
  assert.ok(ids.includes('hestia-official'), 'ch1-s2 must offer Project Hestia')
  assert.equal(ids.includes('era-official'), false, 'Era only hosts Season 6 now')
  assert.equal(ids.includes('sunset'), false, 'SunSet no longer hosts the 1.11 build')
  assert.equal(
    season.onlineProvider.id,
    'hestia-official',
    'the verified Hestia launcher is the playable Chapter 1 Season 2 route',
  )
  const providers = JSON.parse(read('resources/providers/provider.json')).providers
  const hestia = providers.find((provider) => provider.id === 'hestia-official')
  assert.ok(hestia, 'Project Hestia must be in the provider catalog')
  assert.equal(hestia.mode, 'external')
  assert.deepEqual(hestia.seasons, ['ch1-s2'])
  // Hestia blocks every launcher below its current version, so the route must
  // pin a build the live service accepts and enforce that FileVersion on disk.
  assert.equal(hestia.runtime.version, '0.1.9')
  assert.equal(
    hestia.runtime.downloadUrl,
    'https://content-delivery-network.ogfn.org/launcher/Hestia_0.1.9_x64-setup.exe',
    'the launcher download must fetch the current Hestia installer, not the stale download page',
  )
  assert.equal(hestia.runtime.installerName, 'Hestia_0.1.9_x64-setup.exe')
  assert.equal(hestia.runtime.enforceVersion, true, 'an outdated Hestia must be replaced')
  assert.ok(
    hestia.runtime.installedExecutables.includes('%LOCALAPPDATA%/Hestia/hestia-launcher.exe'),
    'the verified Hestia install path must be detected',
  )
  assert.match(
    read('electron/onlineProviders.cjs'),
    /enforceVersion: raw\.enforceVersion === true/,
    'the catalog must carry the version-enforcement flag',
  )
  assert.match(
    read('electron/providerRuntime.cjs'),
    /metadata\.enforceVersion !== true \|\|[\s\S]{0,200}?installedVersion\.startsWith/,
    'a version-gated EXE must compare its FileVersion with the catalog release',
  )
}

function testVexAddsChapter1Season7Route() {
  // Project VEX is FortForge's Chapter 1 Season 7 project. Its vanity invite
  // resolves to the live Vex guild, whose public description names Season 7.
  // It ships no installer of its own, so VAULTED adopts its launcher from
  // Downloads. Era is not an alternate because it only hosts Season 6 now.
  const builds = JSON.parse(read('src/assets/builds.json'))
  const season = builds.seasons['ch1-s7']
  assert.equal(season.version, '7.40')
  assert.match(season.downloadUrl, /7\.40-CL-5046157/)
  assert.deepEqual(
    (season.onlineProviders || []).map((provider) => provider.id),
    ['vex-official'],
    'ch1-s7 must lead with VEX without a stale Era alternate',
  )
  assert.equal(season.onlineProvider?.id, 'vex-official')

  const providers = JSON.parse(read('resources/providers/provider.json')).providers
  const vex = providers.find((provider) => provider.id === 'vex-official')
  assert.ok(vex, 'Project VEX must be in the provider catalog')
  assert.equal(vex.mode, 'external')
  assert.equal(vex.launchKind, 'discord')
  assert.equal(vex.runtime, undefined, 'VEX must not ship an unverified installer')
  assert.equal(vex.communityVerified, true)
  assert.deepEqual(vex.seasons, ['ch1-s7'])
  assert.equal(vex.discordGate?.inviteUrl, 'https://discord.gg/vexfn')
  assert.equal(vex.discordGate?.guildId, '1547784550606831728')

  const entry = providerCatalog().find((provider) => provider.id === 'vex-official')
  assert.equal(entry?.directLaunch, true, 'VEX must use the Discord-only hidden launch path')
  assert.equal(entry?.communityVerified, true)
  assert.equal(
    /(?:^|[/:@])(?:127\.0\.0\.1|localhost|\[::1\])(?:[/:]|$)/i.test(entry.backendUrl || ''),
    false,
    'VEX must be hosted online, never loopback/local',
  )
  assert.equal(providerRuntimeMetadata('vex-official'), null)
}

function testChapter1Season1StaysOffline() {
  // Era used to be mapped to the 1.10 card, but its server is now on Season 6
  // and its launcher rejects the old build. The archive stays installable; the
  // card stays offline and never opens a dead Era Play/login path.
  const value = season('ch1-s1')
  assert.equal(value.version, '1.10')
  assert.match(value.downloadUrl, /1\.10-Cert-CL-3790078/, 'the Season 1 archive must stay 1.10')
  assert.equal(value.sizeBytes, 6591289197, 'the Season 1 archive size must stay untouched')
  assert.deepEqual(routeIds(value), [], 'ch1-s1 must have no mapped online provider')
  assert.equal(value.onlineProvider, undefined)
  assert.equal(value.onlineProviders, undefined)
  assert.equal(value.servers, undefined, 'ch1-s1 must not expose local Reboot/Carbon routes')
  assert.equal(value.archiveInstallable, true, 'ch1-s1 must keep a downloadable archive')
  assert.match(value.onlineUnavailableMessage || '', /Project Era has moved to Season 6/)
  assert.match(
    read('src/App.tsx'),
    /build\.archiveInstallable === true && seasonManifest\[key\]\?\.downloadUrl/,
    'the archive route must be explicit and source-backed',
  )
  assert.match(
    read('src/App.tsx'),
    /if \(build\.archiveInstallable === true\) return null/,
    'an archive-only season must not reattach a saved companion launcher',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /downloadMode === 'archive'/,
    'the archive download must stay enabled while Play is offline',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /!isInstalled\s*&&\s*launcherReady/,
    'the secondary download must be hidden once the season is installed',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /Download offline archive/,
    'the archive action must be labeled as offline, not as online play',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /build\.archiveInstallable !== true/,
    'archive-only cards must skip the generic missing-season setup branch',
  )
  assert.match(
    read('src/App.tsx'),
    /build\.archiveInstallable\s*\? undefined/,
    'archive installs must not persist a historical launcher id',
  )
  assert.match(
    read('src/lib/profiles.ts'),
    /options\.clearLauncher/,
    'archive installs must clear an existing launcher association',
  )
  assert.match(
    read('src/App.tsx'),
    /clearHistoricalLauncher/,
    'archive installs must ask the profile writer to clear the launcher',
  )
  assert.match(
    read('src/App.tsx'),
    /bundledSeason\?\.archiveInstallable === true/,
    'a stale live manifest must not erase the bundled archive flag',
  )
  assert.match(
    read('src/App.tsx'),
    /Archive installed/,
    'archive completion must not tell the player to press Play',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /build\.onlineUnavailableMessage \|\| ONLINE_UNAVAILABLE_MESSAGE/,
    'the card must render the season-specific offline explanation',
  )
  assert.match(
    read('src/components/BuildList.tsx'),
    /build\.onlineUnavailableMessage \|\| ONLINE_UNAVAILABLE_MESSAGE/,
    'the library row must render the season-specific offline explanation',
  )
  const eraSeason1 = providerCatalog().find((entry) => entry.id === 'era-season-1')
  assert.ok(eraSeason1, 'the historical Era Season 1 adapter must remain catalogued')
  assert.equal(eraSeason1.mode, 'external')
  assert.equal(eraSeason1.directLaunch, true, 'the direct-launch adapter keeps its old shape')
  assert.deepEqual(
    eraSeason1.supportedSeasons,
    [],
    'era-season-1 must not claim any season after 1.10 went offline',
  )
  assert.equal(COMPANION_PLAY_ADAPTERS['era-season-1'], 'era')

  const eraOfficial = providerCatalog().find((entry) => entry.id === 'era-official')
  assert.ok(eraOfficial?.liveSeason, 'era-official must keep its rotation guard')
  assert.equal(
    eraOfficial.supportedSeasons.includes('ch1-s1'),
    false,
    'era-official must not auto-route a live status sample back to Season 1',
  )
  assert.equal(eraSeason1.liveSeason, undefined, 'era-season-1 has no live season')
}

function testDiscordSeasonDownloadsItsExactArchive() {
  // Chapter 1 Season 1's host is Era's Discord community. Era's launcher only
  // advertises its rotating live build (6.21), so Download Season must fetch
  // the exact 1.10 archive and then hand that folder to Era for Play.
  const app = read('src/App.tsx')
  const card = read('src/components/ActiveBuildCard.tsx')
  const ch1s1 = season('ch1-s1')
  assert.equal(ch1s1.version, '1.10')
  assert.match(ch1s1.downloadUrl, /1\.10-Cert-CL-3790078/)
  const eraSeason1 = providerCatalog().find((entry) => entry.id === 'era-season-1')
  assert.ok(eraSeason1, 'Era Season 1 must stay in the catalog')
  assert.equal(providerRuntimeMetadata('era-season-1'), null, 'Era Season 1 has no build downloader')
  assert.equal(eraSeason1.directLaunch, true)

  // The install chooses the archive whenever its launcher cannot supply the
  // build: no runtime metadata, or a rotating launcher on another season.
  assert.match(
    app,
    /const route = seasonInstallRoute\(installProvider, key, source\)/,
    'Download Season must use the shared install-route policy',
  )
  assert.match(app, /requestDownload\(build, \{ explicit: true, providerId, mode: 'launcher' \}\)/)
  assert.equal(
    /requestDownload\(build, \{ explicit: true, providerId \}\)/.test(app),
    false,
    'every explicit install must name archive or launcher instead of relying on a default',
  )
  assert.match(app, /mode: 'archive'/)
  assert.match(app, /buildVersion: source\.buildVersion \|\| undefined/)
  // The verified downloader records the folder and its launcher, so Play is
  // still there after a restart instead of the card falling back to Download.
  assert.match(
    app,
    /rememberInstalledBuild\(\s*downloaded,\s*result\.folder,\s*launcherProviderId,/,
  )
  assert.match(
    app,
    /const saved = await rememberInstalledBuild\([\s\S]{0,300}if \(!saved\) return[\s\S]{0,260}setInstalled\(\(prev\) => \(\{ \.\.\.prev, \[build\.id\]: true \}\)\)/,
    'a downloaded build must only become installed after profiles.json is written',
  )
  assert.match(
    app,
    /setInstalled\(\(prev\) => \(\{ \.\.\.prev, \[build\.id\]: false \}\)\)/,
    'a download without a client must not leave the card installed',
  )
  // After the unpack, main starts the community launcher whose folder it is.
  assert.match(read('electron/main.cjs'), /startCompanionDownload\(\s*providerId,/)
  // Play hands the exact installed folder and executable to that launcher, so
  // Era adds the 1.10 tree instead of an empty season folder.
  assert.match(
    app,
    /window\.arc\.openProviderLauncher\(\s*provider\.id,\s*companionLaunchPayload\(build\)/,
    'Play must hand the installed folder and executable to the supplying launcher',
  )
  assert.match(
    app,
    /!isManagedBuild\(build\) \|\| isCustomExecutable\(customExecutable, ownExecutable\)/,
    'Verify & Repair must stay available for a managed install',
  )
  // The card's missing state names the real season download.
  assert.match(
    card,
    /label:\s*build\.archiveInstallable === true\s*\?\s*`Download offline archive/,
  )

  // Every still-mapped Discord-only primary route keeps a real archive to
  // install. Season 1 is deliberately absent from this list: it has no live
  // 1.10 host and must stay offline rather than open Era's dead Play path.
  assert.equal(ch1s1.onlineProvider, undefined, 'ch1-s1 must stay offline')
  assert.match(ch1s1.onlineUnavailableMessage || '', /No live Chapter 1 Season 1 server/)
  for (const id of [
    'ch1-s3',
    'ch1-s4',
    'ch1-s5',
    'ch1-s7',
    'ch4-s4',
  ]) {
    const value = season(id)
    assert.ok(value.downloadUrl, `${id} must keep a real archive for its Discord host`)
    const primaryId = value.onlineProvider?.id
    assert.ok(primaryId, `${id} must keep its host provider`)
    assert.equal(
      providerRuntimeMetadata(primaryId),
      null,
      `${id} must not pretend its Discord host ships a build downloader`,
    )
  }

  // Every season without a live host gets the exact same honest fallback as
  // Season 1: a real archive and a Locate-existing action, never Play, login,
  // a local Reboot/Carbon route, or a fake online provider.
  for (const [id, value] of Object.entries(builds.seasons)) {
    if (routeIds(value).length > 0) continue
    assert.equal(value.archiveInstallable, true, `${id} must stay archive-installable`)
    assert.equal(value.servers, undefined, `${id} must not expose local server routes`)
    assert.ok(value.downloadUrl, `${id} needs its real archive URL`)
    assert.ok(value.onlineUnavailableMessage, `${id} needs its own offline explanation`)
  }
}

/** Load a real TypeScript helper so a test checks behavior, not source text. */
function requireTypeScriptModule(relativePath) {
  const ts = require('typescript')
  const previous = require.extensions['.ts']
  require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: filename,
    }).outputText
    module._compile(output, filename)
  }
  try {
    return require(relativePath)
  } finally {
    if (previous) require.extensions['.ts'] = previous
    else delete require.extensions['.ts']
  }
}

function testCompanionLaunchPayload() {
  const { companionLaunchPayload, isCustomExecutable } = requireTypeScriptModule(
    '../src/lib/companionLaunch.ts',
  )
  const folder =
    'C:\\Users\\tommy\\AppData\\Roaming\\VAULTED Launcher\\builds\\ch1-s1\\1.10-Cert-CL-3790078\\Fortnite\\Fortnite'
  const executable = `${folder}\\FortniteGame\\Binaries\\Win64\\FortniteClient-Win64-Shipping.exe`
  const build = {
    id: 'ch1-s1',
    version: '1.10',
    path: folder,
    executable,
    season: { label: 'Chapter 1 Season 1' },
  }
  assert.deepEqual(
    companionLaunchPayload(build),
    {
      id: 'ch1-s1',
      version: '1.10',
      gameVersion: '1.10',
      name: 'Chapter 1 Season 1',
      folder,
      executable,
    },
    'Play must hand the exact nested 1.10 folder and its client to Era',
  )
  assert.equal(companionLaunchPayload({ ...build, executable: '' }), undefined)
  assert.equal(companionLaunchPayload({ ...build, path: '' }), undefined)
  // Verify & Repair must stay available on a normal managed install, whose
  // profile records the same client, and only defer to a real override.
  assert.equal(isCustomExecutable(executable, executable), false)
  assert.equal(isCustomExecutable(executable.replace(/\\/g, '/'), executable), false)
  assert.equal(isCustomExecutable('C:\\Other\\Fortnite.exe', executable), true)
  assert.equal(isCustomExecutable('', executable), false)
  assert.equal(isCustomExecutable(executable, ''), true)
}

/**
 * Online seasons are signed in by their community launcher. Play must never
 * bypass it with the raw exe: an unauthenticated 1.10 client opened Epic's
 * email/password screen, and Omen's oAC wrapper never exposed the season at
 * all. The launcher-only route is the honest one.
 */
function testDirectSeasonStart() {
  const wrapperAt = MAIN.indexOf('async function openProviderSeasonEntry(')
  assert.ok(wrapperAt > 0, 'Play needs one launcher entry point')
  const wrapper = MAIN.slice(wrapperAt, MAIN.indexOf('async function launchOnlineProvider(', wrapperAt))
  assert.match(wrapper, /openProviderLauncherEntry\(providerId, options\)/)
  assert.doesNotMatch(
    wrapper,
    /startSeasonClientDirect\(\{/,
    'Play must never bypass the community launcher with an unauthenticated client',
  )
  assert.match(
    wrapper,
    /if \(launchOptions\.signInOnly === true\) return handoff/,
    'a sign-in request must never start the game',
  )
  assert.match(wrapper, /return handoff/, 'the launcher result is returned unchanged')
  assert.match(
    MAIN,
    /async function launchOnlineProvider\(payload\)[\s\S]{0,4000}?openProviderSeasonEntry\(providerId/,
    'the online route must use the launcher entry point',
  )
  assert.match(
    MAIN,
    /ipcMain\.handle\('arc:open-provider-launcher', \(_event, providerId, options = \{\}\) =>\r?\n\s*openProviderSeasonEntry\(providerId, options\),/,
    'the season card must reach the launcher entry point',
  )
  const watchAt = MAIN.indexOf('function watchCommunityGameStart({')
  const watchBody = MAIN.slice(watchAt, MAIN.indexOf('function watchCommunityLauncherExit(', watchAt))
  assert.doesNotMatch(
    watchBody,
    /startSeasonClientDirect\(\{/,
    'the wait must not start an unauthenticated client after a launcher failure',
  )
  assert.doesNotMatch(watchBody, /directFallbackMs|directAttempted|directAt/)
  assert.match(watchBody, /companionGameWaits\.get\(id\) !== token/, 'Stop must cancel the wait')
  assert.match(watchBody, /oAC\.exe/, 'an Omen oAC session must count as the running game')
  assert.match(
    MAIN,
    /function fortniteClientProbe\(\)[\s\S]{0,900}?oAC\.exe/,
    'the shared probe must see Omen\'s anticheat-hosted client',
  )
  assert.match(
    MAIN,
    /function startCompanionSessionMonitor\(providerId, executable, buildId = ''\)/,
    'the session monitor must keep the card build id',
  )
  assert.match(
    MAIN,
    /companion: true,[\s\S]{0,300}?reason: 'client-closed'/,
    'a launcher-started game must clear its card when it exits',
  )
  assert.match(
    MAIN,
    /const requestedBuildId = String\(launchOptions\.buildId \|\| launchOptions\.id \|\| ''\)\.trim\(\)/,
    'the season card sends id, not buildId, so both names must resolve',
  )
  assert.match(MAIN, /companionBuildIds\.set\(id, requestedBuildId\)/)
  assert.match(
    MAIN,
    /if \(signInOnly && waiting\) \{[\s\S]{0,600}?showCompanionLauncherProcess\(imported\.pid/,
    'a directLaunch sign-in must show the launcher, not start the game',
  )
  // An installed external season must be startable even when its project is
  // rotated to another season; the badge may stay honest, but Play must work.
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /const installedExternalRoute = Boolean\(/,
    'the card must offer Play for an installed external season',
  )
  assert.match(APP, /const installedExternalProvider = installed\[build\.id\]/)
  assert.match(APP, /!serverSelections\[build\.id\] &&\s*installedExternalProvider/)
  assert.match(APP, /await startOnlineProvider\(build, installedExternalProvider\)/)
  // The renderer must show the season opening, not a launcher.
  assert.match(APP, /result\.gameStarted === true/, 'the card must handle a direct season start')
  assert.match(APP, /started this community season directly/, 'the toast must name the direct start')
  assert.match(APP, /id: build\.id, version: build\.version, folder: build\.path/, 'Retrac must send its season id')
  assert.doesNotMatch(APP, /Retrac is not required for this launch/, 'a direct start must not promise online play')
  assert.match(read('src/lib/companionLaunch.ts'), /\n    id: build\.id,/, 'the payload must carry the season id')
  assert.match(read('src/lib/launch.ts'), /gameStarted\?: boolean/, 'the renderer must receive the direct-start result')
}

function testInstallRoutePolicy() {
  const { seasonInstallRoute } = requireTypeScriptModule('../src/lib/installRoute.ts')
    const archive = { downloadUrl: 'https://archive.example/build.7z' }
    const discord = {
      id: 'era-season-1',
      mode: 'external',
      external: true,
      directLaunch: true,
      communityVerified: true,
    }
    const rotating = {
      id: 'era-official',
      mode: 'external',
      external: true,
      runtime: { label: 'Era' },
      liveSeason: 'ch1-s',
      live: { online: true, liveSeasonId: 'ch1-s6' },
    }
    const pinned = {
      id: 'retrac-official',
      mode: 'external',
      external: true,
      runtime: { label: 'Retrac' },
    }
    const runtimeNoLive = {
      id: 'hestia-official',
      mode: 'external',
      external: true,
      runtime: { label: 'Hestia' },
    }
    assert.equal(
      seasonInstallRoute(discord, 'ch1-s1', archive),
      'archive',
      'a Discord season installs its exact archive',
    )
    assert.equal(
      seasonInstallRoute(rotating, 'ch1-s1', archive),
      'none',
      'a launcher live on another season cannot install an old build',
    )
    assert.equal(
      seasonInstallRoute(rotating, 'ch1-s6', archive),
      'launcher',
      'the live season uses its own launcher',
    )
    assert.equal(
      seasonInstallRoute({ ...rotating, live: undefined }, 'ch1-s6', archive),
      'none',
      'an unconfirmed live state must not download a build the launcher cannot use',
    )
    assert.equal(
      seasonInstallRoute(pinned, 'ch2-s4', archive),
      'launcher',
      'a pinned official launcher uses its own installer',
    )
    assert.equal(
      seasonInstallRoute(runtimeNoLive, 'ch1-s2', archive),
      'launcher',
      'a launcher with a fixed build uses its own installer',
    )
    assert.equal(seasonInstallRoute(null, 'ch1-s4', archive), 'archive')
    assert.equal(seasonInstallRoute(null, 'ch1-s4', null), 'none')
    assert.equal(
      seasonInstallRoute(discord, 'ch1-s1', { providerBuild: { buildId: 'b' } }),
      'provider',
      'a provider-managed build syncs instead of archiving',
    )
    assert.equal(
      seasonInstallRoute(rotating, 'ch1-s6', { providerBuild: { buildId: 'b' } }),
      'provider',
    )

    // EZFN and Stellar publish their exact 12.41 build as a launcher archive,
    // not as a VAULTED manifest. Download Season fetches that official build
    // and their native online client launches it; it never points at localhost.
    const native = {
      id: 'ezfn',
      mode: 'global_live',
      auth: 'embedded_web',
      global: true,
    }
    assert.equal(
      seasonInstallRoute(native, 'ch2-s2', archive),
      'archive',
      'EZFN must download its exact official 12.41 build',
    )
    assert.equal(
      seasonInstallRoute({ ...native, id: 'stellar', auth: 'deeplink' }, 'ch2-s2', archive),
      'archive',
      'Stellar must download its exact official 12.41 build',
    )
}

/**
 * The capability split the cards depend on: official launchers with a build
 * API download their own build, while verified hosted communities and EZFN/
 * Stellar download the exact official archive VAULTED then hands to their
 * online launcher. A local/self-hosted route is never selected.
 */
function testBuildDownloadOwnership() {
  const { seasonInstallRoute } = requireTypeScriptModule('../src/lib/installRoute.ts')
  const sources = { downloadUrl: 'https://archive.example/build.7z' }
  const catalog = new Map(providerCatalog().map((provider) => [provider.id, provider]))

  for (const [seasonId, providerId] of [
    ['ch1-s2', 'hestia-official'],
    ['ch1-s10', 'neo'],
    ['ch2-s1', 'eclipse-official'],
    ['ch2-s4', 'retrac-official'],
    ['ch2-s5', 'hydro'],
    ['ch2-s7', 'eon'],
  ]) {
    const provider = catalog.get(providerId)
    assert.ok(provider, `${providerId} is missing from the provider catalog`)
    assert.equal(
      seasonInstallRoute(provider, seasonId, sources),
      'launcher',
      `${providerId} must download ${seasonId} with its own launcher`,
    )
  }

  for (const providerId of ['ezfn', 'stellar']) {
    const provider = catalog.get(providerId)
    assert.ok(provider, `${providerId} is missing from the provider catalog`)
    assert.equal(
      seasonInstallRoute(provider, 'ch2-s2', sources),
      'archive',
      `${providerId} must download its official 12.41 build archive`,
    )
  }

  // The verified Discord communities have no build downloader of their own.
  // Their exact hosted build is the archive VAULTED hands to that community
  // launcher on Play. Season 1 is no longer in this list because Era stopped
  // hosting 1.10; its archive remains installable with no Play route.
  for (const [seasonId, providerId] of [
    ['ch1-s3', 'omen-official'],
    ['ch1-s4', 'arc'],
    ['ch1-s5', 'sunset'],
    ['ch1-s7', 'vex-official'],
    ['ch4-s2', 'rewind-official'],
    ['ch4-s4', 'venom'],
  ]) {
    const provider = catalog.get(providerId)
    assert.ok(provider, `${providerId} is missing from the provider catalog`)
    assert.equal(
      seasonInstallRoute(provider, seasonId, sources),
      'archive',
      `${providerId} must install its exact hosted ${seasonId} build`,
    )
  }

  // Era's live rotation is 6.21. Seasons 8 and 9 have no community launcher and
  // Era cannot consume those builds, so they must not pretend to install.
  const era = catalog.get('era-official')
  assert.ok(era, 'Era is missing from the provider catalog')
  const eraLive6 = { ...era, live: { online: true, liveSeasonId: 'ch1-s6' } }
  for (const seasonId of ['ch1-s8', 'ch1-s9']) {
    assert.equal(
      seasonInstallRoute(eraLive6, seasonId, sources),
      'none',
      `${seasonId} must not download into a launcher that cannot consume it`,
    )
  }

  // Chapter 3 Season 1 has no verified live route: Origins' invite expired and
  // BlueOG has no verified public launcher. Choosing the card must fall back to
  // the archive path, not a dead Discord community.
  assert.equal(season('ch3-s1').onlineProvider, undefined)
  assert.equal(seasonInstallRoute(null, 'ch3-s1', sources), 'archive')

  // A local/self-hosted route is not in the catalog at all, and a missing
  // source must fall back to Add Build instead of inventing a download.
  assert.equal(seasonInstallRoute(null, 'ch1-s1', null), 'none')
  assert.equal(seasonInstallRoute(null, 'ch1-s1', sources), 'archive')
}

function testInstallSeasonRequiresExplicitClick() {
  // A season is 6-30 GB: selecting a card, pressing Start or resuming a launch
  // must never start that download. Only the Install Season button may.
  const app = read('src/App.tsx')
  assert.match(
    app,
    /options\.explicit !== true && !installed\[build\.id\] && !downloads\[build\.id\]/,
    'the download request must require an explicit install',
  )
  // Install Season must be a real install for every route. An official
  // launcher with runtime metadata still owns its live build; a Discord
  // community or a rotated-away launcher installs the exact archive instead.
  assert.match(
    app,
    /const handleInstallSeason = useCallback\(async \(\) => \{[\s\S]{0,9000}?const route = seasonInstallRoute\(installProvider, key, source\)[\s\S]{0,500}?mode: 'archive'/,
    'Install Season must download the exact archive when the launcher cannot supply it',
  )
  assert.match(
    app,
    /const handleInstallSeason = useCallback\(async \(\) => \{[\s\S]{0,9000}?requestDownload\(build, \{ explicit: true, providerId, mode: 'launcher' \}\)/,
    'Install Season must keep the official launcher handoff for a live build',
  )
  assert.match(app, /const beginDownload = useCallback\(/, 'the exact season download must exist')
  assert.match(
    app,
    /await startDownload\(build\.id, key, url, sha256, fallbackUrl/,
    'the season download must use the verified archive downloader',
  )
  assert.match(app, /const beginLauncherInstall = useCallback\(/, 'season installs must keep the launcher handoff')
  assert.match(app, /installSeasonInLauncher\(/, 'the launcher handoff must call the desktop bridge')
  assert.match(
    app,
    /rememberInstalledBuild\(downloaded, result\.folder, providerId\)/,
    'Play must stay with the launcher that supplied the downloaded folder',
  )
  assert.match(
    app,
    /launcherProviderId: providerId/,
    'the adopted folder must remember its supplying launcher',
  )
  assert.match(
    app,
    /const handleInstallSeason = useCallback\(async \(\) => \{[\s\S]{0,9000}?checkLauncherAuth\(providerId\)/,
    'Install Season must check the season launcher sign-in before downloading its live build',
  )
  assert.match(
    app,
    /handleInstallSeason[\s\S]{0,3200}openAndTrackDiscordInvite/,
    'a Discord-only season must open its community download path',
  )
  assert.match(
    app,
    /downloadModeForBuild/,
    'the card must know whether a launcher, Discord, or Add Build path exists',
  )
  // Every online season is installed by its wired launcher or native build
  // downloader. The selector uses the live-merged list so a rotating launcher
  // owns only the season it actually hosts.
  assert.match(app, /const launcherProviderForBuild = useCallback\(/)
  assert.match(app, /const nativeProviderForBuild = useCallback\(/)
  assert.match(app, /const providerOffersBuild = useCallback\(/)
  assert.match(app, /\[seasonProviders, providerOffersBuild\]/)
  // A Discord community with no official installer is imported once, then its
  // own launcher owns the download. Metadata alone is not enough: the preflight
  // must check the imported record and the documented install locations.
  assert.match(app, /const ensureSeasonLauncher = useCallback\(/)
  const ensureSeasonLauncherStart = app.indexOf('const ensureSeasonLauncher = useCallback(')
  const ensureSeasonLauncherEnd = app.indexOf('// A pinned season route', ensureSeasonLauncherStart)
  const ensureSeasonLauncherBody = app.slice(
    ensureSeasonLauncherStart,
    ensureSeasonLauncherEnd > ensureSeasonLauncherStart ? ensureSeasonLauncherEnd : undefined,
  )
  assert.equal(
    ensureSeasonLauncherBody.includes('fetchCommunityLauncherStatus'),
    false,
    'Step 1 must use the validated detector, not the raw imported record',
  )
  assert.match(app, /detectProviderLauncher\(provider\.id\)/)
  assert.match(
    app,
    /adoptProviderLauncher\(provider\.id\)/,
    'a launcher found at its documented path must be recorded for Play',
  )
  assert.match(app, /pickCommunityLauncherFile\(\)/)
  assert.match(app, /importCommunityLauncherFile\(provider\.id, file\)/)
  assert.match(
    app,
    /const hasLauncher = route === 'launcher'/,
    'Download Season must use the shared route instead of re-deriving launcher eligibility',
  )
  const catalog = providerCatalog()
  for (const [seasonId, value] of Object.entries(builds.seasons || {})) {
    if (routeIds(value).length === 0) continue
    const routes = routeIds(value)
      .map((id) => catalog.find((provider) => provider.id === id))
      .filter(Boolean)
    assert.ok(
      routes.some((provider) => provider.mode === 'external' || provider.external === true),
      `${seasonId} has no external launcher route for its download`,
    )
  }
  assert.match(app, /onInstallSeason=\{handleInstallSeason\}/)
  assert.equal(
    (app.match(/requestDownload\(build, \{ launchAfter: true \}\)/g) || []).length,
    0,
    'no launch path may start a season download',
  )
  assert.match(app, /Press Install Season to download/)
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /if \(onInstallSeason\) onInstallSeason\(\)/,
    'the Install Season button must call the explicit handler',
  )

  // The download slot belongs to the season launcher account until it is
  // signed in. Only then does Download Season come back.
  const card = read('src/components/ActiveBuildCard.tsx')
  assert.match(
    app,
    /const playBackend =\r?\n\s*\[activeCompanionProvider, autoGlobalBackend\]\.find\(/,
    'Play must prefer the launcher that supplied the installed folder',
  )
  assert.match(
    card,
    /const launcherOwnsPlay = Boolean\([\s\S]{0,500}?isOnlineProvider/,
    'online launcher-backed seasons must own Play instead of a VAULTED sign-in gate',
  )
  assert.match(
    card,
    /!launcherOwnsPlay[\s\S]{0,200}?signedOut/,
    'a launcher-backed card must never show Sign in to Play while signed out of VAULTED',
  )
  assert.match(
    card,
    /launcherSignInRequired &&[\s\S]{0,900}?onLauncherSignIn/,
    'the download-button slot must offer launcher sign-in first',
  )
  assert.match(card, /Signing in…/, 'the slot must say Signing in while the popup runs')
  assert.match(
    card,
    /runtimeRequired && !runtimeReady \? null : !launcherReady \? null : launcherSignInRequired \? null/,
    'Download Season must stay hidden until the launcher and its sign-in succeed',
  )
  assert.match(card, /Add existing build/, 'unsourced cards must offer Add Build')
  assert.match(card, /Get build in Discord/, 'Discord-only cards must say where the build comes from')
  assert.match(
    card,
    /downloadMode === 'launcher' || onlineIsPlayable\(playMode\)/,
    'a launcher-backed season must stay downloadable even when its live server is offline',
  )
  assert.match(
    read('electron/main.cjs'),
    /async function startHestiaExactInstall/,
    'Hestia must install the exact season build, not its default current build',
  )
  assert.match(
    read('electron/main.cjs'),
    /invoke\('install_build'/,
    'the exact Hestia install must use the launcher\'s own installer',
  )
  assert.match(
    app,
    /Wrong build downloaded/,
    'a launcher that downloads another season must never be adopted as this card',
  )
  assert.match(
    app,
    /provider\.liveSeason && provider\.live\?\.liveSeasonId !== key/,
    'a rotating provider may only download the season it currently reports',
  )
  assert.match(
    app,
    /const provider = seasonProviders\.find\(\(entry\) => entry\.id === providerId\)/,
    'launcher download capability must use the live provider catalog',
  )
  assert.match(
    app,
    /onLauncherSignIn=\{openLauncherSignIn\}/,
    'the card sign-in action must open the launcher popup',
  )
  assert.equal(
    /launcherDownloadRef/.test(app),
    false,
    'finishing sign-in must return to Download Season, not auto-start the download',
  )
  const modal = read('src/components/LauncherSignInModal.tsx')
  assert.match(
    modal,
    /opened \? `Sign in to \$\{launcherLabel\} again` : `Sign in to \$\{launcherLabel\}`/,
    'the popup action must say Sign in with the launcher name',
  )
  assert.doesNotMatch(modal, /Open \$\{launcherLabel\}/, 'the popup must not offer a plain Open action')

  // A finished sign-in closes the launcher VAULTED opened and returns focus to
  // VAULTED; a readable launcher session is detected without pressing continue.
  assert.match(
    app,
    /if \(opened\) \{[\s\S]{0,300}?await stopProviderLauncher\(prompt\.providerId\)/,
    'a finished sign-in must close the launcher it opened',
  )
  assert.match(
    app,
    /await window\.arc\?\.window\?\.focus\?\.\(\)/,
    'VAULTED must come back to the front after signing in',
  )
  assert.match(
    app,
    /status\?\.signedIn === true[\s\S]{0,200}finishLauncherSignIn\(prompt, status, true\)/,
    'a readable launcher session must complete sign-in automatically',
  )
  assert.match(MAIN, /ipcMain\.handle\('win:focus'/, 'the focus IPC is missing')
  assert.match(MAIN, /AppActivate\(\$\{process\.pid\}\)/, 'Windows focus must activate the real window')
  assert.match(
    MAIN,
    /showCompanionLauncherProcess\(started\.pid, launcherNames\)/,
    'the launcher sign-in must open the actual launcher app at full size',
  )
  assert.doesNotMatch(
    MAIN,
    /showCompanionLauncherPopup\(started\.pid/,
    'the sign-in must not force the launcher into the small owned popup',
  )
  assert.doesNotMatch(
    MAIN,
    /startCompanionLauncherFastener\(started\.pid/,
    'the sign-in app window must stay its own normal window',
  )
}

function testLauncherSignInReveal() {
  // Sign-in must reveal the launcher's own window even when VAULTED adopted a
  // copy that was already running (possibly minimized). One helper owns that
  // reveal: it re-resolves the window owner and only accepts a visible,
  // restored window, instead of trusting the first PID scan.
  const automation = read('electron/companionAutomation.cjs')
  const revealAt = MAIN.indexOf('async function showCompanionLauncherProcess(')
  assert.ok(revealAt > 0, 'sign-in must own one reveal helper')
  const revealBody = MAIN.slice(
    revealAt,
    MAIN.indexOf('async function openProviderLauncherEntry(', revealAt),
  )
  assert.match(revealBody, /findCompanionWindowPid\(candidates\)/, 'the reveal must re-resolve the window owner')
  assert.match(revealBody, /showCompanionLauncher\(pid/, 'the reveal must show the real app window first')
  assert.doesNotMatch(
    revealBody,
    /warmCompanionLauncherWindow/,
    'opening must not wait for a multi-second warm-up before it shows the launcher',
  )
  assert.match(revealBody, /visible: false, pid/, 'a failed reveal must be reported, not assumed')
  assert.match(automation, /IsIconic/, 'the reveal must detect a minimized launcher')
  assert.match(
    automation,
    /IsIconic\(\$top\)[\s\S]{0,200}?NOT_VISIBLE/,
    'a minimized launcher must not count as revealed',
  )
  assert.match(
    automation,
    /ShowWindow\(\$top, 9\)[\s\S]{0,900}?SetWindowPos/,
    'warming an adopted launcher must restore it before positioning',
  )

  const openAt = MAIN.indexOf('async function openProviderLauncherEntry(')
  const handoff = MAIN.slice(
    openAt,
    MAIN.indexOf('async function launchOnlineProvider(', openAt),
  )
  // The background prepare session is already running when Sign in adopts it;
  // that path used to return without ever showing the launcher window.
  const preparedAt = handoff.indexOf('companionPrepareSessions.get(id)')
  const preparedBody = handoff.slice(
    preparedAt,
    handoff.indexOf('const gameRunning', preparedAt),
  )
  const signInAt = preparedBody.indexOf('if (signInOnly)')
  const playAt = preparedBody.indexOf('beginCompanionAutoPlay(')
  assert.ok(signInAt > 0, 'the prepare adopt path must handle sign-in')
  assert.ok(playAt > signInAt, 'sign-in must return before the Play automation')
  assert.match(
    preparedBody.slice(signInAt, playAt),
    /showCompanionLauncherProcess\(preparedPid/,
    'an adopted prepare session must reveal its real window for sign-in',
  )
  assert.match(
    handoff,
    /const revealed = await showCompanionLauncherProcess\(started\.pid, launcherNames\)/,
    'an adopted launcher must reveal its real window for sign-in',
  )
  assert.doesNotMatch(
    handoff,
    /await delay\(400\)[\s\S]{0,600}?showCompanionLauncherProcess\(started\.pid/,
    'opening a launcher must not wait 400ms before it is shown',
  )
  assert.ok(
    (handoff.match(/showCompanionLauncherProcess\(started\.pid, launcherNames\)/g) || []).length >= 2,
    'both the runtime and community launcher adopt paths must reveal the window',
  )

  // The tiny owned popup and its fastener are gone for good.
  assert.doesNotMatch(
    automation,
    /showCompanionLauncherPopup|startCompanionLauncherFastener|fastenerScript|popupScript|VaultedFastener/,
    'the small owned popup and fastener must stay removed',
  )
}

function testLauncherCatalogExpansion() {
  const catalog = new Map(providerCatalog().map((provider) => [provider.id, provider]))
  const additions = [
    ['crystal', 'Project Flipped', 'ch3-s1'],
    ['meteor', 'Project Meteor', 'ch1-s3'],
    ['fortmp', 'FortMP', 'ch1-s7'],
    ['butterfly', 'Butterfly Launcher', 'ch1-s3'],
    ['carbon', 'Project Carbon', 'ch4-s1'],
    ['erbium', 'Erbium', 'ch1-s3'],
    ['nocturno', 'Project Nocturno', 'ch1-s1'],
    ['reboot-community', 'Project Reboot', 'ch1-s1'],
  ]
  for (const [id, name, seasonId] of additions) {
    const provider = catalog.get(id)
    assert.ok(provider, `${id} must be in the launcher catalog`)
    assert.equal(provider.name, name, `${id} must keep its researched name`)
    assert.deepEqual(provider.supportedSeasons, [seasonId], `${id} must keep its season`)
    assert.equal(provider.runtime, undefined, `${id} must not auto-download a runtime`)
    assert.equal(provider.directLaunch, false, `${id} must not direct-launch`)
    assert.doesNotMatch(
      provider.backendUrl,
      /(?:127\.0\.0\.1|localhost)/i,
      `${id} must not point at a local server`,
    )
  }
  const discoveryOnly = [
    'butterfly',
    'carbon',
    'erbium',
    'nocturno',
    'reboot-community',
  ]
  for (const id of discoveryOnly) {
    const provider = catalog.get(id)
    assert.equal(provider.launcher, null, `${id} must stay link-only`)
    assert.equal(provider.discordGate?.statusOnly, true, `${id} must expose a discovery link`)
  }
  assert.ok(catalog.get('crystal').launcher, 'Crystal must expose its installed launcher')
  assert.ok(catalog.get('meteor').launcher, 'Meteor must expose its installed launcher')
  assert.ok(catalog.get('fortmp').launcher, 'FortMP must expose its installed launcher')
  assert.equal(catalog.has('echo'), false, 'the malicious Echo installer must stay banned')
  assert.equal(catalog.has('reboot-official'), false, 'the local-server Reboot route must stay banned')
}

async function testDiscoveryOnlyStatus() {
  const gameRequests = []
  let discordRequests = 0
  const server = http.createServer((request, response) => {
    gameRequests.push(request.url)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify(
        request.url === '/matches'
          ? {
              matches: [
                { players: 35, status: 'In Progress' },
                { players: 32, status: 'In Progress' },
                { players: 99, status: 'Ended' },
              ],
            }
          : { ok: true },
      ),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const backendUrl = `http://127.0.0.1:${port}/health`
  const catalog = providerCatalog()
  try {
    for (const id of ['butterfly', 'carbon', 'erbium', 'nocturno', 'reboot-community']) {
      const provider = catalog.find((entry) => entry.id === id)
      assert.ok(provider, `${id} must be a real catalog entry`)
      const status = await probeProviderStatus(provider, {
        fetchImpl: async (url) => {
          if (String(url).includes('discord.com/api/v10/invites/')) {
            discordRequests += 1
            return new Response(JSON.stringify({ approximate_presence_count: 19 }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          gameRequests.push(provider.backendUrl)
          return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
        },
      })
      assert.equal(status.online, false, `${id} must never become ONLINE from a website probe`)
      assert.match(status.reason, /discovery only/, `${id} must report a discovery-only reason`)
      assert.equal(status.communityPlayers, 19, `${id} must expose its community count separately`)
      assert.equal(status.populationSource, 'discord')
    }
    assert.equal(gameRequests.length, 0, 'discovery-only links must not be probed as game servers')
    assert.equal(discordRequests, 5, 'each discovery-only Discord community must be sampled once')

    const runtimeStatus = await probeProviderStatus({
      id: 'runtime-check',
      mode: 'external',
      launchKind: 'official',
      runtime: { kind: 'exe', label: 'Runtime check' },
      backendUrl,
    })
    assert.equal(runtimeStatus.online, true, 'real runtimes must still get a live probe')
    assert.equal(gameRequests.length, 1, 'a real runtime must reach its health endpoint')
    const matchStatus = await probeProviderStatus({
      id: 'match-count-check',
      mode: 'external',
      launchKind: 'official',
      runtime: { kind: 'exe', label: 'Match count runtime' },
      statusUrl: `http://127.0.0.1:${port}/matches`,
    })
    assert.equal(matchStatus.online, true)
    assert.equal(matchStatus.players, 67, 'match arrays must sum only live-player entries')
    assert.equal(matchStatus.populationSource, 'provider')
    assert.equal(matchStatus.communityPlayers, undefined, 'a real match count must not use Discord presence')
    assert.equal(gameRequests.length, 2, 'the match endpoint must be probed once')
    assert.match(
      read('src/lib/launcherHub.ts'),
      /live\?\.online === true[\s\S]{0,180}provider\.runtime[\s\S]{0,120}provider\.mode === 'global_live'/,
      'the card status must require a real launch capability before ONLINE',
    )
    assert.match(
      read('src/lib/launcherHub.ts'),
      /provider\.mode === 'global_live'/,
      'hosted providers must remain a live-capable route',
    )
    assert.match(
      read('src/lib/launcherHub.ts'),
      /left\.season\.chapter - right\.season\.chapter[\s\S]{0,180}left\.season\.season - right\.season\.season/,
      'the hub must stay in chronological season order',
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function testCompanionDownloadHandoff() {
  // Every online-only (external) season must expose a launcher VAULTED can
  // install or discover. A runtime provider gets the verified official
  // installer; a Discord community gets the multi-GB auto-import scan.
  const catalog = providerCatalog()
  const external = catalog.filter(
    (provider) => provider.mode === 'external' || provider.external === true,
  )
  assert.ok(external.length >= 10, 'the online-only launcher seasons must stay wired')
  for (const provider of external) {
    // Discovery-only projects (Butterfly, Reboot, Carbon, Erbium, Nocturno)
    // deliberately have no launcher metadata, so VAULTED cannot install or
    // start them. Their Discord link is the only handoff.
    if (provider.discordGate?.statusOnly === true && !provider.launcher) continue
    assert.ok(
      providerRuntimeMetadata(provider.id) || provider.launcher,
      `${provider.id} must keep a launcher path for the download handoff`,
    )
  }
  // Every season whose primary route is one of those online-only providers
  // must actually have a build VAULTED can download before handing over.
  for (const [seasonId, season] of Object.entries(builds.seasons || {})) {
    const primaryId = season?.onlineProvider?.id
    if (!primaryId) continue
    const profile = external.find((provider) => provider.id === primaryId)
    if (!profile) continue
    assert.ok(
      Boolean(season.downloadUrl) || Boolean(season.providerBuild),
      `${seasonId} is online-only through ${primaryId} but has no build download`,
    )
  }

  // The handoff starts only after the build exists, and only for external
  // routes; a managed backend never gets a second launcher.
  const downloadAt = MAIN.indexOf('async function downloadBuild(')
  const syncAt = MAIN.indexOf('async function syncProviderBuild(')
  assert.ok(downloadAt > 0 && syncAt > downloadAt)
  const downloadBody = MAIN.slice(downloadAt, syncAt)
  assert.match(
    downloadBody,
    /companionProfile\?\.mode === 'external' \|\| companionProfile\?\.external === true/,
    'only an external season gets the other-launcher handoff',
  )
  assert.match(downloadBody, /startCompanionDownload\(\s*providerId,/, 'the archive download must run it')
  assert.match(downloadBody, /phase: 'launcher'/, 'the card must show the launcher prepare step')
  const syncBody = MAIN.slice(syncAt, MAIN.indexOf('function emptyVerifyReport', syncAt))
  assert.match(
    syncBody,
    /startCompanionDownload\(providerId, targetDir/,
    'the live provider sync must run the same handoff',
  )

  // A launcher that installs into its own library is still adopted: the
  // handoff scans that library and returns the exact folder and version, so
  // Play reopens the launcher that produced it.
  const launcherInstallAt = MAIN.indexOf('async function launcherInstall(')
  assert.ok(launcherInstallAt > 0, 'main must own the launcher season install')
  const launcherInstallBody = MAIN.slice(
    launcherInstallAt,
    MAIN.indexOf('function attachCompanionGameProcess', launcherInstallAt),
  )
  assert.match(
    launcherInstallBody,
    /adoptLauncherLibraryBuild\(/,
    'the install must adopt the build a launcher saves in its own library',
  )
  assert.match(
    launcherInstallBody,
    /launcherFolderVersion\(\s*adopted\.folder,\s*adopted\.version \|\| requestedVersion,?\s*\)/,
    'the adopted folder must report the exact installed version',
  )
  assert.match(
    launcherInstallBody,
    /launcherProviderId: providerId/,
    'the adopted folder must stay with the launcher that downloaded it',
  )
  // A Discord launcher that saves beside its own install is also adopted, with
  // the exact version checked before the folder is linked to the season.
  assert.match(
    launcherInstallBody,
    /adoptCommunityLauncherBuild\(/,
    'the install must adopt a build saved beside a Discord launcher',
  )
  assert.match(MAIN, /async function adoptCommunityLauncherBuild\(/)
  assert.match(
    MAIN,
    /findPrimaryExecutable\(path\.dirname\(executable\)\)/,
    'the community fallback must look beside the launcher executable',
  )
  assert.match(
    MAIN,
    /function launcherLibraryEntries\([\s\S]{0,500}?scanLauncherBuilds\(\)/,
    'the adoption must read the launcher library stores',
  )

  // A runtime installer is Defender-scanned before Windows executes it, and
  // every runtime install path passes that scanner.
  const runtimeSource = read('electron/providerRuntime.cjs')
  const scanAt = runtimeSource.indexOf('options.scanInstaller')
  const installAt = runtimeSource.indexOf('const result = await installMsi')
  assert.ok(scanAt > 0, 'providerRuntime must accept a Defender scanner')
  assert.ok(installAt > scanAt, 'the scan must run before the installer')
  assert.match(runtimeSource, /scan\?\.state === 'threats'/)
  assert.ok(
    (MAIN.match(/scanInstaller: \(file\) => scanWithDefender\(file\)/g) || []).length >= 5,
    'every provider runtime install path must use the Defender scan',
  )

  // The launcher opens visibly, with the downloaded build folder, and Play
  // reuses that exact process.
  const prepareAt = MAIN.indexOf('async function startCompanionDownload(')
  assert.ok(prepareAt > 0, 'main must own the companion download handoff')
  const prepareBody = MAIN.slice(
    prepareAt,
    MAIN.indexOf('async function launcherInstall(', prepareAt),
  )
  assert.match(prepareBody, /windowsHide: true/)
  assert.match(prepareBody, /VAULTED_BUILD_FOLDER: safeFolder/)
  assert.match(prepareBody, /companionPrepareSessions\.set\(id/)
  assert.match(
    prepareBody,
    /startImportedCommunityLauncher\(id, \{\s*folder: safeFolder,\s*hidden: false/,
    'the launcher handoff must show its own download window',
  )
  assert.match(
    prepareBody,
    /showCompanionLauncherProcess\(\s*child\.pid/,
    'a season install must show the launcher that owns the download',
  )
  assert.doesNotMatch(
    prepareBody,
    /startCompanionWindowHider\(id, child\.pid\)/,
    'a prepare handoff must not hide the launcher the player just opened',
  )
  assert.doesNotMatch(
    prepareBody,
    /startHiddenWindowWatcher/,
    'the 6-hour watcher would put the launcher back under a hider when Play shows it',
  )
  assert.match(
    MAIN,
    /const prepared =\s*(?:id === 'eon' \? null :\s*)?companionPrepareSessions\.get\(id\)/,
    'Play must see the background prepare session (Eon uses its native runtime path)',
  )
  assert.match(
    MAIN,
    /beginCompanionAutoPlay\(\{[\s\S]{0,260}?launcherPid: playPid/,
    'Play must auto-select the prepared build instead of only revealing the launcher',
  )
  assert.match(
    MAIN,
    /visible: true,[\s\S]{0,120}?autoPlay: true/,
    'the prepared Play handoff must automate Play with the launcher visible',
  )
  assert.match(
    MAIN,
    /showCompanionLauncherProcess\(running\[0\]/,
    'a bootstrapper handoff must show the real process',
  )
  assert.match(MAIN, /arc:start-companion-download/)
  assert.match(
    read('electron/preload.cjs'),
    /startCompanionDownload: \(providerId, folder\)/,
    'the renderer must be able to retry the handoff',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /Opening the season launcher so it can download its own build/,
    'the card must explain the launcher-owned download step',
  )
}

async function testSeasonRotationGuard() {
  // Era hosts one Chapter 1 season at a time and publishes which one. The card
  // may only stay live while Era reports the season VAULTED shipped for it, so
  // a rotation must take the route offline instead of lying about Season 6.
  const era = providerCatalog().find((entry) => entry.id === 'era-official')
  assert.ok(era?.liveSeason, 'Era must declare its live-season guard')
  const reply = (season) => async () =>
    new Response(JSON.stringify({ data: { season: { number: season } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  const live = await probeProviderStatus(era, { fetchImpl: reply(6) })
  assert.equal(live.online, true, 'Era on Season 6 must count as live')
  assert.equal(live.liveSeasonId, 'ch1-s6', 'Era must report the season it is hosting')
  const rotated = await probeProviderStatus(era, { fetchImpl: reply(7) })
  assert.equal(rotated.online, true, 'Era stays reachable after a rotation')
  assert.equal(rotated.liveSeasonId, 'ch1-s7', 'Era must follow the newly live season')
  const silent = await probeProviderStatus(era, {
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  })
  assert.equal(silent.online, true, 'a backend that hides its season stays reachable')
  assert.equal(silent.liveSeasonId, undefined, 'an unknown season unlocks no card')

  // Only the reported season may follow the launcher; every other card keeps
  // its locked state even though the backend answered.
  const playMode = read('src/lib/playMode.ts')
  assert.match(playMode, /const liveSeasonId = backend\.live\.liveSeasonId/)
  assert.match(playMode, /if \(liveSeasonId && liveSeasonId !== seasonId\) continue/)
  assert.match(read('electron/providerStatus.cjs'), /liveSeasonId: liveSeason\.seasonId/)
  assert.match(
    read('src/App.tsx'),
    /live\?\.online === true && live\.liveSeasonId\s*\?\s*provider\.supportedSeasons\.includes\(live\.liveSeasonId\)/,
    'the renderer must narrow a rotating project to the season it reports',
  )
  assert.match(
    read('src/components/ActiveBuildCard.tsx'),
    /missing: onlineUnavailableForPlay\s*\?/,
    'a locked season must not advertise an install step',
  )

  // A launcher-backed project without a JSON health endpoint still counts as
  // reachable when its official site answers: no public API is required.
  const noApi = { ...era, statusUrl: '', backendUrl: 'https://erafn.dev/' }
  const siteOnly = await probeProviderStatus(noApi, {
    fetchImpl: async () =>
      new Response('<html>Era</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  })
  assert.equal(siteOnly.online, true, 'a live launcher site is a reachability signal')
  const siteDown = await probeProviderStatus(noApi, {
    fetchImpl: async () => new Response('down', { status: 503 }),
  })
  assert.equal(siteDown.online, false, 'a failing site is never reported as live')
}

async function testDiscordOnlyNeverCountsOnline() {
  // A Discord-only project with no public game-server endpoint and no
  // companion launcher must never be probed as a live server. Slurp is still
  // unverified, unlike the matched ARC / SunSet / VYNX routes.
  let gameFetched = 0
  let discordFetched = 0
  const slurp = providerCatalog().find((entry) => entry.id === 'slurp')
  assert.ok(slurp, 'Slurp must remain in the catalog for its Discord gate')
  const status = await probeProviderStatus(slurp, {
    fetchImpl: async (url) => {
      if (String(url).includes('discord.com/api/v10/invites/')) {
        discordFetched += 1
        return new Response(JSON.stringify({ approximate_presence_count: 321 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      gameFetched += 1
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  assert.equal(gameFetched, 0, 'a Discord-only route must not be probed as a game server')
  assert.equal(discordFetched, 1, 'its public Discord presence may still be sampled')
  assert.equal(status.communityPlayers, 321, 'the Discord count must stay separate from game players')
  assert.equal(status.players, undefined, 'community presence must never become a player count')
  assert.equal(status.online, false, 'a Discord invite is not a live game server')
  assert.match(status.reason || '', /Discord\/website gate/i)

  const playMode = read('src/lib/playMode.ts')
  assert.equal(
    /discordOnline|hasDiscord/.test(playMode),
    false,
    'a Discord gate must never synthesize an online play mode',
  )
  assert.match(
    playMode,
    /return Boolean\([\s\S]{0,120}mode\.communityAvailable/,
    'online availability must require a live backend, a launcher-backed project or a verified community',
  )
  // Playability is wider than availability: a community catalog-verified by
  // hand is a real hosted route through the two-step launcher import, while an
  // unverified gate keeps its invite out of both flags.
  assert.match(
    playMode,
    /mode\.externalAvailable === true \|\|\r?\n\s*mode\.communityAvailable === true/,
    'a verified community may count as playable, nothing else',
  )
  assert.match(playMode, /communityVerified === true/, 'only a catalog-verified community unlocks')
  assert.doesNotMatch(
    playMode,
    /communityVerified:\s*true/,
    'the renderer must not hard-code a community as verified',
  )
  assert.equal(
    providerCatalog().find((entry) => entry.id === 'slurp')?.communityVerified,
    false,
    'an unverified community gate must stay locked',
  )
  assert.match(
    read('src/components/BuildList.tsx'),
    /discordGate && onlineIsPlayable\(playMode\)/,
    'the sidebar may only show ONLINE · DISCORD on a playable route',
  )
  const card = read('src/components/ActiveBuildCard.tsx')
  assert.match(
    card,
    /discordGate && onlineIsPlayable\(playMode\)/,
    'the hero may only show ONLINE · DISCORD on a playable route',
  )
  assert.match(
    read('src/App.tsx'),
    /provider\.live\?\.online === true/,
    'Auto may only download/launch a launcher with an explicit live sample',
  )

  // The full-library audit must always cover all 43 seasons, and offline mode
  // (deterministic CI) must classify every route as unavailable rather than
  // inventing a live server from a Discord gate.
  const audit = spawnSync(process.execPath, ['scripts/audit-seasons.cjs', '--offline', '--json'], {
    cwd: root,
    encoding: 'utf8',
  })
  assert.equal(audit.status, 0, audit.stderr || audit.stdout)
  const report = JSON.parse(audit.stdout)
  assert.equal(report.expectedSeasons, 43)
  assert.equal(report.seasons.length, 43, 'the audit must sweep every bundled season')
  assert.equal(report.counts.LAUNCHER, 0, 'offline mode must not report a launcher as verified')
  assert.equal(
    report.counts.COMMUNITY,
    8,
    'every build-matched community is playable (Rewind, Venom, Omen, Chapter OG/EVO, VEX, ARC, SunSet, VYNX/Eclipse)',
  )
  for (const id of [
    'ch4-s2',
    'ch4-s4',
    'ch1-s3',
    'ch2-s2',
    'ch1-s7',
    'ch1-s4',
    'ch1-s5',
    'ch2-s1',
  ]) {
    assert.equal(
      report.seasons.find((row) => row.id === id)?.state,
      'COMMUNITY',
      `${id} must be reported as a verified community route`,
    )
  }
  for (const id of ['ch2-s6', 'ch3-s1', 'ch3-s2', 'ch1-s1', 'ch5-s1', 'ch1-s8', 'ch1-s9']) {
    const row = report.seasons.find((entry) => entry.id === id)
    assert.equal(row?.state, 'UNAVAILABLE', `${id} must stay offline`)
    assert.equal(row?.wired, false)
  }
}

function testOnlineBadgeColors() {
  const card = read('src/components/ActiveBuildCard.tsx')
  const list = read('src/components/BuildList.tsx')
  const playMode = read('src/lib/playMode.ts')

  // An available LAUNCHER is a real online route, so its pill is green. The
  // hero pill colors from the label itself so it cannot drift from the text.
  assert.match(card, /if \(label === 'LAUNCHER'\) return 'up'/, 'hero LAUNCHER pill must be green')
  assert.match(
    card,
    /label\.startsWith\('ONLINE UNAVAILABLE'\)\) return 'down'/,
    'ONLINE UNAVAILABLE must stay red',
  )
  assert.match(
    card,
    /statusToneFor\(heroHealth, playMode, onlineStatus\)/,
    'the hero pill must derive its color from its label',
  )
  // The server dropdown pill follows the same rule.
  assert.match(card, /serverBadge === 'LAUNCHER'/, 'the dropdown LAUNCHER pill must be green')
  assert.match(card, /border-rose-400\/25 bg-rose-500\/\[0\.08\] text-rose-200\/80/)

  // The small sidebar card treats an available launcher as a live route and
  // keeps ONLINE UNAVAILABLE on the red class.
  assert.match(
    list,
    /const isLive =[\s\S]{0,260}playMode\.externalAvailable === true/,
    'sidebar LAUNCHER pill must be green',
  )
  assert.match(list, /onlineIsUnavailable\(playMode\)/)
  assert.match(list, /seasonStatusLabel\(playMode\)/)
  assert.match(playMode, /ONLINE_UNAVAILABLE_LABEL = 'ONLINE UNAVAILABLE'/)
}

function testEveryLauncherCardShowsLivePlayerCount() {
  // The player-count row is part of the shared card, so every grid (home,
  // launchers, community) gets it without a per-project one-off.
  const card = read('src/components/LauncherCard.tsx')
  const metric = read('src/lib/livePlayerMetric.ts')
  assert.match(metric, /function livePlayerMetric\(\s*launcher: HubLauncher,/)
  assert.match(metric, /launcher\.live\?\.players/, 'a card must show an in-game population')
  assert.match(metric, /launcher\.live\?\.communityPlayers/, 'a card must fall back to labelled Discord presence')
  assert.match(metric, /no public count/, 'a card must state when no public count exists')
  assert.match(metric, /checking live count/, 'a card must show its first-poll state')
  assert.match(metric, /This is community presence, not in-game players/, 'presence must not be called players')
  const count = read('src/components/LivePlayerCount.tsx')
  assert.match(count, /aria-label=\{playerMetric\.title\}/, 'the count must have an accessible explanation')
  assert.match(count, /<Users/, 'the count must have a people icon')
  assert.match(card, /<LivePlayerCount/, 'the shared launcher card must render the count row')
  assert.match(
    card,
    /liveStatusError={liveStatusError}/,
    'the card must pass the live error state into its count row',
  )

  // Behavior, not just source shape: a cached count is never shown as current
  // after a failed poll, and a settled first poll never says "checking" again.
  const { livePlayerMetric } = loadBundledTsModule('src/lib/livePlayerMetric.ts')
  assert.equal(
    livePlayerMetric({ live: { players: 40 } }, { error: true }).tone,
    'unavailable',
    'a failed poll must not leave a stale player count looking live',
  )
  assert.equal(
    livePlayerMetric({ live: null }, { checked: true }).label,
    'no public count',
    'a settled first poll must not keep saying checking live count',
  )
  assert.equal(
    livePlayerMetric({ live: { populationExpected: true } }, {}).label,
    'checking live count',
    'the pre-first-poll state must still say checking',
  )
  assert.match(
    read('src/components/HubLaunchersView.tsx'),
    /liveStatusError={liveStatusError}/,
    'All Online Launchers must pass its error state into every card',
  )
  assert.match(
    read('src/components/HubCommunityView.tsx'),
    /const liveSettled = liveStatusChecked && !liveStatusError/,
    'the community view must not present stale counts after a failed poll',
  )

  const hub = read('src/lib/launcherHub.ts')
  assert.match(hub, /live,\s*\n\s*accent:/, 'link-only cards must still carry their live count state')
  assert.match(
    hub,
    /status: statusFor\(primary, liveCapable \? live : null\)/,
    'a community count must never promote a discovery-only card to ONLINE',
  )
  assert.match(
    hub,
    /function liveCountScore[\s\S]{0,240}livePeoplePopulation\(live\)/,
    'alias selection must use the same positive population rule as the online tab',
  )
  assert.match(
    hub,
    /function livePeoplePopulation[\s\S]{0,260}live\.players > 0[\s\S]{0,180}live\.communityPlayers > 0/,
    'a positive in-game sample must outrank community presence',
  )
  assert.match(
    hub,
    /sort\(\(left, right\) => liveCountScore\(right\) - liveCountScore\(left\)\)/,
    'a card must choose the most informative live sample from its aliases',
  )
  for (const view of [
    'HubHome.tsx',
    'HubLaunchersView.tsx',
    'HubLibraryView.tsx',
    'HubCommunityView.tsx',
    'HubDownloadsView.tsx',
  ]) {
    assert.match(
      read(`src/components/${view}`),
      /<LauncherCard|<LivePlayerCount|livePlayerMetric/,
      `${view} must use the shared count row`,
    )
  }
  const home = read('src/components/HubHome.tsx')
  assert.match(home, /<LivePlayerCount/, 'recently used launcher cards must show their live count')
  assert.match(
    home,
    /livePlayerTotal/,
    'the home total must count only online in-game players',
  )
  assert.doesNotMatch(home, /communityPlayers/, 'Discord presence must not inflate the player total')
  assert.match(
    read('src/components/HubCommunityView.tsx'),
    /<LivePlayerCount/,
    'community launcher cards must show their live count',
  )
  const downloads = read('src/components/HubDownloadsView.tsx')
  assert.match(downloads, /<LivePlayerCount/, 'active download cards must show their live count')
  assert.match(
    downloads,
    /<LivePlayerCount[^>]+inline/,
    'installed and adoptable launcher cards must show the shared live count',
  )
  assert.match(
    read('src/components/HubCommunityView.tsx'),
    /livePlayerTotal/,
    'the community total must count only online in-game players',
  )

  const status = read('electron/providerStatus.cjs')
  assert.match(status, /function discordPopulation\(provider\)/, 'status probes must resolve Discord gates')
  assert.match(status, /DISCORD_CACHE_TTL_MS = 30_000/, 'presence polling must stay rate-limit safe')
  assert.match(status, /DISCORD_MAX_CONCURRENT = 2/, 'Discord presence must use a conservative request budget')
  assert.match(status, /DISCORD_START_INTERVAL_MS = 250/, 'Discord presence must be staggered')
  assert.match(status, /DISCORD_MISSING_INVITE_TTL_MS = 5 \* 60_000/, 'dead invites must not be retried every poll')
  assert.match(status, /if \(value === undefined\)/, 'a malformed success must be detected')
  assert.match(status, /cacheDiscordFailure\(invite\)/, 'failed and malformed samples must preserve a prior good count')
  assert.match(
    status,
    /response\.status === 404[\s\S]{0,500}cacheDiscordFailure\(invite, DISCORD_MISSING_INVITE_TTL_MS, true\)/,
    'a missing invite must be cached as a long-lived failure',
  )
  assert.equal(
    providerCatalog().find((provider) => provider.id === 'hestia-official')?.statusUrl,
    'https://ogfn.org/api/servers',
    'Hestia must read its public match API',
  )
  assert.match(
    status,
    /\.\.\.\(await presenceFields\(\)\)/,
    'failed backends must still expose a labelled community presence count',
  )
}

async function testDiscordJoinHandoff() {
  // Every "Join Discord" card goes through one shared hand-off. Discord never
  // reports a join, so the button only claims what VAULTED can prove: grey
  // "Joining Discord Server…" while the invite is on its way, green "Joined
  // Server" once the OS accepts it, then a persistent way back for a player
  // who lost the download or the window.
  const join = loadBundledTsModule('src/lib/discordJoin.ts')
  assert.equal(join.discordJoinKey('https://discord.gg/era'), 'discord:era')
  assert.equal(
    join.discordJoinKey('https://discord.com/invite/era/'),
    'discord:era',
    'the same invite code must share one button state across Discord hosts',
  )
  assert.equal(join.discordJoinKey('https://evil.example/era'), '')
  assert.equal(join.discordJoinKey('javascript:alert(1)'), '')
  assert.equal(join.getDiscordJoinPhase('https://discord.gg/era'), 'idle')

  const invite = 'https://discord.gg/vaulted-join-test'
  join.beginDiscordJoin(invite)
  assert.equal(join.getDiscordJoinPhase(invite), 'joining')
  join.completeDiscordJoin(invite, false)
  assert.equal(
    join.getDiscordJoinPhase(invite),
    'idle',
    'a refused invite must not look joined',
  )

  join.beginDiscordJoin(invite)
  join.completeDiscordJoin(invite, true)
  assert.equal(
    join.getDiscordJoinPhase(invite),
    'joining',
    'the grey joining state must stay readable after the OS hand-off',
  )
  await new Promise((resolve) => setTimeout(resolve, 1_250))
  assert.equal(
    join.getDiscordJoinPhase(invite),
    'joined',
    'the accepted invite must confirm in green',
  )

  // A player who comes back while the invite is still being handed over must
  // still see the green confirmation, not skip straight to the way back.
  const quick = 'https://discord.gg/vaulted-quick-return'
  join.beginDiscordJoin(quick)
  join.completeDiscordJoin(quick, true)
  await new Promise((resolve) => setTimeout(resolve, 700))
  join.noteReturnToVaulted()
  await new Promise((resolve) => setTimeout(resolve, 600))
  assert.equal(
    join.getDiscordJoinPhase(quick),
    'joined',
    'a quick return must still show the green confirmation',
  )

  join.noteReturnToVaulted()
  assert.equal(
    join.getDiscordJoinPhase(invite),
    'reopen',
    'coming back must turn the green confirmation into the way back',
  )

  const button = read('src/components/DiscordJoinButton.tsx')
  for (const label of ['Joining Discord Server…', 'Joined Server', 'Back to Discord Server']) {
    assert.ok(button.includes(label), `the shared button is missing "${label}"`)
  }
  assert.match(button, /disabled=\{isDisabled\}/, 'the confirming button must not be clickable')
  assert.match(button, /phase === 'joined'/, 'joined must have its own tone')
  assert.match(button, /cursor-default border border-emerald-400\/40/, 'joined must be green and inert')

  // Every surface that offers a community server reads the same phase.
  for (const surface of [
    'src/components/LauncherCard.tsx',
    'src/components/HubCommunityView.tsx',
    'src/components/HubHome.tsx',
    'src/components/HubDownloadsView.tsx',
  ]) {
    assert.match(
      read(surface),
      /DiscordJoinButton|useDiscordJoin/,
      `${surface} must use the shared join state`,
    )
  }
  assert.match(
    read('src/components/LauncherCard.tsx'),
    /!discordPrimary && discordPhase !== 'idle'/,
    'installer-backed cards must spell the join state out, not only show an icon',
  )
  assert.match(
    read('src/components/LauncherCard.tsx'),
    /DISCORD_JOIN_LABELS\[discordPhase\]/,
    'the labeled status must use the same shared words as the primary button',
  )

  const app = read('src/App.tsx')
  assert.match(
    app,
    /const handleHubDiscord = useCallback\([\s\S]{0,1200}?openAndTrackDiscordInvite/,
    'hub Join Discord must go through the tracked hand-off',
  )
  assert.match(
    app,
    /const handleInstallSeason = useCallback\([\s\S]{0,9000}?openAndTrackDiscordInvite/,
    'a Discord-only season must open and track its community download path',
  )
  assert.match(read('src/lib/launch.ts'), /export async function openAndTrackDiscordInvite/)
}

function testAllLaunchersAndOnlineLaunchersTabs() {
  // Every provider the app knows about must map to a card. Aliases (including
  // the bundled EZFN Hybrid profile) fold into their project instead of
  // disappearing or producing a duplicate card.
  const hub = loadBundledTsModule('src/lib/launcherHub.ts')
  const catalog = providerCatalog()
  const cards = hub.buildLauncherCards(catalog, [], {}, {}, {})
  const rebootCard = cards.find((card) => card.key === 'reboot-community')
  assert.ok(rebootCard, 'Project Reboot must have a card')
  const chapterOgCard = cards.find((card) => card.key === 'chapter-og')
  assert.ok(chapterOgCard, 'Project Chapter OG must have a card')
  assert.equal(
    chapterOgCard.seasonTag,
    'Ch2 S2 · community build',
    'Chapter OG must not display a build version its public sources disagree on',
  )
  assert.equal(
    chapterOgCard.supportLine,
    'Supports: Ch2 S2 · community build',
    'the Chapter OG badge must stay honest about the unverified build number',
  )
  assert.match(
    rebootCard.tagline,
    /many seasons in one launcher/i,
    'Reboot must be described as a multi-season launcher',
  )
  assert.match(
    rebootCard.tagline,
    /player-hosted online servers/i,
    'Reboot must be described by its online servers, not as local-only',
  )
  assert.doesNotMatch(
    rebootCard.tagline,
    /local-lobby|never starts its local backend/i,
    'the Reboot card must not claim it is a local-lobby-only project',
  )
  assert.match(
    rebootCard.supportLine,
    /Many seasons · online servers/,
    'the Reboot badge must state its multi-season online support',
  )
  assert.doesNotMatch(
    rebootCard.supportLine,
    /local lobbies only/i,
    'the Reboot badge must not say local lobbies only',
  )
  const represented = new Set(cards.flatMap((card) => card.providerIds))
  assert.equal(
    represented.size,
    catalog.length,
    'All Launchers must cover every available provider in the catalog',
  )
  for (const provider of catalog) {
    assert.ok(represented.has(provider.id), `${provider.id} must have a launcher card`)
  }
  assert.equal(new Set(cards.map((card) => card.key)).size, cards.length, 'launcher keys must be unique')

  const live = (value) => ({ live: value })
  assert.equal(
    hub.launcherOnlinePopulation(live({ online: true, players: 42 })),
    42,
    'an online in-game population must qualify',
  )
  assert.equal(
    hub.launcherOnlinePopulation(live({ online: true, communityPlayers: 17 })),
    17,
    'labelled community presence must qualify when there is no in-game sample',
  )
  assert.equal(
    hub.launcherOnlinePopulation(live({ online: true, players: 0, communityPlayers: 900 })),
    900,
    'positive community presence must qualify an otherwise empty online server',
  )
  assert.equal(
    hub.launcherOnlinePopulation(live({ online: false, players: 42, communityPlayers: 900 })),
    0,
    'an offline launcher must never appear in the online tab',
  )
  assert.equal(hub.launcherOnlinePopulation(live({ online: true })), 0, 'a bare health check has no people')
  assert.equal(hub.launcherOnlinePopulation(live(null)), 0, 'a missing sample has no people')
  assert.equal(hub.launcherHasPeopleOnline(live({ online: true, players: 1 })), true)
  assert.equal(hub.launcherHasPeopleOnline(live({ online: true, players: 0 })), false)
  assert.equal(
    hub.launcherHasPeopleOnline(live({ online: true, players: 0, communityPlayers: 1 })),
    true,
    'the online tab must include a launcher with positive community presence',
  )
  const aliasCards = hub.buildLauncherCards(
    [
      {
        id: 'era',
        name: 'Project Era',
        label: 'Era',
        mode: 'global_live',
        supportedSeasons: ['ch1-s1'],
        live: { providerId: 'era', online: true, players: 0 },
      },
      {
        id: 'era-official',
        name: 'Project Era',
        label: 'Era official',
        mode: 'external',
        supportedSeasons: ['ch1-s1'],
        live: { providerId: 'era-official', online: true, communityPlayers: 50 },
      },
    ],
    [],
    {},
    {},
    {},
  )
  assert.equal(aliasCards.length, 1, 'aliases of one project must share one card')
  assert.equal(
    hub.launcherOnlinePopulation(aliasCards[0]),
    50,
    'an alias group must keep its best positive people sample',
  )
  assert.equal(
    hub.launcherHasPeopleOnline(aliasCards[0]),
    true,
    'an alias zero must not hide a populated sibling',
  )

  const view = read('src/components/HubLaunchersView.tsx')
  assert.match(view, /filterOnlineHubLaunchers/, 'the online view must use the shared online rule')
  assert.match(view, /All Online Launchers/, 'the online tab must have its own title')
  assert.match(view, /onlineTotal/, 'the online tab must show how many launchers are populated')
  assert.match(view, /checkingLive/, 'the online tab must not claim it is empty before the first poll')
  assert.match(view, /Checking live launchers/, 'the first-poll state must be explicit')
  const sidebar = read('src/components/HubSidebar.tsx')
  assert.match(sidebar, /id: 'launchers', label: 'All Launchers'/, 'the catalog tab must be labelled All Launchers')
  assert.match(
    sidebar,
    /id: 'online-launchers', label: 'All Online Launchers'/,
    'the sidebar must expose the All Online Launchers tab',
  )
  assert.match(APP, /view === 'online-launchers'/, 'the online tab must have a routed view')
  assert.match(APP, /liveStatusChecked=\{providerLiveChecked\}/, 'the online tab must know when polling has settled')
  assert.match(
    read('src/components/HubHome.tsx'),
    /const homeCards = sorted/,
    'the All Launchers filter on Home must not truncate the catalogue to six cards',
  )

  const { filterOnlineHubLaunchers } = loadBundledTsModule('src/lib/hubFilters.ts')
  const sample = (key, live) => ({
    key,
    name: key,
    label: key,
    tagline: `${key} tagline`,
    supportLine: 'Supports: test',
    season: { label: 'Ch1 S1' },
    status: live?.online ? 'ONLINE' : 'COMMUNITY',
    live,
  })
  const onlineLaunchers = filterOnlineHubLaunchers(
    [
      sample('Quiet Project', { online: true, communityPlayers: 3 }),
      sample('Empty Project', { online: true, players: 0 }),
      sample('Offline Project', { online: false, communityPlayers: 900 }),
      sample('No Sample Project', null),
      sample('Busy Project', { online: true, players: 240 }),
      sample('Mixed Project', { online: true, players: 0, communityPlayers: 77 }),
    ],
    '',
  )
  assert.deepEqual(
    onlineLaunchers.map((entry) => entry.key),
    ['Busy Project', 'Mixed Project', 'Quiet Project'],
    'the online tab must list every populated online launcher and nothing else, busiest first',
  )
  assert.deepEqual(
    filterOnlineHubLaunchers(
      [
        sample('Quiet Project', { online: true, communityPlayers: 3 }),
        sample('Busy Project', { online: true, players: 240 }),
      ],
      'quiet',
    ).map((entry) => entry.key),
    ['Quiet Project'],
    'the online tab search must narrow the live list',
  )

  // A live total must never add a cached population from an offline launcher.
  assert.equal(
    hub.livePlayerTotal([
      { live: { online: true, players: 40 } },
      { live: { online: false, players: 900 } },
      { live: { online: true, players: 0 } },
      { live: null },
    ]),
    40,
    'only online in-game populations may count toward the live total',
  )
  const home = read('src/components/HubHome.tsx')
  assert.match(home, /livePlayerTotal/, 'Home must use the online-only live total')
  assert.match(
    home,
    /liveStatusChecked\s*\?\s*`\$\{onlineLaunchers\} launcher routes checked live`/,
    'Home must not claim routes were checked before the first live sample',
  )
  assert.match(
    APP,
    /liveStatusChecked=\{providerLiveChecked\}/,
    'Home must receive the real first-poll state',
  )

  // Success is only reported after the operation is verified and persisted.
  assert.match(
    MAIN,
    /ipcMain\.handle\('arc:resolve-build-folder'/,
    'Add Build must be able to verify a typed folder against the real client',
  )
  assert.match(
    read('electron/preload.cjs'),
    /resolveBuildFolder: \(folder\) => ipcRenderer\.invoke\('arc:resolve-build-folder'/,
    'the verified folder check must reach the renderer',
  )
  assert.match(
    read('src/lib/launch.ts'),
    /export async function resolveBuildFolder\(/,
    'the renderer needs the verified folder helper',
  )
  assert.match(
    APP,
    /if \(!native\)[\s\S]{0,220}Adding builds needs the desktop app/,
    'Add Build must not accept an unverified folder in a browser preview',
  )
  assert.match(
    APP,
    /const resolved = await resolveBuildFolder\(typed\)/,
    'Add Build must await the real folder check before reporting success',
  )
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(/,
    'build success must wait for profiles.json to be written',
  )
  assert.match(
    APP,
    /Promise<\{ detections: DetectedBuild\[\]; saved: boolean \}>/,
    'a scan must report whether its profile write succeeded',
  )
  assert.match(
    APP,
    /await saveProfilesState\(nextProfiles\)/,
    'a scan must await the profile write instead of claiming it happened',
  )
  assert.match(
    APP,
    /\} else if \(saved\) \{\s*\n\s*pushToast\(\{\s*\n\s*tone: 'success',\s*\n\s*title: 'Existing builds are ready'/,
    'the scan success toast must be conditional on a real save',
  )
  assert.match(
    APP,
    /if \(!detection\?\.installed && runtimeStatus\?\.installed !== true\)/,
    'an installed runtime must be verified before the success toast',
  )
  assert.match(
    APP,
    /if \(!detection\?\.installed && status\?\.installed !== true\)/,
    'an imported launcher must be verified before it is marked installed',
  )
  assert.match(
    APP,
    /fetchCommunityLauncherStatus/,
    'an imported launcher must confirm the recorded executable',
  )

  // Settings has the same requirement as Add Build: a folder is only linked
  // when the real client is inside it, and success waits for the write.
  assert.match(
    APP,
    /const picked = await pickExistingBuildFolder\(\)[\s\S]{0,1800}const saved = await rememberInstalledBuild\(next, picked\.folder\)/,
    'Settings must verify the folder and await the profile write before success',
  )

  // A scan result carries whether profiles.json was actually written; every
  // startup toast must depend on that, not just on the number of detections.
  assert.match(APP, /return \{ count: detections\.length, saved \}/)
  assert.match(
    APP,
    /scanExistingBuilds\(\{ quiet: true, rootOverride: root \}\)[\s\S]{0,260}count > 0 && saved \? 'success' : 'info'/,
    'the Settings scan toast must not claim success when the save failed',
  )
  assert.match(
    APP,
    /scanExistingBuilds\(\{ quiet: true \}\)\.then\(\(\{ count, saved \}\)[\s\S]{0,120}count === 0 \|\| !saved/,
    'the startup scan toast must require a successful save',
  )

  // Stop is only successful when the post-kill check finds no launcher process.
  assert.match(
    MAIN,
    /const survivors = await waitForProviderLauncherExit\(id\)[\s\S]{0,120}stopped: stopped && survivors === 0/,
    'the native close must wait for and report survivors instead of assuming success',
  )
  assert.match(
    MAIN,
    /async function waitForProviderLauncherExit\([\s\S]{0,500}if \(pids\.size === 0\) return 0/,
    'the native close must prove the launcher process is gone',
  )
  assert.match(
    MAIN,
    /communityLauncherExecutable\(id, communityLauncherRoot\(\)\)/,
    'an imported launcher must be verified by its recorded executable after close',
  )
  assert.match(
    APP,
    /const result = await stopProviderLauncher\(providerId\)[\s\S]{0,240}else if \(result\.survivors > 0\) failures \+= 1[\s\S]{0,160}if \(failures > 0\)/,
    'the launcher UI must fail when any process survives the close',
  )

  // The Stop button only resets to Play after the native close confirms every
  // game image is gone; otherwise the card returns to Running.
  assert.match(
    MAIN,
    /const remainingGame = await processPidsByImage\(FORTNITE_GAME_IMAGES\)[\s\S]{0,120}closed: gameGone/,
    'Stop must verify the game process is gone before reporting success',
  )
  assert.match(
    APP,
    /if \(!closed\)[\s\S]{0,600}setRunningId\(build\.id\)/,
    'a failed Stop must keep the card on Running',
  )
  assert.match(
    APP,
    /\/\/ The IPC itself failed[\s\S]{0,300}setRunningId\(build\.id\)/,
    'a thrown Stop must also keep the card on Running',
  )

  // No install path may make the card ready before its profile write lands.
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(linked, folder\)[\s\S]{0,520}if \(!saved\) return[\s\S]{0,380}setBuilds/,
    'Add/Link must not update the card before the profile write',
  )
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(next, picked\.folder\)[\s\S]{0,160}if \(!saved\) return[\s\S]{0,260}setBuilds/,
    'Settings must not update the card before the profile write',
  )
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(downloaded, result\.folder, providerId\)[\s\S]{0,80}if \(!saved\) \{[\s\S]{0,140}return[\s\S]{0,320}setBuilds/,
    'a launcher download must not look installed before the profile write',
  )
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(synced, result\.folder\)[\s\S]{0,80}if \(!saved\) \{[\s\S]{0,160}return null[\s\S]{0,320}setBuilds/,
    'a provider sync must not look installed before the profile write',
  )
  assert.match(
    APP,
    /const saved = await rememberInstalledBuild\(next, recovered\.folder\)[\s\S]{0,300}if \(!saved\)[\s\S]{0,200}throw new Error/,
    'Auto-Fix recovery must fail loudly when its profile write fails',
  )

  // Uninstall/unlink success is also withheld until the profile removal lands.
  assert.match(
    APP,
    /async \(build: Build\): Promise<boolean>[\s\S]{0,260}await saveProfilesState\(next\)[\s\S]{0,120}return true/,
    'profile removal must be awaited and report success',
  )
  assert.match(
    APP,
    /const saved = await forgetBuildProfile\(build\)[\s\S]{0,1040}return saved/,
    'clearing an install must return the profile write result',
  )
  assert.match(
    APP,
    /const saved = await clearBuildInstall\(build, \{ force: managed \}\)[\s\S]{0,260}if \(!saved\) return/,
    'Delete Build must not claim success before profiles.json is written',
  )
  assert.match(
    APP,
    /for \(const build of managedSeasons\)[\s\S]{0,900}await clearBuildInstall\(build, \{ force: true \}\)/,
    'hub delete must await every managed season profile removal',
  )
  assert.match(
    APP,
    /for \(const build of customSeasons\)[\s\S]{0,180}await clearBuildInstall\(build\)/,
    'hub unlink must await every custom season profile removal',
  )
  assert.match(
    APP,
    /if \(profilesRef\.current === next\) \{[\s\S]{0,180}setProfiles\(previous\)/,
    'a failed profile write must roll back the optimistic UI state',
  )

  // A failed live poll settles the first-check state with an honest retry note.
  assert.match(
    APP,
    /setProviderLiveChecked\(true\)\s*\n\s*setProviderLiveError\(true\)/,
    'a failed live poll must leave the checking state and mark an error',
  )
  const launcherView = read('src/components/HubLaunchersView.tsx')
  assert.match(launcherView, /liveStatusError/, 'the online tab must accept the live error state')
  assert.match(
    launcherView,
    /const liveUnavailable = onlineOnly && !checkingLive && liveStatusError/,
    'a failed poll must mark live status unavailable even with a stale non-empty sample',
  )
  assert.match(
    launcherView,
    /if \(liveUnavailable\) return \[\]/,
    'the online tab must hide stale counts while live status is unavailable',
  )
  assert.match(
    read('src/components/HubTitleBar.tsx'),
    /onlineError \? 'status unavailable'/,
    'the title bar must not show an old online count after a failed poll',
  )
  assert.match(
    launcherView,
    /Live launcher status is unavailable right now\./,
    'the online tab must explain an unavailable live check',
  )
  assert.match(
    launcherView,
    /does not claim any launcher is online or offline while the check is unavailable/,
    'the online tab must not invent an offline result when status is unavailable',
  )

  // Exercise the real folder resolver, not only source text: a build root or
  // its Win64 folder resolves to the canonical root and exact executable, and
  // a folder without the client is rejected.
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-resolve-'))
  try {
    const buildRoot = path.join(tempRoot, '14.60')
    const executable = path.join(
      buildRoot,
      'FortniteGame',
      'Binaries',
      'Win64',
      'FortniteClient-Win64-Shipping.exe',
    )
    fs.mkdirSync(path.dirname(executable), { recursive: true })
    fs.writeFileSync(executable, 'client')

    for (const candidate of [buildRoot, path.dirname(executable)]) {
      const resolved = resolveBuildFolder(candidate)
      assert.equal(resolved.ok, true, `a real client folder must resolve: ${candidate}`)
      assert.equal(path.resolve(resolved.folder), path.resolve(buildRoot))
      assert.equal(path.resolve(resolved.executable), path.resolve(executable))
    }

    const empty = path.join(tempRoot, 'empty-build')
    fs.mkdirSync(empty)
    const rejected = resolveBuildFolder(empty)
    assert.equal(rejected.ok, false, 'a folder without the client must be rejected')
    assert.match(rejected.error, /FortniteClient-Win64-Shipping\.exe/)
    assert.equal(resolveBuildFolder(path.join(tempRoot, 'missing')).ok, false)
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
}

function testProviderLiveCountAdapter() {
  // Exercise the actual renderer adapters, not just their source text. A
  // discovery-only status must carry its community presence through the IPC
  // bridge while staying offline and keeping players undefined.
  const { normalizeProviderLiveStatuses } = loadTsModule('src/lib/providerLiveStatus.ts')
  const statuses = normalizeProviderLiveStatuses({
    crystal: {
      providerId: 'crystal',
      online: false,
      players: undefined,
      communityPlayers: 101,
      populationSource: 'discord',
      populationLabel: 'Crystal Discord',
      servers: 0,
      checkedAt: '2026-12-02T00:00:00.000Z',
    },
    neo: {
      providerId: 'neo',
      online: true,
      players: 1234,
      communityPlayers: 10938,
      populationSource: 'provider',
      servers: 1,
      checkedAt: '2026-12-02T00:00:00.000Z',
    },
    broken: { providerId: 'broken', online: false, communityPlayers: -1 },
    nullCount: { providerId: 'nullCount', online: false, communityPlayers: null },
    pending: {
      providerId: 'pending',
      online: true,
      populationExpected: true,
      servers: 1,
      checkedAt: '2026-12-02T00:00:00.000Z',
    },
    missing: {
      providerId: 'missing',
      online: false,
      populationExpected: true,
      populationMissing: true,
      servers: 0,
      checkedAt: '2026-12-02T00:00:00.000Z',
    },
  })
  assert.equal(statuses.crystal.online, false, 'community presence must not make a discovery card online')
  assert.equal(statuses.crystal.communityPlayers, 101, 'the bridge must keep offline community presence')
  assert.equal(statuses.crystal.players, undefined, 'community presence must never become players')
  assert.equal(statuses.crystal.populationSource, 'discord')
  assert.equal(statuses.crystal.servers, 0)
  assert.equal(statuses.neo.players, 1234, 'an online provider keeps its real player count')
  assert.equal(statuses.neo.communityPlayers, 10938, 'community presence stays separately available')
  assert.equal(statuses.broken.communityPlayers, undefined, 'invalid negative counts are discarded')
  assert.equal(statuses.nullCount.communityPlayers, undefined, 'null IPC values must not become a false zero')
  assert.equal(statuses.pending.populationExpected, true, 'a pending community sample must survive the bridge')
  assert.equal(statuses.missing.populationMissing, true, 'a confirmed-dead invite must survive the bridge')
  assert.match(
    read('src/lib/network.ts'),
    /return normalizeProviderLiveStatuses\(result\)/,
    'the renderer IPC path must use the tested adapter',
  )

  const { livePlayerMetric } = loadBundledTsModule('src/lib/livePlayerMetric.ts')
  const game = livePlayerMetric({ live: { online: true, players: 1234 } })
  assert.equal(game.value, '1.2K')
  assert.equal(game.label, 'players playing')
  assert.equal(game.tone, 'live')
  const community = livePlayerMetric({ live: { online: false, communityPlayers: 101 } })
  assert.equal(community.value, '101')
  assert.equal(community.label, 'in Discord')
  assert.equal(community.source, 'COMMUNITY')
  assert.equal(community.tone, 'community')
  assert.match(community.title, /not in-game players/)
  assert.equal(livePlayerMetric({ live: null }).source, 'POLLING')
  assert.equal(livePlayerMetric({ live: { online: false } }).label, 'no public count')
  assert.equal(
    livePlayerMetric({ live: { online: true, populationExpected: true } }).label,
    'checking live count',
    'a transient community fetch failure must stay in the polling state, not claim no source',
  )
  assert.equal(
    livePlayerMetric({ live: { online: false, populationExpected: true, populationMissing: true } }).label,
    'no public count',
    'a confirmed-dead invite must settle on the honest no-source state',
  )
  assert.equal(livePlayerMetric({ live: { online: true, players: 0 } }).value, '0')
  const mixed = livePlayerMetric({
    live: { online: true, players: 0, communityPlayers: 900 },
  })
  assert.equal(mixed.value, '900', 'positive community presence must stay visible')
  assert.equal(mixed.label, 'in Discord', 'community presence must retain its honest label')
  assert.equal(mixed.tone, 'community')

  // Render the shared row itself so the test proves what a card displays, not
  // only that the helper returns the right strings.
  const React = require('react')
  const { renderToStaticMarkup } = require('react-dom/server')
  const { LivePlayerCount } = loadBundledTsModule('src/components/LivePlayerCount.tsx')
  const render = (live) =>
    renderToStaticMarkup(React.createElement(LivePlayerCount, { launcher: { live } }))
  const communityHtml = render({ online: false, communityPlayers: 101, checkedAt: 'now' })
  assert.match(communityHtml, /101/)
  assert.match(communityHtml, /in Discord/)
  assert.match(communityHtml, /COMMUNITY/)
  assert.doesNotMatch(communityHtml, /players playing/)
  assert.match(render({ online: true, players: 1234 }).replace(/,/g, ''), /1\.2K/)
  assert.match(render({ online: true, players: 1234 }), /LIVE/)
  assert.match(render(null), /checking live count/)
  assert.match(render({ online: true, populationExpected: true }), /checking live count/)
  assert.match(
    render({ online: false, populationExpected: true, populationMissing: true }),
    /no public count/,
  )
  assert.match(render({ online: false }), /no public count/)
  const inlineHtml = renderToStaticMarkup(
    React.createElement(LivePlayerCount, {
      launcher: { live: { online: false, communityPlayers: 101, checkedAt: 'now' } },
      inline: true,
    }),
  )
  assert.match(inlineHtml, /101 in Discord/)
  assert.match(inlineHtml, /data-live-count="community"/)

  const { HubDownloadsView } = loadBundledTsModule('src/components/HubDownloadsView.tsx')
  const downloadLauncher = (key, installed, communityPlayers) => ({
    key,
    providerIds: [],
    primaryProviderId: key,
    runtimeProviderId: null,
    launcherProviderId: null,
    name: key,
    label: key,
    tagline: '',
    seasonIds: [],
    season: { chapter: 1, season: 1, label: 'Ch1 S1', short: 'S1', accent: { from: '#fff', to: '#000', glow: '#fff' } },
    seasonTag: 'Ch1 S1',
    supportLine: 'Supports: test',
    routeLabel: 'test',
    status: 'COMMUNITY',
    safetyLabel: 'Community Project',
    installed,
    progress: null,
    discordUrl: installed ? null : 'https://discord.gg/test',
    importable: !installed,
    website: null,
    runtime: null,
    launcherLabel: null,
    live: { providerId: key, online: false, communityPlayers, checkedAt: 'now' },
    accent: { from: '#fff', to: '#000', glow: '#fff' },
    glyph: key[0].toUpperCase(),
  })
  const noop = () => undefined
  const downloadsHtml = renderToStaticMarkup(
    React.createElement(HubDownloadsView, {
      launchers: [downloadLauncher('InstalledCard', true, 101), downloadLauncher('AdoptCard', false, 202)],
      onNavigate: noop,
      onOpen: noop,
      onClose: noop,
      onDelete: noop,
      onDiscord: noop,
      onRetry: noop,
      onImport: noop,
      runningProviderIds: new Set(),
      closingLauncherKey: null,
      deletingLauncherKey: null,
    }),
  )
  assert.match(downloadsHtml, /101 in Discord/, 'installed Downloads cards must show their live count')
  assert.match(downloadsHtml, /202 in Discord/, 'adoptable Downloads cards must show their live count')
}

async function testMissingDiscordInviteIsNotHammered() {
  let requests = 0
  const status = await probeProviderStatus(
    {
      id: 'missing-invite-check',
      name: 'Missing invite check',
      mode: 'external',
      launchKind: 'discord',
      population: { kind: 'discord', invite: 'missinginvite', label: 'Missing Discord' },
    },
    {
      fetchImpl: async () => {
        requests += 1
        return new Response(JSON.stringify({ message: 'Unknown Invite', code: 10006 }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        })
      },
    },
  )
  assert.equal(requests, 1, 'a missing invite must not be retried three times')
  assert.equal(status.communityPlayers, undefined)
  assert.equal(status.players, undefined)
  assert.equal(status.populationExpected, true, 'the card must know a community source exists')
  assert.equal(status.populationMissing, true, 'the dead invite must be distinguished from a transient failure')
  assert.equal(status.online, false, 'a missing invite must never look like an online server')
}

async function testDiscordPresenceRetry() {
  const crystal = providerCatalog().find((provider) => provider.id === 'crystal')
  assert.ok(crystal, 'Crystal must stay in the catalog')
  let requests = 0
  const status = await probeProviderStatus(crystal, {
    fetchImpl: async () => {
      requests += 1
      if (requests === 1) {
        return new Response('{}', {
          status: 429,
          headers: { 'retry-after': '0.001', 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ approximate_presence_count: 77 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  assert.equal(requests, 2, 'a rate-limited Discord probe must retry once')
  assert.equal(status.communityPlayers, 77, 'the retry must keep the community count')
  assert.equal(status.players, undefined, 'the retry must not create a game-player count')
  assert.equal(status.online, false, 'a Discord presence retry must not create an online server')
}

/**
 * Launcher installers must never use the old fetch() body reader, which turns
 * a CDN reset into `TypeError: terminated`. The live download is exercised
 * against a local server that cuts the first response in half; the retry must
 * ask for the remaining bytes and the finished file must be a real MZ setup.
 */
async function testResilientLauncherDownloads() {
  const { downloadInstaller, validateInstaller } = require('../electron/installerDownload.cjs')
  const runtime = read('electron/providerRuntime.cjs')
  assert.equal(/getReader\(|downloadInstallerOnce|response\.body/.test(runtime), false, 'the launcher installer must not use a fetch body stream')
  assert.match(runtime, /require\('\.\/installerDownload\.cjs'\)/, 'providerRuntime must use the resilient downloader')
  assert.match(runtime, /await validateInstaller\(installer, metadata\)/, 'cached installers must be header-checked too')
  const transport = read('electron/installerDownload.cjs')
  assert.match(transport, /electron\.net\.request/, 'downloads must use Electron net.request')
  assert.match(transport, /new electron\.BrowserWindow/, 'downloads must have an off-screen BrowserWindow fallback')
  assert.match(transport, /headers\.range = `bytes=\$\{offset\}-/, 'downloads must send a byte Range when resuming')
  assert.match(transport, /function validateInstaller/, 'downloads must validate the installer header')
  assert.match(transport, /function probeTotalSize/, 'downloads must verify the host total before accepting a file')
  assert.match(transport, /if-range/, 'a resume must be tied to the host ETag/Last-Modified')
  assert.match(transport, /existingMeta/, 'a partial without matching identity must be discarded')
  assert.match(transport, /isMz/, 'EXE downloads must be checked for the MZ header')

  // Every active launcher URL is HTTPS, never loopback. Live reachability is
  // audited separately; this lock prevents a future local/plain-HTTP route.
  const catalog = JSON.parse(read('resources/providers/provider.json')).providers || []
  for (const provider of catalog) {
    for (const url of [provider.runtime?.downloadUrl, provider.runtime?.versionUrl]) {
      if (!url) continue
      const parsed = new URL(url)
      assert.equal(parsed.protocol, 'https:', `${provider.id} launcher URL is not HTTPS`)
      assert.equal(
        /^(?:127\.0\.0\.1|localhost|\[::1\])$/i.test(parsed.hostname),
        false,
        `${provider.id} launcher URL points at loopback`,
      )
    }
  }

  const total = 180 * 1024
  const payload = Buffer.alloc(total, 0x41)
  payload[0] = 0x4d
  payload[1] = 0x5a
  let requests = 0
  const ranges = []
  const server = http.createServer((req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'content-length': total, 'content-type': 'application/octet-stream' })
      res.end()
      return
    }
    requests += 1
    const range = String(req.headers.range || '')
    ranges.push(range)
    const match = /^bytes=(\d+)-/.exec(range)
    const start = match ? Number(match[1]) : 0
    if (requests === 1) {
      // Echo-style first answer: no Content-Length, then the connection drops.
      // The independent probe total is what makes this short read detectable.
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.write(payload.subarray(0, 70 * 1024))
      setTimeout(() => res.destroy(), 20)
      return
    }
    res.writeHead(206, {
      'content-length': total - start,
      'content-range': `bytes ${start}-${total - 1}/${total}`,
      'content-type': 'application/octet-stream',
    })
    res.end(payload.subarray(start))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-launcher-download-'))
  const target = path.join(dir, 'EchoLauncher-Setup.exe')
  try {
    const result = await downloadInstaller(
      { url: `http://127.0.0.1:${server.address().port}/download` },
      { kind: 'exe' },
      { target },
    )
    assert.ok(requests >= 2, 'a terminated stream must be retried')
    assert.match(ranges[0] || '', /^bytes=0-\d+$/, 'the first request must use a bounded Range')
    assert.match(ranges[1] || '', /^bytes=[1-9]\d*-\d+$/, 'the retry must resume at the received byte offset')
    assert.equal(result.size, total)
    assert.deepEqual(fs.readFileSync(target), payload, 'the resumed download must contain every byte')
    assert.equal(fs.existsSync(`${target}.part`), false, 'the partial file must be cleaned up')

    const bad = path.join(dir, 'not-an-installer.exe')
    fs.writeFileSync(bad, Buffer.alloc(70 * 1024, 0x41))
    await assert.rejects(() => validateInstaller(bad, { kind: 'exe' }), /not a valid Windows installer/i)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function testRebootAutoLaunch() {
  const existing = { name: 'My own build', gameVersion: '7.30', location: 'D:\\games\\other' }
  const storage = {
    versions: JSON.stringify([existing]),
    version: existing.name,
    username: 'Tommy',
    password: '',
    custom_launch_args: '-epicapp=Fortnite',
  }
  const build = {
    name: 'Chapter 1 Season 6',
    gameVersion: '6.21',
    location: path.join('C:\\Users\\tommy\\AppData\\Roaming\\VAULTED Launcher\\builds\\ch1-s6'),
  }
  const merged = mergeSavedBuild(storage, build)
  const versions = JSON.parse(merged.storage.versions)
  assert.equal(versions.length, 2, 'the player\'s saved build must be kept')
  assert.equal(versions[0].name, existing.name)
  assert.equal(versions[1].name, build.name)
  assert.equal(versions[1].gameVersion, '6.21')
  assert.equal(merged.storage.version, build.name, 'the VAULTED build must be selected')
  assert.equal(merged.storage.username, 'Tommy')
  assert.equal(merged.storage.custom_launch_args, '-epicapp=Fortnite')

  const again = mergeSavedBuild(merged.storage, build)
  assert.equal(JSON.parse(again.storage.versions).length, 2, 're-wiring must not duplicate the build')
  const renamed = mergeSavedBuild(merged.storage, { ...build, name: 'C1S6' })
  assert.equal(JSON.parse(renamed.storage.versions).length, 2, 'same folder updates in place')
  assert.equal(renamed.storage.version, 'C1S6')

  // A corrupt storage file must not discard the player's name/args.
  const recovered = mergeSavedBuild({ versions: 'not json', username: 'Tommy' }, build)
  assert.equal(JSON.parse(recovered.storage.versions).length, 1)
  assert.equal(recovered.storage.username, 'Tommy')

  // Main wires the build before spawning the launcher, then clicks its own
  // Play action and reports the real client PID (never the launcher PID).
  assert.match(MAIN, /writeSavedBuild\(\{/, 'the launcher config must be written before start')
  assert.match(MAIN, /beginCompanionGameWatch/, 'main must watch for the real game process')
  assert.match(MAIN, /clickCompanionPlayButton/, 'main must trigger the launcher Play action')
  assert.match(MAIN, /arc:companion-game-started/)
  assert.match(MAIN, /arc:companion-game-timeout/)
  assert.match(read('electron/preload.cjs'), /arc:companion-game-started/)

  const app = read('src/App.tsx')
  assert.match(app, /Starting launcher & Fortnite…/, 'the waiting status must be shown')
  assert.match(app, /result\.waitingForGame === true/)
  assert.match(app, /subscribeCompanionGameStarted/)
  assert.match(app, /subscribeCompanionGameTimeout/)
  // Only the observed-process event may flip the card to Running: the waiting
  // branch returns before the immediate `running` assignment.
  const waitingStart = app.indexOf('result.waitingForGame === true')
  assert.ok(waitingStart > 0)
  const waitingLaunching = app.indexOf("setPhase('launching')", waitingStart)
  const waitingReturn = app.indexOf('return true', waitingStart)
  const waitingRunning = app.indexOf("setPhase('running')", waitingStart)
  assert.ok(
    waitingLaunching > waitingStart && waitingLaunching < waitingReturn,
    'the launcher wait must stay on the launching phase',
  )
  assert.ok(
    waitingRunning > waitingReturn,
    'running must only be set after the game-start event',
  )
}

/**
 * The discord-gated communities stay playable only through the two-step
 * import: their invite is Step 1, their own launcher is Step 2, and the file
 * the player brings back is scanned before it can unlock anything.
 */
function testCommunityLauncherUnlock() {
  const launcher = read('electron/communityLauncher.cjs')
  assert.match(launcher, /assertInstallerSafe\(target/, 'community launchers must pass the SFX gate')
  assert.match(launcher, /scanWithDefender/, 'community launchers must be scanned by Defender')
  assert.match(launcher, /LOCAL_HOST/, 'a loopback backend must be detected')
  assert.match(launcher, /BACKEND_CONTEXT/, 'a loopback backend must be detected in configs')
  assert.match(launcher, /kind === 'msi'/, 'MSI launchers must install through msiexec')
  assert.match(launcher, /community-launchers\.json/)

  assert.match(
    MAIN,
    /arc:community-launcher-import/,
    'main must expose the community launcher import',
  )
  assert.match(MAIN, /startImportedCommunityLauncher/, 'the imported launcher must have a start path')
  assert.match(
    MAIN,
    /const shown = await showCompanionLauncherProcess\(child\.pid, launcherNames, \{\s*attempts: \d+\s*\}\)/,
    'an imported community launcher opens visibly for its one-time sign-in',
  )
  assert.match(
    MAIN,
    /function watchCommunityGameStart\(/,
    'the game-start watcher must keep the launcher open',
  )
  const watchStart = MAIN.indexOf('function watchCommunityGameStart(')
  const watchBody = MAIN.slice(watchStart, watchStart + 4200)
  assert.doesNotMatch(
    watchBody,
    /hideCompanionLauncher|startCompanionWindowHider/,
    'the game starting must never hide the launcher the player opened',
  )
  assert.match(
    launcher,
    /stagePortableLauncher/,
    'a portable .exe is copied into the provider folder, never run as a setup',
  )
  assert.match(
    launcher,
    /await fs\.promises\.cp\(sourceDirectory, folder/,
    'a portable launcher keeps the folder and files it ships with',
  )
  const stagingStart = launcher.indexOf('const PORTABLE_COMPANION')
  const stagingEnd = launcher.indexOf('async function installLauncherFile')
  assert.ok(
    stagingStart > 0 && stagingEnd > stagingStart,
    'the portable staging block must stay identifiable',
  )
  assert.doesNotMatch(
    launcher.slice(stagingStart, stagingEnd),
    /Sync\(/,
    'staging a multi-GB launcher folder must never block the main process',
  )
  assert.match(
    launcher,
    /copyPortableCompanions/,
    'a launcher dropped in Downloads still brings its DLLs and data',
  )
  assert.match(
    launcher,
    /inspectExecutableForLocalBackend/,
    'a portable .exe image is checked for a bundled local backend',
  )
  assert.match(
    MAIN,
    /path\.join\(base, 'VAULTED', 'community-launchers'\)/,
    'imports live under %LOCALAPPDATA%\\VAULTED\\community-launchers',
  )
  assert.match(
    MAIN,
    /startCompanionLauncher\(providerId, \{ folder \}\)/,
    'Start hands the imported launcher the installed season folder',
  )
  assert.match(
    MAIN,
    /startImportedCommunityLauncher\(id, launchOptions\)/,
    'Play opens the imported launcher for a community season',
  )
  assert.doesNotMatch(
    MAIN,
    /community-launcher-import[\s\S]{0,400}shell:\s*true/,
    'an imported community launcher must never run through a shell',
  )

  const modal = read('src/components/DiscordGateModal.tsx')
  assert.match(modal, /Step 1 — Join Discord & Download Their Launcher/)
  assert.match(modal, /CommunityLauncherPanel/)
  const panel = read('src/components/CommunityLauncherPanel.tsx')
  assert.match(panel, /Step 2 — Select \/ Drop Downloaded Launcher/)
  assert.match(panel, /importCommunityLauncherFile/)

  const app = read('src/App.tsx')
  assert.match(
    app,
    /communityProvider\?\.directLaunch === true &&/,
    'Play must unlock a Discord season once its launcher is verified',
  )
  assert.match(app, /const communityUnlocked = Boolean\(/, 'the unlock must stay explicit')

  // The safety gate itself is untouched by this feature.
  const safety = read('electron/installerSafety.cjs')
  assert.ok(safety.includes('Add-MpPreference'), 'the Defender-tampering block must stay')
  assert.ok(safety.includes('assertInstallerSafe'), 'the shared installer gate must stay exported')
  assert.match(
    read('src/lib/onlinePolicy.ts'),
    /'reboot-official', 'reboot', 'echo'/,
    'the renderer ban list must not change',
  )
}

/**
 * A build downloaded inside a companion launcher's own library is still an
 * installed season. Lock the readers for every launcher format VAULTED can
 * verify from disk, and the renderer handoff that turns those folders into
 * Play-ready cards.
 */
function testLauncherLibraryDetection() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-launcher-library-'))
  try {
    const local = path.join(temp, 'Local')
    const roaming = path.join(temp, 'Roaming')
    const makeBuild = (name, version) => {
      const folder = path.join(temp, 'builds', name)
      const exe = path.join(
        folder,
        'FortniteGame',
        'Binaries',
        'Win64',
        'FortniteClient-Win64-Shipping.exe',
      )
      fs.mkdirSync(path.dirname(exe), { recursive: true })
      fs.writeFileSync(exe, version)
      return folder
    }
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
    }

    const omen = makeBuild('ch1-s3', '3.6')
    write(path.join(roaming, 'launcher.omenmp.mp', '.library'), {
      libraryDiskEntries: [{ path: omen, version: 3.6 }],
    })

    const era = makeBuild('ch1-s6', '6.21')
    write(path.join(roaming, 'Era Launcher', 'library.json'), {
      builds: [{ directory: era }],
    })

    const hydro = makeBuild('ch2-s5', '15.50')
    write(path.join(local, 'Hydro', 'LauncherV4', 'seasons.json'), {
      '15.50': { path: hydro, version: '15.50' },
    })

    const eon = makeBuild('ch2-s7', '17.50')
    write(
      path.join(local, 'EonLauncherV2', 'Settings.ini'),
      `[Game]\r\nFortnitePath=${eon.replace(/\\/g, '\\\\')}\r\n`,
    )

    const hestia = makeBuild('ch1-s2', '1.11')
    write(
      path.join(
        local,
        'xyz.hestia.launcher',
        'EBWebView',
        'Default',
        'Local Storage',
        'leveldb',
        '000003.log',
      ),
      `hestia.installs ${JSON.stringify({ path: hestia })}`,
    )

    const retrac = makeBuild('ch2-s4', '14.60')
    write(
      path.join(
        local,
        'launcher.retrac.site',
        'EBWebView',
        'Default',
        'Local Storage',
        'leveldb',
        '000003.log',
      ),
      `library ${JSON.stringify({ state: { library: [{ rootLocation: retrac }] } })}`,
    )

    const found = scanLauncherBuilds({ env: { LOCALAPPDATA: local, APPDATA: roaming } })
    const byProvider = new Map(found.map((entry) => [entry.providerId, entry]))
    for (const [providerId, folder] of [
      ['omen-official', omen],
      ['era-official', era],
      ['hydro', hydro],
      ['eon', eon],
      ['hestia-official', hestia],
      ['retrac-official', retrac],
    ]) {
      assert.ok(byProvider.has(providerId), `${providerId} library must be detected`)
      assert.equal(
        path.resolve(byProvider.get(providerId).folder).toLowerCase(),
        path.resolve(folder).toLowerCase(),
        `${providerId} must resolve to its exact build folder`,
      )
      assert.ok(
        fs.existsSync(byProvider.get(providerId).executable),
        `${providerId} must only register a folder with a real client`,
      )
    }

    // A stale entry whose client disappeared is never offered as Play-ready.
    fs.rmSync(era, { recursive: true, force: true })
    assert.equal(
      scanLauncherBuilds({ env: { LOCALAPPDATA: local, APPDATA: roaming } }).some(
        (entry) => entry.providerId === 'era-official',
      ),
      false,
      'a removed base build must not stay registered',
    )
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }

  assert.match(MAIN, /arc:scan-launcher-builds/, 'main must expose the launcher-library scan')
  assert.match(
    read('electron/preload.cjs'),
    /scanLauncherBuilds/,
    'the renderer must receive launcher-library builds through the preload bridge',
  )
  assert.match(
    APP,
    /scanLauncherLibraryBuilds\(\)[\s\S]{0,180}applyDetectedFolders\(launcherBuilds\)/,
    'startup must merge launcher-library builds into the season cards',
  )
  assert.match(
    APP,
    /const syncLauncherLibraries[\s\S]{0,500}addEventListener\('focus', onFocus\)/,
    'a launcher download made while VAULTED is open must appear on focus',
  )
}

/**
 * A plain folder scan must not turn a leftover FortniteGame data tree into a
 * Play-ready install. Exercise the same helper the scan uses with a data-only
 * folder, a real client, and a launcher-only folder, then verify the scan is
 * wired to it.
 */
function testPlainBuildScanRequiresClient() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-build-scan-'))
  try {
    const make = (name, exe) => {
      const folder = path.join(temp, name)
      fs.mkdirSync(path.join(folder, 'FortniteGame', 'Binaries', 'Win64'), { recursive: true })
      if (exe) fs.writeFileSync(path.join(folder, 'FortniteGame', 'Binaries', 'Win64', exe), 'x')
      return folder
    }
    const dataOnly = make('data-only', '')
    const real = make('real', 'FortniteClient-Win64-Shipping.exe')
    const launcherOnly = make('launcher-only', 'FortniteLauncher.exe')
    const { findExecutable } = require('../electron/buildExecutable.cjs')

    assert.equal(
      findExecutable(dataOnly),
      null,
      'a FortniteGame data tree without a client must not count as installed',
    )
    assert.equal(
      findExecutable(launcherOnly),
      null,
      'a launcher-only build is not a Shipping client and must stay out of the plain scan',
    )
    assert.equal(
      path.resolve(findExecutable(real)),
      path.resolve(real, 'FortniteGame', 'Binaries', 'Win64', 'FortniteClient-Win64-Shipping.exe'),
      'a real client must still be found',
    )
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }

  const scanAt = MAIN.indexOf('function scanForBuilds')
  const addAt = MAIN.indexOf('const addFolder = (folder)', scanAt)
  const addEnd = MAIN.indexOf('const walk = (dir, depth)', addAt)
  const resolvedAt = MAIN.indexOf('const resolved = path.resolve(folder)', addAt)
  assert.ok(
    scanAt > 0 && addAt > scanAt && addEnd > addAt && resolvedAt > addAt && resolvedAt < addEnd,
    'the plain build scan is missing',
  )
  const addBody = MAIN.slice(addAt, addEnd)
  assert.match(
    addBody,
    /if \(!findExecutable\(resolved\)\) return/,
    'a folder without a real client executable must not be reported as installed',
  )
}

/**
 * The community junction is handed back by the launcher's library on the next
 * Play. It must stay a valid pointer to the real build; re-pointing it at
 * itself creates an ELOOP and the launcher then reports the client missing.
 */
function testCommunityJunctionRepairsItself() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-junction-'))
  try {
    const local = path.join(temp, 'local')
    const roaming = path.join(temp, 'roaming')
    const build = path.join(roaming, 'VAULTED Launcher', 'builds', 'ch1-s3')
    const client = path.join(
      build,
      'FortniteGame',
      'Binaries',
      'Win64',
      'FortniteClient-Win64-Shipping.exe',
    )
    fs.mkdirSync(path.dirname(client), { recursive: true })
    fs.writeFileSync(client, '')
    const env = { LOCALAPPDATA: local, APPDATA: roaming }

    const link = communityBuildJunction(build, { env })
    assert.equal(path.basename(link), 'ch1-s3')
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'a real folder gets a junction')
    assert.equal(
      path.resolve(fs.readlinkSync(link)).toLowerCase(),
      path.resolve(build).toLowerCase(),
      'the junction must point at the real build',
    )
    assert.equal(fs.statSync(client).isFile(), true)

    // The launcher hands the junction path back: it must not become a loop.
    const again = communityBuildJunction(link, { env })
    assert.equal(path.resolve(again).toLowerCase(), path.resolve(link).toLowerCase())
    assert.equal(
      path.resolve(fs.readlinkSync(link)).toLowerCase(),
      path.resolve(build).toLowerCase(),
      'a repeated handoff must keep the real target',
    )
    assert.equal(fs.statSync(client).isFile(), true, 'the client stays readable after a repeat handoff')

    // An older self-referential junction is repaired for the next launch.
    fs.unlinkSync(link)
    fs.symlinkSync(link, link, process.platform === 'win32' ? 'junction' : 'dir')
    const repaired = communityBuildJunction(link, { env })
    assert.equal(path.resolve(repaired).toLowerCase(), path.resolve(link).toLowerCase())
    assert.equal(
      path.resolve(fs.readlinkSync(link)).toLowerCase(),
      path.resolve(build).toLowerCase(),
      'a looped junction must be re-pointed at the real build',
    )
    assert.equal(fs.statSync(client).isFile(), true, 'repair must expose the client again')
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

/**
 * A folder discovered in a launcher's own library must stay attached to that
 * launcher. Otherwise a season downloaded in Era falls back to the season's
 * primary Omen route, which does not contain the downloaded build.
 */
function testDetectedBuildStaysWithLauncher() {
  const LAUNCH = read('src/lib/launch.ts')
  const PROFILES = read('src/lib/profiles.ts')
  assert.match(
    LAUNCH,
    /export interface LauncherLibraryBuild \{[\s\S]{0,200}providerId: string[\s\S]{0,200}folder: string/,
    'a launcher-library build must carry both its provider and folder',
  )
  assert.match(
    LAUNCH,
    /scanLauncherLibraryBuilds\(\): Promise<LauncherLibraryBuild\[\]>/,
    'the renderer scan must return launcher-aware entries, not bare folders',
  )
  assert.match(
    LAUNCH,
    /found\.set\(key, \{[\s\S]{0,80}providerId,/,
    'the renderer must preserve the launcher that supplied each folder',
  )
  assert.match(PROFILES, /launcherProviderId\?: string/, 'profiles must persist the supplying launcher')
  assert.match(
    PROFILES,
    /raw\.launcherProviderId/,
    'a saved profiles.json launcher association must survive reload',
  )
  assert.match(
    PROFILES,
    /const sameFolder =[\s\S]{0,200}?normalizeProfilePath\(detection\.folder\)/,
    'a scan must compare folders before keeping a launcher association',
  )
  assert.match(
    PROFILES,
    /detectedLauncher\s*\?\s*sameFolder && launcherFamily\(existingLauncher\) === launcherFamily\(detectedLauncher\)/,
    'only the same project in the same folder may keep the existing launcher',
  )
  assert.match(
    PROFILES,
    /const detectedLauncher = detection\.launcherProviderId[\s\S]{0,900}?launcherProviderId: keepExistingLauncher[\s\S]{0,100}?existingLauncher[\s\S]{0,100}?detectedLauncher \|\| undefined/,
    'a detected launcher must be stored with its season without stealing a same-project install',
  )
  assert.match(
    PROFILES,
    /launcherProviderId: launcherProviderId \|\| undefined/,
    'the applied card must expose the detected launcher for Play',
  )
  assert.match(
    APP,
    /Array<string \| LauncherLibraryBuild>/,
    'the scan merge must accept launcher-aware entries',
  )
  assert.match(
    APP,
    /const detection: DetectedBuild = launcherProviderId[\s\S]{0,80}\{ \.\.\.match, launcherProviderId \}/,
    'a scan match must keep the launcher that supplied the folder',
  )
  assert.match(
    APP,
    /const suppliedLauncher = \([\s\S]{0,900}build\.launcherProviderId[\s\S]{0,900}startOnlineProvider\(build, suppliedLauncher\)/,
    'Play must open the detected launcher instead of the primary route',
  )
  // The detected launcher is a hard route, not an Auto candidate that a live
  // status check may discard.
  assert.ok(
    APP.indexOf('build.launcherProviderId') < APP.indexOf('const automaticExternal'),
    'the detected launcher must be chosen before the primary Auto route',
  )
}

/**
 * Play is a folder -> exact build -> launcher Play handoff. Lock every active
 * external season to a launcher path and lock the known launchers to the API
 * or persisted library each project actually ships.
 */
function testEraHeadlessLibrarySeed() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vaulted-era-library-'))
  const previousAppData = process.env.APPDATA
  const game = path.join(temp, 'builds', 'ch1-s1', 'Fortnite')
  const client = path.join(
    game,
    'FortniteGame',
    'Binaries',
    'Win64',
    'FortniteClient-Win64-Shipping.exe',
  )
  const libraryFile = path.join(temp, 'Roaming', 'Era Launcher', 'library.json')
  fs.mkdirSync(path.dirname(client), { recursive: true })
  fs.writeFileSync(client, '')
  process.env.APPDATA = path.join(temp, 'Roaming')
  try {
    const { ensureEraLibraryEntry } = require('../electron/companionPlay.cjs')
    const first = ensureEraLibraryEntry(path.join(temp, 'builds', 'ch1-s1'))
    assert.equal(first.ok, true, 'Era seeding must succeed for a complete build')
    assert.equal(first.written, true, 'the first seed must add the build')
    const library = JSON.parse(fs.readFileSync(libraryFile, 'utf8'))
    assert.equal(library.builds.length, 1)
    assert.equal(path.resolve(library.builds[0].directory), path.resolve(game))
    assert.match(
      library.builds[0].id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      'Era needs a stable build id',
    )
    const second = ensureEraLibraryEntry(path.join(temp, 'builds', 'ch1-s1'))
    assert.equal(second.written, false, 'a second Play must not duplicate the build')
    assert.equal(JSON.parse(fs.readFileSync(libraryFile, 'utf8')).builds.length, 1)

    // An unreadable library is never overwritten just to force a launch.
    fs.writeFileSync(libraryFile, '{broken')
    const broken = ensureEraLibraryEntry(path.join(temp, 'builds', 'ch1-s1'))
    assert.equal(broken.ok, false)
    assert.equal(fs.readFileSync(libraryFile, 'utf8'), '{broken')
  } finally {
    if (previousAppData === undefined) delete process.env.APPDATA
    else process.env.APPDATA = previousAppData
    fs.rmSync(temp, { recursive: true, force: true })
  }
}

function testCompanionPlayWiring() {
  const source = read('electron/companionPlay.cjs')
  for (const providerId of [
    'era-official',
    'hydro',
    'neo',
    'omen-official',
    'hestia-official',
    'retrac-official',
    'eon',
  ]) {
    assert.ok(
      COMPANION_PLAY_ADAPTERS[providerId],
      `${providerId} must keep an exact-folder Play adapter`,
    )
  }
  assert.match(source, /window\.era\.invoke\('game\.launch'/, 'Era must launch its own build id')
  assert.match(
    source,
    /function ensureEraLibraryEntry/,
    'Era must seed its library file directly instead of opening a folder dialog',
  )
  assert.match(
    source,
    /if \(!seeded\.ok\) return \{ status: 'needs-import'/,
    'Era must not fall back to a visible folder picker',
  )
  assert.doesNotMatch(
    source,
    /invoke\('library\.addExisting'|pickFolderInNativeDialog/,
    'Era Play must not open a native folder dialog over the game',
  )
  assert.match(source, /window\.hydro\.gameLaunch/, 'Hydro must launch its season key')
  assert.match(source, /launch_neo_build/, 'Neo must launch the exact install path')
  assert.match(source, /library\.LaunchBuild/, 'Omen must use its library launch path')
  assert.match(source, /hestia\.installs/, 'Hestia must point its install map at the build')
  assert.match(
    source,
    /windows-\$\{build\.version\}/,
    'Hestia must key the exact downloaded build version, not only 1.11',
  )
  assert.match(
    source,
    /exact-build-not-found/,
    'a generic launcher must not launch the wrong season when its card cannot be identified',
  )
  assert.match(source, /localStorage\.getItem\('library'\)/, 'Retrac must seed its persisted library')
  assert.match(source, /FortnitePath/, 'Eon must point Settings.ini at the build')

  const external = providerCatalog().filter(
    (provider) => provider.mode === 'external' || provider.external === true,
  )
  for (const provider of external) {
    // Discovery-only projects are intentionally not launched through Play.
    if (provider.discordGate?.statusOnly === true && !provider.launcher) continue
    assert.ok(
      provider.directLaunch === true ||
        providerRuntimeMetadata(provider.id) ||
        provider.launcher,
      `${provider.id} needs a Play handoff to its community launcher`,
    )
  }

  const openAt = MAIN.indexOf('async function openProviderLauncherEntry(')
  const launchAt = MAIN.indexOf('async function launchOnlineProvider(', openAt)
  const handoff = MAIN.slice(openAt, launchAt)
  assert.match(handoff, /beginCompanionAutoPlay\(/, 'Play must press the launcher Play automatically')
  assert.match(handoff, /watchCommunityGameStart\(/, 'Play must wait for the real client')
  assert.match(handoff, /hidden: false/, 'the companion must start visibly')
  assert.match(
    handoff,
    /showCompanionLauncherProcess\(imported\.pid/,
    'an imported community launcher must be shown on Play',
  )
  assert.match(
    handoff,
    /onSpawn: \(child\) => watchCommunityLauncherExit\(id, child, names\)/,
    'a launcher that exits during or after the stability wait must still be reported',
  )
  assert.match(MAIN, /pageTimeoutMs: 3_000/, 'Play must not wait eight seconds for a launcher page')
  assert.match(MAIN, /port: started\.bridgePort/, 'the prepare session must keep its bridge port')
  const autoPlayAt = MAIN.indexOf('function beginCompanionAutoPlay(')
  const autoPlayBody = MAIN.slice(autoPlayAt, MAIN.indexOf('async function openProviderLauncherEntry(', autoPlayAt))
  const importAt = autoPlayBody.indexOf("if (result?.status === 'needs-import')")
  const importBody = autoPlayBody.slice(
    importAt,
    autoPlayBody.indexOf("if (result?.status === 'needs-sign-in')", importAt),
  )
  assert.ok(importAt > 0 && importBody.length > 0, 'the auto-Play loop must handle a missing build')
  const signInProbeAt = importBody.indexOf('const needsSignIn = await signedOut()')
  assert.ok(signInProbeAt > 0, 'a missing build must check for a first-run sign-in page')
  assert.doesNotMatch(
    importBody.slice(0, signInProbeAt),
    /revealLauncher/,
    'a missing library entry must not show the launcher before checking sign-in',
  )
  assert.match(
    importBody.slice(signInProbeAt),
    /if \(needsSignIn === true\)[\s\S]{0,300}?revealLauncher/,
    'a first-run account page must be revealed',
  )
  assert.match(
    read('src/App.tsx'),
    /result\.autoPlay === true/,
    'the card must not tell the player to press Play when VAULTED can',
  )
  assert.match(
    APP,
    /const actualVersion = await detectInstalledVersion\(build\)[\s\S]{0,900}provider\.mode === 'external'/,
    'every external Play must verify the folder really holds the card build first',
  )
  const retracAt = APP.indexOf('const openRetracBuild = useCallback')
  assert.ok(retracAt > 0, 'the Retrac Play entry point is missing')
  const retracBody = APP.slice(retracAt, APP.indexOf('const openAccountPrompt', retracAt))
  assert.match(
    retracBody,
    /const actualVersion = await detectInstalledVersion\(build\)/,
    'Retrac must verify the exact 14.60 client before opening',
  )
  assert.match(
    retracBody,
    /externalLauncherRef\.current = \{[\s\S]{0,200}providerId: 'retrac-official'/,
    'Retrac must register its tracked launcher PID so observed game-start and Stop both work',
  )
  assert.match(
    read('src/lib/launch.ts'),
    /autoPlay\?: boolean/,
    'the renderer must receive the auto-Play handoff result',
  )
}

/**
 * The player rule for every launcher: the card's green button opens it on the
 * same click, the launcher window is shown immediately, and Play never hides it
 * when Fortnite starts. Every card surface routes to the same handler.
 */
function testEveryLauncherOpensAndStaysOpen() {
  const openAt = MAIN.indexOf('async function openProviderLauncherEntry(')
  const handoff = MAIN.slice(
    openAt,
    MAIN.indexOf('async function launchOnlineProvider(', openAt),
  )
  assert.match(
    handoff,
    /const shown = await showCompanionLauncherProcess\(started\.pid/,
    'the Play handoff must show the launcher before doing anything else',
  )
  assert.doesNotMatch(handoff, /result\.visible = false/)

  const autoAt = MAIN.indexOf('function beginCompanionAutoPlay(')
  const autoEnd = MAIN.indexOf('const COMMUNITY_GAME_TIMEOUT_MS', autoAt)
  assert.ok(autoAt > 0 && autoEnd > autoAt, 'the auto-Play loop was not found')
  const autoBody = MAIN.slice(autoAt, autoEnd)
  assert.match(autoBody, /const keepVisible = async \(\) =>/, 'auto-Play must keep the window open')
  assert.match(autoBody, /ensureCompanionLauncherVisible\(pid/, 'auto-Play must re-show a hidden window')
  assert.doesNotMatch(
    autoBody,
    /hideCompanionLauncher|startCompanionWindowHider/,
    'auto-Play must never hide the launcher again',
  )

  const watchAt = MAIN.indexOf('function watchCommunityGameStart(')
  const watchBody = MAIN.slice(watchAt, watchAt + 4200)
  assert.doesNotMatch(
    watchBody,
    /hideCompanionLauncher|startCompanionWindowHider/,
    'Fortnite starting must not hide the launcher that started it',
  )
  assert.match(watchBody, /ensureCompanionLauncherVisible\(target/, 'the game watcher must keep it visible')

  const spawnAt = MAIN.indexOf('function spawnExternalLauncher(')
  const spawnBody = MAIN.slice(spawnAt, openAt)
  assert.match(
    spawnBody,
    /showCompanionLauncherProcess\(earlyPid/,
    'spawning a launcher must show it at once',
  )
  assert.doesNotMatch(spawnBody, /hideCompanionLauncher\(earlyPid\)/, 'spawning must not hide it')

  const downloadAt = MAIN.indexOf('async function startCompanionDownload(')
  const downloadBody = MAIN.slice(
    downloadAt,
    MAIN.indexOf('async function launcherInstall(', downloadAt),
  )
  assert.match(
    downloadBody,
    /showCompanionLauncherProcess\(/,
    'a launcher download must show its own window',
  )
  assert.doesNotMatch(
    downloadBody,
    /startCompanionWindowHider\(id, child\.pid\)/,
    'a launcher download must not leave the launcher hidden',
  )

  assert.match(
    APP,
    /const handleHubOpen = useCallback[\s\S]{0,1400}?signInOnly: true/,
    'every launcher card must use the visible Start handoff',
  )
  assert.match(APP, /setView\('launchers'\)/, 'a finished install must land on All Launchers')
  assert.ok(
    (APP.match(/setView\('launchers'\)/g) || []).length >= 4,
    'hub installs, community imports, runtime installs and community installs must all land on All Launchers',
  )
  assert.match(
    downloadBody,
    /visible: started\.visible !== false/,
    'a launcher download must report whether its real window was shown',
  )
  assert.match(
    read('src/components/LauncherCard.tsx'),
    /const canOpen = launcher\.installed/,
    'an installed launcher must expose its green Start button',
  )

  const surfaces = [
    'src/components/HubHome.tsx',
    'src/components/HubLaunchersView.tsx',
    'src/components/HubLibraryView.tsx',
    'src/components/HubCommunityView.tsx',
    'src/components/HubDownloadsView.tsx',
  ]
  for (const surface of surfaces) {
    assert.match(read(surface), /onOpen/, `${surface} must route its Start button to the shared open handler`)
  }
}

async function run() {
  try {
    testCommunityLauncherUnlock()
    testLifecycleRule()
  testLauncherOutlivesBootstrapper()
  testLaunchWiring()
  testWorkingSeasons()
  testEclipseAddsChapter2Season1Route()
  testResearchedLaunchersStayUnwired()
  testLawinServerBan()
  testOnlineRoutes()
  testDiscordOnlyDirectLaunch()
  testSessionStability()
  testProviderIsolation()
  testCardStates()
  testHestiaAddsChapter1Season2Route()
  testVexAddsChapter1Season7Route()
  testChapter1Season1StaysOffline()
  testDiscordSeasonDownloadsItsExactArchive()
  testCompanionLaunchPayload()
  testDirectSeasonStart()
  testInstallRoutePolicy()
  testBuildDownloadOwnership()
  testInstallSeasonRequiresExplicitClick()
      testCompanionDownloadHandoff()
    testLauncherCatalogExpansion()
    await testDiscoveryOnlyStatus()
    testLauncherLibraryDetection()
    testPlainBuildScanRequiresClient()
    testCommunityJunctionRepairsItself()
    testDetectedBuildStaysWithLauncher()
    testEraHeadlessLibrarySeed()
    testCompanionPlayWiring()
    testLauncherSignInReveal()
    testEveryLauncherOpensAndStaysOpen()
    await testSeasonRotationGuard()
  await testDiscordOnlyNeverCountsOnline()
  testOnlineBadgeColors()
  testEveryLauncherCardShowsLivePlayerCount()
  await testDiscordJoinHandoff()
  testAllLaunchersAndOnlineLaunchersTabs()
  testProviderLiveCountAdapter()
  await testDiscordPresenceRetry()
  await testMissingDiscordInviteIsNotHammered()
      testAutoFixWiring()
    testRebootAutoLaunch()
    await testResilientLauncherDownloads()
  console.log(
    'season regressions passed: launcher lifecycle (start-before-game, alive for the session, survives bootstrapper exit and single missed polls, close only after the client really exits/Stop), every launcher opens visibly on the same click and stays open after Play (Flutter message clicks, zero cursor/foreground input), a complete local-server ban (no lawinserver executable or local-server prompt in runtime code, Reboot removed from every season route and every launch entry point), no Reboot-only season presented as online, 12.41 Stellar/EZFN, 14.60 Retrac, Discord gates, unavailable seasons, per-provider isolation, hub routing (launcher-backed seasons unlock Download/Start, no season routes through a local profile, real launcher auto-installs on selection, launcher downloads retry), the session stability layer (pre-launch helper cleanup, launch-time token rotation with a one-shot 401 retry, in-game heartbeat, and WebSocket close-code logging), the Auto-Fix tab (scan/repair IPC, runtime and DLL staging, launcher repair, pre-launch health check, no local route), and online badge colors (LAUNCHER green on the hero, sidebar and dropdown pills; ONLINE UNAVAILABLE red)',
  )
} catch (error) {
  console.error(error)
  process.exitCode = 1
  }
}

void run()
