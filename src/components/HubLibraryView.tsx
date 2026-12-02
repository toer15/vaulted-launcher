import { ArrowRight, CheckCircle2, HardDrive, Library, ShieldCheck } from 'lucide-react'
import { LauncherCard } from './LauncherCard'
import type { HubLauncher } from '../lib/launcherHub'
import type { HubView } from '../lib/hubView'

interface HubLibraryViewProps {
  launchers: HubLauncher[]
  onNavigate: (view: HubView) => void
  onInstall: (launcher: HubLauncher) => void
  onOpen: (launcher: HubLauncher) => void
  onClose: (launcher: HubLauncher) => void
  onDelete: (launcher: HubLauncher) => void
  onDiscord: (launcher: HubLauncher) => void
  runningProviderIds: Set<string>
  closingLauncherKey: string | null
  deletingLauncherKey: string | null
  liveStatusChecked?: boolean
  liveStatusError?: boolean
}

export function HubLibraryView({
  launchers,
  onNavigate,
  onInstall,
  onOpen,
  onClose,
  onDelete,
  onDiscord,
  runningProviderIds,
  closingLauncherKey,
  deletingLauncherKey,
  liveStatusChecked = true,
  liveStatusError = false,
}: HubLibraryViewProps) {
  const installed = launchers.filter((launcher) => launcher.installed)

  return (
    <div className="h-full min-h-0 min-w-0 overflow-y-auto pr-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[8.5px] font-bold uppercase tracking-[0.22em] text-emerald-200/60">Ready to play</p>
          <h1 className="mt-1 font-display text-[28px] font-bold tracking-tight text-white">Installed Launchers</h1>
          <p className="mt-1 text-[11px] text-fog/55">
            Detected on this PC, cleanly opened, and ready for their hosted seasons.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] px-3 py-2 text-[9.5px] text-emerald-200/65">
          <ShieldCheck className="h-3.5 w-3.5" />
          {installed.length} installed on this PC
        </div>
      </div>

      {installed.length === 0 ? (
        <div className="mt-5 rounded-3xl border border-dashed border-white/10 bg-white/[0.02] px-8 py-16 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-white/[0.08] bg-white/[0.03]">
            <Library className="h-6 w-6 text-violet-300/65" />
          </span>
          <p className="mt-4 font-display text-[19px] font-semibold text-white">Your vault is empty</p>
          <p className="mx-auto mt-2 max-w-sm text-[11.5px] leading-relaxed text-fog/55">
            Download a launcher or let VAULTED detect an existing one. Installed launchers show up here
            automatically.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('launchers')}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-500 px-4 py-2.5 text-[11px] font-bold text-white shadow-[0_10px_26px_-12px_rgba(168,85,247,0.95)]"
          >
            Browse Launchers <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/15 bg-emerald-400/[0.05] px-2.5 py-1.5 text-[9px] font-semibold text-emerald-200/70">
              <CheckCircle2 className="h-3 w-3" /> Detected automatically
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-1.5 text-[9px] text-fog/45">
              <HardDrive className="h-3 w-3" /> Existing installs adopted safely
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 pb-6 xl:grid-cols-3 3xl:grid-cols-4">
            {installed.map((launcher) => (
              <LauncherCard
                key={launcher.key}
                launcher={launcher}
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
        </>
      )}
    </div>
  )
}
