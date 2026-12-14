import { describe, expect, it } from "vitest";
import { libraryTopicId } from "../../src/web/lessonLinks";

describe("libraryTopicId", () => {
  it("reads the topic id of a library lesson link", () => {
    expect(libraryTopicId("/library/jp-biz-01-konnen-tsutaeru")).toBe("jp-biz-01-konnen-tsutaeru");
    expect(libraryTopicId("/library/be-01-database-indexes/")).toBe("be-01-database-indexes");
    expect(libraryTopicId("/library/be-01#cards")).toBe("be-01");
  });

  it("decodes an encoded id", () => {
    expect(libraryTopicId("/library/a%20b")).toBe("a b");
  });

  it("ignores everything that is not a single lesson", () => {
    expect(libraryTopicId("/library")).toBeNull();
    expect(libraryTopicId("/library?view=graph")).toBeNull();
    expect(libraryTopicId("/library/a/b")).toBeNull();
    expect(libraryTopicId("/review")).toBeNull();
    expect(libraryTopicId("https://example.com/library/x")).toBeNull();
    expect(libraryTopicId("/library/%E0%A4%A")).toBeNull();
  });
});
