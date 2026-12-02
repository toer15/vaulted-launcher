import { Check, ExternalLink, Loader2, MessageCircle } from 'lucide-react'
import { cx } from '../lib/cx'
import { DISCORD_JOIN_LABELS, useDiscordJoin, type DiscordJoinPhase } from '../lib/discordJoin'

type DiscordJoinButtonVariant = 'soft' | 'icon'

interface DiscordJoinButtonProps {
  inviteUrl?: string | null
  /** Community or launcher name used in the accessible explanation. */
  name?: string
  onJoin: () => void
  variant?: DiscordJoinButtonVariant
  /** Icon buttons only: the launcher card is slightly taller than a list row. */
  iconSize?: 'sm' | 'md'
  className?: string
}

const ICONS: Record<DiscordJoinPhase, typeof MessageCircle> = {
  idle: MessageCircle,
  joining: Loader2,
  joined: Check,
  reopen: ExternalLink,
}

const TITLES: Record<DiscordJoinPhase, (subject: string) => string> = {
  idle: (subject) => `Join ${subject}`,
  joining: (subject) => `Joining ${subject}…`,
  joined: (subject) => `Joined ${subject} — this PC remembers it`,
  reopen: (subject) => `Go back to ${subject}`,
}

/**
 * The one Discord action used on every card. It reads the shared join phase so
 * a click on Home, Launchers, Community or Downloads updates the same
 * community everywhere: grey "Joining Discord Server…", green "Joined Server"
 * (not clickable), then the persistent "Back to Discord Server" route.
 */
export function DiscordJoinButton({
  inviteUrl,
  name,
  onJoin,
  variant = 'soft',
  iconSize = 'sm',
  className,
}: DiscordJoinButtonProps) {
  const phase = useDiscordJoin(inviteUrl)
  const available = Boolean(inviteUrl)
  const locked = phase === 'joining' || phase === 'joined'
  const isDisabled = !available || locked
  const Icon = ICONS[phase]
  const label = DISCORD_JOIN_LABELS[phase]
  const subject = name ? `${name} Discord` : 'the community Discord'
  const title = !available ? 'No verified Discord invite for this launcher' : TITLES[phase](subject)

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={() => {
          if (!isDisabled) onJoin()
        }}
        disabled={isDisabled}
        aria-busy={phase === 'joining' || undefined}
        aria-label={title}
        title={title}
        className={cx(
          'inline-flex shrink-0 items-center justify-center rounded-[9px] border transition-colors duration-200',
          iconSize === 'md' ? 'h-[31px] w-[31px]' : 'h-7 w-7',
          !available
            ? 'cursor-not-allowed border-white/[0.06] bg-white/[0.025] text-fog/30'
            : phase === 'joined'
              ? 'cursor-default border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
              : phase === 'joining'
                ? 'cursor-wait border-white/10 bg-white/[0.06] text-fog/70'
                : phase === 'reopen'
                  ? 'border-[#8894ff]/45 bg-[#5865F2]/25 text-white hover:border-[#a6abff]/70 hover:bg-[#5865F2]/35'
                  : 'border-[#5865F2]/40 bg-[#5865F2]/15 text-[#cdd2ff] hover:border-[#8894ff]/70 hover:bg-[#5865F2]/25 hover:text-white',
          className,
        )}
      >
        <Icon className={cx('h-3 w-3', phase === 'joining' && 'animate-spin')} />
        <span className="sr-only">{label}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (!isDisabled) onJoin()
      }}
      disabled={isDisabled}
      aria-busy={phase === 'joining' || undefined}
      title={title}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[9px] font-bold transition-all duration-200',
        !available
          ? 'cursor-not-allowed border border-white/[0.06] bg-white/[0.025] text-fog/30'
          : phase === 'joined'
            ? 'cursor-default border border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
            : phase === 'joining'
              ? 'cursor-wait border border-white/10 bg-white/[0.06] text-fog/70'
              : phase === 'reopen'
                ? 'border border-[#8894ff]/45 bg-[#5865F2]/20 text-[#dfe2ff] hover:border-[#a6abff]/70 hover:bg-[#5865F2]/30 hover:text-white'
                : 'border border-[#5865F2]/30 bg-[#5865F2]/20 text-[#d6daff] hover:bg-[#5865F2]/30 hover:text-white',
        className,
      )}
    >
      <Icon className={cx('h-3 w-3 shrink-0', phase === 'joining' && 'animate-spin')} />
      <span className="min-w-0 whitespace-normal text-center leading-[1.1]">{label}</span>
    </button>
  )
}
