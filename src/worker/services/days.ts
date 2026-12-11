import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { dayFlags } from "../db/schema";

/** Busy mode (FR14) flag for the user's study day. */
export async function isBusy(db: D1Database, userId: number, day: string): Promise<boolean> {
  const [row] = await drizzle(db)
    .select({ busy: dayFlags.busy })
    .from(dayFlags)
    .where(and(eq(dayFlags.userId, userId), eq(dayFlags.studyDay, day)));
  return row?.busy === 1;
}
