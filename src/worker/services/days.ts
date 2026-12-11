import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { dayFlags } from "../db/schema";

type Db = ReturnType<typeof drizzle>;

/** The user's day_flags row for `day` (unexecuted query). */
export function busyQuery(orm: Db, userId: number, day: string) {
  return orm
    .select({ busy: dayFlags.busy })
    .from(dayFlags)
    .where(and(eq(dayFlags.userId, userId), eq(dayFlags.studyDay, day)));
}

export const busyFromRows = (rows: { busy: number }[]): boolean => rows[0]?.busy === 1;

/** Busy mode (FR14) flag for the user's study day. */
export async function isBusy(db: D1Database, userId: number, day: string): Promise<boolean> {
  return busyFromRows(await busyQuery(drizzle(db), userId, day));
}
