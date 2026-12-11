/**
 * base64url (or standard base64, padded or not) → bytes. Used for the VAPID public key handed to
 * `pushManager.subscribe({ applicationServerKey })`. Pure module (no DOM): the node test project imports it.
 */
export function urlBase64ToUint8Array(input: string): Uint8Array<ArrayBuffer> {
  const b64 = input.trim().replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, "");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
