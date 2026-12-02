import { Users } from 'lucide-react'
import { cx } from '../lib/cx'
import { livePlayerMetric } from '../lib/livePlayerMetric'
import type { HubLauncher } from '../lib/launcherHub'

interface LivePlayerCountProps {
  launcher: HubLauncher
  className?: string
  /** Compact inline text for management cards that already have a tight row. */
  inline?: boolean
  /** False until the first live-status poll has settled. */
  liveStatusChecked?: boolean
  /** True when the last live-status poll failed; counts are not current. */
  liveStatusError?: boolean
}

/** The shared live-count row rendered by every launcher card. */
export function LivePlayerCount({
  launcher,
  className,
  inline = false,
  liveStatusChecked,
  liveStatusError = false,
}: LivePlayerCountProps) {
  const playerMetric = livePlayerMetric(launcher, {
    checked: liveStatusChecked,
    error: liveStatusError,
  })
  if (inline) {
    return (
      <span
        className={cx('min-w-0 truncate', className)}
        title={playerMetric.title}
        aria-label={playerMetric.title}
        role="group"
        data-live-count={playerMetric.tone}
      >
        {playerMetric.value} {playerMetric.label}
      </span>
    )
  }
  return (
    <div
      className={cx(
        'flex min-w-0 items-center justify-between gap-2 rounded-[7px] border px-2 py-1.5',
        playerMetric.tone === 'live'
          ? 'border-emerald-400/15 bg-emerald-400/[0.045]'
          : playerMetric.tone === 'community'
            ? 'border-[#8894ff]/20 bg-[#5865F2]/[0.075]'
            : playerMetric.tone === 'unavailable'
              ? 'border-amber-400/20 bg-amber-400/[0.05]'
              : 'border-white/[0.06] bg-white/[0.02]',
        className,
      )}
      title={playerMetric.title}
      aria-label={playerMetric.title}
      role="group"
      data-live-count={playerMetric.tone}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span
          className={cx(
            'h-1 w-1 shrink-0 rounded-full',
            playerMetric.tone === 'live'
              ? 'animate-pulse bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
              : playerMetric.tone === 'community'
                ? 'bg-[#8894ff]'
                : playerMetric.tone === 'unavailable'
                  ? 'bg-amber-300'
                  : 'bg-fog/30',
          )}
        />
        <Users
          className={cx(
            'h-2.5 w-2.5 shrink-0',
            playerMetric.tone === 'live'
              ? 'text-emerald-300/80'
              : playerMetric.tone === 'community'
                ? 'text-[#aeb7ff]/75'
                : playerMetric.tone === 'unavailable'
                  ? 'text-amber-200/80'
                  : 'text-fog/35',
          )}
        />
        <span
          className={cx(
            'font-mono text-[10px] font-bold leading-none',
            playerMetric.tone === 'none' ? 'text-fog/45' : 'text-white',
          )}
        >
          {playerMetric.value}
        </span>
        <span className="truncate text-[7.5px] leading-none text-fog/55">
          {playerMetric.label}
        </span>
      </span>
      <span
        className={cx(
          'shrink-0 text-[6.5px] font-extrabold uppercase tracking-[0.1em]',
          playerMetric.tone === 'live'
            ? 'text-emerald-300/65'
            : playerMetric.tone === 'community'
              ? 'text-[#aeb7ff]/55'
              : playerMetric.tone === 'unavailable'
                ? 'text-amber-200/70'
                : 'text-fog/30',
        )}
      >
        {playerMetric.source}
      </span>
    </div>
  )
}