import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import type { ThemePackage } from "../src/shared/theme";
import { renderThemeTemplate } from "../src/worker/theme/engine";

/**
 * The built-in themes ship as templates stored in D1, so a template typo would
 * only surface as a 500 on the real site. These tests read the theme directory
 * from disk (same content `theme/builtin.ts` bundles) and render the home page.
 */
function loadTheme(id: "default" | "paper"): ThemePackage {
  const root = join("themes", id);
  const manifest = JSON.parse(readFileSync(join(root, "theme.json"), "utf8")) as ThemePackage;
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(root, path).split("\\").join("/")] = readFileSync(path, "utf8");
    }
  };
  walk(join(root, "templates"));
  walk(join(root, "assets"));
  return { ...manifest, files };
}

function homeContext(overrides: { heroImages?: string[]; favicon?: string } = {}) {
  const heroImages = overrides.heroImages ?? [];
  return {
    site: {
      title: "EdgePress Test",
      description: "描述",
      url: "https://blog.example.com",
      origin: "https://blog.example.com",
      language: "zh-CN",
      footer_text: "页脚",
      footer_note: "",
      year: 2026,
      menu: [
        { label: "首页", url: "/", active: true },
        { label: "搜索", url: "/search", active: false },
      ],
      post_count: 1,
      category_count: 1,
      total_views: 10,
      initialized: true,
      favicon: overrides.favicon ?? "",
    },
    meta: {
      title: "EdgePress Test",
      description: "描述",
      keywords: "",
      canonical: "https://blog.example.com/",
      ogImage: "",
      type: "website",
      robots: "",
      jsonLd: "",
    },
    request: { path: "/", origin: "https://blog.example.com", query: {} },
    theme: {
      id: "default",
      name: "Default",
      version: "1.0.0",
      // The home banner lives in the theme config, not in site settings.
      settings: { heroImages },
      config: { heroImages },
      vars: "",
      styleUrl: "/theme.css",
    },
    categories: [],
    tags: [],
    extraHead: "",
    extraFooter: "",
    bodyClass: "",
    year: 2026,
    posts: [],
    featured: [],
    pagination: { page: 1, totalPages: 1, prevUrl: null, nextUrl: null, pages: [] },
    page_title: "",
  };
}

describe("built-in theme rendering", () => {
  it("renders the hero card when the theme has no banner images", () => {
    const html = renderThemeTemplate(loadTheme("default"), "index", homeContext());
    expect(html).toContain("EdgePress Test");
    expect(html).toContain("hero-card");
    expect(html).not.toContain("data-hero-carousel");
  });

  it("replaces the hero with a static banner that keeps the hero copy", () => {
    const html = renderThemeTemplate(
      loadTheme("default"),
      "index",
      homeContext({ heroImages: ["https://cdn.example.com/a.jpg"] }),
    );
    expect(html).toContain('data-hero-carousel data-count="1"');
    expect(html).toContain("https://cdn.example.com/a.jpg");
    expect(html).not.toContain("hero-card");
    expect(html).not.toContain("hero-dots");
    // The banner overlay must still show title, description and the CTA.
    expect(html).toContain("hero-banner-overlay");
    expect(html).toContain("EdgePress Test");
    expect(html).toContain("描述");
    expect(html).toContain("开始阅读");
  });

  it("turns the banner into a carousel for multiple images", () => {
    const html = renderThemeTemplate(
      loadTheme("default"),
      "index",
      homeContext({ heroImages: ["/media/a.jpg", "/media/b.jpg", "/media/c.jpg"] }),
    );
    expect(html).toContain('data-count="3"');
    expect(html.match(/data-hero-slide/g)).toHaveLength(3);
    expect(html).not.toContain("hero-card");
  });

  it("uses the configured favicon and falls back to the built-in one", () => {
    const custom = renderThemeTemplate(loadTheme("default"), "index", homeContext({ favicon: "/media/icon.png" }));
    expect(custom).toContain('rel="icon" href="/media/icon.png"');
    expect(custom).toContain('rel="apple-touch-icon" href="/media/icon.png"');
    const fallback = renderThemeTemplate(loadTheme("default"), "index", homeContext());
    expect(fallback).toContain('rel="icon" href="/favicon.svg"');
  });

  it("replaces the paper hero with a banner that keeps the editorial copy", () => {
    const html = renderThemeTemplate(loadTheme("paper"), "index", homeContext({ heroImages: ["/media/paper.jpg"] }));
    expect(html).toContain("p-mobile-nav");
    expect(html).toContain("data-nav-toggle");
    expect(html).toContain("data-hero-carousel");
    expect(html).toContain("/media/paper.jpg");
    expect(html).not.toContain('class="p-hero"');
    expect(html).toContain("p-banner-overlay");
    expect(html).toContain("EdgePress Test");
    expect(html).toContain("篇文章");
  });
});
