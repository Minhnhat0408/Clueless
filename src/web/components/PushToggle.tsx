import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "../api";
import { urlBase64ToUint8Array } from "../base64url";
import { notifyError } from "../errors";

/**
 * "Turn on reminders" / "Turn off reminders" (FR11): subscribes this device to Web Push reminders.
 * Self-contained; mounted by the Settings page.
 *
 * iPhone/iPad: push exists only in the Home-Screen app (iOS 16.4+), so Safari tabs get a hint instead.
 * Permission is requested only from the button click (Safari requires a user gesture), and the VAPID key is
 * fetched up front so nothing awaits the network before `requestPermission()` / `subscribe()`.
 */

type Status =
  | "checking"
  | "ios-install" // iOS Safari tab: must add to Home Screen first
  | "unsupported"
  | "no-sw" // service worker not registered (dev server / first load)
  | "denied"
  | "off"
  | "on";

const IOS_HINT = "On iPhone: Add to Home Screen, then open the app from there to turn on reminders";

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function getRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  return navigator.serviceWorker.getRegistration();
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
}

function toBody(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } {
  const json = sub.toJSON();
  return { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } };
}

/** Server error codes → Vietnamese; other errors pass through to notifyError unchanged. */
function pushError(e: unknown): unknown {
  if (e instanceof ApiError && e.message === "push_config") return new ApiError(e.status, "Reminders are not set up on the server");
  return e;
}

function initialStatus(): Status {
  if (isIos() && !isStandalone()) return "ios-install";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "checking";
}

export function PushToggle() {
  const [status, setStatus] = useState<Status>(initialStatus);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    if (status !== "checking") return;
    let cancelled = false;
    void (async () => {
      // Prefetch the key; a failure here is retried (and reported) by the click.
      api<{ publicKey: string }>("/api/push/key")
        .then((r) => {
          keyRef.current = urlBase64ToUint8Array(r.publicKey);
        })
        .catch(() => {});
      try {
        const reg = await getRegistration();
        if (cancelled) return;
        if (!reg) return setStatus("no-sw");
        const sub = await reg.pushManager.getSubscription();
        if (cancelled) return;
        if (sub && Notification.permission === "granted") {
          setStatus("on");
          // Re-sync silently (upsert): keeps the server row in step after a restore or a new login.
          void api("/api/push/subscribe", { method: "POST", json: toBody(sub) }).catch(() => {});
        } else {
          setStatus("off");
        }
      } catch (e) {
        if (cancelled) return;
        notifyError(e);
        setStatus("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status]);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      // First await in the click handler: keeps the user gesture Safari requires.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await getRegistration();
      if (!reg) return setStatus("no-sw");
      const key = keyRef.current ?? urlBase64ToUint8Array((await api<{ publicKey: string }>("/api/push/key")).publicKey);
      keyRef.current = key;

      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe(); // server key rotated: the old subscription can never be used
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });

      try {
        await api("/api/push/subscribe", { method: "POST", json: toBody(sub) });
      } catch (e) {
        await sub.unsubscribe().catch(() => {}); // keep browser and server in agreement
        throw e;
      }
      setStatus("on");
      toast.success("Reminders on");
    } catch (e) {
      // API errors carry their own message; browser errors (subscribe/permission) get a generic one.
      notifyError(e instanceof ApiError ? pushError(e) : new Error("Couldn't turn on reminders"));
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const sub = await (await getRegistration())?.pushManager.getSubscription();
      if (sub) {
        try {
          await api("/api/push/subscribe", { method: "DELETE", json: { endpoint: sub.endpoint } });
        } finally {
          // Even if the server call failed: the push service then answers 410 and the cron drops the row.
          await sub.unsubscribe();
        }
      }
      setStatus("off");
      toast.success("Reminders off");
    } catch (e) {
      notifyError(pushError(e));
      // Show what the browser actually has now (the unsubscribe in `finally` may have succeeded).
      try {
        const still = await (await getRegistration())?.pushManager.getSubscription();
        setStatus(still ? "on" : "off");
      } catch {
        // keep the current status
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const text: Record<Status, string> = {
    checking: "Checking…",
    "ios-install": IOS_HINT,
    unsupported: "This browser doesn't support push notifications.",
    "no-sw": "The app isn't ready yet (no service worker). Reload the page and try again.",
    denied: "Notifications are blocked. Allow them in your browser or phone settings.",
    off: "Off. Reminders come at 9:00 and 21:00 (Japan time), Monday–Friday.",
    on: "On for this device: Monday–Friday, a summary of the day at 9:00 and a nudge at 21:00 if you haven't reviewed (Japan time).",
  };
  const canToggle = status === "on" || status === "off";

  return (
    <div className="slab grain flex items-center gap-3 px-4 py-4 sm:px-6">
      <div className="relative min-w-0 flex-1">
        <h2 className="text-lg font-bold">Reminders</h2>
        <p role="status" className="mt-0.5 text-sm text-muted">
          {text[status]}
        </p>
      </div>
      {canToggle && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void (status === "on" ? disable() : enable())}
          className={`relative shrink-0 px-4 ${status === "on" ? "btn-quiet" : "btn-primary"}`}
        >
          {status === "on" ? "Turn off reminders" : "Turn on reminders"}
        </button>
      )}
    </div>
  );
}
