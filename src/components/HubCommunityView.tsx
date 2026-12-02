import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  MessageCircle,
  Play,
  Radio,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { cx } from '../lib/cx'
import { livePlayerTotal, type HubLauncher } from '../lib/launcherHub'
import type { HubView } from '../lib/hubView'
import { LivePlayerCount } from './LivePlayerCount'

interface HubCommunityViewProps {
  launchers: HubLauncher[]
  onDiscord: (launcher: HubLauncher) => void
  onNavigate: (view: HubView) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  runningProviderIds: Set<string>
  closingLauncherKey: string | null
  deletingLauncherKey: string | null
  /** False until the first live-status poll has settled. */
  liveStatusChecked?: boolean
  /** True when the last live-status poll failed; counts are not current. */
  liveStatusError?: boolean
}

export function HubCommunityView({
  launchers,
  onDiscord,
  onNavigate,
  onOpen,
  onClose,
  onDelete,
  runningProviderIds,
  closingLauncherKey,
  deletingLauncherKey,
  liveStatusChecked = true,
  liveStatusError = false,
}: HubCommunityViewProps) {
  const communities = launchers.filter((launcher) => Boolean(launcher.discordUrl))
  const liveSettled = liveStatusChecked && !liveStatusError
  const online = liveSettled ? launchers.filter((launcher) => launcher.status === 'ONLINE') : []
  const players = liveSettled ? livePlayerTotal(launchers) : 0

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[8.5px] font-bold uppercase tracking-[0.22em] text-[#b8c0ff]/65">Fortnite communities</p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-tight text-white">Community Hub</h1>
          <p className="mt-1 text-[11px] text-fog/55">
            Discord homes, launcher routes, and everything happening across the vault.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('launchers')}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[10.5px] font-semibold text-mist transition-colors hover:border-violet-400/35 hover:bg-violet-500/10 hover:text-white"
        >
          Explore launchers <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)_290px] gap-4">
        <div className="min-w-0">
          <div className="relative overflow-hidden rounded-2xl border border-[#5865F2]/25 bg-[linear-gradient(120deg,rgba(63,49,140,0.55),rgba(17,21,42,0.92))] p-5">
            <div className="absolute -right-8 -top-16 h-52 w-52 rounded-full bg-[#5865F2]/20 blur-3xl" />
            <div className="relative flex flex-wrap items-center gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#5865F2]/25 text-[#dfe2ff]">
                <MessageCircle className="h-6 w-6" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold text-white">VAULTED Community Network</p>
                <p className="mt-0.5 text-[10px] leading-relaxed text-mist/60">
                  Discord support, launcher setup, release notes and community matchmaking across{' '}
                  {communities.length} community routes.
                </p>
              </div>
              <div className="flex gap-5 border-l border-white/10 pl-5">
                <div>
                  <p className="font-display text-[22px] font-bold leading-none text-white">
                    {!liveSettled ? '—' : players > 0 ? players.toLocaleString() : online.length}
                  </p>
                  <p className="mt-1 text-[8px] uppercase tracking-[0.13em] text-fog/45">
                    {!liveSettled
                      ? liveStatusError
                        ? 'Live status unavailable'
                        : 'Checking live'
                      : players > 0
                        ? 'Players'
                        : 'Online routes'}
                  </p>
                </div>
                <div>
                  <p className="font-display text-[22px] font-bold leading-none text-white">
                    {communities.length}
                  </p>
                  <p className="mt-1 text-[8px] uppercase tracking-[0.13em] text-fog/45">Communities</p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-4 w-1 rounded-full bg-gradient-to-b from-cyan-300 to-violet-500" />
              <h2 className="font-display text-[15px] font-semibold text-white">Launcher Communities</h2>
              <span className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2 py-0.5 font-mono text-[8.5px] text-fog/55">
                {communities.length}
              </span>
            </div>
            <span className="text-[9px] text-fog/35">Community links · join for access</span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5 pb-5">
            {communities.map((launcher) => {
              const isRunning = launcher.providerIds.some((providerId) =>
                runningProviderIds.has(providerId),
              )
              const closing = closingLauncherKey === launcher.key
              const deleting = deletingLauncherKey === launcher.key
              return (
              <div
                key={launcher.key}
                className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#101326]/82 p-3.5"
              >
                <div
                  className="absolute -right-8 -top-10 h-24 w-24 rounded-full opacity-20 blur-3xl"
                  style={{ background: launcher.accent.glow }}
                />
                <div className="relative flex items-start gap-2.5">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[18px] font-black italic text-white"
                    style={{
                      background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                    }}
                  >
                    {launcher.glyph}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-bold text-white">{launcher.name}</p>
                    <p className="mt-0.5 truncate text-[8.5px] text-fog/50">{launcher.supportLine}</p>
                  </div>
                  <span
                    className={cx(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      launcher.status === 'ONLINE' ? 'bg-emerald-400' : 'bg-[#8894ff]',
                    )}
                  />
                </div>
                <p className="relative mt-2.5 line-clamp-2 text-[9px] leading-snug text-fog/55">
                  {launcher.tagline}
                </p>
                <LivePlayerCount
                  launcher={launcher}
                  className="relative mt-2"
                  liveStatusChecked={liveStatusChecked}
                  liveStatusError={liveStatusError}
                />
                <div className="relative mt-2.5 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onDiscord(launcher)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#5865F2]/20 px-2 py-1.5 text-[9px] font-bold text-[#d6daff] transition-colors hover:bg-[#5865F2]/30 hover:text-white"
                  >
                    <MessageCircle className="h-3 w-3" />
                    Join Discord
                  </button>
                  <button
                    type="button"
                    onClick={() => (isRunning ? onClose(launcher) : onOpen(launcher))}
                    disabled={!launcher.installed || closing || deleting}
                    title={
                      !launcher.installed
                        ? 'Install or import this launcher first'
                        : isRunning
                          ? `Close Launcher: ${launcher.name}`
                          : `Start ${launcher.name}`
                    }
                    className={
                      isRunning
                        ? 'inline-flex h-7 items-center gap-1 rounded-lg border border-rose-400/25 bg-rose-500/15 px-2 text-[8px] font-bold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40'
                        : launcher.installed
                          ? 'inline-flex h-7 items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 text-[8px] font-bold text-fog/55 transition-colors hover:border-emerald-300/30 hover:text-emerald-200 disabled:cursor-not-allowed disabled:text-fog/25'
                          : 'grid h-7 w-8 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.03] text-fog/55 transition-colors hover:border-emerald-300/30 hover:text-emerald-200 disabled:cursor-not-allowed disabled:text-fog/25'
                    }
                  >
                    {isRunning ? (
                      <X className="h-3 w-3" strokeWidth={3} />
                    ) : launcher.installed ? (
                      <Play className="h-3 w-3 fill-current" />
                    ) : (
                      <ArrowRight className="h-3 w-3" />
                    )}
                    {launcher.installed && (isRunning ? 'Close' : 'Start')}
                  </button>
                  {launcher.installed && (
                    <button
                      type="button"
                      onClick={() => onDelete(launcher)}
                      disabled={deleting || closing}
                      title={`Delete ${launcher.name} and its downloaded seasons`}
                      aria-label={`Delete ${launcher.name} and its downloaded seasons`}
                      className="grid h-7 w-7 place-items-center rounded-lg border border-rose-400/20 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
                    >
                      {deleting ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                    </button>
                  )}
                </div>
              </div>
              )
            })}
          </div>
        </div>

        <aside className="space-y-3">
          <div className="rounded-2xl border border-white/[0.07] bg-[#0e1120]/85 p-4">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-violet-500/15 text-violet-200">
                <Radio className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[11px] font-bold text-white">Launcher Feed</p>
                <p className="text-[8px] text-fog/45">Routes · current builds</p>
              </div>
            </div>
            <div className="mt-3 space-y-3">
              {launchers.slice(0, 6).map((launcher) => (
                <button
                  key={launcher.key}
                  type="button"
                  onClick={() => (launcher.discordUrl ? onDiscord(launcher) : onNavigate('launchers'))}
                  className="flex w-full items-start gap-2 text-left"
                >
                  <span
                    className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md text-[10px] font-black italic text-white"
                    style={{
                      background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                    }}
                  >
                    {launcher.glyph}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[9px] font-semibold text-mist/80">
                      {launcher.name} · {launcher.seasonTag}
                    </span>
                    <span className="block text-[8px] leading-snug text-fog/40">
                      {launcher.runtime?.version
                        ? `Launcher ${launcher.runtime.version} verified`
                        : launcher.importable
                          ? 'Community route verified'
                          : launcher.routeLabel}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-400/15 bg-emerald-400/[0.035] p-4">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[10.5px] font-bold text-emerald-100">Safety Systems Online</p>
                <p className="text-[8px] text-emerald-200/50">Defender scan · zero-local guard</p>
              </div>
            </div>
            <ul className="mt-3 space-y-2 border-t border-emerald-300/10 pt-3 text-[8.5px] text-emerald-100/55">
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3" /> Zero local servers
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3" /> Defender scan before install
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3" /> Verified invite gates where available
              </li>
            </ul>
          </div>

          <div className="rounded-2xl border border-white/[0.06] bg-[#0e1120]/65 p-4 text-[8.5px] leading-relaxed text-fog/45">
            <p className="flex items-center gap-1.5 text-mist/65">
              <Users className="h-3.5 w-3.5 text-violet-300/70" />
              Community is the point.
            </p>
            <p className="mt-2">
              Join a project Discord for setup help, announcements, and the exact launcher its players use.
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
