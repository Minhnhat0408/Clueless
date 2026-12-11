import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "../api";
import { urlBase64ToUint8Array } from "../base64url";
import { notifyError } from "../errors";

/**
 * "Bật nhắc học" / "Tắt nhắc học" (FR11): subscribes this device to Web Push reminders.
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

const IOS_HINT = "Trên iPhone: Thêm vào Màn hình chính rồi mở app từ đó để bật nhắc học";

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
  if (e instanceof ApiError && e.message === "push_config") return new ApiError(e.status, "Máy chủ chưa cấu hình nhắc học");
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
      toast.success("Đã bật nhắc học");
    } catch (e) {
      // API errors carry their own message; browser errors (subscribe/permission) get a generic one.
      notifyError(e instanceof ApiError ? pushError(e) : new Error("Không bật được nhắc học"));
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
      toast.success("Đã tắt nhắc học");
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
    checking: "Đang kiểm tra…",
    "ios-install": IOS_HINT,
    unsupported: "Trình duyệt này không hỗ trợ thông báo đẩy.",
    "no-sw": "Ứng dụng chưa sẵn sàng (chưa có service worker) — tải lại trang rồi thử lại.",
    denied: "Thông báo đang bị chặn — bật lại trong cài đặt trình duyệt/điện thoại.",
    off: "Đang tắt. Nhắc lúc 9:00 và 21:00 các ngày trong tuần.",
    on: "Đang bật trên thiết bị này: 9:00 tóm tắt hôm nay, 21:00 nhắc nếu chưa ôn.",
  };
  const canToggle = status === "on" || status === "off";

  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Nhắc học</p>
        <p role="status" className="mt-0.5 text-sm text-muted">
          {text[status]}
        </p>
      </div>
      {canToggle && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void (status === "on" ? disable() : enable())}
          className={
            status === "on"
              ? "min-h-11 shrink-0 rounded-xl border border-line bg-surface-2 px-4 text-sm font-semibold text-ink active:opacity-80 disabled:opacity-50"
              : "min-h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink active:opacity-80 disabled:opacity-50"
          }
        >
          {status === "on" ? "Tắt nhắc học" : "Bật nhắc học"}
        </button>
      )}
    </div>
  );
}
