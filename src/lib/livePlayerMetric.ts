import { livePeoplePopulation, type HubLauncher } from './launcherHub'

export type LivePlayerTone = 'live' | 'community' | 'none' | 'unavailable'

export interface LivePlayerMetric {
  value: string
  label: string
  source: string
  title: string
  tone: LivePlayerTone
}

export function compactPlayerCount(value: number): string {
  const count = Math.max(0, Math.floor(value))
  if (count < 1_000) return String(count)
  if (count < 999_500) return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/**
 * Every launcher card uses the same source order: a real in-game population
 * first, then clearly labelled Discord presence, then an honest no-data state.
 * Discord presence is never promoted into the players field.
 */
export function livePlayerMetric(
  launcher: HubLauncher,
  state: { checked?: boolean; error?: boolean } = {},
): LivePlayerMetric {
  const gamePlayers = launcher.live?.players
  const communityPlayers = launcher.live?.communityPlayers
  const people = livePeoplePopulation(launcher.live)
  // A failed poll cannot support any current count, even a cached one.
  if (state.error) {
    return {
      value: '—',
      label: 'live status unavailable',
      source: 'RETRYING',
      title: 'Live status could not be checked. VAULTED retries every 10 seconds; no online or offline claim is being made.',
      tone: 'unavailable',
    }
  }
  if (people?.source === 'players') {
    const full = Math.max(0, Math.floor(people.count)).toLocaleString('en-US')
    return {
      value: compactPlayerCount(people.count),
      label: people.count === 1 ? 'player playing' : 'players playing',
      source: 'LIVE',
      title: `${full} players online right now. Updated every 10 seconds.`,
      tone: 'live',
    }
  }
  if (people?.source === 'community') {
    const full = Math.max(0, Math.floor(people.count)).toLocaleString('en-US')
    return {
      value: compactPlayerCount(people.count),
      label: 'in Discord',
      source: 'COMMUNITY',
      title: `${full} people online in the project's Discord community. This is community presence, not in-game players; Discord presence is approximate and refreshes in the background.`,
      tone: 'community',
    }
  }
  if (typeof gamePlayers === 'number') {
    return {
      value: '0',
      label: 'players playing',
      source: 'LIVE',
      title: '0 players online right now. Updated every 10 seconds.',
      tone: 'live',
    }
  }
  if (typeof communityPlayers === 'number') {
    return {
      value: '0',
      label: 'in Discord',
      source: 'COMMUNITY',
      title: '0 people online in the project\'s Discord community. This is community presence, not in-game players.',
      tone: 'community',
    }
  }
  if (
    !launcher.live ||
    (launcher.live.populationExpected === true && launcher.live.populationMissing !== true)
  ) {
    if (state.checked === true) {
      return {
        value: '—',
        label: 'no public count',
        source: 'NO DATA',
        title: 'The first live status check finished without a public player count for this launcher.',
        tone: 'none',
      }
    }
    return {
      value: '—',
      label: 'checking live count',
      source: 'POLLING',
      title: 'Waiting for a live player-count sample.',
      tone: 'none',
    }
  }
  return {
    value: '—',
    label: 'no public count',
    source: 'NO DATA',
    title: 'This launcher does not publish a public live player count.',
    tone: 'none',
  }
}