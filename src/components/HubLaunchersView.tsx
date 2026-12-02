import { useMemo, useState } from 'react'
import { Download, LayoutGrid, Search, ShieldCheck } from 'lucide-react'
import { LauncherCard } from './LauncherCard'
import { cx } from '../lib/cx'
import type { HubLauncher } from '../lib/launcherHub'
import { filterHubLaunchers, HUB_FILTERS, type HubFilter } from '../lib/hubFilters'

interface HubLaunchersViewProps {
  launchers: HubLauncher[]
  busyProviderIds: Set<string>
  onInstall: (launcher: HubLauncher) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  onDiscord: (launcher: HubLauncher) => void
  runningProviderIds: Set<string>
  closingLauncherKey: string | null
  deletingLauncherKey: string | null
}

export function HubLaunchersView({
  launchers,
  busyProviderIds,
  onInstall,
  onOpen,
  onClose,
  onDelete,
  onDiscord,
  runningProviderIds,
  closingLauncherKey,
  deletingLauncherKey,
}: HubLaunchersViewProps) {
  const [filter, setFilter] = useState<HubFilter>('all')
  const [query, setQuery] = useState('')
  const visible = useMemo(
    () => filterHubLaunchers(launchers, filter, query),
    [filter, launchers, query],
  )

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[8.5px] font-bold uppercase tracking-[0.22em] text-cyan-200/60">The vault</p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-tight text-white">All Launchers</h1>
          <p className="mt-1 text-[11px] text-fog/55">
            Every installable launcher and community route, one clean place to find it.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-[9.5px] text-fog/55">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/80" />
          Safety scanner active · zero local servers
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.065] bg-[#0d1020]/82 p-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {HUB_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              aria-pressed={filter === item.id}
              className={cx(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[9.5px] font-semibold transition-all',
                filter === item.id
                  ? 'bg-gradient-to-r from-violet-500/30 to-fuchsia-500/20 text-white shadow-[inset_0_0_0_1px_rgba(192,132,252,0.26)]'
                  : 'text-fog/65 hover:bg-white/[0.055] hover:text-mist',
              )}
            >
              {item.id === 'all' && <LayoutGrid className="h-3 w-3" />}
              {item.id === 'direct' && <Download className="h-3 w-3" />}
              {item.label}
            </button>
          ))}
        </div>
        <label className="relative flex w-[205px] shrink-0 items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fog/50" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search launchers, chapters, or seasons..."
            aria-label="Search launchers, chapters, or seasons"
            className="h-8 w-full rounded-lg border border-white/[0.07] bg-black/25 pl-8 pr-2.5 text-[10px] text-mist placeholder:text-fog/40 focus:border-violet-400/45 focus:outline-none"
          />
        </label>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <p className="text-[10px] text-fog/50">
          <span className="font-semibold text-mist/80">{visible.length}</span> launchers
        </p>
        <p className="text-[9px] text-fog/35">Official installers · Discord communities</p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 pb-6 xl:grid-cols-3 3xl:grid-cols-4">
        {visible.map((launcher) => (
          <LauncherCard
            key={launcher.key}
            launcher={launcher}
            busy={
              busyProviderIds.has(launcher.primaryProviderId) ||
              (launcher.runtimeProviderId ? busyProviderIds.has(launcher.runtimeProviderId) : false)
            }
            running={launcher.providerIds.some((providerId) => runningProviderIds.has(providerId))}
            closing={closingLauncherKey === launcher.key}
            deleting={deletingLauncherKey === launcher.key}
            onInstall={onInstall}
            onOpen={onOpen}
            onClose={onClose}
            onDelete={onDelete}
            onDiscord={onDiscord}
          />
        ))}
      </div>
    </div>
  )
}
