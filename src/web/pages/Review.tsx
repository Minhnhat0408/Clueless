import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { BUSY_REVIEW_CAP, type Rating, type ReviewCard, type TodayPlan } from "../../core/types";
import { prefersReducedMotion } from "../ambient";
import { api, ApiError, AuthExpiredError } from "../api";
import { FlagDialog } from "../components/FlagDialog";
import { GlossList } from "../components/GlossList";
import { LessonSheet } from "../components/LessonSheet";
import { BackLink } from "../components/BackLink";
import { CountUp, FrogFinish } from "../components/FrogFinish";
import { FrogProgress } from "../components/FrogProgress";
import { FlagIcon, PencilIcon } from "../components/icons";
import { Markdown } from "../components/Markdown";
import { DictateField } from "../components/MicButton";
import { moveClimb } from "../scene";
import { REVIEW_SHARE } from "../lib/escape";
import { RatingBar } from "../components/RatingBar";
import { notifyError } from "../errors";
import { markdownToHtml } from "../lesson";
import { ripple } from "../ripple";
import { clozeFrontHtml, clozeRevealedHtml } from "../lib/cloze";
import {
  acceptFetched,
  capDuration,
  classifyReviewError,
  dropUnreturned,
  isUndoKey,
  keyRating,
  lockAxis,
  minutesUntil,
  newSession,
  RATINGS,
  nextWake,
  REFILL_BELOW,
  SWIPE_RATE_PX,
  swipeRating,
  unrate,
} from "../lib/review";

const QUEUE_LIMIT = 50;
const QUEUE_PATH = `/api/review/queue?limit=${QUEUE_LIMIT}`;
const RETRY_TOAST = "review-retry";
const TYPE_PREF_KEY = "clueless:review:type-answer";

/** One showing of a card: its idempotency key (reused by every retry) and when it appeared. */
interface Presentation {
  id: string;
  shownAt: number;
}

function present(): Presentation {
  return { id: crypto.randomUUID(), shownAt: performance.now() };
}

interface State {
  status: "loading" | "error" | "ready";
  /** `cards[0]` is on screen. */
  cards: ReviewCard[];
  pres: Presentation | null;
  revealed: boolean;
  typed: string;
  /** Cards queued this session (initial fetch + refills). */
  total: number;
  /** Cards rated or skipped. */
  done: number;
  /** Cards rated successfully. */
  reviewed: number;
  refilling: boolean;
  refillFailed: boolean;
  /** Queue drained but a rated card (e.g. Again) comes due at this time (epoch ms): wait, then refetch. */
  wakeAt: number | null;
  /** The learner ended the session while waiting. */
  finished: boolean;
}

type Action =
  | { type: "loading" }
  | { type: "loaded"; cards: ReviewCard[]; pres: Presentation }
  | { type: "loadFailed" }
  | { type: "reveal" }
  | { type: "typed"; value: string }
  | { type: "advance"; reviewed: boolean; pres: Presentation }
  | { type: "newId"; pres: Presentation }
  | { type: "refill" }
  | { type: "refilled"; cards: ReviewCard[]; pres: Presentation; wakeAt: number | null }
  | { type: "refillFailed" }
  | { type: "finish" }
  /** An undone rating: `cards` is the queue with that card back in front (`removed`: a queued copy was dropped). */
  | { type: "restore"; cards: ReviewCard[]; removed: boolean; pres: Presentation };

const INITIAL: State = {
  status: "loading",
  cards: [],
  pres: null,
  revealed: false,
  typed: "",
  total: 0,
  done: 0,
  reviewed: 0,
  refilling: false,
  refillFailed: false,
  wakeAt: null,
  finished: false,
};

function reducer(s: State, a: Action): State {
  switch (a.type) {
    case "loading":
      return { ...INITIAL };
    case "loaded":
      return { ...INITIAL, status: "ready", cards: a.cards, pres: a.pres, total: a.cards.length };
    case "loadFailed":
      return { ...INITIAL, status: "error" };
    case "reveal":
      return s.revealed || s.cards.length === 0 ? s : { ...s, revealed: true };
    case "typed":
      return { ...s, typed: a.value };
    case "advance":
      return {
        ...s,
        cards: s.cards.slice(1),
        pres: a.pres,
        revealed: false,
        typed: "",
        done: s.done + 1,
        reviewed: s.reviewed + (a.reviewed ? 1 : 0),
        // Recomputed by the refill that every advance near the end triggers.
        wakeAt: s.cards.length <= 1 ? null : s.wakeAt,
      };
    case "newId":
      return { ...s, pres: a.pres };
    case "refill":
      return { ...s, refilling: true, refillFailed: false };
    case "refilled": {
      const wasEmpty = s.cards.length === 0;
      return {
        ...s,
        cards: [...s.cards, ...a.cards],
        // A card that is already on screen keeps its presentation.
        pres: wasEmpty ? a.pres : s.pres,
        total: s.total + a.cards.length,
        refilling: false,
        wakeAt: a.wakeAt,
      };
    }
    case "refillFailed":
      return { ...s, refilling: false, refillFailed: true };
    case "finish":
      return { ...s, finished: true };
    case "restore":
      return {
        ...s,
        cards: a.cards,
        pres: a.pres,
        revealed: false,
        typed: "",
        total: s.total - (a.removed ? 1 : 0),
        done: Math.max(0, s.done - 1),
        reviewed: Math.max(0, s.reviewed - 1),
        finished: false,
      };
  }
}

/** Where a card goes once rated (and comes back from on undo). Good and Easy leave the way a right swipe points. */
const AWAY: Record<Rating | "skip" | "undo", string> = {
  1: "translateY(200px) rotate(-3deg) scale(0.86)",
  2: "translateX(150px) rotate(2deg) scale(0.95)",
  3: "translate(210px, -110px) rotate(8deg) scale(0.94)",
  4: "translate(240px, -230px) rotate(13deg) scale(0.9)",
  skip: "scale(0.96)",
  undo: "translateY(44px) scale(0.975)",
};
/** The next card waits just under the water. */
const BELOW = AWAY.undo;

/** Lets go of a copy of the card on screen, so the next one can take its place at once. Returns its cleanup. */
function sendAway(stage: HTMLElement, card: HTMLElement, way: string): (() => void) | null {
  const host = document.querySelector("main");
  if (!host || typeof stage.animate !== "function" || prefersReducedMotion()) return null;
  const b = stage.getBoundingClientRect();
  const ghost = document.createElement("div");
  ghost.className = "card-ghost";
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px`;
  const copy = card.cloneNode(true) as HTMLElement;
  // A swiped card may still be on its way back to the middle: leave from there.
  copy.style.transform = getComputedStyle(card).transform;
  copy.style.transition = "none";
  copy.removeAttribute("aria-label");
  // Not inside SVGs: a diagram's own styles and arrowheads refer to its ids.
  for (const el of copy.querySelectorAll("[id]:not(svg):not(svg *)")) el.removeAttribute("id");
  ghost.append(copy);
  host.append(ghost);
  const remove = () => ghost.remove();
  const anim = ghost.animate(
    [
      // Mostly gone before the next card's text shows: two texts on top of each other are unreadable.
      { transform: "none", opacity: 1 },
      { opacity: 0.85, offset: 0.25 },
      { opacity: 0.12, offset: 0.6 },
      { transform: way, opacity: 0 },
    ],
    { duration: 320, easing: "cubic-bezier(.3,.2,.6,1)", fill: "forwards" },
  );
  anim.onfinish = remove;
  anim.oncancel = remove;
  return remove;
}

function readTypePref(): boolean {
  try {
    return localStorage.getItem(TYPE_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTypePref(open: boolean): void {
  try {
    localStorage.setItem(TYPE_PREF_KEY, open ? "1" : "0");
  } catch {
    // storage unavailable: the toggle still works for this visit
  }
}

function isTextEntry(el: HTMLElement): boolean {
  return el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT";
}

function isControl(el: HTMLElement): boolean {
  return !!el.closest("button, a[href], summary, [role='button']");
}

/**
 * FSRS review (FR4). Retrieval first: think (or type) the answer, reveal (Space / Enter / button), then rate
 * 1–4 by key, button or swipe (left = Again, right = Good). Each card showing gets one clientReviewId that
 * every retry reuses; input is ignored while that card's POST is in flight.
 */
export function Review() {
  const [state, dispatch] = useReducer(reducer, INITIAL);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Rating | null>(null);
  /** The last rating saved this session, until it is undone or the next one replaces it. */
  const [lastRated, setLastRated] = useState<{ card: ReviewCard; clientReviewId: string; rating: Rating } | null>(null);
  const lastRatedRef = useRef(lastRated);
  lastRatedRef.current = lastRated;
  const [undoing, setUndoing] = useState(false);
  const [flagCardId, setFlagCardId] = useState<string | null>(null);
  /** The card's lesson open in a sheet over the review (the card underneath stays exactly as it is). */
  const [lesson, setLesson] = useState<{ id: string; title: string } | null>(null);
  const [typeOpen, setTypeOpen] = useState(readTypePref);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Event handlers read the latest state through refs; guards are refs so two events in one tick both see them.
  const stateRef = useRef(state);
  stateRef.current = state;
  const flagOpenRef = useRef(false);
  flagOpenRef.current = flagCardId !== null;
  const lessonOpenRef = useRef(false);
  lessonOpenRef.current = lesson !== null;
  const lessonButtonRef = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  /** Presentations whose rating landed (or were skipped): a queued key press must not rate them again. */
  const settled = useRef(new Set<string>());
  /** Queued / rated (with nextDueAt) / skipped card ids: merges refetches safely, lets Again cards return. */
  const session = useRef(newSession());
  const refilling = useRef(false);
  /** A refill was requested while one was running: run once more when it ends. */
  const refillAgain = useRef(false);
  const lastAttempt = useRef<{ presId: string; durationMs: number } | null>(null);
  const drag = useRef<{ id: number; x0: number; y0: number; axis: "x" | "y" | null } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const answerRef = useRef<HTMLTextAreaElement>(null);
  /** Card flip on reveal: the outer wrapper turns edge-on, the answer is swapped in, it turns back. */
  const flipRef = useRef<HTMLDivElement>(null);
  const flipOut = useRef<Animation | null>(null);
  const flipIn = useRef<"flip" | "fade" | null>(null);
  const flipping = useRef(false);
  /** A 1–4 key pressed during the flip-out: applied as soon as the answer is shown (never dropped). */
  const queuedRating = useRef<Rating | null>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  /** Moves a card in; apart from the flip and the swipe, which have their own elements. At rest it has no transform. */
  const stageRef = useRef<HTMLDivElement>(null);
  const ghostGone = useRef<(() => void) | null>(null);
  /** Where the next showing comes in from. Set only by a rating or an undo: a new id alone (409) must not move the card. */
  const enterFrom = useRef<{ from: string; ms: number } | null>(null);
  useEffect(() => () => ghostGone.current?.(), []);

  // Initial load (StrictMode runs this twice: the stale run's result is dropped before touching `session`).
  useEffect(() => {
    let stale = false;
    dispatch({ type: "loading" });
    session.current = newSession();
    settled.current = new Set();
    api<ReviewCard[]>(QUEUE_PATH).then(
      (cards) => {
        if (stale) return;
        const fresh = acceptFetched(cards, session.current, Date.now());
        dispatch({ type: "loaded", cards: fresh, pres: present() });
      },
      (e: unknown) => {
        if (stale) return;
        notifyError(e);
        dispatch({ type: "loadFailed" });
      },
    );
    return () => {
      stale = true;
    };
  }, [attempt]);

  // Refetch the queue. Called when fewer than REFILL_BELOW cards are left and when a waited-for card comes due.
  const refill = useCallback(async () => {
    if (refilling.current) {
      refillAgain.current = true;
      return;
    }
    refilling.current = true;
    try {
      do {
        refillAgain.current = false;
        dispatch({ type: "refill" });
        const startedAt = Date.now();
        const cards = await api<ReviewCard[]>(QUEUE_PATH);
        const s = session.current;
        dropUnreturned(s, new Set(cards.map((c) => c.cardId)), startedAt);
        const fresh = acceptFetched(cards, s, Date.now());
        dispatch({ type: "refilled", cards: fresh, pres: present(), wakeAt: nextWake(s, Date.now()) });
      } while (refillAgain.current);
    } catch (e) {
      notifyError(e);
      dispatch({ type: "refillFailed" });
    } finally {
      refilling.current = false;
    }
  }, []);

  /** The card on screen leaves, the next showing comes in. Only decoration: it never throws into a saved rating. */
  const swapCards = useCallback((exit: string, enter: string, enterMs: number) => {
    try {
      ghostGone.current?.();
      ghostGone.current = null;
      const stage = stageRef.current;
      const card = cardRef.current;
      for (const el of [stage, flipRef.current]) for (const a of el?.getAnimations() ?? []) a.cancel();
      if (stage && card) ghostGone.current = sendAway(stage, card, exit);
      enterFrom.current = { from: enter, ms: enterMs };
    } catch (e) {
      console.warn("card motion", e);
    }
  }, []);

  const advance = useCallback(
    (reviewed: boolean, exit: Rating | "skip") => {
      const left = stateRef.current.cards.length - 1;
      swapCards(AWAY[exit], BELOW, 280);
      if (left <= 0) enterFrom.current = null;
      dispatch({ type: "advance", reviewed, pres: present() });
      if (left < REFILL_BELOW) void refill();
    },
    [refill, swapCards],
  );

  const reveal = useCallback(() => {
    const s = stateRef.current;
    if (s.status !== "ready" || s.revealed || s.cards.length === 0 || flipping.current) return;
    // Leave the textarea right away so 1–4 rate instead of typing digits (also during the flip).
    if (document.activeElement === answerRef.current) cardRef.current?.focus({ preventScroll: true });
    const show = (mode: "flip" | "fade") => {
      flipIn.current = mode;
      dispatch({ type: "reveal" });
    };
    const el = flipRef.current;
    if (!el || typeof el.animate !== "function" || prefersReducedMotion()) {
      show("fade");
      return;
    }
    flipping.current = true;
    const out = el.animate(
      [{ transform: "perspective(1400px) rotateY(0deg)" }, { transform: "perspective(1400px) rotateY(90deg)" }],
      { duration: 150, easing: "cubic-bezier(.55,0,1,.45)", fill: "forwards" },
    );
    flipOut.current = out;
    out.onfinish = () => {
      flipping.current = false;
      show("flip");
    };
    out.oncancel = () => {
      flipping.current = false;
    };
  }, []);

  // Second half of the flip, once the answer is rendered; then any rating key pressed meanwhile.
  useLayoutEffect(() => {
    if (!state.revealed) return;
    const queued = queuedRating.current;
    queuedRating.current = null;
    if (queued !== null) void rateRef.current(queued);
    const mode = flipIn.current;
    flipIn.current = null;
    const el = flipRef.current;
    flipOut.current?.cancel();
    flipOut.current = null;
    if (!el || !mode) return;
    if (mode === "flip") {
      el.animate(
        [{ transform: "perspective(1400px) rotateY(-90deg)" }, { transform: "perspective(1400px) rotateY(0deg)" }],
        { duration: 300, easing: "cubic-bezier(.2,.9,.3,1.04)" },
      );
    } else {
      el.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
    }
  }, [state.revealed]);

  const rate = useCallback(
    async (rating: Rating): Promise<void> => {
      const s = stateRef.current;
      const card = s.cards[0];
      const pres = s.pres;
      if (s.status !== "ready" || !s.revealed || !card || !pres) return;
      if (inFlight.current || settled.current.has(pres.id)) return;
      inFlight.current = true;
      setPending(rating);
      ripple(stickyRef.current?.querySelector<HTMLElement>(`[data-rating="${rating}"]`), rating);

      // A retry of the same showing resends the same body (same id, same duration).
      const durationMs =
        lastAttempt.current?.presId === pres.id
          ? lastAttempt.current.durationMs
          : capDuration(performance.now() - pres.shownAt);
      lastAttempt.current = { presId: pres.id, durationMs };

      try {
        const { nextDueAt } = await api<{ nextDueAt: string }>("/api/review", {
          method: "POST",
          json: { clientReviewId: pres.id, cardId: card.cardId, rating, durationMs },
        });
        const due = Date.parse(nextDueAt);
        session.current.queued.delete(card.cardId);
        session.current.rated.set(card.cardId, Number.isFinite(due) ? due : Infinity);
        settled.current.add(pres.id);
        toast.dismiss(RETRY_TOAST);
        setLastRated({ card, clientReviewId: pres.id, rating });
        advance(true, rating);
      } catch (e) {
        switch (classifyReviewError(e)) {
          case "auth":
            break; // ReloginBanner; the card stays for after re-login
          case "gone":
            session.current.queued.delete(card.cardId);
            session.current.skipped.add(card.cardId);
            settled.current.add(pres.id);
            toast("This card no longer exists");
            advance(false, "skip");
            break;
          case "suspended":
            session.current.queued.delete(card.cardId);
            session.current.skipped.add(card.cardId);
            settled.current.add(pres.id);
            toast("Card suspended (leech)");
            advance(false, "skip");
            break;
          case "conflict":
            lastAttempt.current = null;
            dispatch({ type: "newId", pres: { id: crypto.randomUUID(), shownAt: pres.shownAt } });
            toast.error("Not saved. Rate this card again");
            break;
          case "retry":
            toast.error("Your rating wasn't saved", {
              id: RETRY_TOAST,
              description: e instanceof Error ? e.message : undefined,
              duration: 10_000,
              action: {
                label: "Try again",
                onClick: () => {
                  if (stateRef.current.pres?.id === pres.id) void rateRef.current(rating);
                },
              },
            });
            break;
          case "error":
            notifyError(e);
            break;
        }
      } finally {
        inFlight.current = false;
        setPending(null);
      }
    },
    [advance],
  );
  const rateRef = useRef(rate);
  rateRef.current = rate;

  /** Take back the last rating: the server restores the card, which comes back in front, answer hidden. */
  const undo = useCallback(async (): Promise<void> => {
    const last = lastRatedRef.current;
    if (!last || inFlight.current) return;
    inFlight.current = true;
    setUndoing(true);
    try {
      await api("/api/review/undo", { method: "POST", json: { clientReviewId: last.clientReviewId } });
      setLastRated(null);
      const { cards, removed } = unrate(session.current, last.card, stateRef.current.cards);
      queuedRating.current = null;
      swapCards(AWAY.undo, AWAY[last.rating], 340);
      dispatch({ type: "restore", cards, removed, pres: present() });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setLastRated(null);
        toast.error("Can't undo: this card was rated again since");
      } else if (!(e instanceof AuthExpiredError)) {
        notifyError(e);
      }
    } finally {
      inFlight.current = false;
      setUndoing(false);
    }
  }, [swapCards]);
  // The view climbs the well with every card.
  const climbed = useRef(state.done);
  useEffect(() => {
    if (state.total > 0) moveClimb(((state.done - climbed.current) / state.total) * REVIEW_SHARE);
    climbed.current = state.done;
  }, [state.done, state.total]);

  const undoRef = useRef(undo);
  undoRef.current = undo;

  // Keyboard: Space/Enter reveal, 1–4 rate after reveal, U undo the last rating. Typing in the answer box is never hijacked.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || flagOpenRef.current || lessonOpenRef.current) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest("dialog")) return;
      if (t && isTextEntry(t)) {
        if (t === answerRef.current && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          reveal();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isUndoKey(e.key)) {
        if (!e.repeat && lastRatedRef.current) {
          e.preventDefault();
          void undoRef.current();
        }
        return;
      }
      if (!stateRef.current.revealed) {
        if (flipping.current) {
          // Mid-flip: finish it now and apply the rating once the answer is on screen.
          // Space/Enter would otherwise scroll the page or re-press the focused control.
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            return;
          }
          const q = keyRating(e.key);
          if (q !== null) {
            e.preventDefault();
            if (!e.repeat) {
              queuedRating.current = q;
              flipOut.current?.finish();
            }
          }
          return;
        }
        // A focused button handles its own Space/Enter.
        if ((e.key === " " || e.key === "Enter") && !(t && isControl(t))) {
          e.preventDefault();
          reveal();
        }
        return;
      }
      const r = keyRating(e.key);
      if (r === null) return;
      e.preventDefault();
      if (!e.repeat) void rate(r);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reveal, rate]);

  const presId = state.pres?.id;
  useLayoutEffect(() => {
    const enter = enterFrom.current;
    enterFrom.current = null;
    const el = stageRef.current;
    if (!enter || !el || typeof el.animate !== "function") return;
    if (prefersReducedMotion()) el.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    else {
      el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.75 }, { opacity: 1 }], enter.ms);
      el.animate([{ transform: enter.from }, { transform: "none" }], { duration: enter.ms, easing: "cubic-bezier(.2,.8,.3,1)" });
    }
  }, [presId]);

  // New card on screen: back to the top, focus off any button that was just clicked (so Space/Enter cannot
  // click it again), into the answer box when typing mode is on with a keyboard.
  useEffect(() => {
    if (!presId || stateRef.current.cards.length === 0) return;
    window.scrollTo({ top: 0 });
    const typing = typeOpen && window.matchMedia("(pointer: fine)").matches;
    if (typing && answerRef.current) answerRef.current.focus({ preventScroll: true });
    else cardRef.current?.focus({ preventScroll: true });
    // Only on a new showing (typeOpen is read, not a trigger: toggling focuses on its own).
  }, [presId]);

  // Queue drained while a rated card (Again / short learning step) is due soon: refetch when it comes due.
  const waiting = state.status === "ready" && state.cards.length === 0 && state.wakeAt !== null && !state.finished;
  const wakeAt = state.wakeAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!waiting || wakeAt === null) return;
    setNow(Date.now());
    const timer = setTimeout(() => void refill(), Math.max(0, wakeAt - Date.now()));
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      clearTimeout(timer);
      clearInterval(tick);
    };
  }, [waiting, wakeAt, refill]);

  function toggleType() {
    const next = !typeOpen;
    setTypeOpen(next);
    writeTypePref(next);
    if (next) requestAnimationFrame(() => answerRef.current?.focus());
    else cardRef.current?.focus({ preventScroll: true });
  }

  // Swipe after reveal (touch/pen only: a mouse drag keeps selecting text).
  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if (!stateRef.current.revealed || inFlight.current || lessonOpenRef.current || e.pointerType === "mouse" || !e.isPrimary) return;
    if ((e.target as Element).closest("textarea, input, button, a, pre, table, .mermaid-svg")) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, axis: null };
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const ddx = e.clientX - d.x0;
    if (d.axis === null) {
      d.axis = lockAxis(ddx, e.clientY - d.y0);
      if (d.axis === null) return;
      if (d.axis === "y") {
        drag.current = null; // vertical: leave it to scrolling
        return;
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // pointer already gone
      }
      setDragging(true);
    }
    setDx(ddx);
  }

  function endDrag(e: PointerEvent<HTMLElement>, commit: boolean) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    setDragging(false);
    setDx(0);
    const r = commit && d.axis === "x" ? swipeRating(e.clientX - d.x0) : null;
    if (r !== null) void rate(r);
  }

  // ---------------------------------------------------------------------------

  const undoAction = lastRated ? (
    <UndoButton rating={lastRated.rating} busy={undoing} onClick={() => void undo()} />
  ) : null;

  if (state.status === "loading") return <Skeleton />;
  if (state.status === "error") {
    return (
      <Shell>
        <Panel title="Couldn't load your cards.">
          <PrimaryButton onClick={() => setAttempt((n) => n + 1)}>Try again</PrimaryButton>
        </Panel>
      </Shell>
    );
  }

  const card = state.cards[0];
  if (!card) {
    if (state.finished) return <EndScreen reviewed={state.reviewed} arrivedEmpty={state.total === 0} action={undoAction} />;
    if (waiting && wakeAt !== null && !state.refillFailed) {
      return (
        <Shell progress={progress(state)} action={undoAction}>
          <div role="status" className="slab px-5 py-8 text-center">
            <p className="font-display text-lg font-bold">Relearning cards come back in about {minutesUntil(wakeAt, now)} min</p>
            <p className="mt-1 text-sm text-muted">Keep this page open and they'll show up on their own.</p>
            <button type="button" onClick={() => dispatch({ type: "finish" })} className="btn-quiet mt-5 px-6">
              Finish
            </button>
          </div>
        </Shell>
      );
    }
    if (state.refilling) {
      return (
        <Shell progress={progress(state)} action={undoAction}>
          <Panel title="Loading more cards…" />
        </Shell>
      );
    }
    if (state.refillFailed) {
      return (
        <Shell progress={progress(state)} action={undoAction}>
          <Panel title="Couldn't load more cards.">
            <PrimaryButton onClick={() => void refill()}>Try again</PrimaryButton>
          </Panel>
        </Shell>
      );
    }
    return <EndScreen reviewed={state.reviewed} arrivedEmpty={state.total === 0} action={undoAction} />;
  }

  const { revealed } = state;
  const typed = state.typed.trim();
  const frontRender = card.kind === "cloze" ? (revealed ? clozeRevealedHtml : clozeFrontHtml) : markdownToHtml;
  const swipeLabel = dx < 0 ? "Again" : "Good";

  return (
    <Shell progress={progress(state)} action={undoAction}>
      <div ref={stageRef}>
        <div ref={flipRef} className="[transform-origin:50%_40%]">
          <article
            ref={cardRef}
            tabIndex={-1}
            aria-label="Review card"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endDrag(e, true)}
            onPointerCancel={(e) => endDrag(e, false)}
            style={dx !== 0 ? { transform: `translateX(${dx}px) rotate(${dx / 40}deg)` } : undefined}
            className={`slab grain relative touch-pan-y touch-pinch-zoom px-4 pb-5 pt-2 outline-none md:px-7 md:pb-7 ${
              dragging ? "" : "transition-transform duration-200"
            }`}
          >
            <div className="relative flex items-start justify-between gap-2">
              <div className="min-w-0 pt-3 text-[13px] leading-snug [overflow-wrap:anywhere]">
                <p className="font-semibold text-done-text">{card.domainName}</p>
                <p className="text-muted">{card.topicTitle}</p>
              </div>
              <button
                type="button"
                aria-label="Report a problem with this card"
                title="Report a problem"
                onClick={() => setFlagCardId(card.cardId)}
                className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface-2 hover:text-danger"
              >
                <FlagIcon />
              </button>
            </div>

            <Markdown source={card.front} render={frontRender} className="card-face relative mt-2" />

            {card.kind === "produce" && !revealed && (
              <p className="slab-recess relative mt-4 px-3 py-2 text-sm text-muted">Say the Japanese out loud before you flip</p>
            )}

            {!revealed &&
              (typeOpen ? (
                <div className="relative mt-5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="review-answer" className="text-[13px] font-semibold text-muted">
                      Your answer
                    </label>
                    <button
                      type="button"
                      onClick={toggleType}
                      className="-mr-2 min-h-11 px-2 text-[13px] font-medium text-muted hover:text-ink"
                    >
                      Hide typing box
                    </button>
                  </div>
                  <textarea
                    id="review-answer"
                    ref={answerRef}
                    value={state.typed}
                    onChange={(e) => dispatch({ type: "typed", value: e.target.value })}
                    rows={3}
                    placeholder="Type what you remember…"
                    className="field min-h-24 resize-y px-3.5 py-3 text-base leading-relaxed"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <DictateField key={card.cardId} value={state.typed} onText={(value) => dispatch({ type: "typed", value })} />
                    <p className="hidden text-xs text-muted pointer-fine:block">⌘/Ctrl + Enter to show the answer</p>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={toggleType}
                  className="relative -ml-1 mt-4 inline-flex min-h-11 items-center gap-1.5 px-1 text-sm font-medium text-muted hover:text-ink"
                >
                  <PencilIcon />
                  Type your answer
                </button>
              ))}

            {revealed && (
              <div className="relative mt-5 pt-5">
                <svg
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-2 w-full text-line"
                  viewBox="0 0 300 8"
                  preserveAspectRatio="none"
                >
                  <path d="M0 4 Q 37 0 75 4 T 150 4 T 225 4 T 300 4" fill="none" stroke="currentColor" strokeWidth="1.5" />
                </svg>
                <div className={typed ? "grid gap-4 md:grid-cols-2" : ""}>
                  <div className="min-w-0">
                    {typed && <FaceLabel>Answer</FaceLabel>}
                    <Markdown
                      source={card.back}
                      render={markdownToHtml}
                      lang={card.kind === "produce" ? "ja" : undefined}
                      className="card-face"
                    />
                  </div>
                  {typed && (
                    <div className="min-w-0">
                      <FaceLabel>You typed</FaceLabel>
                      <p className="slab-recess whitespace-pre-wrap px-3 py-2.5 text-base leading-relaxed [overflow-wrap:anywhere]">
                        {state.typed.trim()}
                      </p>
                    </div>
                  )}
                </div>
                <GlossList sources={[card.front, card.back]} className="mt-4" />
                {card.extra && <Markdown source={card.extra} render={markdownToHtml} className="card-face-small mt-4" />}
                <button
                  type="button"
                  ref={lessonButtonRef}
                  aria-haspopup="dialog"
                  onClick={() => setLesson({ id: card.topicId, title: card.topicTitle })}
                  className="-mb-2 mt-3 inline-flex min-h-11 items-center text-[13px] font-medium text-muted underline underline-offset-[0.2em] hover:text-ink"
                >
                  Open the lesson
                </button>
              </div>
            )}

            {dx !== 0 && (
              <div
                aria-hidden="true"
                style={{ opacity: Math.min(1, Math.abs(dx) / SWIPE_RATE_PX) }}
                className={`pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[10px_12px_10px_12px] border-2 bg-surface px-2.5 py-1 font-display text-sm font-bold ${
                  dx < 0 ? "border-danger text-danger" : "border-done text-done-text"
                }`}
              >
                {swipeLabel}
              </div>
            )}
          </article>
        </div>
      </div>

      <div
        ref={stickyRef}
        className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+0.75rem)] z-10 mt-4 md:bottom-6"
      >
        {revealed ? (
          <>
            <RatingBar intervals={card.intervals} pending={pending} onRate={(r) => void rate(r)} />
            <p className="mt-2 hidden text-center text-xs text-muted pointer-coarse:block">
              Swipe left for Again, right for Good
            </p>
          </>
        ) : (
          <button
            type="button"
            onClick={reveal}
            aria-keyshortcuts="Space Enter"
            className="btn-primary min-h-14 w-full text-base"
          >
            Show answer
            <kbd className="hidden rounded-md border border-accent-ink/30 px-1.5 font-sans text-[11px] font-medium opacity-80 pointer-fine:inline">
              Space
            </kbd>
          </button>
        )}
      </div>

      <FlagDialog cardId={flagCardId} onClose={() => setFlagCardId(null)} />
      {/* Outside the card: React events bubble through the component tree, so a scroll in the sheet must not reach the
          card's swipe handlers. */}
      <LessonSheet
        topicId={lesson?.id ?? null}
        title={lesson?.title ?? ""}
        onClose={() => setLesson(null)}
        returnFocus={lessonButtonRef}
      />
    </Shell>
  );
}

interface SessionProgress {
  /** The card on screen, counted from 1. */
  at: number;
  done: number;
  total: number;
}

function progress(s: State): SessionProgress {
  return { at: Math.min(s.done + (s.cards.length > 0 ? 1 : 0), s.total), done: s.done, total: s.total };
}

// ---------------------------------------------------------------------------

/** GET /api/progress/heatmap item (only the fields used here). */
interface HeatmapDayCount {
  day: string;
  reviews: number;
}

function EndScreen({ reviewed, arrivedEmpty, action }: { reviewed: number; arrivedEmpty: boolean; action?: ReactNode }) {
  const [plan, setPlan] = useState<TodayPlan>();
  const [serverDone, setServerDone] = useState<number>();

  // "Nothing due" vs "today's cap reached" (the queue answers [] for both), and today's review count from the
  // server (review_log rows of this study day, earlier sessions included).
  useEffect(() => {
    let stale = false;
    Promise.all([api<TodayPlan>("/api/today"), api<{ days: HeatmapDayCount[] }>("/api/progress/heatmap?weeks=1")]).then(
      ([p, heatmap]) => {
        if (stale) return;
        setPlan(p);
        setServerDone(heatmap.days.find((d) => d.day === p.studyDay)?.reviews ?? 0);
      },
      () => {
        // optional hints only: fall back to this session's count
      },
    );
    return () => {
      stale = true;
    };
  }, []);

  const capped = plan !== undefined && plan.reviews.remainingCap === 0 && plan.reviews.due > 0;
  const doneToday = serverDone ?? reviewed;
  const capNote = capped
    ? `You've hit today's review limit${plan.busy ? ` (busy mode: ${BUSY_REVIEW_CAP} cards)` : ""}. ${plan.reviews.due} ${plan.reviews.due === 1 ? "card waits" : "cards wait"} for tomorrow.`
    : null;

  return (
    <Shell action={action}>
      <div role="status" className="slab px-5 pb-8 pt-6 text-center">
        <FrogFinish happy={!arrivedEmpty} />
        {arrivedEmpty ? (
          <p className="mt-3 font-display text-xl font-bold">No cards due</p>
        ) : (
          <>
            <p className="mt-3 font-display text-3xl font-extrabold tracking-tight">Done</p>
            <p className="mt-1 text-[15px] text-muted">
              <span className="font-semibold text-ink">
                <CountUp value={doneToday} />
              </span> {doneToday === 1 ? "card" : "cards"} today
            </p>
          </>
        )}
        {capNote ? (
          <p className="mx-auto mt-3 max-w-sm rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn">{capNote}</p>
        ) : (
          arrivedEmpty && <p className="mt-1 text-sm text-muted">Come back later.</p>
        )}
        <Link to="/" className="btn-primary mt-6 px-6">
          Back to Today
        </Link>
      </div>
    </Shell>
  );
}

function Shell({
  progress,
  action,
  children,
}: {
  progress?: SessionProgress;
  /** Shown beside the title (the Undo button). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <BackLink />
      <header className="mb-3">
        {/* As tall as the Undo button, so the card does not shift when it first appears. */}
        <div className="flex min-h-[42px] items-baseline justify-between gap-3">
          <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Review</h1>
          <div className="flex items-center gap-3">
            {action}
            {progress && progress.total > 0 && (
              <p className="font-display text-base font-bold tabular-nums text-muted">
                <span className="sr-only">Card </span>
                {progress.at}
                <span className="font-medium"> / {progress.total}</span>
              </p>
            )}
          </div>
        </div>
        {progress && progress.total > 0 && (
          <FrogProgress done={progress.done} total={progress.total} />
        )}
      </header>
      {children}
    </section>
  );
}

/** Takes back the last rating (also: U). Names the rating so it is clear what will be undone. */
function UndoButton({ rating, busy, onClick }: { rating: Rating; busy: boolean; onClick: () => void }) {
  const label = RATINGS.find((r) => r.rating === rating)?.label ?? "";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-keyshortcuts="U"
      title={`Undo "${label}" (U)`}
      className="btn-quiet min-h-9! px-3! text-sm"
    >
      <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
      </svg>
      Undo {label}
    </button>
  );
}

function Panel({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="slab px-4 py-6 text-center">
      <p className="text-sm text-muted">{title}</p>
      {children}
    </div>
  );
}

function PrimaryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="btn-primary mt-3">
      {children}
    </button>
  );
}

function FaceLabel({ children }: { children: ReactNode }) {
  return <p className="mb-1.5 text-[13px] font-semibold text-muted">{children}</p>;
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="mb-1 h-11 w-24" />
      <div className="mb-5 h-8 w-32 animate-pulse rounded-lg bg-surface-2" />
      <div className="slab h-56 animate-pulse" />
      <div className="mt-4 h-14 animate-pulse rounded-2xl bg-surface-2" />
    </div>
  );
}
