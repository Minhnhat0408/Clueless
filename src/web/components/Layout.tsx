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

/** The scene behind every page, full bleed: sky above (stars at night), still water below. Decorative. */
function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <div className="ambient-stars" />
      <div className="ambient-glow" />
      <div className="ambient-water">
        <div className="ambient-caustics">
          <span />
          <span />
        </div>
        <span className="ambient-ring" />
        <span className="ambient-ring" />
        <span className="ambient-ring" />
        <span className="ambient-ring" />
      </div>
      <div className="ambient-grain" />
    </div>
  );
}

/** Mobile: bottom tab bar (above the home indicator). ≥ md: left rail. */
export function Layout() {
  return (
    <div className="relative isolate min-h-dvh md:flex">
      <Ambient />
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col px-4 py-8 md:flex">
        <div className="mb-8 flex items-center gap-2.5 px-2">
          <img src="/icons/icon.svg" alt="" width={32} height={32} className="rounded-[10px]" />
          <span className="font-display text-xl font-extrabold tracking-tight">Clueless</span>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Điều hướng chính">
          {NAV.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `group relative flex min-h-11 items-center gap-3 rounded-[12px_14px_12px_10px] px-3 text-[15px] transition-colors ${
                  isActive ? "font-semibold text-ink" : "font-medium text-muted hover:bg-surface/50 hover:text-ink"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    aria-hidden="true"
                    className={`absolute -left-1 top-1/2 h-5 w-1.5 -translate-y-1/2 rounded-full bg-accent transition-opacity ${
                      isActive ? "opacity-100" : "opacity-0"
                    }`}
                  />
                  <Icon />
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </aside>

      <main className="min-w-0 flex-1 pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:px-10 md:pb-12 md:pt-10">
        <div className="mx-auto w-full max-w-2xl">
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 bg-[color-mix(in_srgb,var(--surface)_82%,transparent)] pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--line),0_-12px_24px_-20px_var(--stone-shadow)] backdrop-blur-md md:hidden"
      >
        <ul className="mx-auto flex h-[var(--tabbar-h)] max-w-lg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
          {NAV.map(({ to, label, Icon }) => (
            <li key={to} className="flex-1">
              <NavLink
                to={to}
                end={to === "/"}
                className={({ isActive }) =>
                  `relative flex h-full flex-col items-center justify-center gap-0.5 text-[11.5px] ${
                    isActive ? "font-semibold text-ink" : "font-medium text-muted"
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      aria-hidden="true"
                      className={`absolute top-0 h-1 w-8 rounded-b-full bg-accent transition-opacity ${
                        isActive ? "opacity-100" : "opacity-0"
                      }`}
                    />
                    <Icon width={22} height={22} />
                    {label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
