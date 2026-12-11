import { useEffect, useState } from "react";
import { onAuthExpired } from "../api";

/**
 * Shown when any API call detects an expired Cloudflare Access session. "Đăng nhập lại" does a top-level
 * navigation to /api/login: Access intercepts it at the edge, re-authenticates, and the Worker bounces to "/".
 */
export function ReloginBanner() {
  const [expired, setExpired] = useState(false);
  useEffect(() => onAuthExpired(() => setExpired(true)), []);
  if (!expired) return null;
  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-50 border-b border-line bg-warn-soft px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] shadow-sm"
    >
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        <p className="flex-1 text-sm font-medium text-ink">Phiên đăng nhập đã hết hạn</p>
        <button
          type="button"
          onClick={() => {
            location.href = "/api/login";
          }}
          className="min-h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink active:opacity-80"
        >
          Đăng nhập lại
        </button>
      </div>
    </div>
  );
}
