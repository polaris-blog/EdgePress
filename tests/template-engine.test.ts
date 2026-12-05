import { describe, expect, it } from "vitest";
import { renderThemeTemplate } from "../src/worker/theme/engine";
import type { ThemePackage } from "../src/shared/theme";

function theme(files: Record<string, string>, templates: Record<string, string>): ThemePackage {
  return {
    id: "test",
    name: "Test",
    version: "1.0.0",
    description: "",
    author: "",
    minVersion: "1.0.0",
    templates,
    files,
    settings: {},
    defaults: {},
  };
}

describe("template engine", () => {
  it("escapes variables by default and supports raw output", () => {
    const t = theme(
      { "index.html": `<h1>{{ title }}</h1>{{{ html }}}` },
      { index: "index.html" },
    );
    const html = renderThemeTemplate(t, "index", {
      title: `<script>alert(1)</script>`,
      html: `<strong>safe</strong>`,
    });
    expect(html).toBe(
      `<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1><strong>safe</strong>`,
    );
  });

  it("supports if / elif / else and truthiness", () => {
    const t = theme(
      {
        "index.html": `{% if count > 2 %}many{% elif count == 2 %}two{% else %}few{% endif %}`,
      },
      { index: "index.html" },
    );
    expect(renderThemeTemplate(t, "index", { count: 5 })).toBe("many");
    expect(renderThemeTemplate(t, "index", { count: 2 })).toBe("two");
    expect(renderThemeTemplate(t, "index", { count: 0 })).toBe("few");
  });

  it("iterates with loop metadata and else fallback", () => {
    const t = theme(
      {
        "index.html": `{% for item in items %}{{ loop.index }}:{{ item.name }}{% if not loop.last %},{% endif %}{% else %}empty{% endfor %}`,
      },
      { index: "index.html" },
    );
    expect(renderThemeTemplate(t, "index", { items: [{ name: "a" }, { name: "b" }] })).toBe("1:a,2:b");
    expect(renderThemeTemplate(t, "index", { items: [] })).toBe("empty");
  });

  it("applies filters and defaults", () => {
    const t = theme(
      {
        "index.html": `{{ missing | default: "匿名" }}|{{ name | upper }}|{{ text | truncate: 4 }}`,
      },
      { index: "index.html" },
    );
    expect(renderThemeTemplate(t, "index", { name: "edge", text: "abcdefgh" })).toBe("匿名|EDGE|abcd…");
  });

  it("resolves inheritance, blocks and includes", () => {
    const t = theme(
      {
        "layout.html": `<html><body>{% include "header.html" %}{% block content %}default{% endblock %}</body></html>`,
        "header.html": `<header>{{ site }}</header>`,
        "page.html": `{% extends "layout.html" %}{% block content %}<main>{{ body }}</main>{% endblock %}`,
      },
      { layout: "layout.html", page: "page.html" },
    );
    const html = renderThemeTemplate(t, "page", { site: "EdgePress", body: "Hello" });
    expect(html).toBe(`<html><body><header>EdgePress</header><main>Hello</main></body></html>`);
  });

  it("supports nested set and dot paths", () => {
    const t = theme(
      {
        "index.html": `{% set label = user.profile.name %}{{ label }}{{ user.missing.deep | default: "?" }}`,
      },
      { index: "index.html" },
    );
    expect(renderThemeTemplate(t, "index", { user: { profile: { name: "Ada" } } })).toBe("Ada?");
  });

  it("falls back to index for missing optional templates", () => {
    const t = theme({ "index.html": `fallback` }, { index: "index.html" });
    expect(renderThemeTemplate(t, "search", {})).toBe("fallback");
  });

  it("throws a helpful error for unknown filters", () => {
    const t = theme({ "index.html": `{{ value | nope }}` }, { index: "index.html" });
    expect(() => renderThemeTemplate(t, "index", { value: 1 })).toThrow(/未知过滤器/);
  });

  it("bounds recursive includes instead of overflowing the stack", () => {
    const t = theme({ "index.html": `{% include "index.html" %}` }, { index: "index.html" });
    expect(() => renderThemeTemplate(t, "index", {})).toThrow(/模板嵌套过深/);
  });
});
