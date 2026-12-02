import {
  Download,
  Home,
  LayoutGrid,
  Library,
  LogIn,
  LogOut,
  Radio,
  Settings2,
  Store,
  Users,
  Wrench,
} from 'lucide-react'
import brandIcon from '../assets/brand-icon.png'
import sidebarArt from '../assets/hub/sidebar-twilight.jpg'
import { Wordmark } from './Wordmark'
import { cx } from '../lib/cx'
import type { HubView } from '../lib/hubView'
import type { Account } from '../types'

interface HubSidebarProps {
  view: HubView
  account: Account
  signedIn: boolean
  installedCount: number
  downloadsCount: number
  friendRequests: number
  onNavigate: (view: HubView) => void
  onSignIn: () => void
  onLogout: () => void
}

const NAV: Array<{ id: HubView; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'launchers', label: 'All Launchers', icon: LayoutGrid },
  { id: 'online-launchers', label: 'All Online Launchers', icon: Radio },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'community', label: 'Community', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings2 },
]

export function HubSidebar({
  view,
  account,
  signedIn,
  installedCount,
  downloadsCount,
  friendRequests,
  onNavigate,
  onSignIn,
  onLogout,
}: HubSidebarProps) {
  return (
    <aside className="flex h-full w-[220px] shrink-0 flex-col overflow-hidden rounded-[24px] border border-white/[0.06] bg-[#0b0d18]/92 shadow-[0_24px_80px_-30px_rgba(0,0,0,0.95)] backdrop-blur-xl 2xl:w-[228px]">
      <div className="relative px-5 pb-5 pt-6">
        <div className="pointer-events-none absolute -left-12 -top-16 h-40 w-40 rounded-full bg-violet-500/15 blur-[55px]" />
        <div className="relative flex items-center gap-3">
          <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-white/10 bg-gradient-to-br from-violet-500/35 via-[#13172a] to-cyan-400/20 shadow-[0_0_35px_-8px_rgba(168,85,247,0.85)]">
            <img src={brandIcon} alt="" draggable={false} className="h-10 w-10 rounded-xl object-cover" />
            <span className="absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/15" />
          </span>
          <div className="min-w-0">
            <Wordmark className="text-[21px]" accent={false} />
            <p className="mt-1 text-[8.5px] font-semibold uppercase leading-[1.35] tracking-[0.18em] text-fog/55">
              The Fortnite
              <br />
              Launcher Hub
            </p>
          </div>
        </div>
      </div>

      <nav className="space-y-1 px-3" aria-label="VAULTED sections">
        {NAV.map((item) => {
          const Icon = item.icon
          const active = view === item.id
          const badge =
            item.id === 'downloads'
              ? downloadsCount
              : item.id === 'library'
                ? installedCount
                : 0
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[12.5px] font-semibold transition-all duration-300',
                active
                  ? 'bg-gradient-to-r from-violet-600/35 via-violet-500/20 to-transparent text-white shadow-[inset_0_0_0_1px_rgba(168,85,247,0.22)]'
                  : 'text-fog/80 hover:bg-white/[0.045] hover:text-mist',
              )}
            >
              {active && (
                <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-gradient-to-b from-cyan-300 to-violet-400 shadow-[0_0_10px_rgba(168,85,247,0.9)]" />
              )}
              <Icon
                className={cx(
                  'h-[17px] w-[17px] shrink-0 transition-colors',
                  active ? 'text-violet-200' : 'text-fog/65 group-hover:text-mist',
                )}
              />
              <span className="flex-1">{item.label}</span>
              {badge > 0 && (
                <span className="grid h-5 min-w-5 place-items-center rounded-full bg-violet-500/25 px-1.5 font-mono text-[9px] font-bold text-violet-100 ring-1 ring-inset ring-violet-300/20">
                  {badge}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      <div className="mt-5 border-t border-white/[0.055] px-4 pt-4">
        <p className="px-1 text-[8px] font-bold uppercase tracking-[0.18em] text-fog/35">More</p>
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {[
            { id: 'shop' as HubView, label: 'Item Shop', icon: Store, badge: 0 },
            { id: 'friends' as HubView, label: 'Friends', icon: Users, badge: friendRequests },
            { id: 'autofix' as HubView, label: 'Auto-Fix', icon: Wrench, badge: 0 },
          ].map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                title={item.label}
                aria-label={item.label}
                className={cx(
                  'relative grid h-9 place-items-center rounded-xl border transition-colors duration-200',
                  view === item.id
                    ? 'border-violet-400/35 bg-violet-500/15 text-violet-100'
                    : 'border-white/[0.06] bg-white/[0.025] text-fog/75 hover:border-violet-400/30 hover:bg-white/[0.06] hover:text-mist',
                )}
              >
                <Icon className="h-4 w-4" />
                {item.badge > 0 && (
                  <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[8px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      <div className="relative mt-auto min-h-[180px] flex-1 overflow-hidden">
        <img
          src={sidebarArt}
          alt=""
          draggable={false}
          className="absolute inset-0 h-full w-full bg-[#0a0c18] object-cover object-center opacity-95 brightness-110 saturate-125"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#080a14] via-[#0a0c18]/35 to-transparent" />
        <div className="absolute inset-x-0 bottom-[74px] px-5">
          <p className="text-[8px] font-bold uppercase tracking-[0.22em] text-cyan-200/65">Season vault</p>
          <p className="mt-1 font-display text-[16px] font-semibold leading-tight text-white/90">
            Every launcher.
            <br />
            One vault.
          </p>
        </div>
      </div>

      <div className="relative border-t border-white/[0.06] bg-[#090b15]/95 p-3">
        {signedIn ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] p-2">
            <span className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-500 text-[11px] font-bold text-white">
              {account.avatarUrl ? (
                <img
                  src={account.avatarUrl}
                  alt=""
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                account.initials
              )}
              <span className="absolute bottom-0 right-0 h-2 w-2 rounded-full border border-[#090b15] bg-emerald-400" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] font-semibold text-mist">
                {account.username}
              </span>
              <span className="flex items-center gap-1 text-[8.5px] text-emerald-300/85">
                <span className="h-1 w-1 rounded-full bg-emerald-400" />
                Online
              </span>
            </span>
            <button
              type="button"
              onClick={onLogout}
              title="Log out"
              aria-label="Log out"
              className="grid h-7 w-7 place-items-center rounded-lg text-fog/45 transition-colors hover:bg-rose-500/10 hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="flex w-full items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.08] px-3 py-2.5 text-[12px] font-semibold text-emerald-100 transition-colors hover:border-emerald-400/50 hover:bg-emerald-400/15"
          >
            <LogIn className="h-4 w-4" />
            Sign in to VAULTED
          </button>
        )}
      </div>
    </aside>
  )
}
