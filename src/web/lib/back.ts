/**
 * Where a page's back link should go. Arrived from inside the app (react-router gives the first entry of a
 * session the key "default"; history.state.idx counts in-app entries) → step back in history, so a reader who came
 * from a review, a search or another lesson lands where they were. Opened cold (a pasted URL, a reload of the
 * first page, a push notification) → the fixed parent page.
 */
export type BackTarget = { kind: "history"; label: string } | { kind: "link"; to: string; label: string };

export function backTarget(locationKey: string, historyIdx: unknown, parent: { to: string; label: string }): BackTarget {
  const inApp = locationKey !== "default" && (typeof historyIdx !== "number" || historyIdx > 0);
  return inApp ? { kind: "history", label: "Back" } : { kind: "link", ...parent };
}
