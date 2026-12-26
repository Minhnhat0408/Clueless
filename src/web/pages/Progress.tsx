import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { studyDay } from "../../core/day";
import type { HeatmapDay, ProgressSummary, TopicMastery } from "../../core/types";
import { api } from "../api";
import { notifyError } from "../errors";
import {
  buildHeatGrid,
  describeCell,
  HEAT_LEGEND,
  HEATMAP_WEEKS,
  MASTERY_LEGEND,
  masteryLevel,
  percent,
  type HeatCell,
  type HeatGrid,
  type MasteryLevel,
} from "../lib/progress";

interface ProgressData {
  summary: ProgressSummary;
  heatmap: HeatmapDay[];
  mastery: TopicMastery[];
}

/** All three requests together, one error toast. */
function useProgressData() {
  const [data, setData] = useState<ProgressData>();
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const id = ++seq.current;
    setFailed(false);
    try {
      const [summary, heat, mastery] = await Promise.all([
        api<ProgressSummary>("/api/progress"),
        api<{ days: HeatmapDay[] }>(`/api/progress/heatmap?weeks=${HEATMAP_WEEKS}`),
        api<{ topics: TopicMastery[] }>("/api/progress/mastery"),
      ]);
      if (id === seq.current) setData({ summary, heatmap: heat.days, mastery: mastery.topics });
    } catch (e) {
      if (id !== seq.current) return;
      setFailed(true);
      notifyError(e);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, failed, reload: load };
}

export function Progress() {
  const { data, failed, reload } = useProgressData();
  return (
    <section>
      <h1 className="mb-6 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Progress</h1>
      {data ? (
        <ProgressBody data={data} />
      ) : failed ? (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">Couldn't load your progress.</p>
          <button type="button" onClick={() => void reload()} className="btn-primary mt-3">
            Try again
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
          <div className="h-20 animate-pulse rounded-2xl bg-surface-2/60" />
          <div className="h-56 animate-pulse rounded-[24px_30px_26px_22px] bg-[var(--pond)] opacity-60" />
        </div>
      )}
    </section>
  );
}

function ProgressBody({ data }: { data: ProgressData }) {
  const { summary } = data;
  return (
    <div className="flex flex-col gap-9">
      <dl className="grid grid-cols-3">
        <Stat label="Streak" value={String(summary.streak)} sub={summary.streak === 1 ? "day in a row" : "days in a row"} />
        <Stat
          label="30-day retention"
          value={summary.retention30d === null ? "—" : `${percent(summary.retention30d)}%`}
          sub={summary.retention30d === null ? "no reviews yet" : "cards remembered"}
        />
        <Stat label="30-day reviews" value={String(summary.reviews30d)} sub={summary.reviews30d === 1 ? "review" : "reviews"} />
      </dl>

      <Section title="26 weeks of study" subtitle="Each lily pad is a day. The brighter the pad, the more cards reviewed.">
        <Heatmap days={data.heatmap} />
      </Section>

      <Section title="Lessons done" subtitle="By domain">
        <ul className="flex flex-col gap-4">
          {summary.domains.map((d) => (
            <li key={d.id}>
              <div className="flex items-end justify-between gap-3">
                <span className="min-w-0 leading-snug">
                  <span className="block text-[15px] font-semibold">{d.name}</span>
                  <span className="block text-[13px] text-muted">
                    {d.trackName}
                    {d.planned > 0 && (
                      <>
                        {" · "}
                        <span className="tabular-nums">
                          {d.total} / {d.total + d.planned}
                        </span>{" "}
                        lessons written
                      </>
                    )}
                  </span>
                </span>
                <span className="shrink-0 font-display text-base font-bold tabular-nums">
                  {d.done}
                  <span className="font-medium text-muted"> / {d.total}</span>
                </span>
              </div>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"
                role="img"
                aria-label={`${d.name}: ${d.done} of ${d.total} lessons done`}
              >
                <div
                  className="h-full rounded-full bg-done"
                  style={{ width: `${d.total === 0 ? 0 : (d.done / d.total) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Mastery"
        subtitle="Accuracy over the last 5 tests of each lesson. Tap a stone to open the lesson."
      >
        <MasteryGrid summary={summary} topics={data.mastery} />
      </Section>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 px-3 first:pl-0 last:pr-0 [&+&]:border-l [&+&]:border-line">
      <dt className="text-[13px] font-medium leading-tight text-muted">{label}</dt>
      <dd className="mt-1 font-display text-[32px] font-extrabold leading-none tracking-[-0.03em] tabular-nums">
        {value}
      </dd>
      <dd className="mt-1 text-xs text-muted">{sub}</dd>
    </div>
  );
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-bold tracking-[-0.01em]">{title}</h2>
      {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Calendar heatmap: hand-written SVG, columns = weeks (oldest left), rows = Mon..Sun.
// ---------------------------------------------------------------------------

const CELL = 12;
const GAP = 3;
const PITCH = CELL + GAP;
const LEFT = 24;
const TOP = 16;
const ROW_LABELS: [number, string][] = [
  [0, "Mon"],
  [2, "Wed"],
  [4, "Fri"],
  [6, "Sun"],
];

/** A lily pad: a disc with a notch cut to its centre, the notch turned a little differently per day. */
function padPath(cx: number, cy: number, r: number, seed: number): string {
  const a = (((seed * 137) % 360) * Math.PI) / 180;
  const a1 = a - 0.3;
  const a2 = a + 0.3;
  const p = (t: number) => `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`;
  return `M${cx} ${cy}L${p(a1)}A${r} ${r} 0 1 0 ${p(a2)}Z`;
}

function Mark({ c, x, y, seed }: { c: HeatCell; x: number; y: number; seed: number }) {
  const cx = x + CELL / 2;
  const cy = y + CELL / 2;
  if (c.testOnly) return <TestOnlyMark cx={cx} cy={cy} r={CELL / 2 - 1.5} />;
  if (c.kind === "active") return <path d={padPath(cx, cy, CELL / 2, seed)} style={{ fill: `var(--heat-${c.level})` }} />;
  if (c.kind === "rest") return <circle cx={cx} cy={cy} r={1.7} style={{ fill: "var(--heat-rest)" }} />;
  return <circle cx={cx} cy={cy} r={CELL / 2 - 1.5} style={{ fill: "none", stroke: "var(--heat-0)", strokeWidth: 1.2 }} />;
}

/** Tests answered but no cards reviewed: a ringed bud, never confused with an empty (missed) day. */
function TestOnlyMark({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={r} style={{ fill: "none", stroke: "var(--heat-2)", strokeWidth: 1.4 }} />
      <circle cx={cx} cy={cy} r={r / 2.2} style={{ fill: "var(--heat-2)" }} />
    </>
  );
}

/** The pads surface in a wave once per visit to the app, not every time the page opens. */
let waved = false;

function Heatmap({ days }: { days: HeatmapDay[] }) {
  const today = studyDay(new Date());
  const grid: HeatGrid = useMemo(() => buildHeatGrid(days, today), [days, today]);
  const [selected, setSelected] = useState<number | null>(null);
  const [wave] = useState(!waved);
  useEffect(() => {
    waved = true;
  }, []);
  const width = LEFT + grid.weeks * PITCH - GAP;
  const height = TOP + 7 * PITCH - GAP;
  const sel = selected === null ? null : grid.cells[selected];

  function onKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    const step: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    if (!(e.key in step)) return;
    e.preventDefault();
    const todayIndex = grid.cells.findIndex((c) => c.isToday);
    const from = selected ?? todayIndex;
    const next = from + step[e.key]!;
    if (next >= 0 && next < grid.cells.length && grid.cells[next]!.kind !== "future") setSelected(next);
  }

  return (
    <div className="pond px-3 pb-4 pt-4 sm:px-5">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="relative block h-auto w-full max-w-[560px] overflow-visible rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--frog-eye)]"
        role="group"
        aria-label={`Study calendar, ${grid.weeks} weeks: ${grid.activeDays} ${grid.activeDays === 1 ? "day" : "days"} with study. Use the arrow keys to go through the days.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        {grid.monthLabels.map((m) => (
          <text key={m.col} x={LEFT + m.col * PITCH} y={10} style={{ fill: "var(--pond-muted)", fontSize: 10 }}>
            {m.label}
          </text>
        ))}
        {ROW_LABELS.map(([row, label]) => (
          <text key={row} x={0} y={TOP + row * PITCH + CELL - 2} style={{ fill: "var(--pond-muted)", fontSize: 10 }}>
            {label}
          </text>
        ))}
        {grid.cells.map((c, i) => {
          if (c.kind === "future") return null;
          const x = LEFT + c.col * PITCH;
          const y = TOP + c.row * PITCH;
          const isSel = i === selected;
          return (
            <g key={c.day} onClick={() => setSelected(isSel ? null : i)} style={{ cursor: "pointer" }}>
              <title>{describeCell(c)}</title>
              {/* hit area covers the gap too */}
              <rect x={x - GAP / 2} y={y - GAP / 2} width={PITCH} height={PITCH} style={{ fill: "transparent" }} />
              <g className={wave ? "heat-pad" : undefined} style={{ "--wave": c.col + c.row } as CSSProperties}>
                <g className={c.isToday ? "heat-today" : undefined}>
                  <Mark c={c} x={x} y={y} seed={i} />
                </g>
              </g>
              {(isSel || c.isToday) && (
                <circle
                  cx={x + CELL / 2}
                  cy={y + CELL / 2}
                  r={CELL / 2 + 0.9}
                  style={{
                    fill: "none",
                    stroke: isSel ? "var(--frog-eye)" : "var(--pond-ink)",
                    strokeWidth: isSel ? 2 : 1.4,
                  }}
                />
              )}
            </g>
          );
        })}
      </svg>

      <p
        aria-live="polite"
        className="relative mt-3 min-h-11 rounded-[12px_14px_12px_10px] bg-white/8 px-3 py-2 text-sm leading-snug text-[var(--pond-ink)]"
      >
        {sel ? (
          describeCell(sel)
        ) : (
          <span className="text-[var(--pond-muted)]">
            {grid.activeDays} {grid.activeDays === 1 ? "day" : "days"} with study. Tap a pad to see its reviews and tests.
          </span>
        )}
      </p>

      <ul
        className="relative mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--pond-muted)]"
        aria-label="Calendar legend"
      >
        <li>Reviews per day:</li>
        {HEAT_LEGEND.map((l) => (
          <li key={l.level} className="flex items-center gap-1.5">
            <svg width="12" height="12" aria-hidden="true">
              {l.level === 0 ? (
                <circle cx="6" cy="6" r="4.5" style={{ fill: "none", stroke: "var(--heat-0)", strokeWidth: 1.2 }} />
              ) : (
                <path d={padPath(6, 6, 6, 3)} style={{ fill: `var(--heat-${l.level})` }} />
              )}
            </svg>
            {l.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <circle cx="6" cy="6" r="1.7" style={{ fill: "var(--heat-rest)" }} />
          </svg>
          Weekend off
        </li>
        <li className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <TestOnlyMark cx={6} cy={6} r={4.5} />
          </svg>
          Test only
        </li>
        <li className="flex items-center gap-1.5">
          <svg width="14" height="14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.8" style={{ fill: "none", stroke: "var(--pond-ink)", strokeWidth: 1.4 }} />
          </svg>
          Today
        </li>
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mastery grid: one cell per topic, grouped by domain; colour + printed % (never colour alone).
// ---------------------------------------------------------------------------

/** Hand-cut stone outlines, cycled so neighbours differ. */
const STONE_RADII = [
  "42% 58% 46% 54% / 52% 44% 56% 48%",
  "56% 44% 52% 48% / 44% 56% 46% 54%",
  "48% 52% 58% 42% / 58% 48% 52% 42%",
  "54% 46% 44% 56% / 46% 54% 44% 56%",
];

function masteryStyle(level: MasteryLevel): CSSProperties {
  if (level === "none") return {};
  return { background: `var(--mastery-${level})`, color: `var(--mastery-${level}-ink)` };
}

function MasteryGrid({ summary, topics }: { summary: ProgressSummary; topics: TopicMastery[] }) {
  const groups = useMemo(() => {
    const byDomain = new Map<string, TopicMastery[]>();
    for (const t of topics) {
      const list = byDomain.get(t.domainId);
      if (list) list.push(t);
      else byDomain.set(t.domainId, [t]);
    }
    const ordered = summary.domains
      .filter((d) => byDomain.has(d.id))
      .map((d) => ({ id: d.id, name: d.name, topics: byDomain.get(d.id)! }));
    const known = new Set(summary.domains.map((d) => d.id));
    for (const [id, list] of byDomain) if (!known.has(id)) ordered.push({ id, name: id, topics: list });
    return ordered;
  }, [summary, topics]);

  if (groups.length === 0) return <p className="text-sm text-muted">No lessons yet.</p>;


  return (
    <>
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <div key={g.id}>
            <h3 className="font-sans text-sm font-semibold">{g.name}</h3>
            <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(52px,1fr))] gap-2">
              {g.topics.map((t, i) => {
                const level = masteryLevel(t.accuracy);
                const label =
                  t.accuracy === null
                    ? `${t.title}: not studied`
                    : `${t.title}: ${percent(t.accuracy)}% (${t.attempts} ${t.attempts === 1 ? "test" : "tests"})`;
                return (
                  <li key={t.topicId}>
                    <Link
                      to={`/topic/${encodeURIComponent(t.topicId)}`}
                      aria-label={label}
                      title={label}
                      style={{ ...masteryStyle(level), borderRadius: STONE_RADII[i % STONE_RADII.length] }}
                      className={`flex aspect-[1.15] min-h-11 items-center justify-center font-display text-[14px] font-bold tabular-nums shadow-[inset_0_-3px_0_rgba(0,0,0,0.12),0_6px_10px_-8px_var(--stone-shadow)] transition-transform motion-safe:hover:-translate-y-0.5 ${
                        level === "none" ? "border-[1.5px] border-dashed border-muted/70 bg-surface-2/60 text-muted shadow-none" : ""
                      }`}
                    >
                      {t.accuracy === null ? "—" : percent(t.accuracy)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <ul className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted" aria-label="Mastery legend">
        {MASTERY_LEGEND.map((l) => (
          <li key={String(l.level)} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              style={masteryStyle(l.level)}
              className={`inline-block h-3 w-3.5 rounded-[45%_55%_50%_50%] ${l.level === "none" ? "border border-dashed border-muted/70 bg-surface-2" : ""}`}
            />
            {l.label}
          </li>
        ))}
        <li>The number on a stone is % correct</li>
      </ul>
    </>
  );
}
