import type { ComponentType, SVGProps } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { CardsIcon, LibraryIcon, ProgressIcon, SettingsIcon, TestIcon, TodayIcon } from "./icons";

interface NavItem {
  to: string;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

const NAV: NavItem[] = [
  { to: "/", label: "Hôm nay", Icon: TodayIcon },
  { to: "/review", label: "Ôn thẻ", Icon: CardsIcon },
  { to: "/test", label: "Test", Icon: TestIcon },
  { to: "/library", label: "Thư viện", Icon: LibraryIcon },
  { to: "/progress", label: "Tiến độ", Icon: ProgressIcon },
  { to: "/settings", label: "Cài đặt", Icon: SettingsIcon },
];

/** The scene behind every page, full bleed: the real sky above (weather + time of day), still water below. Decorative. */
function Ambient() {
  return (
    <div className="ambient" aria-hidden="true">
      <div className="ambient-milky" />
      <div className="ambient-stars" />
      <div className="ambient-sun" />
      <div className="ambient-clouds">
        <span />
        <span />
      </div>
      <div className="ambient-glow" />
      <div className="ambient-rain">
        <span />
        <span />
      </div>
      <div className="ambient-snow">
        <span />
        <span />
      </div>
      <div className="ambient-fog" />
      <div className="ambient-flash" />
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

/** Mobile: bottom tab bar (above the home indicator). ≥ md: a top bar over the sky, nav and content share one width. */
export function Layout() {
  const { pathname } = useLocation();
  // Today spreads over two columns on wide screens; reading pages keep a comfortable measure.
  const wide = pathname === "/";
  return (
    <div className="relative isolate min-h-dvh">
      <Ambient />
      <header className="topbar sticky top-0 z-40 hidden md:block">
        <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between px-10">
          <NavLink to="/" className="flex items-center gap-2.5 rounded-xl">
            <img src="/icons/icon.svg" alt="" width={30} height={30} className="rounded-[9px]" />
            <span className="font-display text-[19px] font-extrabold tracking-tight">Clueless</span>
          </NavLink>
          <nav aria-label="Điều hướng chính">
            <ul className="flex items-center gap-1">
              {NAV.map(({ to, label, Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    end={to === "/"}
                    className={({ isActive }) =>
                      `topnav-link relative flex h-10 items-center gap-2 rounded-full px-3.5 text-[14.5px] transition-colors ${
                        isActive ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon width={18} height={18} />
                        {label}
                        <span
                          aria-hidden="true"
                          className={`absolute -bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-accent transition-opacity ${
                            isActive ? "opacity-100" : "opacity-0"
                          }`}
                        />
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>

      <main className="pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:px-10 md:pb-16 md:pt-6">
        <div className={`mx-auto w-full ${wide ? "max-w-6xl" : "max-w-2xl"}`}>
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Điều hướng chính"
        className="fixed inset-x-0 bottom-0 z-40 bg-[color-mix(in_srgb,var(--surface)_96%,transparent)] pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--line),0_-12px_24px_-20px_var(--stone-shadow)] md:hidden"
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
                    <span className="whitespace-nowrap">{label}</span>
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
