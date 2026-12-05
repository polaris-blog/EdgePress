import { describe, expect, it } from "vitest";
import {
  escapeLike,
  excerptFromMarkdown,
  isProbePath,
  readingTime,
  slugify,
  uniqueSlug,
} from "../src/worker/lib/text";

describe("text utilities", () => {
  it("slugifies ASCII and keeps CJK characters", () => {
    expect(slugify("Hello World!")).toBe("hello-world");
    expect(slugify("边缘 计算")).toBe("边缘-计算");
    expect(slugify("---")).toMatch(/^entry-/);
  });

  it("deduplicates slugs", () => {
    expect(uniqueSlug("post", [])).toBe("post");
    expect(uniqueSlug("post", ["post"])).toBe("post-2");
    expect(uniqueSlug("post", ["post", "post-2"])).toBe("post-3");
  });

  it("builds excerpts without markdown syntax", () => {
    const excerpt = excerptFromMarkdown("# Title\n\n**Bold** [link](https://x.com) `code`", 40);
    expect(excerpt).toContain("Title");
    expect(excerpt).not.toContain("**");
    expect(excerpt).not.toContain("https://");
  });

  it("estimates reading time", () => {
    expect(readingTime("")).toBe(1);
    expect(readingTime("中".repeat(1200))).toBeGreaterThanOrEqual(3);
  });

  it("escapes LIKE wildcards so searches stay literal", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("c\\d")).toBe("c\\\\d");
    expect(escapeLike("plain")).toBe("plain");
  });

  it("recognises scanner probe paths without hitting the database", () => {
    for (const probe of ["wp-login.php", ".env", "backup.zip", "config.yml", "a..b", "x\u0000y", ""]) {
      expect(isProbePath(probe), probe).toBe(true);
    }
    // Real slugs (ASCII, Chinese, hyphens, underscores) must keep working.
    for (const slug of ["hello-world", "边缘-计算", "v1", "post_2024", "关于"]) {
      expect(isProbePath(slug), slug).toBe(false);
    }
  });
});
