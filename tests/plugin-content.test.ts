import { describe, expect, it } from "vitest";
import { applyCommentPatch, applyPostPatch } from "../src/worker/plugins/patch";

describe("applyPostPatch", () => {
  it("keeps whitelisted fields and drops everything else", () => {
    const result = applyPostPatch({
      title: "  新标题  ",
      excerpt: "摘要",
      status: "published",
      author_id: 1,
      evil: "x",
    });
    expect(result.fields).toEqual({ title: "新标题", excerpt: "摘要" });
    expect(result.applied.sort()).toEqual(["excerpt", "title"]);
    expect(result.ignored).toEqual([]);
  });

  it("rejects over-long or wrong-typed values", () => {
    const result = applyPostPatch({
      title: "x".repeat(201),
      slug: 42,
      content_md: "body",
      seo_keywords: "a,b",
    });
    expect(result.fields).toEqual({ content_md: "body", seo_keywords: "a,b" });
    expect(result.ignored.sort()).toEqual(["slug", "title"]);
  });

  it("normalises tags", () => {
    const result = applyPostPatch({ tags: [" news ", "news", "ai"] });
    expect(result.fields.tags).toEqual(["news", "ai"]);
    expect(applyPostPatch({ tags: ["ok", 3] }).ignored).toEqual(["tags"]);
    expect(applyPostPatch({ tags: new Array(21).fill("t") }).ignored).toEqual(["tags"]);
  });

  it("ignores non-object patches", () => {
    expect(applyPostPatch("nope").fields).toEqual({});
    expect(applyPostPatch(null).fields).toEqual({});
    expect(applyPostPatch(["a"]).fields).toEqual({});
  });
});

describe("applyCommentPatch", () => {
  it("allows status, content and author name only", () => {
    const result = applyCommentPatch({
      status: "spam",
      content: "已清洗的内容",
      author_name: "访客",
      post_id: 99,
    });
    expect(result.fields).toEqual({ status: "spam", content: "已清洗的内容", author_name: "访客" });
    expect(result.applied.sort()).toEqual(["author_name", "content", "status"]);
  });

  it("rejects unknown statuses and over-long content", () => {
    const result = applyCommentPatch({ status: "deleted", content: "x".repeat(5001) });
    expect(result.fields).toEqual({});
    expect(result.ignored.sort()).toEqual(["content", "status"]);
  });
});
