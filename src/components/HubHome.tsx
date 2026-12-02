import { useMemo, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Layers,
  LayoutGrid,
  Library,
  MessageCircle,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Wifi,
  X,
} from 'lucide-react'
import heroArt from '../assets/hub/hero-rift.jpg'
import { LauncherCard } from './LauncherCard'
import { LivePlayerCount } from './LivePlayerCount'
import { cx } from '../lib/cx'
import { formatSpeed } from '../lib/downloadSize'
import { launcherHasPeopleOnline, livePlayerTotal, type HubLauncher } from '../lib/launcherHub'
import { filterHubLaunchers, HUB_FILTERS, type HubFilter } from '../lib/hubFilters'
import type { HubView } from '../lib/hubView'

type Sort = 'chronological' | 'name' | 'season'

interface HubHomeProps {
  launchers: HubLauncher[]
  onNavigate: (view: HubView) => void
  onInstall: (launcher: HubLauncher) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  onDiscord: (launcher: HubLauncher) => void
  onJoinCommunity: (launcher: HubLauncher) => void
  busyProviderIds: Set<string>
  runningProviderIds: Set<string>
  closingLauncherKey: string | null
  deletingLauncherKey: string | null
  /** False until the first provider live-status sample has arrived. */
  liveStatusChecked?: boolean
  /** True when the last live-status poll failed; polling keeps retrying. */
  liveStatusError?: boolean
}

function playerLabel(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return String(value)
}

export function HubHome({
  launchers,
  onNavigate,
  onInstall,
  onOpen,
  onClose,
  onDelete,
  onDiscord,
  onJoinCommunity,
  busyProviderIds,
  runningProviderIds,
  closingLauncherKey,
  deletingLauncherKey,
  liveStatusChecked = true,
  liveStatusError = false,
}: HubHomeProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<HubFilter>('all')
  const [sort, setSort] = useState<Sort>('chronological')

  const filtered = useMemo(
    () => filterHubLaunchers(launchers, filter, query),
    [filter, launchers, query],
  )

  const sorted = useMemo(() => {
    if (sort === 'chronological') return filtered
    return [...filtered].sort((left, right) => {
      if (sort === 'name') return left.name.localeCompare(right.name)
      return (
        left.season.chapter - right.season.chapter ||
        left.season.season - right.season.season ||
        left.name.localeCompare(right.name)
      )
    })
  }, [filtered, sort])
  // The All Launchers filter must show the complete catalogue, not a preview.
  const homeCards = sorted
  const installed = launchers.filter((launcher) => launcher.installed)
  const current = launchers.filter((launcher) => launcher.progress)
  const livePlayers = livePlayerTotal(launchers)
  const onlineLaunchers = launchers.filter(launcherHasPeopleOnline).length
  const communityRoutes = launchers.filter((launcher) => Boolean(launcher.discordUrl)).length
  const busy = (launcher: HubLauncher) =>
    busyProviderIds.has(launcher.primaryProviderId) ||
    (launcher.runtimeProviderId ? busyProviderIds.has(launcher.runtimeProviderId) : false)
  const running = (launcher: HubLauncher) =>
    launcher.providerIds.some((providerId) => runningProviderIds.has(providerId))

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_292px] 2xl:gap-4 2xl:overflow-hidden 2xl:pr-0">
      <div className="min-w-0 2xl:min-h-0 2xl:overflow-y-auto 2xl:pr-1">
        <section className="relative isolate overflow-hidden rounded-[24px] border border-white/[0.08] bg-[#090b16] shadow-[0_30px_90px_-45px_rgba(76,29,149,0.9)]">
          <img
            src={heroArt}
            alt=""
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(7,9,18,0.88)_0%,rgba(9,11,24,0.47)_42%,rgba(9,11,24,0.32)_100%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_110%,rgba(124,58,237,0.32),transparent_58%)]" />
          <div className="absolute inset-0 grain opacity-20" />
          <div className="relative flex min-h-[228px] flex-col items-center justify-center px-6 py-7 text-center">
            <div className="mb-1.5 inline-flex items-center gap-2 rounded-full border border-violet-300/20 bg-violet-500/10 px-3 py-1 text-[8.5px] font-bold uppercase tracking-[0.18em] text-violet-100/80 backdrop-blur">
              <Sparkles className="h-3 w-3 text-violet-300" />
              OG &amp; modern launchers · one vault
            </div>
            <h1
              className="font-display text-[46px] font-black italic leading-none tracking-[0.02em] text-white drop-shadow-[0_5px_24px_rgba(0,0,0,0.8)] 2xl:text-[54px]"
              style={{
                backgroundImage: 'linear-gradient(180deg,#ffffff 0%,#e8e5ff 46%,#bca8ff 100%)',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                color: 'transparent',
                filter: 'drop-shadow(0 0 28px rgba(168,85,247,0.35))',
              }}
            >
              VAULTED
            </h1>
            <p className="mt-1 text-[9px] font-bold uppercase tracking-[0.42em] text-cyan-200/80">
              The Fortnite Launcher Hub
            </p>
            <p className="mt-3 max-w-[500px] text-[11.5px] leading-relaxed text-mist/78">
              Discover, safely download, and open OG &amp; modern Fortnite launchers in one place.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('launchers')}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-2.5 text-[11px] font-bold text-white shadow-[0_12px_30px_-12px_rgba(168,85,247,0.95)] transition-all hover:-translate-y-0.5 hover:brightness-110"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Browse Launchers
              </button>
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#0b0e17]/65 px-4 py-2.5 text-[11px] font-semibold text-mist backdrop-blur transition-colors hover:border-cyan-300/40 hover:bg-[#13172a]/80 hover:text-white"
              >
                <Library className="h-3.5 w-3.5" />
                Installed Launchers
              </button>
            </div>
          </div>
        </section>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.065] bg-[#0d1020]/82 p-2 backdrop-blur-xl">
          <div className="app-no-drag flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {HUB_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                aria-pressed={filter === item.id}
                className={cx(
                  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[9.5px] font-semibold transition-all duration-200',
                  filter === item.id
                    ? 'bg-gradient-to-r from-violet-500/30 to-fuchsia-500/20 text-white shadow-[inset_0_0_0_1px_rgba(192,132,252,0.26)]'
                    : 'text-fog/65 hover:bg-white/[0.055] hover:text-mist',
                )}
              >
                {item.id === 'all' && <LayoutGrid className="h-3 w-3" />}
                {item.id === 'og' && <Clock className="h-3 w-3" />}
                {item.id === 'chapter2' && <Layers className="h-3 w-3" />}
                {item.id === 'modern' && <Flame className="h-3 w-3" />}
                {item.id === 'installed' && <CheckCircle2 className="h-3 w-3" />}
                {item.id === 'direct' && <Download className="h-3 w-3" />}
                {item.id === 'discord' && <MessageCircle className="h-3 w-3" />}
                {item.label}
              </button>
            ))}
          </div>
          <label className="relative flex w-[190px] shrink-0 items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fog/50" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search launchers..."
              aria-label="Search launchers, chapters, or seasons"
              className="h-8 w-full rounded-lg border border-white/[0.07] bg-black/25 pl-8 pr-2.5 text-[10px] text-mist placeholder:text-fog/40 focus:border-violet-400/45 focus:outline-none"
            />
          </label>
        </div>

        <section className="mt-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="h-4 w-1 rounded-full bg-gradient-to-b from-cyan-300 to-violet-500 shadow-[0_0_10px_rgba(34,211,238,0.65)]" />
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-white">
                Chronological Launchers
              </h2>
              <span className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2 py-0.5 font-mono text-[8.5px] text-fog/55">
                {filtered.length}
              </span>
            </div>
            <label className="hidden items-center gap-2 text-[9px] font-medium text-fog/45 sm:flex">
              <Flame className="h-3 w-3 text-amber-300/80" />
              <span className="hidden lg:inline">Oldest season first</span>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as Sort)}
                aria-label="Sort launchers"
                className="rounded-md border border-white/[0.07] bg-[#0b0e17] px-1.5 py-1 text-[9px] font-semibold text-fog/65 outline-none transition-colors hover:border-violet-400/30 focus:border-violet-400/50"
              >
                <option value="chronological">Chronological</option>
                <option value="name">Name</option>
                <option value="season">Season</option>
              </select>
            </label>
          </div>

          {homeCards.length > 0 ? (
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
              {homeCards.map((launcher) => (
                <LauncherCard
                  key={launcher.key}
                  launcher={launcher}
                  busy={busy(launcher)}
                  running={running(launcher)}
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
          ) : (
            <div className="mt-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-10 text-center">
              <Search className="mx-auto h-6 w-6 text-violet-300/60" />
              <p className="mt-3 text-[13px] font-semibold text-mist">No launchers match that search</p>
              <p className="mt-1 text-[11px] text-fog/60">Try another chapter, launcher name, or status.</p>
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setFilter('all')
                }}
                className="mt-4 rounded-lg border border-white/10 bg-white/[0.05] px-3 py-2 text-[11px] font-semibold text-mist hover:bg-white/[0.09]"
              >
                Clear filters
              </button>
            </div>
          )}
        </section>

        <section className="mt-5 pb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="h-4 w-1 rounded-full bg-gradient-to-b from-fuchsia-400 to-violet-500 shadow-[0_0_10px_rgba(232,121,249,0.55)]" />
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-white">
                Recently Used Launchers
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('library')}
              className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-fog/55 transition-colors hover:text-violet-200"
            >
              View library <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
            {installed.length === 0 && (
              <button
                type="button"
                onClick={() => onNavigate('launchers')}
                className="col-span-2 flex min-h-[112px] items-center gap-3 rounded-2xl border border-dashed border-violet-400/20 bg-violet-500/[0.035] p-4 text-left transition-colors hover:border-violet-400/40 hover:bg-violet-500/[0.07]"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-violet-300/15 bg-violet-500/15 text-violet-200">
                  <Library className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[13px] font-semibold text-white">
                    Your library is ready for its first launcher
                  </span>
                  <span className="mt-1 block text-[9.5px] leading-snug text-fog/55">
                    Install a launcher and it will appear here for one-click launches.
                  </span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-violet-200/70" />
              </button>
            )}
            {installed.slice(0, 2).map((launcher) => {
              const isRunning = running(launcher)
              const deleting = deletingLauncherKey === launcher.key
              const closing = closingLauncherKey === launcher.key
              return (
              <div
                key={launcher.key}
                className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#101326]/88 p-3.5"
              >
                <div
                  className="absolute -right-8 -top-10 h-28 w-28 rounded-full opacity-25 blur-3xl"
                  style={{ background: launcher.accent.glow }}
                />
                <div className="relative flex items-center gap-2.5">
                  <span
                    className="grid h-9 w-9 place-items-center rounded-xl text-[17px] font-black italic text-white"
                    style={{
                      background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                    }}
                  >
                    {launcher.glyph}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[12.5px] font-bold text-white">{launcher.name}</p>
                    <p className="truncate text-[9px] text-fog/55">{launcher.supportLine}</p>
                  </div>
                  <span
                    className={
                      isRunning
                        ? 'ml-auto flex items-center gap-1 rounded-full border border-rose-400/25 bg-rose-500/10 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.08em] text-rose-300'
                        : 'ml-auto flex items-center gap-1 rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.08em] text-emerald-300'
                    }
                  >
                    {isRunning ? <X className="h-2.5 w-2.5" /> : <CheckCircle2 className="h-2.5 w-2.5" />}
                    {isRunning ? 'Running' : 'Installed'}
                  </span>
                </div>
                <LivePlayerCount launcher={launcher} className="relative mt-2.5" />
                <div className="relative mt-3 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => (isRunning ? onClose(launcher) : onOpen(launcher))}
                    disabled={closing || deleting}
                    className={
                      isRunning
                        ? 'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-500/20 px-2 py-1.5 text-[9.5px] font-bold text-rose-200 transition-colors hover:bg-rose-500/30 disabled:opacity-50'
                        : 'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-400/15 px-2 py-1.5 text-[9.5px] font-bold text-emerald-200 transition-colors hover:bg-emerald-400/25 disabled:opacity-50'
                    }
                  >
                    {isRunning ? (
                      <X className="h-3 w-3" strokeWidth={3} />
                    ) : (
                      <Play className="h-3 w-3 fill-current" />
                    )}
                    {closing ? 'Closing…' : isRunning ? 'Close Launcher' : 'Start Launcher'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscord(launcher)}
                    disabled={!launcher.discordUrl}
                    className="grid h-7 w-8 place-items-center rounded-lg border border-[#5865F2]/30 bg-[#5865F2]/10 text-[#b8c0ff] disabled:opacity-30"
                    aria-label={`Open ${launcher.name} Discord`}
                  >
                    <MessageCircle className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(launcher)}
                    disabled={deleting || closing}
                    className="grid h-7 w-7 place-items-center rounded-lg border border-rose-400/20 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
                    aria-label={`Delete ${launcher.name} and its seasons`}
                    title={`Delete ${launcher.name}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
              )
            })}
            <div className="relative overflow-hidden rounded-2xl border border-fuchsia-400/20 bg-[linear-gradient(125deg,rgba(88,28,135,0.65),rgba(19,23,42,0.92))] p-3.5">
              <div className="absolute -right-3 -top-4 text-[54px] font-black italic leading-none text-white/[0.06]">
                V
              </div>
              <p className="text-[8px] font-bold uppercase tracking-[0.16em] text-fuchsia-200/70">
                {current.length > 0 ? 'Download in progress' : 'Community highlight'}
              </p>
              <p className="mt-1 text-[13px] font-bold text-white">
                {current.length > 0 ? current[0].name : 'Launcher Updates & Safety'}
              </p>
              <p className="mt-1 line-clamp-2 text-[9.5px] leading-snug text-mist/65">
                {current.length > 0
                  ? `${current[0].progress?.phase ?? 'Downloading'} · ${formatSpeed(current[0].progress?.bytesPerSecond) ?? 'checking the connection'}`
                  : 'Official installers are scanned with Windows Defender before they are opened.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate(current.length > 0 ? 'downloads' : 'community')}
                className="mt-2.5 inline-flex items-center gap-1 text-[9.5px] font-semibold text-fuchsia-200 transition-colors hover:text-white"
              >
                {current.length > 0 ? 'Open downloads' : 'See safety & community'}
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </div>
        </section>
      </div>

      <aside className="mt-4 grid grid-cols-2 gap-3 pb-4 2xl:mt-0 2xl:block 2xl:min-h-0 2xl:overflow-y-auto 2xl:space-y-3 2xl:pr-0.5">
        <div className="relative overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#11152a]/88 p-4">
          <div className="absolute -right-8 -top-10 h-28 w-28 rounded-full bg-[#5865F2]/20 blur-3xl" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#5865F2]/20 text-[#c7ccff]">
                <MessageCircle className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[12px] font-bold text-white">Discord</p>
                <p className="flex items-center gap-1 text-[8.5px] font-medium text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                  {communityRoutes} Discord routes
                </p>
              </div>
            </div>
            <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[8px] text-fog/50">
              24/7
            </span>
          </div>
          <p className="mt-4 font-display text-[24px] font-bold leading-none text-white">
            {!liveStatusError && livePlayers > 0
              ? playerLabel(livePlayers)
              : liveStatusChecked && !liveStatusError
                ? onlineLaunchers
                : '—'}
            <span className="ml-1 text-[12px] font-medium text-fog/60">
              {!liveStatusError && livePlayers > 0
                ? 'players'
                : liveStatusError
                  ? 'live status unavailable'
                  : liveStatusChecked
                    ? 'launchers online'
                    : 'checking live'}
            </span>
          </p>
          <p className="mt-1.5 text-[9.5px] text-fog/55">
            {liveStatusError
              ? 'Retrying live checks every 10 seconds'
              : liveStatusChecked
                ? `${onlineLaunchers} launcher routes checked live`
                : 'Waiting for the first live player sample'}
          </p>
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/[0.07]">
            <div className="h-full w-[72%] rounded-full bg-gradient-to-r from-[#5865F2] to-cyan-300" />
          </div>
        </div>

        <div className="rounded-[20px] border border-white/[0.07] bg-[#0e1120]/85 p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-violet-500/15 text-violet-200">
              <Users className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[11.5px] font-bold text-white">Launcher Communities</p>
              <p className="text-[8.5px] text-fog/50">Community Discord hubs</p>
            </div>
          </div>
          <p className="mt-2.5 text-[9.5px] leading-relaxed text-fog/60">
            Open a project's Discord for launcher updates, support, setup help, and
            community guides.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('community')}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#5865F2] px-3 py-2 text-[10px] font-bold text-white shadow-[0_8px_20px_-10px_rgba(88,101,242,0.9)] transition-all hover:brightness-110"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            Browse Launcher Discords
          </button>
        </div>

        <div className="rounded-[20px] border border-white/[0.07] bg-[#0e1120]/85 p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11.5px] font-bold text-white">Community &amp; Launcher Feed</p>
            <button
              type="button"
              onClick={() => onNavigate('community')}
              className="text-[8.5px] font-semibold text-violet-200/70 hover:text-violet-100"
            >
              View all
            </button>
          </div>
          <div className="mt-3 space-y-2.5">
            {launchers.slice(0, 4).map((launcher) => (
              <button
                key={launcher.key}
                type="button"
                onClick={() => (launcher.discordUrl ? onJoinCommunity(launcher) : onNavigate('community'))}
                className="flex w-full items-center gap-2 text-left"
              >
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[11px] font-black italic text-white"
                  style={{
                    background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                  }}
                >
                  {launcher.glyph}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[9.5px] font-semibold text-mist/85">
                    {launcher.name} · {launcher.seasonTag}
                  </span>
                  <span className="block text-[8px] text-fog/40">
                    {launcher.runtime?.version
                      ? `Launcher ${launcher.runtime.version}`
                      : launcher.routeLabel}
                  </span>
                </span>
                <span
                  className={cx(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    launcher.status === 'ONLINE' ? 'bg-emerald-400' : 'bg-[#8894ff]',
                  )}
                />
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-[20px] border border-emerald-400/15 bg-emerald-400/[0.035] p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[10.5px] font-bold text-emerald-100">Safety Systems Online</p>
              <p className="text-[8.5px] text-emerald-200/50">Defender scan · zero-local guard</p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-emerald-300/10 pt-2.5 text-[8.5px] text-emerald-100/55">
            <span>Launchers · Downloads · Safety</span>
            <span className="flex items-end gap-0.5" aria-hidden>
              {[3, 5, 4, 7, 6].map((height, index) => (
                <span
                  key={index}
                  className="w-0.5 rounded-full bg-emerald-300/60"
                  style={{ height: `${height}px` }}
                />
              ))}
            </span>
          </div>
        </div>

        <div className="rounded-[20px] border border-white/[0.06] bg-[#0e1120]/60 p-3 text-[8.5px] leading-relaxed text-fog/40">
          <p className="flex items-center gap-1.5">
            <Wifi className="h-3 w-3 text-cyan-300/60" />
            Verified routes and community links. Zero local servers.
          </p>
          <p className="mt-1.5 flex items-center gap-1.5">
            <Download className="h-3 w-3 text-violet-300/60" />
            {current.length > 0
              ? `${current.length} launcher download${current.length === 1 ? '' : 's'} active`
              : `${installed.length} launcher${installed.length === 1 ? '' : 's'} installed`}
          </p>
        </div>
      </aside>
    </div>
  )
}
