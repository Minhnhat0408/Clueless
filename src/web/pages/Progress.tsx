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
      <h1 className="mb-5 text-[28px] font-semibold leading-tight tracking-tight">Tiến độ</h1>
      {data ? (
        <ProgressBody data={data} />
      ) : failed ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-6 text-center">
          <p className="text-sm text-muted">Không tải được tiến độ.</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="mt-3 min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            Thử lại
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Đang tải">
          <div className="h-24 animate-pulse rounded-2xl border border-line bg-surface" />
          <div className="h-48 animate-pulse rounded-2xl border border-line bg-surface" />
        </div>
      )}
    </section>
  );
}

function ProgressBody({ data }: { data: ProgressData }) {
  const { summary } = data;
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-3 gap-2">
        <Stat label="Chuỗi ngày" value={String(summary.streak)} sub="ngày liên tiếp" />
        <Stat
          label="Ghi nhớ 30 ngày"
          value={summary.retention30d === null ? "—" : `${percent(summary.retention30d)}%`}
          sub={summary.retention30d === null ? "chưa có lượt ôn" : "thẻ không quên"}
        />
        <Stat label="Lượt ôn 30 ngày" value={String(summary.reviews30d)} sub="lượt" />
      </dl>

      <Card title="Lịch học 26 tuần" subtitle="Số thẻ ôn mỗi ngày">
        <Heatmap days={data.heatmap} />
      </Card>

      <Card title="Bài đã học" subtitle="Theo domain">
        <ul className="flex flex-col gap-3">
          {summary.domains.map((d) => (
            <li key={d.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{d.name}</span> <span className="text-muted">· {d.trackName}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted">
                  {d.done}/{d.total}
                </span>
              </div>
              <div
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2"
                role="img"
                aria-label={`${d.name}: đã học ${d.done} trên ${d.total} bài`}
              >
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${d.total === 0 ? 0 : (d.done / d.total) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Mức nắm vững" subtitle="Độ chính xác 5 lần test gần nhất mỗi topic · chạm để mở bài">
        <MasteryGrid summary={summary} topics={data.mastery} />
      </Card>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-surface px-3 py-3">
      <dt className="text-xs font-medium leading-tight text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</dd>
      <dd className="text-xs text-muted">{sub}</dd>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface px-3 py-4 sm:px-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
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
  [0, "T2"],
  [2, "T4"],
  [4, "T6"],
  [6, "CN"],
];

function cellStyle(c: HeatCell): CSSProperties {
  if (c.kind === "rest") return { fill: "url(#heat-rest)" };
  return { fill: `var(--heat-${c.kind === "active" ? c.level : 0})` };
}

function Heatmap({ days }: { days: HeatmapDay[] }) {
  const today = studyDay(new Date());
  const grid: HeatGrid = useMemo(() => buildHeatGrid(days, today), [days, today]);
  const [selected, setSelected] = useState<number | null>(null);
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
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="block h-auto w-full max-w-[560px] rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent"
        role="group"
        aria-label={`Lịch học ${grid.weeks} tuần: ${grid.activeDays} ngày có học. Dùng phím mũi tên để xem từng ngày.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
      >
        <defs>
          <pattern id="heat-rest" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" style={{ fill: "var(--surface)" }} />
            <line x1="0" y1="0" x2="0" y2="4" style={{ stroke: "var(--heat-rest)", strokeWidth: 2 }} />
          </pattern>
        </defs>
        {grid.monthLabels.map((m) => (
          <text key={m.col} x={LEFT + m.col * PITCH} y={10} style={{ fill: "var(--muted)", fontSize: 10 }}>
            {m.label}
          </text>
        ))}
        {ROW_LABELS.map(([row, label]) => (
          <text
            key={row}
            x={0}
            y={TOP + row * PITCH + CELL - 2}
            style={{ fill: "var(--muted)", fontSize: 10 }}
          >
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
              <rect
                x={x}
                y={y}
                width={CELL}
                height={CELL}
                rx={2.5}
                style={{
                  ...cellStyle(c),
                  stroke: isSel ? "var(--accent)" : c.isToday ? "var(--ink)" : "none",
                  strokeWidth: isSel ? 2 : 1.5,
                }}
              />
            </g>
          );
        })}
      </svg>

      <p aria-live="polite" className="mt-2 min-h-11 rounded-xl bg-surface-2 px-3 py-2 text-sm leading-snug">
        {sel ? (
          describeCell(sel)
        ) : (
          <span className="text-muted">
            {grid.activeDays} ngày có học. Chạm vào một ô để xem số thẻ ôn, câu test.
          </span>
        )}
      </p>

      <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted" aria-label="Chú thích lịch học">
        <li className="flex items-center gap-1.5">
          <span>Thẻ ôn/ngày:</span>
        </li>
        {HEAT_LEGEND.map((l) => (
          <li key={l.level} className="flex items-center gap-1.5">
            <svg width="12" height="12" aria-hidden="true">
              <rect width="12" height="12" rx="2.5" style={{ fill: `var(--heat-${l.level})` }} />
            </svg>
            {l.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <defs>
              <pattern id="heat-rest-legend" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="4" height="4" style={{ fill: "var(--surface)" }} />
                <line x1="0" y1="0" x2="0" y2="4" style={{ stroke: "var(--heat-rest)", strokeWidth: 2 }} />
              </pattern>
            </defs>
            <rect width="12" height="12" rx="2.5" style={{ fill: "url(#heat-rest-legend)" }} />
          </svg>
          Nghỉ cuối tuần
        </li>
        <li className="flex items-center gap-1.5">
          <svg width="12" height="12" aria-hidden="true">
            <rect x="0.75" y="0.75" width="10.5" height="10.5" rx="2.5" style={{ fill: "var(--heat-0)", stroke: "var(--ink)", strokeWidth: 1.5 }} />
          </svg>
          Hôm nay
        </li>
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mastery grid: one cell per topic, grouped by domain; colour + printed % (never colour alone).
// ---------------------------------------------------------------------------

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

  if (groups.length === 0) return <p className="text-sm text-muted">Chưa có topic nào.</p>;

  return (
    <>
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <div key={g.id}>
            <h3 className="text-sm font-medium">{g.name}</h3>
            <ul className="mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1.5">
              {g.topics.map((t) => {
                const level = masteryLevel(t.accuracy);
                const label =
                  t.accuracy === null
                    ? `${t.title}: chưa học`
                    : `${t.title}: ${percent(t.accuracy)}% (${t.attempts} lần test)`;
                return (
                  <li key={t.topicId}>
                    <Link
                      to={`/topic/${encodeURIComponent(t.topicId)}`}
                      aria-label={label}
                      title={label}
                      style={masteryStyle(level)}
                      className={`flex aspect-square min-h-11 items-center justify-center rounded-lg text-[13px] font-semibold tabular-nums transition-opacity hover:opacity-85 ${
                        level === "none" ? "border border-dashed border-muted/60 bg-surface-2 text-muted" : ""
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
      <ul className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted" aria-label="Chú thích mức nắm vững">
        {MASTERY_LEGEND.map((l) => (
          <li key={String(l.level)} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              style={masteryStyle(l.level)}
              className={`inline-block size-3 rounded-[3px] ${l.level === "none" ? "border border-dashed border-muted/60 bg-surface-2" : ""}`}
            />
            {l.label}
          </li>
        ))}
        <li>Số trong ô = % đúng</li>
      </ul>
    </>
  );
}
