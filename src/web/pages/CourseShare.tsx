import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";
import { AUTHORING_LIMITS, type AuthoredCourse, type AuthoringOverview } from "../../core/authoring";
import { COURSE_INFO_LIMITS, type CourseSettings } from "../../core/catalog";
import type { Me } from "../../core/types";
import { api } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { CopyButton } from "../components/CopyButton";
import { LoadError, Skeletons } from "../components/CourseBits";
import { useUnsavedGuard } from "../components/useUnsavedGuard";
import { notifyError } from "../errors";
import { courseLink, describePrompt, mergeSettings, missingToShare, nearLimit, settingsChanged, toSettings, VISIBILITY } from "../lib/catalog";
import "../styles/courses.css";
import { useScrollTop } from "../useScrollTop";
import { useApiQuery } from "../useApi";

const INVITED = "Only people invited to Clueless can open it.";

/** /courses/c/:courseId/share: what people see before joining, and who may. */
export function CourseShare() {
  const { courseId = "" } = useParams();
  const authoring = useApiQuery<AuthoringOverview>("/api/authoring");
  const me = useApiQuery<Me>("/api/me");
  const course = authoring.data?.courses.find((c) => c.id === courseId);
  const link = course?.slug && course.visibility !== "private" ? courseLink(window.location.origin, course.slug) : null;
  useScrollTop();

  // Coming back from the AI app: it may have written the summary meanwhile.
  const { reload } = authoring;
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [reload]);

  return (
    <section>
      <HistoryBackLink to={`/courses/c/${encodeURIComponent(courseId)}`} label="The course" />
      <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Share</h1>
      {course && <p className="mb-4 mt-1 text-sm text-muted [overflow-wrap:anywhere]">{course.name}</p>}
      {!authoring.data || !me.data ? (
        authoring.loading || me.loading ? (
          <Skeletons rows={4} className="h-16" />
        ) : (
          <LoadError text="Couldn't load this course." onRetry={() => Promise.all([authoring.reload(), me.reload()])} />
        )
      ) : !course ? (
        <p className="slab px-4 py-6 text-center text-sm text-muted">This course isn't in your courses.</p>
      ) : (
        <>
          {link && (
            <div className="slab mb-4 px-4 py-3">
              <code className="course-snippet slab-recess mb-2 block px-3 py-2.5 text-[13px] leading-relaxed">{link}</code>
              <CopyButton text={link} label="Copy link" className="btn-quiet w-full" />
              <p className="mt-1.5 text-xs text-muted">{INVITED}</p>
            </div>
          )}
          <ShareForm
            course={course}
            me={me.data}
            onSaved={async () => {
              await Promise.all([me.reload(), authoring.reload()]);
            }}
          />
        </>
      )}
    </section>
  );
}

function ShareForm({ course, me, onSaved }: { course: AuthoredCourse; me: Me; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<CourseSettings>(() => toSettings(course));
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The server values the draft started from. */
  const [base, setBase] = useState<CourseSettings>(() => toSettings(course));
  if (settingsChanged(base, course)) {
    setBase(toSettings(course));
    setDraft((d) => mergeSettings(d, base, toSettings(course)));
  }
  const publicName = name ?? me.displayName ?? "";
  const shared = draft.visibility !== "private";
  const missing = shared ? missingToShare(draft, course.lessons, publicName) : [];
  const nameChanged = shared && publicName.trim() !== "" && publicName.trim() !== (me.displayName ?? "");
  const dirty = settingsChanged(draft, course) || nameChanged;
  const unpublished = !course.lessons.some((l) => l.state !== "draft");
  const guard = useUnsavedGuard(dirty, "What you typed about this course is not saved yet.");
  const id = (f: string) => `${f}-${course.id}`;
  /** A field sharing still needs says so itself. */
  const need = (value: string) => shared && !value.trim();
  const set = (change: Partial<CourseSettings>) => setDraft((d) => ({ ...d, ...change }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !dirty || missing.length > 0 || !draft.name.trim()) return;
    setSaving(true);
    try {
      if (nameChanged) await api("/api/me", { method: "PUT", json: { displayName: publicName.trim() } });
      await api(`/api/authoring/courses/${encodeURIComponent(course.id)}`, { method: "PUT", json: draft });
      // The server tidies what it stores (spaces): show that, or the form would look unsaved for ever.
      const stored = (await api<AuthoringOverview>("/api/authoring")).courses.find((c) => c.id === course.id);
      if (stored) {
        setBase(toSettings(stored));
        setDraft(toSettings(stored));
      }
      setName(null);
      await onSaved();
      toast.success(shared ? "Saved. The course is shared" : "Saved");
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="slab flex flex-col gap-4 px-4 pb-4 pt-4 sm:px-6">
      {course.visibility === "private" && (!course.summary || !course.description || !course.language) && (
        <div className="slab-recess px-3 py-3">
          <p className="text-sm font-semibold">Ask your AI to write this</p>
          <p className="mb-2 mt-0.5 text-[13px] text-muted">It can fill in the summary, description and language while the course is private.</p>
          <p className="course-snippet mb-2 text-[13px] leading-relaxed">{describePrompt(course.name)}</p>
          <CopyButton text={describePrompt(course.name)} label="Copy prompt" className="btn-quiet w-full" />
        </div>
      )}

      <Field id={id("name")} label="Course name" value={draft.name} missing={!draft.name.trim()} max={AUTHORING_LIMITS.courseName} onChange={(v) => set({ name: v })} />
      <Field id={id("summary")} label="Summary" hint="One line, shown in search." missing={need(draft.summary)} value={draft.summary} max={COURSE_INFO_LIMITS.summary} onChange={(v) => set({ summary: v })} />
      <Field id={id("description")} label="Description" hint="Who it is for and what they will learn. Plain text." missing={need(draft.description)} rows={5} value={draft.description} max={COURSE_INFO_LIMITS.description} onChange={(v) => set({ description: v })} />
      <Field id={id("language")} label="Language" list={id("languages")} missing={need(draft.language)} value={draft.language} max={COURSE_INFO_LIMITS.language} onChange={(v) => set({ language: v })} />
      <datalist id={id("languages")}>
        <option value="English" />
        <option value="Japanese" />
        <option value="Vietnamese" />
      </datalist>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Who can join</legend>
        {VISIBILITY.map((v) => (
          <label key={v.value} className="course-choice flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5">
            <input type="radio" name={id("visibility")} value={v.value} checked={draft.visibility === v.value} onChange={() => set({ visibility: v.value })} className="mt-1 size-4 shrink-0 accent-[var(--accent)]" />
            <span className="min-w-0 leading-snug">
              <span className="block text-[15px] font-semibold">{v.label}</span>
              <span className="block text-[13px] text-muted">{v.help}</span>
            </span>
          </label>
        ))}
        {!(course.slug && course.visibility !== "private") && <p className="mt-1.5 text-xs text-muted">{INVITED}</p>}
      </fieldset>

      {shared && !me.displayName && (
        <Field id={id("by")} label="Your public name" hint="Shown to everyone as the author. Your email is never shown." missing={!publicName.trim()} value={publicName} max={COURSE_INFO_LIMITS.displayName} onChange={setName} />
      )}
      {shared && me.displayName && <p className="text-[13px] text-muted">Shared as {me.displayName}. Your email is never shown.</p>}

      {dirty && (
        <div>
          {missing.length > 0 && (
            <p role="status" className="mb-2 text-center text-sm font-semibold text-warn">
              {unpublished ? (missing.length > 1 ? "Fill in the marked fields and publish a lesson to share." : "Publish a lesson first, then you can share.") : "Fill in the marked fields to share."}
            </p>
          )}
          <button type="submit" disabled={missing.length > 0 || !draft.name.trim() || saving} className="btn-primary w-full">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      {guard}
    </form>
  );
}

function Field(props: { id: string; label: string; hint?: string; value: string; max: number; rows?: number; list?: string; missing: boolean; onChange: (v: string) => void }) {
  const { id, label, hint, value, max, rows, list, missing, onChange } = props;
  const shared = {
    id,
    value,
    maxLength: max,
    "aria-invalid": missing,
    "aria-describedby": `${id}-help`,
  };
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
      </label>
      {rows ? (
        <textarea {...shared} rows={rows} onChange={(e) => onChange(e.target.value)} className="field resize-y px-3.5 py-3 text-base leading-relaxed" />
      ) : (
        <input {...shared} list={list} autoComplete="off" onChange={(e) => onChange(e.target.value)} className="field min-h-11 px-3.5 text-base" />
      )}
      <p id={`${id}-help`} className="mt-1 flex justify-between gap-3 text-xs text-muted empty:hidden">
        {(missing || hint) && (
          <span className="min-w-0">
            {missing && <span className="font-semibold text-danger">Needed. </span>}
            {hint}
          </span>
        )}
        {nearLimit(value.length, max) && (
          <span className="ml-auto shrink-0 tabular-nums">
            {value.length}/{max}
          </span>
        )}
      </p>
    </div>
  );
}
