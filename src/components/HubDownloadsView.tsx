import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  MessageCircle,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { formatEtaClock, formatSpeed, formatTransferProgress } from '../lib/downloadSize'
import type { HubLauncher } from '../lib/launcherHub'
import type { HubView } from '../lib/hubView'
import { LivePlayerCount } from './LivePlayerCount'

interface HubDownloadsViewProps {
  launchers: HubLauncher[]
  onNavigate: (view: HubView) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  onDiscord: (launcher: HubLauncher) => void
  onRetry: (launcher: HubLauncher) => void
  onImport: (launcher: HubLauncher) => void
  runningProviderIds: Set<string>
  closingLauncherKey: string | null
  deletingLauncherKey: string | null
}

export function HubDownloadsView({
  launchers,
  onNavigate,
  onOpen,
  onClose,
  onDelete,
  onDiscord,
  onRetry,
  onImport,
  runningProviderIds,
  closingLauncherKey,
  deletingLauncherKey,
}: HubDownloadsViewProps) {
  const active = launchers.filter((launcher) => launcher.progress && launcher.progress.phase !== 'done')
  const installed = launchers.filter((launcher) => launcher.installed)
  const discordLaunchers = launchers.filter(
    (launcher) => launcher.importable && !launcher.installed,
  )

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[8.5px] font-bold uppercase tracking-[0.22em] text-violet-200/60">Transfer desk</p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-tight text-white">Downloads</h1>
          <p className="mt-1 text-[11px] text-fog/55">
            Real installer scans, live transfer speed, and the exact time left on your connection.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('launchers')}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-[10.5px] font-semibold text-mist transition-colors hover:border-violet-400/35 hover:bg-violet-500/10 hover:text-white"
        >
          Browse launchers <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <section className="mt-5">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-500/15 text-violet-200">
            <Download className="h-3.5 w-3.5" />
          </span>
          <h2 className="font-display text-[15px] font-semibold text-white">Active Downloads</h2>
          <span className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2 py-0.5 font-mono text-[8.5px] text-fog/55">
            {active.length}
          </span>
        </div>

        {active.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-10 text-center">
            <Download className="mx-auto h-6 w-6 text-violet-300/55" />
            <p className="mt-3 text-[13px] font-semibold text-mist">No active downloads</p>
            <p className="mt-1 text-[11px] text-fog/55">
              Pick a launcher and VAULTED will show its real MB/s and remaining time here.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('launchers')}
              className="mt-4 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-500 px-3.5 py-2 text-[10.5px] font-bold text-white shadow-[0_8px_20px_-10px_rgba(168,85,247,0.9)]"
            >
              Find a launcher
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {active.map((launcher) => {
              const progress = launcher.progress!
              const failed = progress.phase === 'error'
              const percent = progress.percent
              const phase = failed
                ? 'Install failed'
                : progress.phase === 'dlls'
                  ? 'Staging runtime files'
                  : progress.phase === 'installing'
                    ? 'Running the verified installer'
                    : 'Downloading launcher'
              return (
                <div
                  key={launcher.key}
                  className="relative overflow-hidden rounded-2xl border border-white/[0.075] bg-[#101326]/90 p-4"
                >
                  <div
                    className="absolute -left-10 -top-12 h-36 w-36 rounded-full opacity-20 blur-3xl"
                    style={{ background: launcher.accent.glow }}
                  />
                  <div className="relative flex flex-wrap items-center gap-3">
                    <span
                      className="grid h-10 w-10 place-items-center rounded-xl text-[19px] font-black italic text-white"
                      style={{
                        background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                      }}
                    >
                      {launcher.glyph}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-white">{launcher.name}</p>
                      <p className="text-[9px] text-fog/50">
                        {launcher.runtime?.installerName || launcher.supportLine}
                      </p>
                    </div>
                    <span
                      className={
                        failed
                          ? 'flex items-center gap-1.5 rounded-full border border-rose-300/25 bg-rose-500/10 px-2.5 py-1 text-[9px] font-semibold text-rose-200'
                          : 'flex items-center gap-1.5 rounded-full border border-violet-300/20 bg-violet-500/10 px-2.5 py-1 text-[9px] font-semibold text-violet-100'
                      }
                    >
                      {failed ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      {phase}
                    </span>
                  </div>

                  <LivePlayerCount launcher={launcher} className="relative mt-3" />

                  {failed ? (
                    <div className="relative mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-500/[0.06] px-3 py-2">
                      <p className="min-w-0 flex-1 text-[9.5px] leading-relaxed text-rose-100/80">
                        {progress.error || 'The verified installer could not finish.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => onRetry(launcher)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300/25 bg-rose-400/10 px-2.5 py-1.5 text-[9px] font-bold text-rose-100 transition-colors hover:bg-rose-400/20"
                      >
                        <RefreshCw className="h-3 w-3" /> Retry
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="relative mt-3 flex items-center justify-between gap-2 text-[9.5px]">
                        <span className="font-mono text-mist/75">
                          {formatTransferProgress(progress.received, progress.total) ?? 'Starting…'}
                        </span>
                        <span className="font-mono text-emerald-300">
                          {formatSpeed(progress.bytesPerSecond) ?? 'Measuring…'}
                        </span>
                        <span className="font-mono text-cyan-200">
                          {formatEtaClock(progress.etaSeconds) ?? 'Calculating…'}
                        </span>
                        <span className="font-mono text-violet-200">
                          {percent != null ? `${Math.round(percent)}%` : '…'}
                        </span>
                      </div>
                      <div className="relative mt-2 h-2 overflow-hidden rounded-full border border-white/[0.06] bg-black/45">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-400 to-cyan-300 shadow-[0_0_12px_rgba(168,85,247,0.7)] transition-[width] duration-300"
                          style={{ width: percent != null ? `${percent}%` : '100%' }}
                        />
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="mt-6 pb-5">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300">
            <HardDrive className="h-3.5 w-3.5" />
          </span>
          <h2 className="font-display text-[15px] font-semibold text-white">Installed Launchers</h2>
          <span className="rounded-full border border-white/[0.07] bg-white/[0.035] px-2 py-0.5 font-mono text-[8.5px] text-fog/55">
            {installed.length}
          </span>
        </div>
        {installed.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-8 text-center">
            <HardDrive className="mx-auto h-5 w-5 text-emerald-300/50" />
            <p className="mt-2 text-[12px] font-semibold text-mist">No launchers detected yet</p>
            <p className="mt-1 text-[10.5px] text-fog/50">
              Downloaded and existing launchers appear here automatically.
            </p>
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2.5 xl:grid-cols-3">
            {installed.map((launcher) => {
              const isRunning = launcher.providerIds.some((providerId) =>
                runningProviderIds.has(providerId),
              )
              const closing = closingLauncherKey === launcher.key
              const deleting = deletingLauncherKey === launcher.key
              return (
              <div
                key={launcher.key}
                className="flex items-center gap-2.5 rounded-xl border border-white/[0.065] bg-[#101326]/80 p-3"
              >
                <span
                  className="grid h-8 w-8 place-items-center rounded-lg text-[15px] font-black italic text-white"
                  style={{
                    background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                  }}
                >
                  {launcher.glyph}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold text-white">{launcher.name}</p>
                  <p className="flex items-center gap-1 text-[8px] text-emerald-300/75">
                    <CheckCircle2 className="h-2.5 w-2.5" /> {isRunning ? 'Running' : 'Installed'}
                    <LivePlayerCount launcher={launcher} inline className="text-fog/40" />
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => (isRunning ? onClose(launcher) : onOpen(launcher))}
                  disabled={closing || deleting}
                  className={
                    isRunning
                      ? 'inline-flex h-7 items-center gap-1 rounded-lg bg-rose-500/20 px-2 text-[8px] font-bold text-rose-300 transition-colors hover:bg-rose-500/30 disabled:opacity-40'
                      : 'inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-400/10 px-2 text-[8px] font-bold text-emerald-300 transition-colors hover:bg-emerald-400/20 disabled:opacity-40'
                  }
                  aria-label={isRunning ? `Close Launcher: ${launcher.name}` : `Start Launcher: ${launcher.name}`}
                  title={isRunning ? `Close Launcher: ${launcher.name}` : `Start Launcher: ${launcher.name}`}
                >
                  {isRunning ? (
                    <X className="h-3 w-3" strokeWidth={3} />
                  ) : (
                    <Play className="h-3 w-3 fill-current" />
                  )}
                  {isRunning ? 'Close' : 'Start'}
                </button>
                {launcher.discordUrl && (
                  <button
                    type="button"
                    onClick={() => onDiscord(launcher)}
                    className="grid h-7 w-7 place-items-center rounded-lg bg-[#5865F2]/10 text-[#b8c0ff] transition-colors hover:bg-[#5865F2]/20"
                    aria-label={`Open ${launcher.name} Discord`}
                  >
                    <MessageCircle className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDelete(launcher)}
                  disabled={deleting || closing}
                  className="grid h-7 w-7 place-items-center rounded-lg bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
                  aria-label={`Delete ${launcher.name} and its seasons`}
                  title={`Delete ${launcher.name}`}
                >
                  {deleting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                </button>
              </div>
              )
            })}
          </div>
        )}
      </section>

      {discordLaunchers.length > 0 && (
        <section className="mt-2 pb-5">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-[#5865F2]/15 text-[#c7ccff]">
              <Upload className="h-3.5 w-3.5" />
            </span>
            <h2 className="font-display text-[15px] font-semibold text-white">Adopt a Discord Launcher</h2>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-fog/50">
            Downloaded the launcher from a community Discord? Pick its file here. VAULTED scans it with
            the same SFX and Defender gates before importing it.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-3">
            {discordLaunchers.map((launcher) => {
              return (
              <div
                key={launcher.key}
                className="flex items-center gap-2 rounded-xl border border-white/[0.065] bg-[#101326]/80 p-2.5"
              >
                <span
                  className="grid h-7 w-7 place-items-center rounded-lg text-[13px] font-black italic text-white"
                  style={{
                    background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
                  }}
                >
                  {launcher.glyph}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[10.5px] font-semibold text-white">{launcher.name}</p>
                  <p className="truncate text-[8px] text-fog/45">{launcher.supportLine}</p>
                  <LivePlayerCount launcher={launcher} inline className="mt-0.5 block text-[8px] text-fog/40" />
                </div>
                <button
                  type="button"
                  onClick={() => onImport(launcher)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-300/20 bg-emerald-400/[0.07] px-2 py-1.5 text-[8.5px] font-bold text-emerald-200 transition-colors hover:bg-emerald-400/15"
                >
                  <Upload className="h-3 w-3" /> Import
                </button>
              </div>
              )
            })}
          </div>
        </section>
      )}

      <div className="mb-4 rounded-2xl border border-white/[0.06] bg-[#0e1120]/55 px-4 py-3 text-[9.5px] leading-relaxed text-fog/45">
        <p className="flex items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/60" />
          Each launcher is scanned with Windows Defender and checked for bundled local servers before it opens.
        </p>
      </div>
    </div>
  )
}

