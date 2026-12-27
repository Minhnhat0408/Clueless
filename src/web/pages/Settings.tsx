import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigationType } from "react-router";
import { toast } from "sonner";
import type { AuthoringOverview } from "../../core/authoring";
import { COURSE_INFO_LIMITS, type CourseReport } from "../../core/catalog";
import type { DomainSetting, Me, Settings as SettingsData } from "../../core/types";
import { api } from "../api";
import { skyChoiceStore } from "../ambient";
import { ChevronIcon, LibraryIcon } from "../components/icons";
import { notifyError } from "../errors";
import { plural } from "../lib/catalog";
import { coursesValue, limitsValue, skyValue, studyValue } from "../lib/settingsIndex";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";

/** Where the index was scrolled to and how tall it was then, for coming back to it. */
let scrolledTo = 0;
let tall = 0;

/** /settings: an index that says what is set now; each row opens its own page. */
export function Settings() {
  const { hash } = useLocation();
  // Old links to sections of the one long page.
  if (hash === "#courses") return <Navigate to="/settings/ai" replace />;
  if (hash === "#study") return <Navigate to="/settings/study" replace />;
  return <Index />;
}

function Index() {
  const settings = useApiQuery<SettingsData>("/api/settings");
  const domains = useApiQuery<{ domains: DomainSetting[] }>("/api/settings/domains");
  const authoring = useApiQuery<AuthoringOverview>("/api/authoring");
  const me = useApiQuery<Me>("/api/me");
  const sky = useSyncExternalStore(skyChoiceStore.subscribe, skyChoiceStore.get);
  const reminders = useRemindersValue();

  const back = useNavigationType() === "POP";
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    window.scrollTo({ top: back ? scrolledTo : 0 });
    const keep = () => {
      scrolledTo = window.scrollY;
      tall = page.current?.offsetHeight ?? 0;
    };
    window.addEventListener("scroll", keep, { passive: true });
    return () => window.removeEventListener("scroll", keep);
  }, [back]);

  /** "…" while loading, so no row changes height when its value lands. */
  const value = <T,>(q: { data: T | undefined; loading: boolean }, say: (d: T) => string) => (q.data ? say(q.data) : q.loading ? "…" : "Couldn't load");

  return (
    // coming back, the page is as tall as it was before its values have loaded, so the scroll position holds
    <section ref={page} style={back ? { minHeight: tall } : undefined}>
      <h1 className="mb-3 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Settings</h1>
      <div className="grid grid-cols-1 gap-x-5 gap-y-3 md:grid-cols-2 md:gap-y-6">
        <Group title="Studying">
          <Row to="/settings/study" icon={<PadIcon />} title="What to study" value={value(domains, (d) => studyValue(d.domains))} />
          <Row to="/settings/limits" icon={<WaterIcon />} title="Daily limits" value={value(settings, limitsValue)} />
        </Group>
        <Group title="Writing">
          <Row to="/courses" icon={<LibraryIcon width={20} height={20} />} title="Your courses" value={value(authoring, coursesValue)} />
          <Row to="/settings/ai" icon={<PlugIcon />} title="Connect your AI" value="Have your AI write lessons" />
        </Group>
        <Group title="App">
          <Row to="/settings/sky" icon={<MoonIcon />} title="Sky" value={skyValue(sky)} />
          <Row to="/settings/reminders" icon={<BellIcon />} title="Reminders" value={reminders} />
        </Group>
        <Group title="Account">
          <Account me={me.data} reload={me.reload} />
          {me.data?.isOwner && <ReportsRow />}
        </Group>
      </div>
      <p className="mt-4 px-1 text-xs text-muted">Clueless{import.meta.env.DEV ? " (dev)" : ""}</p>
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-1.5 px-1 text-[13px] font-semibold text-muted">{title}</h2>
      <div className="lib-stones flex flex-col gap-2">{children}</div>
    </section>
  );
}

function Row({ to, icon, title, value }: { to: string; icon: ReactNode; title: string; value: string }) {
  return (
    <Link to={to} className="stone lib-stone setting-stone">
      <span className="setting-pebble" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 flex-1 leading-snug">
        <span className="block text-[15.5px] font-semibold">{title}</span>
        <span className="line-clamp-2 text-[13px] text-muted">{value}</span>
      </span>
      <ChevronIcon className="shrink-0 text-muted" />
    </Link>
  );
}

function ReportsRow() {
  const { data, loading } = useApiQuery<{ reports: CourseReport[] }>("/api/reports");
  const value = !data ? (loading ? "…" : "Couldn't load") : data.reports.length === 0 ? "None open" : `${plural(data.reports.length, "report")} open`;
  return <Row to="/reports" icon={<FlagIcon />} title="Reports" value={value} />;
}

/** The name shown on shared courses, editable in place, above the signed-in email. */
function Account({ me, reload }: { me: Me | undefined; reload: () => Promise<void> }) {
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const editing = name !== null;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name?.trim() || saving) return;
    setSaving(true);
    try {
      await api("/api/me", { method: "PUT", json: { displayName: name.trim() } });
      await reload();
      setName(null);
      toast.success("Name saved");
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="slab px-4 py-3">
      {editing ? (
        <form onSubmit={(e) => void save(e)}>
          <label htmlFor="display-name" className="block text-sm font-semibold">
            Your public name
          </label>
          <input
            id="display-name"
            value={name}
            autoFocus
            maxLength={COURSE_INFO_LIMITS.displayName}
            autoComplete="nickname"
            onChange={(e) => setName(e.target.value)}
            className="field mt-1 min-h-11 px-3.5 text-base"
          />
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setName(null)} className="btn-quiet flex-1">
              Cancel
            </button>
            <button type="submit" disabled={!name.trim() || saving} className="btn-primary flex-1">
              {saving ? "Saving…" : "Save name"}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 leading-snug">
            <span className="block truncate text-[15.5px] font-semibold">{me ? (me.displayName ?? "No public name yet") : "…"}</span>
            <span className="block text-[13px] text-muted">Shown on courses you share</span>
          </p>
          <button type="button" disabled={!me} onClick={() => setName(me?.displayName ?? "")} className="btn-quiet shrink-0">
            {me && !me.displayName ? "Add" : "Edit"}
          </button>
        </div>
      )}
      <p className="mt-2 border-t border-line/70 pt-2 text-[13px] text-muted [overflow-wrap:anywhere]">Signed in as {me?.email ?? "…"}</p>
    </div>
  );
}

/** Whether this device gets reminders, in two or three words; the Reminders page explains. */
function useRemindersValue(): string {
  const [value, setValue] = useState("…");
  useEffect(() => {
    let stale = false;
    const say = (v: string) => {
      if (!stale) setValue(v);
    };
    void (async () => {
      if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return say("Not available in this browser");
      try {
        const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
        say(sub && Notification.permission === "granted" ? "On for this device" : "Off for this device");
      } catch {
        say("Off for this device");
      }
    })();
    return () => {
      stale = true;
    };
  }, []);
  return value;
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
const PadIcon = () => (
  <Glyph>
    <path d="M12 12 16 6.500C14.800 5.900 13.500 5.600 12 5.600 6.500 5.600 2.500 8.600 2.500 12S6.500 18.400 12 18.400 21.500 15.400 21.500 12C21.500 10.600 20.700 9.300 19.500 8.200Z" />
  </Glyph>
);
const WaterIcon = () => (
  <Glyph>
    <path d="M3 9c3-2.400 6 2.400 9 0s6 2.400 9 0M3 15c3-2.400 6 2.400 9 0s6 2.400 9 0" />
  </Glyph>
);
const PlugIcon = () => (
  <Glyph>
    <path d="M9 3v5M15 3v5M6.500 8h11v3a5.500 5.500 0 0 1-11 0ZM12 16.500V21" />
  </Glyph>
);
const MoonIcon = () => (
  <Glyph>
    <path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500Z" />
  </Glyph>
);
const BellIcon = () => (
  <Glyph>
    <path d="M6 17v-6a6 6 0 0 1 12 0v6l1.500 1.500h-15ZM10 21h4" />
  </Glyph>
);
const FlagIcon = () => (
  <Glyph>
    <path d="M5 21V4M5 4h13l-2.500 4.500L18 13H5" />
  </Glyph>
);
