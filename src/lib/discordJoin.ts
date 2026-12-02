import { useSyncExternalStore } from 'react'

/**
 * The join hand-off every Discord card shares.
 *
 * Discord does not tell an app when a player actually joined a server: the
 * invite is handed to the OS, the Discord app (or browser) takes over, and the
 * player comes back later. The card therefore reports only what VAULTED can
 * prove, in this order:
 *
 *   idle    — this invite has never been opened on this PC
 *   joining — the invite is being handed to Discord right now (grey, spinner)
 *   joined  — Discord accepted it; the green confirmation, not clickable
 *   reopen  — the player has this community; the button is the way back in
 *
 * `reopen` is persisted, so losing the download and restarting VAULTED never
 * turns the only route back to the server into a fresh "Join Discord" button.
 */
export type DiscordJoinPhase = 'idle' | 'joining' | 'joined' | 'reopen'

export const DISCORD_JOIN_LABELS: Record<DiscordJoinPhase, string> = {
  idle: 'Join Discord',
  joining: 'Joining Discord Server…',
  joined: 'Joined Server',
  reopen: 'Back to Discord Server',
}

const STORAGE_KEY = 'vaulted.discordJoin.v1'
/** Long enough that the grey hand-off state is readable after the OS opens Discord. */
const MIN_JOINING_MS = 1_100
/** How long the green "Joined Server" confirmation stays before the way back. */
const JOINED_VISIBLE_MS = 6_000
/** Even a player who returns instantly sees the confirmation land before it becomes the way back. */
const MIN_JOINED_MS = 1_800
/** A focus this soon after the click is the click itself, not a return from Discord. */
const RETURN_GRACE_MS = 600
const MAX_RECORDS = 300

const listeners = new Set<() => void>()
const joining = new Map<string, number>()
const freshUntil = new Map<string, number>()
const returned = new Set<string>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const joinedAt = readJoined()

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return window.localStorage
  } catch {
    return null
  }
}

function readJoined(): Record<string, number> {
  const store = storage()
  if (!store) return {}
  try {
    const parsed: unknown = JSON.parse(store.getItem(STORAGE_KEY) || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (!key.startsWith('discord:')) continue
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

function saveJoined(): void {
  const store = storage()
  if (!store) return
  try {
    const entries = Object.entries(joinedAt)
      .sort((left, right) => right[1] - left[1])
      .slice(0, MAX_RECORDS)
    store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    /* a full/sandboxed localStorage must not block the join hand-off */
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

function clearTimer(key: string): void {
  const timer = timers.get(key)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(key)
  }
}

/** setTimeout that never keeps a Node test process alive on its own. */
function schedule(key: string, callback: () => void, delay: number): void {
  const timer = setTimeout(() => {
    timers.delete(key)
    callback()
  }, delay) as ReturnType<typeof setTimeout> & { unref?: () => void }
  timer.unref?.()
  timers.set(key, timer)
}

/**
 * One invite code is one community, whichever Discord host serves the link.
 * `discord.gg/X`, `discord.com/invite/X` and the ptb/canary clients share the
 * same button state; anything that is not a verified invite has no state.
 */
export function discordJoinKey(inviteUrl: string | null | undefined): string {
  const raw = String(inviteUrl || '').trim()
  if (!raw) return ''
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return ''
  }
  const host = url.hostname.toLowerCase()
  const discordHost =
    host === 'discord.gg' ||
    host === 'discord.com' ||
    host === 'discordapp.com' ||
    host.endsWith('.discord.com')
  if (!discordHost) return ''
  // Invite codes are case-sensitive, so the pathname keeps its case.
  const code = url.pathname.replace(/^\/invite\//i, '/').replace(/^\/+|\/+$/g, '')
  return code ? `discord:${code}` : ''
}

function phaseForKey(key: string): DiscordJoinPhase {
  if (!key) return 'idle'
  if (joining.has(key)) return 'joining'
  if (!(key in joinedAt)) return 'idle'
  const until = freshUntil.get(key)
  return until !== undefined && until > Date.now() ? 'joined' : 'reopen'
}

/** The phase a card should render for this invite right now. */
export function getDiscordJoinPhase(inviteUrl: string | null | undefined): DiscordJoinPhase {
  return phaseForKey(discordJoinKey(inviteUrl))
}

export function subscribeDiscordJoin(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Every button for this invite (home, launchers, community, downloads) flips together. */
export function useDiscordJoin(inviteUrl: string | null | undefined): DiscordJoinPhase {
  const key = discordJoinKey(inviteUrl)
  return useSyncExternalStore(
    subscribeDiscordJoin,
    () => phaseForKey(key),
    () => 'idle' as DiscordJoinPhase,
  )
}

/** The invite is on its way to Discord. */
export function beginDiscordJoin(inviteUrl: string | null | undefined): void {
  const key = discordJoinKey(inviteUrl)
  if (!key) return
  clearTimer(key)
  returned.delete(key)
  freshUntil.delete(key)
  joining.set(key, Date.now())
  emit()
}

/**
 * Discord accepted (or refused) the invite. A successful hand-off is held in
 * the grey state for a readable moment before the green confirmation, and the
 * confirmation yields to the way back as soon as the player returns here.
 */
export function completeDiscordJoin(
  inviteUrl: string | null | undefined,
  opened: boolean,
): void {
  const key = discordJoinKey(inviteUrl)
  if (!key) return
  if (!opened) {
    joining.delete(key)
    emit()
    return
  }
  joinedAt[key] = Date.now()
  saveJoined()
  const startedAt = joining.get(key) ?? Date.now()
  const reveal = () => {
    joining.delete(key)
    freshUntil.delete(key)
    // A quick return shortens the confirmation, it never skips it: the player
    // must see the green "Joined Server" beat before the button turns into the
    // way back.
    const visibleFor = returned.delete(key) ? MIN_JOINED_MS : JOINED_VISIBLE_MS
    freshUntil.set(key, Date.now() + visibleFor)
    emit()
    schedule(
      key,
      () => {
        freshUntil.delete(key)
        emit()
      },
      visibleFor,
    )
  }
  const remaining = Math.max(0, MIN_JOINING_MS - (Date.now() - startedAt))
  if (remaining > 0) schedule(key, reveal, remaining)
  else reveal()
}

/**
 * The player is looking at VAULTED again. Anything that was confirming a join
 * becomes the clickable "Back to Discord Server" before the timer would.
 */
export function noteReturnToVaulted(): void {
  if (joining.size === 0 && freshUntil.size === 0) return
  const now = Date.now()
  for (const [key, startedAt] of joining) {
    if (now - startedAt >= RETURN_GRACE_MS) returned.add(key)
  }
  let changed = false
  for (const key of Array.from(freshUntil.keys())) {
    freshUntil.delete(key)
    changed = true
  }
  if (changed) emit()
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('focus', noteReturnToVaulted)
}
