import { toast } from "sonner";
import { AuthExpiredError } from "./api";

/** Toast an API/user-facing error. Session expiry is handled by the global ReloginBanner, so it is skipped. */
export function notifyError(e: unknown): void {
  if (e instanceof AuthExpiredError) return;
  toast.error(e instanceof Error && e.message ? e.message : "Something went wrong");
}
