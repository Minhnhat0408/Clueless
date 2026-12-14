import { describe, expect, it } from "vitest";
import { resolveDomainPrefs } from "../../src/core/domain-prefs";

const domains = [
  { id: "be", lessonsPerDay: 1 },
  { id: "sd", lessonsPerDay: 1 },
  { id: "aws", lessonsPerDay: 2 },
];

describe("resolveDomainPrefs", () => {
  it("uses each domain's default when there are no rows", () => {
    const m = resolveDomainPrefs(domains, []);
    expect([...m.keys()]).toEqual(["be", "sd", "aws"]);
    expect(m.get("be")).toEqual({ enabled: true, lessonsPerDay: 1 });
    expect(m.get("aws")).toEqual({ enabled: true, lessonsPerDay: 2 });
  });

  it("a disabled row turns the domain off but keeps the default lessons/day", () => {
    const m = resolveDomainPrefs(domains, [{ domainId: "sd", enabled: 0, lessonsPerDay: null }]);
    expect(m.get("sd")).toEqual({ enabled: false, lessonsPerDay: 1 });
    expect(m.get("be")).toEqual({ enabled: true, lessonsPerDay: 1 });
  });

  it("a row overrides lessons/day; rows for unknown domains are ignored", () => {
    const m = resolveDomainPrefs(domains, [
      { domainId: "aws", enabled: 1, lessonsPerDay: 3 },
      { domainId: "zz", enabled: 1, lessonsPerDay: 5 },
    ]);
    expect(m.get("aws")).toEqual({ enabled: true, lessonsPerDay: 3 });
    expect(m.has("zz")).toBe(false);
    expect(m.size).toBe(3);
  });

  it("allows 0 lessons/day as an explicit override", () => {
    const m = resolveDomainPrefs(domains, [{ domainId: "aws", enabled: 1, lessonsPerDay: 0 }]);
    expect(m.get("aws")!.lessonsPerDay).toBe(0);
  });

  it.each([null, -1, 1.5, Number.NaN])("invalid lessonsPerDay %s falls back to the default", (bad) => {
    const m = resolveDomainPrefs(domains, [{ domainId: "aws", enabled: 1, lessonsPerDay: bad }]);
    expect(m.get("aws")).toEqual({ enabled: true, lessonsPerDay: 2 });
  });
});
