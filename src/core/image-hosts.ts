/**
 * Remote images a lesson may hotlink: official AWS documentation diagrams only. Pure (no DOM, no Node): the
 * lesson sanitiser, the content validator and `scripts/check-images.ts` all use it.
 */
export const ALLOWED_IMAGE_HOSTS: readonly string[] = ["docs.aws.amazon.com", "d1.awsstatic.com", "d2908q01vomqb2.cloudfront.net"];

/** True for an `https:` URL on exactly one of ALLOWED_IMAGE_HOSTS: no userinfo, no explicit port, no subdomain wildcard. */
export function isAllowedRemoteImage(src: string): boolean {
  // Absolute https only: rejects protocol-relative `//host/…`, `http:`, `data:`, `javascript:` and relative paths.
  if (!/^https:\/\//i.test(src)) return false;
  // An explicit port (even the default :443, which URL would normalise away), or userinfo (which holds a ":" or "@").
  if (/[:@]/.test(/^https:\/\/([^/?#]*)/i.exec(src)![1]!)) return false;
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return false;
  return ALLOWED_IMAGE_HOSTS.includes(url.hostname.toLowerCase());
}
