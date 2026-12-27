import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ALLOWED_IMAGE_HOSTS } from "../../src/core/image-hosts";

it("the Content-Security-Policy allows exactly the image hosts lessons may use, and no inline script", () => {
  const policy = /Content-Security-Policy: (.*)/.exec(readFileSync("public/_headers", "utf8"))![1]!;
  const directive = (name: string) => policy.split("; ").find((d) => d.startsWith(`${name} `))!.split(" ").slice(1);
  expect(directive("img-src")).toEqual(["'self'", "data:", "blob:", ...ALLOWED_IMAGE_HOSTS.map((h) => `https://${h}`)]);
  expect(directive("script-src")).toEqual(["'self'"]);
});
