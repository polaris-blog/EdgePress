import { describe, expect, it } from "vitest";
import { extractToc, renderMarkdown } from "../src/worker/lib/html";

describe("markdown rendering", () => {
  it("removes scripts and event handlers", () => {
    const result = renderMarkdown(`# Hello\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(2)">`);
    expect(result.html).not.toContain("<script");
    expect(result.html).not.toContain("onerror");
    expect(result.html).toContain("<h1");
  });

  it("adds heading ids and builds a table of contents", () => {
    const result = renderMarkdown(`## 第一节\n\n正文\n\n### 第二节\n\n更多`);
    expect(result.toc).toEqual([
      { level: 2, id: "第一节", text: "第一节" },
      { level: 3, id: "第二节", text: "第二节" },
    ]);
    expect(result.html).toContain('id="第一节"');
  });

  it("renders code blocks with copy controls and highlighting", () => {
    const result = renderMarkdown("```ts\nconst answer = 42;\n```");
    expect(result.html).toContain("code-copy");
    expect(result.html).toContain("language-ts");
    // Token classes carry the colours; the sanitizer used to strip them.
    expect(result.html).toContain('class="hljs-keyword"');
    expect(result.html).toContain('class="hljs-number"');
    expect(result.html).toContain("const");
  });

  it("keeps unknown fence languages as escaped plain text", () => {
    const result = renderMarkdown("```brainfuck\n+++<script>\n```");
    expect(result.html).not.toContain("<script");
    expect(result.html).toContain("+++");
  });

  it("keeps tables and strips unsafe iframes", () => {
    const result = renderMarkdown(
      `| a | b |\n| - | - |\n| 1 | 2 |\n\n<iframe src="https://evil.example/x"></iframe>`,
    );
    expect(result.html).toContain("<table>");
    expect(result.html).not.toContain("evil.example");
  });

  it("computes reading time and excerpt", () => {
    const result = renderMarkdown(`## 标题\n\n${"云".repeat(900)}`);
    expect(result.readingTime).toBeGreaterThanOrEqual(2);
    expect(result.excerpt.length).toBeGreaterThan(10);
  });

  it("renders external links with safe rel attributes", () => {
    const result = renderMarkdown(`[EdgePress](https://example.com)`);
    expect(result.html).toContain('rel="noopener noreferrer nofollow"');
    expect(result.html).toContain('target="_blank"');
  });
});

describe("extractToc", () => {
  it("matches the TOC of a fresh render when reading stored HTML", () => {
    const markdown = `## 第一节\n\n正文\n\n### 第二节\n\n\`\`\`ts\nconst a = 1;\n\`\`\`\n\n#### 第三节`;
    const rendered = renderMarkdown(markdown);
    expect(extractToc(rendered.html)).toEqual(rendered.toc);
    expect(rendered.toc).toHaveLength(2);
  });

  it("returns an empty list for HTML without headings", () => {
    expect(extractToc("<p>no headings</p>")).toEqual([]);
    expect(extractToc("")).toEqual([]);
  });
});
