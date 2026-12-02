import { useMemo, useState } from 'react'
import { Download, LayoutGrid, Loader2, Radio, Search, ShieldCheck, WifiOff } from 'lucide-react'
import { LauncherCard } from './LauncherCard'
import { cx } from '../lib/cx'
import type { HubLauncher } from '../lib/launcherHub'
import {
  filterHubLaunchers,
  filterOnlineHubLaunchers,
  HUB_FILTERS,
  type HubFilter,
} from '../lib/hubFilters'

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
  /** Show only launchers that currently report people in-game or in their community. */
  onlineOnly?: boolean
  onBrowseAll?: () => void
  /** False until the first provider-status poll has completed. */
  liveStatusChecked?: boolean
  /** True when the last status poll failed; polling keeps retrying. */
  liveStatusError?: boolean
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
  onlineOnly = false,
  onBrowseAll,
  liveStatusChecked = true,
  liveStatusError = false,
}: HubLaunchersViewProps) {
  const [filter, setFilter] = useState<HubFilter>('all')
  const [query, setQuery] = useState('')
  const checkingLive = onlineOnly && !liveStatusChecked
  const populated = useMemo(
    () => (onlineOnly ? filterOnlineHubLaunchers(launchers, '') : []),
    [launchers, onlineOnly],
  )
  // A failed poll cannot support any "online right now" claim, even when the
  // previous sample had entries. Hide that stale list until a fresh sample
  // arrives instead of presenting old counts as current.
  const liveUnavailable = onlineOnly && !checkingLive && liveStatusError
  const onlineTotal = liveUnavailable ? 0 : populated.length
  const visible = useMemo(() => {
    if (liveUnavailable) return []
    if (onlineOnly) return query ? filterOnlineHubLaunchers(launchers, query) : populated
    return filterHubLaunchers(launchers, filter, query)
  }, [filter, launchers, liveUnavailable, onlineOnly, populated, query])

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[8.5px] font-bold uppercase tracking-[0.22em] text-cyan-200/60">
            {onlineOnly ? 'Live right now' : 'The vault'}
          </p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-tight text-white">
            {onlineOnly ? 'All Online Launchers' : 'All Launchers'}
          </h1>
          <p className="mt-1 text-[11px] text-fog/55">
            {checkingLive
              ? 'Checking every launcher for players and community presence. The first live sample is on its way.'
              : liveUnavailable
                ? 'Live launcher status is temporarily unavailable. VAULTED keeps retrying every 10 seconds.'
                : onlineOnly
                  ? 'Every launcher with people online right now — in-game players and labelled Discord presence.'
                  : 'Every launcher VAULTED supports — installable, community, and everything between — in one place.'}
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-[9.5px] text-fog/55">
          {onlineOnly ? (
            <Radio className="h-3.5 w-3.5 text-emerald-300/80" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/80" />
          )}
          {onlineOnly
            ? checkingLive
              ? 'Checking live counts…'
              : liveUnavailable
                ? 'Live status unavailable — retrying'
                : 'Live counts refresh every 10 seconds'
            : 'Safety scanner active · zero local servers'}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.065] bg-[#0d1020]/82 p-2">
        {onlineOnly ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[9.5px] text-fog/55">
            <span
              className={cx(
                'inline-flex items-center gap-1.5 font-semibold',
                checkingLive
                  ? 'text-fog/70'
                  : liveUnavailable
                    ? 'text-amber-200/85'
                    : 'text-emerald-200/85',
              )}
            >
              <span
                className={cx(
                  'h-1.5 w-1.5 animate-pulse rounded-full',
                  checkingLive
                    ? 'bg-cyan-300/70'
                    : liveUnavailable
                      ? 'bg-amber-300/80'
                      : 'bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.9)]',
                )}
              />
              {checkingLive
                ? 'Checking live population'
                : liveUnavailable
                  ? 'Live status unavailable'
                  : 'Live population only'}
            </span>
            <span>
              {checkingLive
                ? 'Waiting for the first live status sample'
                : liveUnavailable
                  ? 'No online or offline claim until a fresh sample arrives'
                  : 'At least one player or community member'}
            </span>
          </div>
        ) : (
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
        )}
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
          <span className="font-semibold text-mist/80">
            {checkingLive || liveUnavailable ? '—' : visible.length}
          </span>{' '}
          {onlineOnly ? 'online launchers' : 'launchers'}
        </p>
        <p className="text-[9px] text-fog/35">
          {checkingLive
            ? 'First live poll in progress'
            : liveUnavailable
              ? 'Retrying every 10 seconds'
              : onlineOnly
                ? `${onlineTotal} populated now · live players + community presence`
                : 'Official installers · Discord communities'}
        </p>
      </div>

      {visible.length === 0 ? (
        <section className="mt-4 flex flex-col items-center justify-center rounded-[20px] border border-white/[0.065] bg-[#0d1020]/70 px-6 py-14 text-center">
          {checkingLive ? (
            <Loader2 className="h-8 w-8 animate-spin text-cyan-300/55" />
          ) : liveUnavailable ? (
            <WifiOff className="h-8 w-8 text-amber-300/45" />
          ) : onlineOnly ? (
            <Radio className="h-8 w-8 text-emerald-300/45" />
          ) : (
            <WifiOff className="h-8 w-8 text-fog/30" />
          )}
          <h2 className="mt-3 font-display text-[17px] font-semibold text-white">
            {checkingLive
              ? 'Checking live launchers…'
              : liveUnavailable
                ? 'Live launcher status is unavailable right now.'
                : onlineOnly
                  ? query
                    ? `No online launchers match “${query}”.`
                    : 'No launchers are online with people right now.'
                  : query
                    ? `No launchers match “${query}”.`
                    : 'No launchers are available right now.'}
          </h2>
          <p className="mt-2 max-w-[430px] text-[10.5px] leading-relaxed text-fog/55">
            {checkingLive
              ? 'Every launcher is being checked for in-game players and labelled community presence. This message disappears as soon as the first live sample arrives.'
              : liveUnavailable
                ? 'VAULTED keeps retrying the live status check every 10 seconds. This tab fills in automatically once a sample arrives; it does not claim any launcher is online or offline while the check is unavailable.'
                : onlineOnly
                  ? 'This tab updates automatically as live player counts and community presence arrive. No launcher is listed until it reports at least one person online.'
                  : 'The launcher catalog is updating. Try clearing the search or check back in a moment.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[10px] font-semibold text-mist transition-colors hover:bg-white/[0.08]"
              >
                Clear search
              </button>
            )}
            {onlineOnly && onBrowseAll && (
              <button
                type="button"
                onClick={onBrowseAll}
                className="rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-3.5 py-2 text-[10px] font-bold text-white transition-all hover:brightness-110"
              >
                Browse all launchers
              </button>
            )}
          </div>
        </section>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3 pb-6 xl:grid-cols-3 3xl:grid-cols-4">
          {visible.map((launcher) => (
            <LauncherCard
              key={launcher.key}
              launcher={launcher}
              busy={
                busyProviderIds.has(launcher.primaryProviderId) ||
                (launcher.runtimeProviderId
                  ? busyProviderIds.has(launcher.runtimeProviderId)
                  : false)
              }
              running={launcher.providerIds.some((providerId) => runningProviderIds.has(providerId))}
              liveStatusChecked={liveStatusChecked}
              liveStatusError={liveStatusError}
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
      )}
    </div>
  )
}
