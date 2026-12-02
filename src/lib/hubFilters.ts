import {
  launcherFilterMatch,
  launcherHasPeopleOnline,
  launcherOnlinePopulation,
  type HubLauncher,
} from './launcherHub'

export type HubFilter =
  | 'all'
  | 'og'
  | 'chapter2'
  | 'modern'
  | 'installed'
  | 'direct'
  | 'discord'

export const HUB_FILTERS: Array<{ id: HubFilter; label: string }> = [
  { id: 'all', label: 'All Launchers' },
  { id: 'og', label: 'OG Chapter 1' },
  { id: 'chapter2', label: 'Chapter 2' },
  { id: 'modern', label: 'Chapter 3–5+' },
  { id: 'installed', label: 'Installed' },
  { id: 'direct', label: 'Direct Download' },
  { id: 'discord', label: 'Discord Hubs' },
]

export function filterHubLaunchers(
  launchers: HubLauncher[],
  filter: HubFilter,
  query: string,
): HubLauncher[] {
  const needle = query.trim().toLowerCase()
  return launchers.filter((launcher) => {
    if (!launcherFilterMatch(launcher, filter)) return false
    if (!needle) return true
    return [
      launcher.name,
      launcher.label,
      launcher.tagline,
      launcher.supportLine,
      launcher.season.label,
      launcher.status,
    ]
      .join(' ')
      .toLowerCase()
      .includes(needle)
  })
}

/** The All Online Launchers tab: populated launchers only, busiest first. */
export function filterOnlineHubLaunchers(
  launchers: HubLauncher[],
  query: string,
): HubLauncher[] {
  return filterHubLaunchers(launchers.filter(launcherHasPeopleOnline), 'all', query).sort(
    (left, right) =>
      launcherOnlinePopulation(right) - launcherOnlinePopulation(left) ||
      left.name.localeCompare(right.name),
  )
}
