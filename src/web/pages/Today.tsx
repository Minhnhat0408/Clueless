import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { PauseReason, TodayPlan } from "../../core/types";
import { api } from "../api";
import { CheckIcon, ChevronIcon } from "../components/icons";
import { notifyError } from "../errors";
import { useApiQuery } from "../useApi";

/** Rough pace for the review estimate (~20 s per card). */
const SECONDS_PER_CARD = 20;

const PAUSE_REASON: Record<PauseReason, string> = {
  backlog: "nhiều thẻ đến hạn quá, ôn bớt trước",
  pending: "còn nhiều thẻ mới chưa học hết",
  busy: "hôm nay bận",
};

const dayFormat = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "numeric", timeZone: "UTC" });

function formatStudyDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  const s = dayFormat.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function reviewMinutes(cards: number): number {
  return Math.max(1, Math.round((cards * SECONDS_PER_CARD) / 60));
}

export function Today() {
  const { data, error, loading, reload } = useApiQuery<TodayPlan>("/api/today");

  return (
    <section>
      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight">Hôm nay</h1>
          <p className="mt-0.5 text-sm text-muted">{data ? formatStudyDay(data.studyDay) : " "}</p>
        </div>
        {data && (
          <div
            className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-semibold tabular-nums"
            aria-label={`Chuỗi ${data.streak} ngày học liên tiếp`}
            title="Chuỗi ngày học liên tiếp"
          >
            <span aria-hidden="true">🔥</span>
            {data.streak}
          </div>
        )}
      </header>

      {data ? (
        <TodayBody plan={data} reload={reload} />
      ) : loading ? (
        <Skeleton />
      ) : error ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-6 text-center">
          <p className="text-sm text-muted">Không tải được kế hoạch hôm nay.</p>
          <button
            type="button"
            onClick={() => void reload()}
            className="mt-3 min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            Thử lại
          </button>
        </div>
      ) : null}
    </section>
  );
}

function TodayBody({ plan, reload }: { plan: TodayPlan; reload: () => Promise<void> }) {
  const reviewCount = Math.min(plan.reviews.due, plan.reviews.remainingCap);
  const deferred = plan.reviews.due - reviewCount;
  const trackName = (id: string) => plan.lessons.find((l) => l.trackId === id)?.trackName ?? id;
  let step = 0;

  return (
    <>
      {plan.lowRunway.length > 0 && (
        <div role="status" className="mb-4 rounded-2xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-ink">
          {plan.lowRunway.map((r) => (
            <p key={r.trackId}>
              <span className="font-semibold text-warn">Sắp hết bài</span> ({trackName(r.trackId)}: còn{" "}
              {r.remainingTopics}) — bảo Claude soạn đợt mới
            </p>
          ))}
        </div>
      )}

      {plan.busy && (
        <div className="mb-4 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-sm">
          <p className="font-semibold">Chế độ bận đang bật</p>
          <p className="mt-0.5 text-muted">Hôm nay chỉ ôn tối đa 10 thẻ, không test, không bài mới. Vẫn tính chuỗi ngày.</p>
        </div>
      )}

      <ol className="flex flex-col gap-3">
        <Row
          step={++step}
          to={reviewCount > 0 ? "/review" : undefined}
          eyebrow="Ôn thẻ đến hạn"
          title={reviewCount > 0 ? `${reviewCount} thẻ` : deferred > 0 ? "Đã đủ giới hạn hôm nay" : "Không còn thẻ cần ôn"}
          sub={
            reviewCount > 0
              ? `~${reviewMinutes(reviewCount)} phút${deferred > 0 ? ` · ${deferred} thẻ để mai` : ""}`
              : deferred > 0
                ? `${deferred} thẻ để mai`
                : undefined
          }
          done={reviewCount === 0}
        />
        <Row
          step={++step}
          to={plan.test.remaining > 0 ? "/test" : undefined}
          eyebrow="Test hằng ngày"
          title={
            plan.test.remaining > 0
              ? `${plan.test.remaining} câu`
              : plan.busy
                ? "Nghỉ test hôm nay"
                : "Xong test hôm nay"
          }
          done={plan.test.remaining === 0}
        />
        {plan.lessons.map((l) => {
          const n = ++step;
          if (l.doneForToday) {
            return <Row key={l.trackId} step={n} eyebrow={`Bài mới · ${l.trackName}`} title="Xong bài hôm nay" done />;
          }
          if (l.topic) {
            return (
              <Row
                key={l.trackId}
                step={n}
                to={`/topic/${encodeURIComponent(l.topic.id)}`}
                eyebrow={`Bài mới · ${l.trackName}`}
                title={l.topic.title}
                sub={l.topic.domainName}
              />
            );
          }
          return (
            <Row
              key={l.trackId}
              step={n}
              eyebrow={`Bài mới · ${l.trackName}`}
              title={
                plan.pausedNewLessons
                  ? `Tạm dừng bài mới${plan.pauseReason ? `: ${PAUSE_REASON[plan.pauseReason]}` : ""}`
                  : "Hết bài"
              }
              sub={plan.pausedNewLessons ? undefined : "Bảo Claude soạn đợt mới"}
              muted
            />
          );
        })}
      </ol>

      {!plan.busy && <BusyButton reload={reload} />}
    </>
  );
}

function Row(props: {
  step: number;
  eyebrow: string;
  title: string;
  sub?: string;
  to?: string;
  done?: boolean;
  muted?: boolean;
}) {
  const { step, eyebrow, title, sub, to, done, muted } = props;
  const inner: ReactNode = (
    <>
      <span
        aria-hidden="true"
        className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
          done ? "bg-accent-soft text-accent" : to ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted"
        }`}
      >
        {done ? <CheckIcon /> : step}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium uppercase tracking-wide text-muted">{eyebrow}</span>
        <span className={`mt-0.5 block text-base font-semibold leading-snug ${done || muted ? "text-muted" : ""}`}>
          {title}
        </span>
        {sub && <span className="mt-0.5 block text-sm text-muted">{sub}</span>}
      </span>
      {to && <ChevronIcon className="shrink-0 text-muted" />}
    </>
  );
  const base = "flex min-h-[72px] items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3";
  return (
    <li>
      {to ? (
        <Link to={to} className={`${base} transition-colors hover:border-accent/50 active:bg-surface-2`}>
          {inner}
        </Link>
      ) : (
        <div className={base}>{inner}</div>
      )}
    </li>
  );
}

function BusyButton({ reload }: { reload: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);

  async function setBusy() {
    setPending(true);
    try {
      await api("/api/today/busy", { method: "POST" });
      toast.success("Đã bật chế độ bận cho hôm nay");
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
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="mt-6 min-h-11 w-full rounded-xl border border-line bg-surface px-4 text-sm font-medium text-muted hover:text-ink"
      >
        Hôm nay bận
      </button>
    );
  }
  return (
    <div className="mt-6 rounded-2xl border border-line bg-surface px-4 py-3">
      <p className="text-sm">Hôm nay chỉ ôn tối đa 10 thẻ, bỏ test và bài mới. Không hoàn tác được trong ngày.</p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => void setBusy()}
          className="min-h-11 flex-1 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60"
        >
          {pending ? "Đang lưu…" : "Bật chế độ bận"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setConfirming(false)}
          className="min-h-11 flex-1 rounded-xl border border-line px-4 text-sm font-medium"
        >
          Thôi
        </button>
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Đang tải">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[72px] animate-pulse rounded-2xl border border-line bg-surface" />
      ))}
    </div>
  );
}
