/** What the frog does when tapped (pages/Today.tsx); frogTap.ts plays it. No DOM here, so it can be tested. */
export type Trick = "hop" | "spin" | "fly" | "bounce";

const TRICKS: readonly Trick[] = ["hop", "spin", "fly", "bounce"];
export const TRICK_SAYS: Record<Trick, string> = { hop: "Ribbit", spin: "Whee!", fly: "Gulp", bounce: "Boing" };

/** The first tap always hops; after that anything but the same trick twice in a row. */
export function nextTrick(prev: Trick | null, random: number = Math.random()): Trick {
  if (!prev) return "hop";
  const rest = TRICKS.filter((t) => t !== prev);
  return rest[Math.min(rest.length - 1, Math.floor(random * rest.length))]!;
}
