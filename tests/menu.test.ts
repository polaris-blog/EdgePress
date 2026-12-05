import { describe, expect, it } from "vitest";
import { MENU_ITEM_LIMIT, normalizeMenuUrl, sanitizeMenu } from "../src/worker/lib/menu";

describe("navigation menu", () => {
  it("accepts site paths and explicit web/mailto targets", () => {
    expect(normalizeMenuUrl("/")).toBe("/");
    expect(normalizeMenuUrl("/archive")).toBe("/archive");
    expect(normalizeMenuUrl(" https://example.com/x ")).toBe("https://example.com/x");
    expect(normalizeMenuUrl("mailto:hi@example.com")).toBe("mailto:hi@example.com");
  });

  it("rejects script, data and protocol-relative URLs", () => {
    for (const url of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "//evil.example",
      "",
      "   ",
      "example.com",
    ]) {
      expect(normalizeMenuUrl(url), url).toBeNull();
    }
  });

  it("drops invalid entries and caps the label length", () => {
    const items = sanitizeMenu([
      { label: " 首页 ", url: "/" },
      { label: "", url: "/empty" },
      { label: "坏链接", url: "javascript:alert(1)" },
      { label: "外面", url: "https://example.com" },
      { label: "x".repeat(100), url: "/long" },
      "not-an-object",
      null,
    ]);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({ label: "首页", url: "/" });
    expect(items[1]).toEqual({ label: "外面", url: "https://example.com" });
    expect(items[2].label).toHaveLength(40);
  });

  it("caps the number of items", () => {
    const many = Array.from({ length: MENU_ITEM_LIMIT + 5 }, (_, i) => ({
      label: `项 ${i}`,
      url: `/p/${i}`,
    }));
    expect(sanitizeMenu(many)).toHaveLength(MENU_ITEM_LIMIT);
    expect(sanitizeMenu("nope")).toEqual([]);
  });
});
