import { Radio } from 'lucide-react'
import brandIcon from '../assets/brand-icon.png'
import { WindowControls } from './WindowControls'
import { hasWindowControls } from '../lib/launch'

interface HubTitleBarProps {
  version: string
  onlineCount: number
  onlineLoading?: boolean
  /** True when the last live-status poll failed; counts are not current. */
  onlineError?: boolean
}

/** Thin native-feeling title strip above the redesigned launcher hub. */
export function HubTitleBar({
  version,
  onlineCount,
  onlineLoading = false,
  onlineError = false,
}: HubTitleBarProps) {
  return (
    <header className="app-drag flex h-8 shrink-0 items-center justify-between border-b border-white/[0.045] bg-[#070912]/90 px-3 text-[10.5px] text-fog/70 backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-2">
        <img src={brandIcon} alt="" draggable={false} className="h-4 w-4 rounded-[5px]" />
        <span className="font-display text-[11px] font-bold italic tracking-[0.08em] text-mist/90">
          Vaulted
        </span>
        <span className="hidden text-fog/35 sm:inline">/</span>
        <span className="hidden text-[9.5px] font-medium uppercase tracking-[0.16em] text-fog/45 sm:inline">
          The Fortnite Launcher Hub
        </span>
      </div>
      <div className="flex items-center gap-3">
        <span
          className={
            onlineError
              ? 'hidden items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/[0.07] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-amber-200 sm:inline-flex'
              : 'hidden items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/[0.06] px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-emerald-300 sm:inline-flex'
          }
        >
          <Radio className="h-2.5 w-2.5" />
          {onlineLoading ? 'checking online' : onlineError ? 'status unavailable' : `${onlineCount} online`}
        </span>
        <span className="hidden font-mono text-[9px] text-fog/35 md:inline">v{version}</span>
        {hasWindowControls() && <WindowControls />}
      </div>
    </header>
  )
}
