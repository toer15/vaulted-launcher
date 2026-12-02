'use strict'

/**
 * Global backend health/population sampling.
 *
 * The renderer never supplies a URL here. It asks for the current catalog, and
 * this module probes only the backend origins that main already validated from
 * the bundled provider.json. The backend may answer with a health status and an
 * optional population payload; a missing player field is kept undefined rather
 * than fabricated. When a backend publishes no in-game count, its configured
 * public Discord presence is sampled separately and labelled, so the UI never
 * mistakes community presence for players in a match.
 */

const DEFAULT_TIMEOUT_MS = 2500
const DISCORD_TIMEOUT_MS = 2000
const DISCORD_CACHE_TTL_MS = 30_000
const DISCORD_FAILURE_CACHE_TTL_MS = 5_000
const DISCORD_MISSING_INVITE_TTL_MS = 5 * 60_000
const DISCORD_MAX_CONCURRENT = 2
const DISCORD_START_INTERVAL_MS = 250
const discordPresenceCache = new Map()
const discordPresenceInFlight = new Map()
const discordMissingInvites = new Set()
let discordActive = 0
let lastDiscordStartAt = 0
let discordCooldownUntil = 0
const discordWaiters = []

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withDiscordSlot(task, throttle = true) {
  if (discordActive >= DISCORD_MAX_CONCURRENT) {
    await new Promise((resolve) => discordWaiters.push(resolve))
  } else {
    discordActive += 1
  }
  try {
    if (throttle) {
      const cooldown = discordCooldownUntil - Date.now()
      if (cooldown > 0) await sleep(cooldown + Math.floor(Math.random() * 200))
      const gap = DISCORD_START_INTERVAL_MS - (Date.now() - lastDiscordStartAt)
      if (gap > 0) await sleep(gap)
      lastDiscordStartAt = Date.now()
    }
    return await task()
  } finally {
    const next = discordWaiters.shift()
    if (next) next()
    else discordActive -= 1
  }
}
const PLAYER_KEYS = [
  'players',
  'playerCount',
  'player_count',
  'onlinePlayers',
  'online_players',
  'numPlayers',
  'concurrentPlayers',
  'concurrent_players',
]
const SERVER_KEYS = ['servers', 'serverCount', 'server_count', 'onlineServers', 'online_servers']
const OFFLINE_STATUSES = new Set(['offline', 'down', 'maintenance', 'unhealthy', 'closed'])

function safeHttpUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.length > 2048) return null
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

function isDiscordHost(url) {
  return Boolean(url && /(^|\.)discord(?:app)?\.(?:com|gg)$/i.test(url.hostname))
}

function discordPopulation(provider) {
  const population = provider?.population
  if (
    population?.kind === 'discord' &&
    typeof population.invite === 'string' &&
    population.invite.trim()
  ) {
    return population
  }
  const direct = typeof provider?.discordGate?.inviteUrl === 'string'
    ? provider.discordGate.inviteUrl.trim()
    : ''
  if (!direct) return population
  try {
    const url = new URL(direct)
    if (!isDiscordHost(url)) return population
    const match = /^\/(?:invite\/)?([A-Za-z0-9-]{2,64})\/?$/.exec(url.pathname)
    if (!match) return population
    return {
      kind: 'discord',
      invite: match[1],
      label: provider?.discordGate?.label || 'Discord',
    }
  } catch {
    return population
  }
}

/** Read a dotted path out of a JSON payload, or undefined when absent. */
function readPayloadPath(root, dotted) {
  let node = root
  for (const key of String(dotted || '').split('.')) {
    if (!node || typeof node !== 'object') return undefined
    node = node[key]
  }
  return node
}

/**
 * Some projects host one season at a time and rotate. Their public API reports
 * which season is live right now, so VAULTED maps that number onto the bundled
 * season id and follows it instead of pinning one season forever.
 */
function liveSeasonInfo(provider, payload) {
  const live = provider?.liveSeason
  if (!live || typeof live !== 'object' || typeof live.path !== 'string') return null
  const raw = readPayloadPath(payload, live.path)
  if (raw === undefined || raw === null || raw === '') return null
  const number = Number(raw)
  const seasonId =
    typeof live.seasonPrefix === 'string' && Number.isInteger(number) && number > 0 && number < 100
      ? `${live.seasonPrefix}${number}`
      : undefined
  return { actual: String(raw), seasonId, expected: live.equals }
}

/** Only an explicit `equals` pin can fail; following mode accepts any season. */
function rotationReason(provider, season) {
  if (!season || season.expected === undefined || season.expected === null) return null
  if (String(season.actual) === String(season.expected)) return null
  const label = provider.label || provider.name || 'This server'
  return `${label} is currently running season ${season.actual}, not ${provider.liveSeason.label || `season ${season.expected}`}. It was not counted as live for this season.`
}

function hasCompanionLauncher(provider) {
  // Direct launch is the opposite of a companion launcher: it joins a live
  // server through VAULTED. A `launcher` block is detection metadata only and
  // may exist for a Discord-only project with no installable runtime, so only a
  // real runtime proves there is a launcher to open.
  return Boolean(provider?.runtime)
}

function finiteCount(value, { positive = false } = {}) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < (positive ? 1 : 0)) return undefined
  return Math.min(1_000_000, Math.floor(number))
}

function objectAt(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function arrayPlayerCount(value) {
  if (!Array.isArray(value)) return undefined
  let total = 0
  let found = false
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const status = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : ''
    if (status && (OFFLINE_STATUSES.has(status) || /ended|finished|complete/.test(status))) continue
    for (const key of PLAYER_KEYS) {
      const count = Array.isArray(entry[key])
        ? Math.min(1_000_000, entry[key].length)
        : finiteCount(entry[key])
      if (count !== undefined) {
        total += count
        found = true
        break
      }
    }
  }
  return found ? Math.min(1_000_000, total) : undefined
}

function playerCountFromPayload(payload) {
  const roots = [
    payload,
    objectAt(payload)?.data,
    objectAt(payload)?.status,
    objectAt(payload)?.stats,
    objectAt(payload)?.population,
    objectAt(objectAt(payload)?.data)?.status,
    objectAt(objectAt(payload)?.data)?.stats,
    objectAt(objectAt(payload)?.data)?.population,
  ]
  for (const root of roots) {
    if (!root || typeof root !== 'object') continue
    for (const key of PLAYER_KEYS) {
      const value = root[key]
      if (Array.isArray(value)) return Math.min(1_000_000, value.length)
      const count = finiteCount(value)
      if (count !== undefined) return count
    }
    for (const key of ['matches', 'servers']) {
      const count = arrayPlayerCount(root[key])
      if (count !== undefined) return count
    }
  }
  return undefined
}

function offlineReasonFromPayload(payload) {
  const roots = [
    payload,
    objectAt(payload)?.data,
    objectAt(payload)?.status,
    objectAt(payload)?.health,
    objectAt(payload)?.stats,
  ]
  for (const root of roots) {
    if (!root || typeof root !== 'object' || Array.isArray(root)) continue
    if (root.offline === true) return 'Backend reports offline.'
    if (root.down === true) return 'Backend reports down.'
    if (root.maintenance === true) return 'Backend reports maintenance.'
    if (root.online === false) return 'Backend reports offline.'
    for (const key of ['status', 'state', 'health', 'overall']) {
      const value = root[key]
      if (typeof value === 'string' && OFFLINE_STATUSES.has(value.trim().toLowerCase())) {
        return `Backend reports ${value.trim().toLowerCase()}.`
      }
    }
  }
  return null
}

async function readDiscordPresence(population, options = {}) {
  const invite =
    population && population.kind === 'discord' && typeof population.invite === 'string'
      ? population.invite.trim()
      : ''
  if (!/^[A-Za-z0-9-]{2,64}$/.test(invite)) return undefined
  const cacheable = !options.fetchImpl
  let cached
  if (cacheable) {
    cached = discordPresenceCache.get(invite)
    if (cached && Date.now() < cached.expiresAt) return cached.value
    const existing = discordPresenceInFlight.get(invite)
    // A stale successful sample is still useful: render it immediately and
    // refresh it in the background. A failure must never erase it.
    if (cached?.value !== undefined) {
      if (!existing) {
        const refresh = requestDiscordPresence(invite, options, cacheable)
        discordPresenceInFlight.set(invite, refresh)
        void refresh
          .catch(() => undefined)
          .finally(() => {
            if (discordPresenceInFlight.get(invite) === refresh) {
              discordPresenceInFlight.delete(invite)
            }
          })
      }
      return cached.value
    }
    if (existing) return existing
  }
  return requestDiscordPresence(invite, options, cacheable)
}

async function requestDiscordPresence(invite, options, cacheable) {
  const pending = (async () => {
    const url = `https://discord.com/api/v10/invites/${encodeURIComponent(invite)}?with_counts=true`
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await withDiscordSlot(async () => {
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), DISCORD_TIMEOUT_MS)
          try {
            return await (options.fetchImpl || fetch)(url, {
              method: 'GET',
              headers: { accept: 'application/json', 'user-agent': 'VAULTED-Launcher' },
              cache: 'no-store',
              signal: controller.signal,
            })
          } finally {
            clearTimeout(timer)
          }
        }, cacheable)
        if (response.status === 404) {
          // A deleted/invalid invite is not a transient failure. Retrying it
          // three times every poll needlessly burns the shared Discord limit
          // and can starve the cards whose invites are healthy.
          discordMissingInvites.add(invite)
          if (cacheable) cacheDiscordFailure(invite, DISCORD_MISSING_INVITE_TTL_MS, true)
          return undefined
        }
        if (response.status === 429 && attempt < 2) {
          const retryAfter = Number(response.headers.get('retry-after'))
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(2_000, retryAfter * 1_000)
            : 750 * 2 ** attempt
          discordCooldownUntil = Math.max(discordCooldownUntil, Date.now() + wait)
          await sleep(
            wait + Math.floor(Math.random() * 250),
          )
          continue
        }
        if (!response.ok) {
          if (cacheable) cacheDiscordFailure(invite)
          return undefined
        }
        const payload = await response.json()
        const value = finiteCount(payload?.approximate_presence_count)
        if (value === undefined) {
          // A 200 response without the field is still a failed sample. Preserve
          // any previous good count rather than replacing it with no data.
          if (cacheable) cacheDiscordFailure(invite)
          return undefined
        }
        discordMissingInvites.delete(invite)
        if (cacheable) {
          discordPresenceCache.set(invite, {
            value,
            expiresAt: Date.now() + DISCORD_CACHE_TTL_MS,
          })
        }
        return value
      } catch {
        if (attempt < 2) {
          await sleep(250 * (attempt + 1) + Math.floor(Math.random() * 150))
          continue
        }
        return undefined
      }
    }
    return undefined
  })()
  if (cacheable) discordPresenceInFlight.set(invite, pending)
  try {
    return await pending
  } finally {
    if (cacheable) discordPresenceInFlight.delete(invite)
  }
}

function cacheDiscordFailure(invite, ttl = DISCORD_FAILURE_CACHE_TTL_MS, missing = false) {
  // Keep the last good presence count through a temporary 429/network failure;
  // retry it quietly after the short failure window instead of showing no data.
  const previous = discordPresenceCache.get(invite)
  discordPresenceCache.set(invite, {
    value: previous?.value,
    expiresAt: Date.now() + ttl,
    missing,
  })
}

function discordInviteMissing(invite) {
  return Boolean(
    invite &&
      (discordMissingInvites.has(invite) || discordPresenceCache.get(invite)?.missing === true),
  )
}

function serverCountFromPayload(payload) {
  const roots = [
    payload,
    objectAt(payload)?.data,
    objectAt(payload)?.status,
    objectAt(payload)?.stats,
    objectAt(payload)?.population,
    objectAt(objectAt(payload)?.data)?.status,
    objectAt(objectAt(payload)?.data)?.stats,
  ]
  for (const root of roots) {
    if (!root || typeof root !== 'object') continue
    for (const key of SERVER_KEYS) {
      const value = root[key]
      if (Array.isArray(value)) return Math.min(1000, value.length)
      const count = finiteCount(value, { positive: true })
      if (count !== undefined) return count
    }
  }
  return undefined
}

async function readPayload(response) {
  const type = response.headers.get('content-type') || ''
  if (!/json|text/i.test(type)) return null
  try {
    const text = await response.text()
    if (!text || text.length > 2 * 1024 * 1024) return null
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * Probe one catalog backend. This is a real request to the backend origin, not
 * a synthetic "GLOBAL LIVE" state. A backend that answers anything below 500 is
 * reachable; population is used only when the response actually reports it.
 */
async function probeProviderStatus(provider, options = {}) {
  const providerId = typeof provider?.id === 'string' ? provider.id.trim() : ''
  // A Discord invite or website is not a game-server health endpoint. An
  // external project may only show LAUNCHER when it ships its own companion
  // launcher and that launcher has a real status/liveness signal. A
  // Discord-only community without a launcher stays UNAVAILABLE instead of
  // pretending its invite proves a live server.
  const configuredStatus = safeHttpUrl(provider?.statusUrl || provider?.backendUrl)
  // A project with no installable runtime and no direct-connect route is a
  // discovery link, not a live server. Its website, GitHub repo or CDN must
  // never be mistaken for game-server health just because it answers HTTP 200.
  const discoveryOnly =
    provider?.mode === 'external' &&
    !hasCompanionLauncher(provider) &&
    (provider?.launchKind === 'discord' ||
      provider?.directLaunch !== true ||
      isDiscordHost(configuredStatus))
  // A project that ships its own launcher does not have to publish an
  // unauthenticated JSON health endpoint. Its official site/CDN staying up is a
  // real liveness signal for the launcher the player is about to open, so fall
  // back to it instead of calling a live project unreachable.
  const launcherSite =
    provider?.mode === 'external' && hasCompanionLauncher(provider)
      ? safeHttpUrl(provider?.website || provider?.launchUrl)
      : null
  const url = discoveryOnly
    ? null
    : configuredStatus ||
      (launcherSite && !isDiscordHost(launcherSite) ? launcherSite : null)
  const checkedAt = new Date().toISOString()
  if (!providerId) {
    return {
      providerId,
      online: false,
      servers: 0,
      serverData: false,
      reason: 'No provider id was supplied.',
      checkedAt,
    }
  }
  const population = discordPopulation(provider)
  const populationExpected =
    typeof population?.invite === 'string' && population.invite.trim().length > 0
  const presenceFields = async () => {
    const communityPlayers = await readDiscordPresence(population, options)
    const missing = populationExpected && communityPlayers === undefined &&
      discordInviteMissing(population?.invite)
    return {
      ...(populationExpected ? { populationExpected: true } : {}),
      ...(missing ? { populationMissing: true } : {}),
      ...(communityPlayers !== undefined
        ? {
            communityPlayers,
            populationSource: 'discord',
            populationLabel: population?.label || 'Discord',
          }
        : {}),
    }
  }
  if (!url) {
    return {
      providerId,
      online: false,
      servers: 0,
      serverData: false,
      ...(await presenceFields()),
      reason: discoveryOnly
        ? 'This project is discovery only (a Discord/website gate); no installable runtime or live game-server endpoint was verified.'
        : 'No health endpoint is configured.',
      checkedAt,
    }
  }

  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(15_000, Math.max(500, options.timeoutMs))
      : DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const startedAt = Date.now()
  try {
    const response = await (options.fetchImpl || fetch)(url, {
      method: 'GET',
      headers: {
        accept: 'application/json, text/plain, */*',
        'user-agent': 'VAULTED-Launcher',
      },
      cache: 'no-store',
      signal: controller.signal,
    })
    const pingMs = Math.max(0, Date.now() - startedAt)
    // A 401/404 still proves the backend is reachable. Only transport failures,
    // 5xx responses and an explicit offline flag make a backend unavailable.
    if (response.status >= 500) {
      return {
        providerId,
        online: false,
        servers: 0,
        serverData: false,
        pingMs,
        reason: `Health endpoint returned HTTP ${response.status}.`,
        ...(await presenceFields()),
        checkedAt,
      }
    }
    if (response.status <= 0) {
      return {
        providerId,
        online: false,
        servers: 0,
        serverData: false,
        pingMs,
        reason: 'Health endpoint did not return an HTTP status.',
        ...(await presenceFields()),
        checkedAt,
      }
    }
    const payload = await readPayload(response)
    const liveSeason = liveSeasonInfo(provider, payload)
    const offlineReason = offlineReasonFromPayload(payload) || rotationReason(provider, liveSeason)
    if (offlineReason) {
      return {
        providerId,
        online: false,
        servers: 0,
        serverData: false,
        pingMs,
        reason: offlineReason,
        ...(await presenceFields()),
        checkedAt,
      }
    }
    const players = playerCountFromPayload(payload)
    const reportedServers = serverCountFromPayload(payload)
    let communityPlayers
    let populationSource = players !== undefined ? 'provider' : undefined
    let populationLabel
    if (players === undefined) {
      communityPlayers = await readDiscordPresence(population, options)
      if (communityPlayers !== undefined) {
        populationSource = 'discord'
        populationLabel = population?.label || 'Discord'
      }
    }
    // A homepage or health page can answer 200 without describing a game
    // server. The reachable backend is still a live destination, so the badge
    // reports at least one server even when the API omits a population count.
    const serverData =
      (typeof players === 'number' && players > 0) ||
      (typeof reportedServers === 'number' && reportedServers > 0)
    const populationMissing = populationExpected && players === undefined &&
      communityPlayers === undefined && discordInviteMissing(population?.invite)
    return {
      providerId,
      online: true,
      players,
      communityPlayers,
      ...(populationExpected ? { populationExpected: true } : {}),
      ...(populationMissing ? { populationMissing: true } : {}),
      populationSource,
      populationLabel,
      servers: Math.max(1, reportedServers ?? 0),
      serverData,
      pingMs,
      ...(liveSeason?.seasonId ? { liveSeasonId: liveSeason.seasonId } : {}),
      checkedAt,
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError'
    return {
      providerId,
      online: false,
      servers: 0,
      serverData: false,
      pingMs: Math.max(0, Date.now() - startedAt),
      reason: timedOut
        ? `Health check timed out after ${timeoutMs} ms.`
        : `Health check failed: ${error instanceof Error && error.message ? error.message : 'network error'}.`,
      ...(await presenceFields()),
      checkedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchProviderLiveStatuses(providers, options = {}) {
  const unique = new Map()
  for (const provider of Array.isArray(providers) ? providers : []) {
    if (!provider || typeof provider.id !== 'string' || unique.has(provider.id)) continue
    unique.set(provider.id, provider)
  }
  const statuses = await Promise.all(
    [...unique.values()].map((provider) => probeProviderStatus(provider, options)),
  )
  return Object.fromEntries(statuses.map((status) => [status.providerId, status]))
}

module.exports = {
  fetchProviderLiveStatuses,
  probeProviderStatus,
}
