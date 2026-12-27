/** Small pieces shared by the course pages (find, read, join, share). */
import "../styles/courses.css";

/** A lily pad: the mark of a course you study. */
export function LilyPad({ size = 18 }: { size?: number }) {
  return (
    <svg className="lily shrink-0" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      {/* seen at an angle: flattened, a narrow notch, veins from the stalk */}
      <path className="lily-leaf" d="M10 10.6 13.4 5.1C12.4 4.800 11.200 4.600 10 4.600 5.300 4.600 1.500 7.300 1.500 10.600S5.300 16.600 10 16.600 18.500 13.900 18.500 10.600C18.500 9.100 17.700 7.700 16.400 6.700Z" />
      <path className="lily-vein" d="M10 10.600 4.600 8.200M10 10.600 4.400 12.900M10 10.600 10.200 15M10 10.600 15.600 12.600" />
    </svg>
  );
}

/** "Joined" / "Yours", with the pad. */
export function CourseMark({ text }: { text: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-done-text">
      <LilyPad size={16} />
      {text}
    </span>
  );
}

export function LoadError({ text, onRetry }: { text: string; onRetry: () => unknown }) {
  return (
    <div className="slab px-4 py-6 text-center">
      <p className="text-sm text-muted">{text}</p>
      <button type="button" onClick={() => void onRetry()} className="btn-primary mt-3">
        Try again
      </button>
    </div>
  );
}

export function Skeletons({ rows, className = "h-20" }: { rows: number; className?: string }) {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`${className} rounded-[20px_30px_26px_16px] bg-surface-2/60 motion-safe:animate-pulse`} />
      ))}
    </div>
  );
}

/** Still water, and the place where the first stone goes (empty states). */
export function EmptyWater() {
  return (
    <svg className="course-water relative mx-auto block" width="160" height="62" viewBox="0 0 160 62" aria-hidden="true">
      <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
      <ellipse className="course-water-ring" cx="80" cy="34" rx="62" ry="22" />
      <ellipse cx="80" cy="31" rx="30" ry="11" strokeDasharray="5 5" />
    </svg>
  );
}
