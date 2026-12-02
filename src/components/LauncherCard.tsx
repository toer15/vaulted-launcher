import type { CSSProperties } from 'react'
import { Check, Download, ExternalLink, Loader2, MessageCircle, Play, ShieldCheck, Trash2, X } from 'lucide-react'
import { seasonImageFor } from '../lib/art'
import { cx } from '../lib/cx'
import { formatEtaClock, formatSpeed, formatTransferProgress } from '../lib/downloadSize'
import { DISCORD_JOIN_LABELS, useDiscordJoin } from '../lib/discordJoin'
import type { HubLauncher } from '../lib/launcherHub'
import { DiscordJoinButton } from './DiscordJoinButton'
import { LivePlayerCount } from './LivePlayerCount'

interface LauncherCardProps {
  launcher: HubLauncher
  busy?: boolean
  running?: boolean
  closing?: boolean
  deleting?: boolean
  /** False until the first live-status poll has settled. */
  liveStatusChecked?: boolean
  /** True when the last live-status poll failed; counts are not current. */
  liveStatusError?: boolean
  onInstall: (launcher: HubLauncher) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  onDiscord: (launcher: HubLauncher) => void
}

export function LauncherCard({
  launcher,
  busy = false,
  running = false,
  closing = false,
  deleting = false,
  liveStatusChecked = true,
  liveStatusError = false,
  onInstall,
  onOpen,
  onClose,
  onDelete,
  onDiscord,
}: LauncherCardProps) {
  const art = seasonImageFor(launcher.season)
  const progress = launcher.progress
  const downloading =
    Boolean(progress) &&
    progress?.phase !== 'done' &&
    progress?.phase !== 'error'
  const progressPercent = progress?.percent
  const progressText = downloading
    ? progress?.phase === 'dlls'
      ? 'Staging runtime…'
      : progress?.phase === 'installing'
        ? 'Installing…'
        : progress?.phase === 'downloading'
          ? `Downloading… ${progressPercent != null ? `${Math.round(progressPercent)}%` : ''}`.trim()
          : 'Preparing…'
    : null
  const canOpen = launcher.installed
  const canDelete = canOpen || progress?.phase === 'error'
  const canInstall = Boolean(launcher.runtime?.downloadUrl || launcher.runtime?.versionUrl)
  const actionBusy = busy || downloading || closing || deleting
  // The shared join phase: grey while the invite is on its way, green once
  // Discord accepts it, then the persistent way back to the server.
  const discordPhase = useDiscordJoin(launcher.discordUrl)
  const discordPrimary = !running && !canOpen && !canInstall
  const discordLocked =
    discordPrimary && (discordPhase === 'joining' || discordPhase === 'joined')

  const primary = () => {
    if (running) onClose(launcher)
    else if (canOpen) onOpen(launcher)
    else if (canInstall) onInstall(launcher)
    else onDiscord(launcher)
  }

  return (
    <article
      className="launcher-card group relative flex min-h-[286px] flex-col overflow-hidden rounded-[18px] border border-white/[0.07] bg-[#101326]/95"
      style={{ '--hub-accent': launcher.accent.glow } as CSSProperties}
    >
      <div className="relative h-[108px] shrink-0 overflow-hidden">
        {art ? (
          <img
            src={art}
            alt=""
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover object-[center_34%] transition-transform duration-700 group-hover:scale-[1.045]"
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(125deg, ${launcher.accent.from}66, ${launcher.accent.to}45 55%, #0b0e17)`,
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#101326] via-[#101326]/25 to-[#090b16]/40" />
        <div
          className="launcher-card-glow absolute -left-8 -top-12 h-36 w-36 rounded-full opacity-40 blur-3xl"
          style={{ background: launcher.accent.glow }}
        />
        <div className="absolute inset-0 opacity-[0.12] [background-image:linear-gradient(115deg,transparent_0_45%,rgba(255,255,255,0.6)_45.2%,transparent_45.6%)]" />

        <div className="absolute left-3 top-3 flex items-center gap-2">
          <span
            className="relative grid h-9 w-9 place-items-center rounded-[11px] border border-white/20 text-[19px] font-black italic text-white shadow-2xl"
            style={{
              background: `linear-gradient(145deg, ${launcher.accent.from}, ${launcher.accent.to})`,
              textShadow: '0 2px 10px rgba(0,0,0,0.45)',
              boxShadow: `0 8px 22px -8px ${launcher.accent.glow}, inset 0 1px 0 rgba(255,255,255,0.35)`,
            }}
          >
            {launcher.glyph}
            <span className="absolute inset-0 rounded-[11px] ring-1 ring-inset ring-white/15" />
          </span>
        </div>

        <span
          className={cx(
            'absolute right-2.5 top-3 inline-flex items-center gap-1 rounded-full border px-1.5 py-1 text-[7.5px] font-extrabold uppercase tracking-[0.08em] backdrop-blur-md',
            launcher.installed
              ? 'border-emerald-400/40 bg-[#071510]/80 text-emerald-200'
              : launcher.status === 'ONLINE'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200 shadow-[0_0_20px_-6px_rgba(52,211,153,0.8)]'
                : launcher.status === 'DISCORD'
                  ? 'border-[#8894ff]/45 bg-[#5865F2]/20 text-[#cdd2ff]'
                  : launcher.status === 'COMMUNITY'
                    ? 'border-amber-400/35 bg-amber-400/10 text-amber-100'
                    : 'border-cyan-400/35 bg-cyan-400/10 text-cyan-100',
          )}
        >
          <span
            className={cx(
              'h-1 w-1 rounded-full',
              launcher.installed
                ? 'bg-emerald-400'
                : launcher.status === 'ONLINE'
                  ? 'bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.95)]'
                  : launcher.status === 'DISCORD'
                    ? 'bg-[#8894ff]'
                  : launcher.status === 'COMMUNITY'
                    ? 'bg-amber-300'
                    : 'bg-cyan-300',
            )}
          />
          {launcher.installed ? (running ? 'Running' : 'Installed') : launcher.status}
        </span>
      </div>

      <div className="relative flex flex-1 flex-col px-3 pb-3 pt-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate font-display text-[16px] font-bold leading-tight tracking-[-0.02em] text-white">
              {launcher.name}
            </h3>
            <p className="mt-1 line-clamp-2 min-h-[24px] text-[9.5px] leading-[1.28] text-fog/75">
              {launcher.tagline}
            </p>
          </div>
        </div>

        <LivePlayerCount
          launcher={launcher}
          className="mt-1.5"
          liveStatusChecked={liveStatusChecked}
          liveStatusError={liveStatusError}
        />

        <div className="mt-2 flex min-w-0 items-center gap-1.5 text-[8.5px] text-fog/60">
          <span className="grid h-3.5 w-3.5 shrink-0 place-items-center rounded-[4px] border border-white/[0.08] bg-white/[0.035]">
            <span className="h-1 w-1 rounded-full" style={{ background: launcher.accent.from }} />
          </span>
          <span className="truncate">{launcher.supportLine}</span>
        </div>

        <div
          className={cx(
            'mt-1.5 flex items-center gap-1 text-[7.5px] font-medium',
            launcher.safetyLabel === 'Safety Verified'
              ? 'text-emerald-200/65'
              : 'text-amber-200/75',
          )}
          title={
            launcher.safetyLabel === 'Safety Verified'
              ? undefined
              : launcher.safetyLabel === 'Community Launcher'
                ? 'Community launcher. Install it manually; VAULTED detects and opens it.'
                : 'Community project linked for discovery. VAULTED does not install or launch it.'
          }
        >
          <ShieldCheck
            className={cx(
              'h-2.5 w-2.5',
              launcher.safetyLabel === 'Safety Verified'
                ? 'text-emerald-300/75'
                : 'text-amber-300/80',
            )}
          />
          {launcher.safetyLabel}
        </div>

        {downloading && progress && (
          <div className="mt-3 rounded-xl border border-white/[0.06] bg-black/25 px-2.5 py-2">
            <div className="flex items-center justify-between gap-3 text-[9.5px] font-semibold">
              <span className="flex min-w-0 items-center gap-1.5 text-violet-200">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                <span className="truncate">{progressText}</span>
              </span>
              <span className="font-mono text-[10px] text-emerald-300">
                {progressPercent != null ? `${Math.round(progressPercent)}%` : '…'}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-400 to-cyan-300 shadow-[0_0_10px_rgba(168,85,247,0.8)] transition-[width] duration-300"
                style={{ width: progressPercent != null ? `${progressPercent}%` : '100%' }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[8.5px] text-fog/55">
              <span>
                {formatTransferProgress(progress.received, progress.total) ?? 'Starting…'}
              </span>
              <span>{formatSpeed(progress.bytesPerSecond) ?? 'Measuring…'}</span>
              <span>{formatEtaClock(progress.etaSeconds) ?? 'Calculating…'}</span>
            </div>
          </div>
        )}

        {progress?.phase === 'error' && (
          <p className="mt-2 line-clamp-1 rounded-lg border border-rose-400/20 bg-rose-500/[0.08] px-2 py-1.5 text-[9px] text-rose-200">
            {progress.error || 'Launcher install failed.'}
          </p>
        )}

        <div className="mt-auto flex items-center gap-1.5 pt-2.5">
          <button
            type="button"
            onClick={primary}
            disabled={actionBusy || discordLocked}
            className={cx(
              'inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-[9px] px-1 py-2 text-[8px] font-bold transition-all duration-300',
              actionBusy || (discordPrimary && discordPhase === 'joining')
                ? 'cursor-wait bg-white/[0.07] text-fog/70'
                : discordPrimary && discordPhase === 'joined'
                  ? 'cursor-default border border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                  : running
                    ? 'bg-gradient-to-r from-rose-600 to-red-500 text-white shadow-[0_8px_22px_-10px_rgba(244,63,94,0.9)] hover:brightness-110'
                    : canOpen
                      ? 'bg-gradient-to-r from-emerald-500 to-emerald-400 text-[#05100c] shadow-[0_8px_22px_-10px_rgba(52,211,153,0.9)] hover:brightness-110'
                      : discordPrimary && discordPhase === 'reopen'
                        ? 'bg-[#5865F2] text-white shadow-[0_8px_22px_-10px_rgba(88,101,242,0.9)] hover:brightness-110'
                        : 'bg-gradient-to-r from-violet-600 via-violet-500 to-fuchsia-500 text-white shadow-[0_8px_24px_-10px_rgba(168,85,247,0.95)] hover:brightness-110',
            )}
            title={
              running
                ? `Close ${launcher.name}`
                : discordPrimary && discordPhase === 'joined'
                  ? `Joined ${launcher.name} Discord — the way back is on this card`
                  : discordPrimary && discordPhase === 'joining'
                    ? `Joining ${launcher.name} Discord…`
                    : undefined
            }
          >
            {actionBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : running ? (
              <X className="h-3.5 w-3.5" strokeWidth={3} />
            ) : canOpen ? (
              <Play className="h-3.5 w-3.5 fill-current" />
            ) : canInstall ? (
              <Download className="h-3.5 w-3.5" />
            ) : discordPhase === 'joining' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : discordPhase === 'joined' ? (
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
            ) : discordPhase === 'reopen' ? (
              <ExternalLink className="h-3.5 w-3.5" />
            ) : (
              <MessageCircle className="h-3.5 w-3.5" />
            )}
            <span className="whitespace-normal text-center leading-[1.05]">
              {actionBusy
                ? closing
                  ? 'Closing…'
                  : deleting
                    ? 'Deleting…'
                    : 'Downloading…'
                : running
                  ? 'Close Launcher'
                  : canOpen
                    ? 'Start Launcher'
                    : canInstall
                      ? 'Download Launcher'
                      : DISCORD_JOIN_LABELS[discordPhase]}
            </span>
          </button>
          <DiscordJoinButton
            variant="icon"
            iconSize="md"
            inviteUrl={launcher.discordUrl}
            name={launcher.name}
            onJoin={() => onDiscord(launcher)}
          />
        </div>
        {/* A card with its own installer shows the Discord action as an icon.
            Once it is used, spell the same state out in words below it. */}
        {!discordPrimary && discordPhase !== 'idle' && (
          <button
            type="button"
            onClick={() => onDiscord(launcher)}
            disabled={discordPhase === 'joining' || discordPhase === 'joined'}
            aria-busy={discordPhase === 'joining' || undefined}
            title={`${launcher.name} Discord · ${DISCORD_JOIN_LABELS[discordPhase]}`}
            className={cx(
              'mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded-[8px] border px-1.5 py-1 text-[8px] font-bold transition-colors',
              discordPhase === 'joined'
                ? 'cursor-default border-emerald-400/35 bg-emerald-400/[0.08] text-emerald-300'
                : discordPhase === 'joining'
                  ? 'cursor-wait border-white/10 bg-white/[0.05] text-fog/65'
                  : 'border-[#8894ff]/40 bg-[#5865F2]/20 text-[#dfe2ff] hover:bg-[#5865F2]/30 hover:text-white',
            )}
          >
            {discordPhase === 'joining' ? (
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
            ) : discordPhase === 'joined' ? (
              <Check className="h-2.5 w-2.5" />
            ) : (
              <ExternalLink className="h-2.5 w-2.5" />
            )}
            {DISCORD_JOIN_LABELS[discordPhase]}
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            onClick={() => onDelete(launcher)}
            disabled={actionBusy}
            title={`Delete ${launcher.name} and its downloaded seasons`}
            className={cx(
              'mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded-[8px] border px-1.5 py-1 text-[8px] font-bold transition-colors',
              actionBusy
                ? 'cursor-wait border-white/[0.06] bg-white/[0.025] text-fog/30'
                : 'border-rose-400/20 bg-rose-500/[0.07] text-rose-200/80 hover:border-rose-400/40 hover:bg-rose-500/[0.15] hover:text-rose-100',
            )}
          >
            {deleting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="h-3 w-3" />
            )}
            {deleting ? 'Deleting launcher…' : 'Delete Launcher'}
          </button>
        )}
      </div>
    </article>
  )
}
