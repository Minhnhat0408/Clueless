import type { ComponentType, SVGProps } from "react";
import { NavLink, Outlet } from "react-router";
import { CardsIcon, ProgressIcon, SettingsIcon, TestIcon, TodayIcon } from "./icons";

interface NavItem {
  to: string;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

const NAV: NavItem[] = [
  { to: "/", label: "Hôm nay", Icon: TodayIcon },
  { to: "/review", label: "Ôn thẻ", Icon: CardsIcon },
  { to: "/test", label: "Test", Icon: TestIcon },
  { to: "/progress", label: "Tiến độ", Icon: ProgressIcon },
  { to: "/settings", label: "Cài đặt", Icon: SettingsIcon },
];

/** Mobile: bottom tab bar (above the home indicator). ≥ md: left sidebar. */
export function Layout() {
  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line bg-surface px-3 py-6 md:flex">
        <div className="mb-6 flex items-center gap-2 px-3">
          <img src="/icons/icon.svg" alt="" width={28} height={28} className="rounded-lg" />
          <span className="text-lg font-semibold tracking-tight">Clueless</span>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Điều hướng chính">
          {NAV.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition-colors ${
                  isActive ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-ink"
                }`
              }
            >
              <Icon />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <main className="min-w-0 flex-1 pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:px-10 md:pb-10 md:pt-10">
        <div className="mx-auto w-full max-w-2xl">
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="mx-auto flex h-[var(--tabbar-h)] max-w-lg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
          {NAV.map(({ to, label, Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                end={to === "/"}
                className={({ isActive }) =>
                  `flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                    isActive ? "text-accent" : "text-muted"
                  }`
                }
              >
                <Icon width={22} height={22} />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
