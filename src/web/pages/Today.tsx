import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref, type RefObject } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { studyDay } from "../../core/day";
import { BUSY_REVIEW_CAP, type HeatmapDay, type PauseReason, type StreakRevival, type DomainSetting, type TodayPlan } from "../../core/types";
import { prefersReducedMotion, weatherStore } from "../ambient";
import { api } from "../api";
import { CheckIcon, ChevronIcon, Frog, OrbWeather } from "../components/icons";
import { EmptyWater } from "../components/CourseBits";
import { NoCourses } from "../components/NoCourses";
import { EscapeShow, StreakShow } from "../components/StreakShow";
import { notifyError } from "../errors";
import { escapeSummary, wayOut, type WayOut } from "../lib/escape";
import { playTrick } from "../lib/frogTap";
import { weatherLine } from "../lib/skyLine";
import { nextTrick, TRICK_SAYS, type Trick } from "../lib/tricks";
import { setClimb, splash } from "../scene";
import { useApiQuery } from "../useApi";

/** Rough pace for the review estimate (~20 s per card). */
const SECONDS_PER_CARD = 20;

const PAUSE_REASON: Record<PauseReason, string> = {
  backlog: "too many cards due, review some first",
  pending: "many new cards still waiting",
  busy: "busy mode",
};

const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function formatStudyDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  const s = dayFormat.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function reviewMinutes(cards: number): number {
  return Math.max(1, Math.round((cards * SECONDS_PER_CARD) / 60));
}

const CJK = /[぀-ヿ㐀-鿿]/;

export function Today() {
  const { data, error, loading, reload } = useApiQuery<TodayPlan>("/api/today");
  const touched = useTouched();

  return (
    <section>
      {data ? (
        data.lessons.length === 0 ? (
          <NoLessons plan={data} reload={reload} touched={touched} />
        ) : (
          <TodayBody plan={data} reload={reload} touched={touched} />
        )
      ) : loading ? (
        <Skeleton />
      ) : error ? (
        <>
          <h1 className="mb-4 text-[28px] font-bold leading-tight tracking-tight">Today</h1>
          <div className="slab px-4 py-6 text-center">
            <p className="text-sm text-muted">Couldn't load today's plan.</p>
            <button type="button" onClick={() => void reload()} className="btn-primary mt-3">
              Try again
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}

/** Turns true at the learner's first scroll, press or key on this page: from then on the page stops moving by itself. */
function useTouched(): RefObject<boolean> {
  const touched = useRef(false);
  useEffect(() => {
    const set = () => {
      touched.current = true;
    };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const e of events) window.addEventListener(e, set, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, set);
    };
  }, []);
  return touched;
}

/** No lesson row at all: either there is no course yet (the invitation), or every course is switched off. */
function NoLessons(props: { plan: TodayPlan; reload: () => Promise<void>; touched: RefObject<boolean> }) {
  const { reviews, test, revival } = props.plan;
  const { data, loading } = useApiQuery<{ domains: DomainSetting[] }>("/api/settings/domains");
  if (!data && loading) return <Skeleton />;
  if (data?.domains.length === 0) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-4 text-[28px] font-bold leading-tight tracking-tight">Today</h1>
        <NoCourses text="Join a course someone has shared. Its lessons, reviews and tests show up here." />
      </div>
    );
  }
  // Nothing to climb at all: say why and how to change it, instead of a stair of empty steps.
  if (data && reviews.due === 0 && test.remaining === 0 && !revival) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-4 text-[28px] font-bold leading-tight tracking-tight">Today</h1>
        <div className="slab grain px-4 py-6 text-center">
          <EmptyWater />
          <h2 className="relative mt-3 text-lg font-bold">Every course is switched off</h2>
          <p className="relative mt-1.5 text-sm text-muted">Switch one on and its lessons come back here.</p>
          <Link to="/settings/study" className="btn-primary relative mt-4">
            Choose what to study
          </Link>
        </div>
      </div>
    );
  }
  return <TodayBody {...props} />;
}

// ---------------------------------------------------------------------------
// Steps: stones on the well wall, bottom → top in the real order (reviews, test, one per domain lesson).
// ---------------------------------------------------------------------------

type StepState = "done" | "current" | "open" | "blocked";

interface Step {
  key: string;
  label: string;
  title: string;
  sub?: string;
  to?: string;
  state: StepState;
}

function buildSteps(plan: TodayPlan): Step[] {
  const reviewCount = Math.min(plan.reviews.due, plan.reviews.remainingCap);
  const deferred = plan.reviews.due - reviewCount;
  const steps: Omit<Step, "state">[] = [];
  const states: ("done" | "todo" | "blocked")[] = [];

  steps.push({
    key: "reviews",
    label: "Review",
    to: reviewCount > 0 ? "/review" : undefined,
    title: reviewCount > 0 ? `${reviewCount} ${reviewCount === 1 ? "card" : "cards"}` : deferred > 0 ? "Today's limit reached" : "No cards left to review",
    sub:
      reviewCount > 0
        ? `About ${reviewMinutes(reviewCount)} min${deferred > 0 ? `, ${deferred} left for tomorrow` : ""}`
        : deferred > 0
          ? `${deferred} left for tomorrow`
          : undefined,
  });
  states.push(reviewCount === 0 ? "done" : "todo");

  steps.push({
    key: "test",
    label: "Daily test",
    to: plan.test.remaining > 0 ? "/test" : undefined,
    title: plan.test.remaining > 0 ? `${plan.test.remaining} ${plan.test.remaining === 1 ? "question" : "questions"}` : plan.busy ? "No test today" : "Test done for today",
  });
  // A busy day skips the test: nothing was done, the frog just climbs past it.
  states.push(plan.test.remaining > 0 ? "todo" : plan.busy ? "blocked" : "done");

  // The track is only worth naming when it splits into several domains (e.g. Tech: Backend, System Design).
  const domainsPerTrack = new Map<string, number>();
  for (const l of plan.lessons) domainsPerTrack.set(l.trackId, (domainsPerTrack.get(l.trackId) ?? 0) + 1);

  const oneDone = plan.lessons.some((l) => l.doneForToday);
  for (const l of plan.lessons) {
    const label = `${oneDone && !l.doneForToday && l.topic ? "Extra lesson" : "New lesson"}: ${l.domainName}${(domainsPerTrack.get(l.trackId) ?? 0) > 1 ? ` · ${l.trackName}` : ""}`;
    const key = `lesson:${l.domainId}`;
    if (l.doneForToday) {
      steps.push({ key, label, title: "Lesson done for today" });
      states.push("done");
    } else if (l.topic) {
      steps.push({
        key,
        label,
        to: `/topic/${encodeURIComponent(l.topic.id)}`,
        title: l.topic.title,
      });
      states.push("todo");
    } else {
      steps.push({
        key,
        label,
        title: plan.pausedNewLessons
          ? `New lessons paused${plan.pauseReason ? `: ${PAUSE_REASON[plan.pauseReason]}` : ""}`
          : "No lessons left",
        sub: plan.pausedNewLessons ? undefined : "Find another course, or write more with your AI",
      });
      // Nothing to do today in this domain: the frog climbs past it.
      states.push("blocked");
    }
  }

  // One lesson is enough to get out: with the rest done, the others are open but nothing waits for them.
  const current = wayOut(plan).out ? -1 : states.findIndex((s) => s === "todo");
  return steps.map((s, i) => ({
    ...s,
    state: states[i] === "todo" ? (i === current ? "current" : "open") : (states[i] as "done" | "blocked"),
  }));
}

const getWeek = () => api<{ days: HeatmapDay[] }>("/api/progress/heatmap?weeks=1");

/**
 * Every stone passed: was anything actually done today, or was there simply nothing to do? A lesson finished today
 * answers it; otherwise today's review/test counts do (undefined while loading; a failed request counts as done).
 */
function useWorkedToday(plan: TodayPlan, allClear: boolean): boolean | undefined {
  const lessonDone = plan.lessons.some((l) => l.doneForToday);
  const [worked, setWorked] = useState<boolean>();
  const needsCheck = allClear && !lessonDone;
  useEffect(() => {
    if (!needsCheck) return;
    let stale = false;
    getWeek().then(
      (r) => {
        const d = r.days.find((x) => x.day === plan.studyDay);
        if (!stale) setWorked(!!d && d.reviews + d.tests > 0);
      },
      () => {
        if (!stale) setWorked(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [needsCheck, plan.studyDay]);
  return needsCheck ? worked : allClear;
}

const REVIVED_KEY = "clueless:revived-seen";

/** The streak show: opens by itself once per revived day, and from the streak chip at any time. */
function useStreakShow(revivedDay: string | null) {
  const [show, setShow] = useState<"revived" | "streak" | null>(() => {
    try {
      return revivedDay && localStorage.getItem(REVIVED_KEY) !== revivedDay ? "revived" : null;
    } catch {
      return null;
    }
  });
  const close = useCallback(() => {
    setShow(null);
    try {
      if (revivedDay) localStorage.setItem(REVIVED_KEY, revivedDay);
    } catch {
      // storage unavailable: it will play again next time
    }
  }, [revivedDay]);
  return { show, open: () => setShow("streak"), close };
}

const ESCAPED_KEY = "clueless:escaped";
/** The frog gets a moment beside the streak before the show takes over. */
const ESCAPE_DELAY_MS = 1600;

function escapeSeen(day: string): boolean {
  try {
    return localStorage.getItem(ESCAPED_KEY) === day;
  } catch {
    // storage unavailable: better never than on every visit
    return true;
  }
}

/** The escape show: by itself once per study day after the frog got out, and again on request. */
function useEscapeShow(day: string, out: boolean, otherShow: boolean) {
  const [summary, setSummary] = useState<string | null>(null);
  const latest = useRef(escapeSummary([], day));

  useEffect(() => {
    if (!out) return;
    let stale = false;
    getWeek().then(
      (r) => {
        if (!stale) latest.current = escapeSummary(r.days, day);
      },
      () => {}, // the plain line stays
    );
    return () => {
      stale = true;
    };
  }, [out, day]);

  useEffect(() => {
    if (!out || otherShow || escapeSeen(day)) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(ESCAPED_KEY, day);
      } catch {
        // storage unavailable
      }
      setSummary(latest.current);
    }, ESCAPE_DELAY_MS);
    return () => clearTimeout(t);
  }, [out, otherShow, day]);

  const close = useCallback(() => setSummary(null), []);
  return { summary, open: () => setSummary(latest.current), close };
}

function RevivalCard({ revival, today }: { revival: StreakRevival; today: string }) {
  const { cardsLeft, missedDay, lastDay, streak } = revival;
  return (
    <div className="slab mt-4 px-4 py-3 text-left text-sm">
      <p className="font-semibold">Your {streak}-day streak fell asleep</p>
      <p className="mt-0.5 text-muted">
        You missed {formatStudyDay(missedDay)}.{" "}
        {cardsLeft > 0
          ? `Review the ${cardsLeft === 1 ? "card" : `${cardsLeft} cards`} left from that day`
          : "Do any review, test or lesson"}{" "}
        {lastDay === today ? "today" : `by the end of ${formatStudyDay(lastDay)}`} to wake it up.
      </p>
      {cardsLeft > 0 && (
        <Link to="/review" className="btn-primary mt-3 px-4">
          Wake it up
        </Link>
      )}
    </div>
  );
}

function TodayBody({ plan, reload, touched }: { plan: TodayPlan; reload: () => Promise<void>; touched: RefObject<boolean> }) {
  const steps = buildSteps(plan);
  const domainName = (id: string) => plan.lessons.find((l) => l.domainId === id)?.domainName ?? id;
  const completed = steps.filter((s) => s.state === "done" || s.state === "blocked").length;
  const allClear = completed === steps.length;
  const worked = useWorkedToday(plan, allClear);
  const streakShow = useStreakShow(plan.revivedDay);
  if (allClear && worked === undefined) return <Skeleton />;
  // Nothing to do today: no climb, no celebration; the frog rests on the first stone.
  const restDay = allClear && worked === false;
  const way = wayOut(plan);
  const pos = way.out ? (restDay ? 0 : steps.length) : steps.findIndex((s) => s.state === "current" || s.state === "open");
  // On a rest day nothing was "done": show the empty steps as such (no ticks).
  const shown = restDay
    ? steps.map((s) =>
        s.state !== "done"
          ? s
          : {
              ...s,
              state: "blocked" as const,
              title: s.key === "reviews" && plan.reviews.due === 0 ? "No cards due" : s.key === "test" ? "No test today" : s.title,
            },
      )
    : steps;

  return (
    <>
    {streakShow.show && (
      <StreakShow streak={plan.streak} revived={streakShow.show === "revived"} onClose={streakShow.close} />
    )}
    <Well
      day={plan.studyDay}
      streak={plan.streak}
      onStreak={streakShow.open}
      streakShowOpen={streakShow.show !== null}
      touched={touched}
      revival={plan.revival}
      steps={shown}
      completed={completed}
      pos={pos}
      restDay={restDay}
      way={way}
      notes={
        <>
          {plan.lowRunway.length > 0 && (
            <div role="status" className="slab mb-4 px-4 py-3 text-sm">
              {plan.lowRunway.map((r) => (
                <p key={r.domainId}>
                  <span className="font-semibold text-warn">{domainName(r.domainId)} is running low</span>:{" "}
                  {r.remainingTopics} left. Find another course, or write more with your AI.
                </p>
              ))}
            </div>
          )}
          {plan.lessons.length === 0 && (
            <p className="slab mb-4 px-4 py-3 text-sm">
              No course is switched on.{" "}
              <Link to="/settings/study" className="font-semibold underline underline-offset-[0.25em]">
                Turn one on in Settings
              </Link>
            </p>
          )}
          {plan.busy && <BusyBanner reload={reload} />}
        </>
      }
      footer={!plan.busy && <BusyButton reload={reload} />}
    />
    </>
  );
}

// ---------------------------------------------------------------------------
// The climb + the frog. The frog sits on the lowest unfinished stone (out in the sky beside the streak once lib/escape.ts
// wayOut says so) and hops up when the finished count grew since it was last seen (persisted per study day), e.g. on return from a review.
// ---------------------------------------------------------------------------

const FROG_KEY = "clueless:frog";
const FROG_W = 46;
const FROG_H = 40;
const HOP_MS = 560;
const HOP_DELAY_MS = 450;

interface FrogSeen {
  day: string;
  count: number;
  pos: number;
}

function readSeen(): FrogSeen | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(FROG_KEY) ?? "null");
    if (!v || typeof v !== "object") return null;
    const s = v as Partial<FrogSeen>;
    return typeof s.day === "string" && typeof s.count === "number" && typeof s.pos === "number"
      ? { day: s.day, count: s.count, pos: s.pos }
      : null;
  } catch {
    return null;
  }
}

function writeSeen(v: FrogSeen | null): void {
  try {
    if (v) localStorage.setItem(FROG_KEY, JSON.stringify(v));
    else localStorage.removeItem(FROG_KEY);
  } catch {
    // storage unavailable: the frog just won't hop
  }
}

interface Point {
  x: number;
  y: number;
}

const at = (p: Point, sx = 1, sy = 1, rot = 0) =>
  `translate(${p.x}px, ${p.y}px) scale(${sx}, ${sy})${rot ? ` rotate(${rot}deg)` : ""}`;

function hopFrames(path: Point[]): Keyframe[] {
  const hops = path.length - 1;
  const frames: Keyframe[] = [{ transform: at(path[0]!), offset: 0 }];
  for (let j = 0; j < hops; j++) {
    const a = path[j]!;
    const b = path[j + 1]!;
    const o = (t: number) => (j + t) / hops;
    const peak = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 46 };
    const dir = b.x >= a.x ? 1 : -1;
    frames.push(
      { transform: at({ x: a.x, y: a.y + 3 }, 1.14, 0.8), offset: o(0.2), easing: "cubic-bezier(.3,.6,.4,1)" },
      { transform: at(peak, 0.9, 1.14, dir * 7), offset: o(0.55), easing: "cubic-bezier(.5,0,.8,.6)" },
      { transform: at({ x: b.x, y: b.y + 3 }, 1.14, 0.84), offset: o(0.86) },
      { transform: at(b), offset: o(1) },
    );
  }
  return frames;
}

function Well(props: {
  day: string;
  streak: number;
  onStreak: () => void;
  streakShowOpen: boolean;
  touched: RefObject<boolean>;
  /** A missed day that can still be made up: the frog sleeps until then. */
  revival: StreakRevival | null;
  steps: Step[];
  completed: number;
  pos: number;
  /** Every stone passed without anything to do: no hop, no bright sky. */
  restDay: boolean;
  way: WayOut;
  notes: ReactNode;
  footer: ReactNode;
}) {
  const { day, streak, onStreak, streakShowOpen, touched, revival, steps, completed, pos, restDay, way, notes, footer } = props;
  const n = steps.length;
  const out = pos >= n;
  const allDone = completed >= n;
  const wellRef = useRef<HTMLDivElement>(null);
  /** The top: the streak chip in the sky, where the frog ends the day. */
  const topRef = useRef<HTMLButtonElement>(null);
  const stoneRefs = useRef<(HTMLElement | null)[]>([]);
  const frogRef = useRef<SVGSVGElement>(null);
  const seenRef = useRef<FrogSeen | null | undefined>(undefined);
  if (seenRef.current === undefined) seenRef.current = readSeen();
  const [rest, setRest] = useState<Point | null>(null);
  const [arrived, setArrived] = useState(false);
  const rising = useRising();

  /** Where the frog sits for position `p`: the free end of stone p, or beside the streak at the top. */
  const point = useCallback(
    (p: number): Point | null => {
      const well = wellRef.current;
      if (!well) return null;
      const w = well.getBoundingClientRect();
      if (p >= n) {
        const m = topRef.current?.getBoundingClientRect();
        if (!m) return null;
        return { x: m.right - w.left + 6, y: m.bottom - w.top - FROG_H + 2 };
      }
      const r = stoneRefs.current[Math.max(0, p)]?.getBoundingClientRect();
      if (!r) return null;
      const leftStone = p % 2 === 0; // odd children sit on the left wall
      return {
        x: (leftStone ? r.right - FROG_W + 14 : r.left - 14) - w.left,
        y: r.top - w.top - FROG_H + 8,
      };
    },
    [n],
  );

  // Resting place, kept in step with layout (fonts, rotation, resize).
  useLayoutEffect(() => {
    const update = () => setRest(point(pos));
    update();
    const ro = new ResizeObserver(update);
    if (wellRef.current) ro.observe(wellRef.current);
    return () => ro.disconnect();
  }, [pos, point]);

  // The hop. Cancelled (and the last-seen state restored) if the page goes away before it lands.
  useLayoutEffect(() => {
    const frog = frogRef.current;
    const prev = seenRef.current ?? null;
    const next: FrogSeen = { day, count: completed, pos };
    let anim: Animation | null = null;
    if (frog && !restDay && prev && prev.day === day && completed > prev.count) {
      const from = Math.min(Math.max(prev.pos, 0), n);
      const path: Point[] = [];
      if (from === pos) {
        const p = point(pos);
        if (p) path.push(p, p);
      } else {
        const stepDir = pos > from ? 1 : -1;
        for (let i = from; i !== pos + stepDir; i += stepDir) {
          const p = point(i);
          if (p) path.push(p);
        }
      }
      if (path.length >= 2) {
        const reduced = prefersReducedMotion();
        const a = path[0]!;
        const b = path[path.length - 1]!;
        anim = reduced
          ? frog.animate(
              [
                { transform: at(a), opacity: 1 },
                { transform: at(a), opacity: 0, offset: 0.45 },
                { transform: at(b), opacity: 0, offset: 0.55 },
                { transform: at(b), opacity: 1 },
              ],
              { duration: 700, delay: HOP_DELAY_MS, fill: "backwards" },
            )
          : frog.animate(hopFrames(path), {
              duration: HOP_MS * (path.length - 1),
              delay: HOP_DELAY_MS,
              fill: "backwards",
            });
      }
    }
    seenRef.current = next;
    writeSeen(next);
    if (anim) {
      // Already up there: a hop for an extra lesson must not drop the scene back into the well.
      setArrived((prev?.pos ?? 0) >= n && out);
      anim.finished.then(
        () => setArrived(true),
        () => {},
      );
    } else {
      setArrived(true);
    }
    return () => {
      if (anim && anim.playState !== "finished") {
        anim.cancel();
        seenRef.current = prev;
        writeSeen(prev);
      }
    };
  }, [day, completed, pos, n, out, point, restDay]);

  const bright = out && arrived;
  const escape = useEscapeShow(day, bright, streakShowOpen);
  const share = restDay ? 0 : completed / n;
  const climb = restDay ? 0 : way.climb;
  useEffect(() => setClimb(day, climb, bright), [day, climb, bright]);
  useGlide(stoneRefs, revival ? -1 : steps.findIndex((s) => s.state === "current"), touched);
  const tap = useFrogTap(frogRef, revival !== null);

  useEffect(() => {
    const root = document.documentElement;
    if (bright) root.dataset.sky = "bright";
    else delete root.dataset.sky;
    return () => {
      delete root.dataset.sky;
    };
  }, [bright]);

  return (
    <>
    {escape.summary !== null && <EscapeShow summary={escape.summary} onClose={escape.close} />}
    <div ref={wellRef} className="well" data-rising={rising ? "" : undefined} data-sky={bright ? "bright" : undefined}>
      <div className="well-head">
      <SkyHeader day={day} streak={streak} onStreak={onStreak} streakRef={topRef} moon={share} />

      {revival && <RevivalCard revival={revival} today={day} />}

      <p className="sr-only" role="status">
        {restDay ? "" : allDone ? "All of today's steps are done" : `${completed} of ${n} steps done${out ? ", out of the well" : ""}`}
      </p>
      {restDay && (
        <p className="mt-4 text-center text-sm font-medium text-muted lg:text-left">
          Nothing to do today. Rest, or{" "}
          <Link to="/explore" state={{ tab: "/" }} className="underline underline-offset-[0.25em]">
            find another course
          </Link>
          .
        </p>
      )}
      {!out && !restDay && !revival && (
        <p className="mt-4 text-center text-sm font-medium text-muted lg:text-left">To get out: {way.left}</p>
      )}
      {out && (
        <div
          className={`mt-4 flex flex-wrap items-center justify-center gap-x-1 text-sm transition-opacity duration-700 lg:justify-start ${
            bright ? "opacity-100" : "invisible opacity-0"
          }`}
        >
          <p className="font-semibold text-ink">
            {allDone ? "Out of the well. See you tomorrow." : `Out of the well. ${way.extra} more ${way.extra === 1 ? "lesson" : "lessons"} if you like.`}
          </p>
          <button type="button" onClick={escape.open} className="again">
            Watch again
          </button>
        </div>
      )}
      </div>

      <ol className="stones well-stones mt-6 lg:mt-0">
        {steps.map((s, i) => (
          <StoneRow
            key={s.key}
            step={s}
            n={i + 1}
            order={Math.min(i, 6)}
            ref={(el) => {
              stoneRefs.current[i] = el;
            }}
          />
        ))}
      </ol>

      <Frog
        ref={frogRef}
        className="frog"
        data-asleep={revival ? "" : undefined}
        onClick={tap.play}
        style={rest ? ({ transform: at(rest), "--i": Math.min(Math.max(pos, 0), 6) } as CSSProperties) : { visibility: "hidden" }}
      />
      {tap.said && rest && (
        <span
          key={tap.said.id}
          aria-hidden="true"
          className="frog-says"
          // towards the middle of the climb; beside the streak there is only room on the right
          data-side={!out && pos % 2 === 0 ? "left" : "right"}
          style={{ left: rest.x, top: rest.y }}
          onAnimationEnd={tap.hush}
        >
          {tap.said.text}
        </span>
      )}

      <div className="well-notes mt-10 lg:mt-8">
        {notes}
        {footer}
      </div>
    </div>
    </>
  );
}

/** True while the stones rise into place, once per visit: a stone that changes later must not rise again. */
function useRising(): boolean {
  const [rising, setRising] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setRising(false), 1000);
    return () => clearTimeout(t);
  }, []);
  return rising;
}

/**
 * On a phone the climb starts below the fold: glide down to the current stone, once per visit, unless the learner already
 * moved (-1 = nowhere, e.g. the streak card on top must be seen first). The visible area is the stone's scroll-margin (today.css: tab bar, room for the frog); a native smooth scroll
 * gives way to a finger or a wheel by itself.
 */
function useGlide(stones: RefObject<(HTMLElement | null)[]>, current: number, touched: RefObject<boolean>): void {
  const target = useRef(current);
  useEffect(() => {
    const from = window.scrollY;
    const t = setTimeout(() => {
      const li = stones.current[target.current];
      if (!li || touched.current || Math.abs(window.scrollY - from) > 2) return;
      const hiddenBelow = parseFloat(getComputedStyle(li).scrollMarginBottom) || 0;
      if (li.getBoundingClientRect().bottom <= window.innerHeight - hiddenBelow) return;
      li.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "instant" : "smooth" });
    }, prefersReducedMotion() ? 0 : 500);
    return () => clearTimeout(t);
  }, [stones, touched]);
}

/** A tap on the frog: a trick and a word, never the same twice in a row. Asleep, it only mumbles. */
function useFrogTap(frog: RefObject<SVGSVGElement | null>, asleep: boolean) {
  const last = useRef<Trick | null>(null);
  const [said, setSaid] = useState<{ id: number; text: string } | null>(null);
  const say = (text: string) => setSaid((s) => ({ id: (s?.id ?? 0) + 1, text }));
  const play = () => {
    if (asleep) return say("5 more minutes");
    const trick = (last.current = nextTrick(last.current));
    say(TRICK_SAYS[trick]);
    const svg = frog.current;
    if (!svg || prefersReducedMotion()) return;
    playTrick(svg, trick, () => {
      const r = svg.getBoundingClientRect();
      splash(r.left + r.width / 2, 0.6);
    });
  };
  return { play, said, hush: () => setSaid(null) };
}

function StoneRow({ step, n, order, ref }: { step: Step; n: number; order: number; ref: (el: HTMLElement | null) => void }) {
  const { label, title, sub, to, state } = step;
  const ja = CJK.test(title);
  const style = { "--i": order } as CSSProperties;
  const inner: ReactNode = (
    <>
      <span aria-hidden="true" className="stone-num">
        {state === "done" ? <CheckIcon width={30} height={30} strokeWidth={2.6} className="mx-auto" /> : n}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-muted lg:text-[14px]">{label}</span>
        <span
          lang={ja ? "ja" : undefined}
          className={`mt-0.5 block font-display text-[17px] font-bold leading-snug lg:text-[20px] [overflow-wrap:anywhere] ${
            state === "done" || state === "blocked" ? "text-muted" : ""
          }`}
        >
          {title}
        </span>
        {sub && <span className="mt-0.5 block text-sm text-muted">{sub}</span>}
      </span>
      {to && <ChevronIcon className="shrink-0 text-muted" />}
      {state === "done" && <span className="sr-only">(done)</span>}
    </>
  );
  return (
    <li ref={ref} className="stone-slot">
      {to ? (
        <Link to={to} className="stone grain" data-state={state} style={style}>
          {inner}
        </Link>
      ) : (
        <div className="stone grain" data-state={state} style={style}>
          {inner}
        </div>
      )}
    </li>
  );
}

function BusyBanner({ reload }: { reload: () => Promise<void> }) {
  const [pending, setPending] = useState(false);

  async function turnOff() {
    setPending(true);
    try {
      await api("/api/today/busy", { method: "DELETE" });
      toast.success("Busy mode off");
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="slab mb-4 px-4 py-3 text-sm">
      <p className="font-semibold">Busy mode is on</p>
      <p className="mt-0.5 text-muted">
        Up to {BUSY_REVIEW_CAP} reviews today, no test, no new lesson. Your streak still counts.
      </p>
      <button type="button" disabled={pending} onClick={() => void turnOff()} className="btn-quiet mt-2 px-4">
        {pending ? "Saving…" : "Turn off busy mode"}
      </button>
    </div>
  );
}

function BusyButton({ reload }: { reload: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function setBusy() {
    setPending(true);
    try {
      await api("/api/today/busy", { method: "POST" });
      toast.success("Busy mode on for today");
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setPending(false);
      setConfirming(false);
    }
  }

  if (!confirming) {
    return (
      <div className="flex justify-center lg:justify-start">
        <button type="button" onClick={() => setConfirming(true)} className="btn-quiet px-6 text-muted">
          Mark today busy
        </button>
      </div>
    );
  }
  return (
    <div className="slab px-4 py-4">
      <p className="text-sm">Busy mode: up to {BUSY_REVIEW_CAP} reviews today, no test and no new lesson. You can turn it off again today.</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={pending} onClick={() => void setBusy()} className="btn-primary flex-1">
          {pending ? "Saving…" : "Turn on busy mode"}
        </button>
        <button type="button" disabled={pending} onClick={() => setConfirming(false)} className="btn-quiet flex-1">
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * The moon over the well mouth: waxes with the share of today's steps done (0 = new moon, 1 = full, glowing).
 * The shadow disc slides off to the left, so the lit part grows from the right like a waxing moon.
 */
function Moon({ fraction }: { fraction: number }) {
  const id = useId();
  const f = Math.min(1, Math.max(0, fraction));
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`moon${f >= 1 ? " moon-full" : ""}`}>
      <defs>
        <mask id={`${id}-m`}>
          <rect width="100" height="100" fill="#fff" />
          <circle cx="50" cy="50" r="41" fill="#000" className="moon-shadow" style={{ transform: `translateX(${-82 * f}px)` }} />
        </mask>
      </defs>
      <circle cx="50" cy="50" r="40" fill="var(--moon-dark)" />
      <g mask={`url(#${id}-m)`}>
        <circle cx="50" cy="50" r="40" fill="var(--moon)" />
        <circle cx="38" cy="40" r="7" fill="#d9cfae" opacity="0.55" />
        <circle cx="62" cy="62" r="10" fill="#d9cfae" opacity="0.45" />
        <circle cx="64" cy="34" r="4.5" fill="#d9cfae" opacity="0.5" />
      </g>
    </svg>
  );
}

/** The sun by day: rays light up one by one as today's steps get done; all lit = full glow. */
const RAYS = 12;
function Sun({ fraction }: { fraction: number }) {
  const f = Math.min(1, Math.max(0, fraction));
  const lit = Math.round(f * RAYS);
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`moon${f >= 1 ? " moon-full" : ""}`}>
      {Array.from({ length: RAYS }, (_, i) => {
        const a = (i / RAYS) * Math.PI * 2 - Math.PI / 2;
        return (
          <line
            key={i}
            className="sun-ray"
            data-on={i < lit ? "" : undefined}
            x1={50 + Math.cos(a) * 33}
            y1={50 + Math.sin(a) * 33}
            x2={50 + Math.cos(a) * 45}
            y2={50 + Math.sin(a) * 45}
            strokeWidth="5"
            strokeLinecap="round"
          />
        );
      })}
      <circle cx="50" cy="50" r="24" fill="#f7c95c" />
      <circle cx="50" cy="50" r="24" fill="url(#sun-shine)" />
      <defs>
        <radialGradient id="sun-shine" cx="0.38" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="1" stopColor="#f2a93b" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

const useWeather = () => useSyncExternalStore(weatherStore.subscribe, weatherStore.get);

/** Follows <html data-phase> (set by ambient.ts) so the header orb matches the sky. */
function useSkyPhase(): string | undefined {
  const read = () => document.documentElement.dataset.phase;
  const [phase, setPhase] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setPhase(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-phase"] });
    return () => mo.disconnect();
  }, []);
  return phase;
}

/** The day's header, straight in the sky. `streak` undefined = still loading (space kept, no layout shift). */
function SkyHeader({
  day,
  streak,
  onStreak,
  streakRef,
  moon = 0,
}: {
  day: string;
  streak?: number;
  onStreak?: () => void;
  streakRef?: Ref<HTMLButtonElement>;
  /** Share of today's steps done, for the moon. */
  moon?: number;
}) {
  const phase = useSkyPhase();
  const weather = weatherLine(useWeather());
  return (
    <header className="sky-header">
      <div className="orb">
        {phase === "night" ? <Moon fraction={moon} /> : <Sun fraction={moon} />}
        <OrbWeather />
      </div>
      <div className="sky-line">
        <h1 className="font-semibold">Today</h1>
        <p>{weather}</p>
      </div>
      <p className="mt-1.5 font-display text-[30px] font-extrabold leading-[1.1] tracking-[-0.02em] md:text-[38px] lg:mt-2 lg:text-[64px] lg:leading-[0.98] lg:tracking-[-0.035em]">
        {formatStudyDay(day)}
      </p>
      {streak === undefined ? (
        <p className="streak invisible mt-3 lg:mt-5" aria-hidden="true">
          <b>0</b>
          <span>day streak</span>
        </p>
      ) : (
        <button
          ref={streakRef}
          type="button"
          onClick={onStreak}
          className="streak streak-btn mt-3 lg:mt-5"
          title="Days studied in a row. Tap to see it light up"
        >
          <b aria-hidden="true">{streak}</b>
          <span aria-hidden="true">day streak</span>
          <span className="sr-only">{streak}-day study streak: watch it light up</span>
        </button>
      )}
    </header>
  );
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      {/* The header renders before the plan arrives (the study day is computable locally). */}
      <SkyHeader day={studyDay(new Date())} />
      <div className="stones mt-6 lg:mx-auto lg:max-w-xl">
        {[0, 1, 2].map((i) => (
          <div key={i} className="stone-slot">
            <div className="stone animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  );
}
