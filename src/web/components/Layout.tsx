import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type MouseEvent, type SVGProps } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { CardsIcon, LibraryIcon, ProgressIcon, SettingsIcon, TestIcon, TodayIcon } from "./icons";
import { studyDay } from "../../core/day";
import { navTab } from "../lib/settingsIndex";
import { prefersReducedMotion } from "../ambient";
import { setCalm, startClimbDay, startScene } from "../scene";

interface NavItem {
  to: string;
  label: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

const NAV: NavItem[] = [
  { to: "/", label: "Today", Icon: TodayIcon },
  { to: "/review", label: "Review", Icon: CardsIcon },
  { to: "/test", label: "Test", Icon: TestIcon },
  { to: "/library", label: "Library", Icon: LibraryIcon },
  { to: "/progress", label: "Progress", Icon: ProgressIcon },
  { to: "/settings", label: "Settings", Icon: SettingsIcon },
];

/**
 * The scene behind every page, full bleed (scene.ts): the inside of the well, the real sky above. Decorative. The other
 * layers are the fallback without WebGL.
 */
function Ambient() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [gl, setGl] = useState(false);
  const [restarts, setRestarts] = useState(0);
  const onToday = useLocation().pathname === "/";
  useEffect(() => setCalm(!onToday), [onToday]);
  useEffect(() => {
    startClimbDay(studyDay(new Date()));
    const stop = canvas.current ? startScene(canvas.current, (back) => (back ? setRestarts((n) => n + 1) : setGl(false))) : null;
    setGl(stop !== null);
    return stop ?? undefined;
  }, [restarts]);
  return (
    <div className="ambient" data-gl={gl ? "" : undefined} aria-hidden="true">
      <canvas ref={canvas} className="ambient-scene" />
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

/** The amber marker of one bar: slides to the current tab, fades where no tab is current (a lesson page). */
function NavMarker({ pathname, className }: { pathname: string; className: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const x = useRef<number | null>(null);

  const place = useRef(() => {
    const marker = ref.current;
    const nav = marker?.parentElement;
    if (!marker || !nav) return;
    const link = nav.querySelector('a[aria-current="page"]');
    // The other bar is display:none at this width.
    if (!link || nav.offsetWidth === 0) {
      x.current = null;
      marker.dataset.off = "";
      return;
    }
    const l = link.getBoundingClientRect();
    const next = Math.round((l.left + l.width / 2 - nav.getBoundingClientRect().left) * 2) / 2;
    const from = x.current;
    if (from === next) return;
    x.current = next;
    if (from === null) {
      // Coming from nowhere: appear in place instead of sliding in from the last tab.
      marker.style.transition = "none";
      marker.style.translate = `${next}px 0`;
      void marker.offsetWidth;
      marker.style.transition = "";
      delete marker.dataset.off;
      return;
    }
    marker.style.translate = `${next}px 0`;
    const drop = marker.firstElementChild;
    if (Math.abs(next - from) < 24 || prefersReducedMotion() || typeof drop?.animate !== "function") return;
    for (const a of drop.getAnimations()) a.cancel();
    drop.animate([{ transform: "none" }, { transform: "scale(1.7, 0.75)", offset: 0.35 }, { transform: "none" }], { duration: 380, easing: "ease-out" });
  });

  useLayoutEffect(() => place.current(), [pathname]);
  // Late fonts, a resize, or the bar showing up at another width.
  useEffect(() => {
    const nav = ref.current?.parentElement;
    if (!nav) return;
    const ro = new ResizeObserver(() => place.current());
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  return (
    <span ref={ref} data-off="" aria-hidden="true" className={`nav-marker ${className}`}>
      <span />
    </span>
  );
}

/** The tapped tab's icon gives a tiny hop. */
function hopIcon(e: MouseEvent<HTMLAnchorElement>) {
  const icon = e.currentTarget.querySelector("svg");
  if (!icon || typeof icon.animate !== "function" || prefersReducedMotion()) return;
  icon.animate(
    [
      { transform: "none", easing: "cubic-bezier(.2,.7,.4,1)" },
      { transform: "translateY(-5px) rotate(-6deg)", offset: 0.4, easing: "cubic-bezier(.6,0,.9,.5)" },
      { transform: "scale(1.1, 0.86)", offset: 0.75 },
      { transform: "none" },
    ],
    { duration: 340 },
  );
}

/** Mobile: bottom tab bar (above the home indicator). ≥ md: a top bar over the sky, nav and content share one width. */
export function Layout() {
  const { pathname, state } = useLocation();
  const tab = navTab(pathname, state);
  // Today spreads over two columns on wide screens; reading pages keep a comfortable measure.
  const wide = pathname === "/";

  // A page change comes up a little. No fill: a transform left here would capture the pages' sticky and fixed parts.
  const content = useRef<HTMLDivElement>(null);
  const shown = useRef(pathname);
  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const el = content.current;
    if (!el || typeof el.animate !== "function" || prefersReducedMotion()) return;
    for (const a of el.getAnimations()) a.cancel();
    el.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.3,1)" });
  }, [pathname]);

  return (
    <div className="relative isolate min-h-dvh">
      <Ambient />
      <header className="topbar sticky top-0 z-40 hidden md:block">
        <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between px-10">
          <NavLink to="/" className="flex items-center gap-2.5 rounded-xl">
            <img src="/icons/icon.svg" alt="" width={30} height={30} className="rounded-[9px]" />
            <span className="font-display text-[19px] font-extrabold tracking-tight">Clueless</span>
          </NavLink>
          <nav aria-label="Main navigation" className="relative">
            <ul className="flex items-center gap-1">
              {NAV.map(({ to, label, Icon }) => (
                <li key={to}>
                  <Link
                    to={to}
                    aria-current={tab === to ? "page" : undefined}
                    onClick={hopIcon}
                    className={`topnav-link relative flex h-10 items-center gap-2 rounded-full px-3.5 text-[14.5px] transition-colors ${
                      tab === to ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink"
                    }`}
                  >
                    <Icon width={18} height={18} />
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
            <NavMarker pathname={pathname} className="nav-marker-dot" />
          </nav>
        </div>
      </header>

      {/* clip: a card flying in from the side must not widen the page (phones would zoom out). */}
      <main className="overflow-x-clip pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1.5rem)] pt-[calc(env(safe-area-inset-top)+1rem)] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:px-10 md:pb-16 md:pt-6">
        <div ref={content} className={`mx-auto w-full ${wide ? "max-w-6xl" : "max-w-2xl"}`}>
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Main navigation"
        className="fixed inset-x-0 bottom-0 z-40 bg-[color-mix(in_srgb,var(--surface)_96%,transparent)] pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--line),0_-12px_24px_-20px_var(--stone-shadow)] md:hidden"
      >
        <ul className="mx-auto flex h-[var(--tabbar-h)] max-w-lg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
          {NAV.map(({ to, label, Icon }) => (
            <li key={to} className="flex-1">
              <Link
                to={to}
                aria-current={tab === to ? "page" : undefined}
                onClick={hopIcon}
                className={`relative flex h-full flex-col items-center justify-center gap-0.5 text-[11.5px] ${
                  tab === to ? "font-semibold text-ink" : "font-medium text-muted"
                }`}
              >
                <Icon width={22} height={22} />
                <span className="whitespace-nowrap">{label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <NavMarker pathname={pathname} className="nav-marker-tab" />
      </nav>
    </div>
  );
}
