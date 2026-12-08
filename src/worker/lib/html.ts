import { Marked } from "marked";
import type { LanguageFn } from "highlight.js";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import sanitizeHtml from "sanitize-html";
import { readingTimeFromText, excerptFromMarkdown, slugify, stripHtml } from "./text";

/**
 * `highlight.js/lib/common` ships 37 grammars (~160KB minified) in every cold
 * start. Registering the languages a blog actually uses keeps the worker
 * bundle at ~90KB for the same feature set; unknown languages fall back to
 * escaped plain text either way.
 */
const GRAMMARS: Record<string, LanguageFn> = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  go,
  ini,
  java,
  javascript,
  json,
  markdown,
  php,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
};
for (const [name, grammar] of Object.entries(GRAMMARS)) hljs.registerLanguage(name, grammar);

const ALIASES: Record<string, string[]> = {
  javascript: ["js", "jsx", "mjs", "cjs"],
  typescript: ["ts", "tsx"],
  bash: ["sh", "shell", "zsh", "console"],
  xml: ["html", "svg", "vue"],
  markdown: ["md"],
  python: ["py"],
  rust: ["rs"],
  yaml: ["yml"],
  csharp: ["cs"],
  cpp: ["c++"],
  ini: ["toml"],
};
for (const [language, aliases] of Object.entries(ALIASES)) {
  hljs.registerAliases(aliases, { languageName: language });
}

const NEEDS_ESCAPE = /[&<>"]/;

function escapeHtml(value: string): string {
  // RSS/Sitemap canonicalise thousands of URLs per build: most need no escape.
  if (!NEEDS_ESCAPE.test(value)) return value;
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const marked = new Marked({ gfm: true, breaks: false });

marked.use({
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? "").trim().split(/\s+/)[0] || "plaintext";
      let highlighted: string;
      try {
        highlighted = hljs.getLanguage(language)
          ? hljs.highlight(text, { language, ignoreIllegals: true }).value
          : escapeHtml(text);
      } catch {
        highlighted = escapeHtml(text);
      }
      return `<div class="code-block"><div class="code-lang">${escapeHtml(language)}<button type="button" class="code-copy" data-copy aria-label="复制代码">复制</button></div><pre><code class="hljs language-${escapeHtml(language)}">${highlighted}</code></pre></div>`;
    },
    heading({ tokens, depth }) {
      const text = tokens.map((t) => t.raw).join("");
      // Parse the heading inline content once; it used to be parsed twice (id +
      // body), doubling the inline tokenizer work for every heading.
      const inline = marked.parseInline(text) as string;
      const id = slugify(stripHtml(inline));
      return `<h${depth} id="${escapeHtml(id)}">${inline}</h${depth}>`;
    },
    image({ href, title, text }) {
      return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text ?? "")}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy" decoding="async" />`;
    },
  },
});

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "strong", "b", "em", "i", "u", "s", "del",
    "blockquote", "pre", "code", "span", "div", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead",
    "tbody", "tfoot", "tr", "th", "td", "a", "img", "figure", "figcaption", "video", "source",
    "audio", "iframe", "sup", "sub", "mark", "small", "abbr", "kbd", "input", "button",
  ],
  allowedAttributes: {
    "*": ["class", "id", "title", "dir", "lang"],
    a: ["href", "name", "target", "rel", "download"],
    img: ["src", "alt", "width", "height", "loading", "decoding"],
    iframe: ["src", "width", "height", "frameborder", "allow", "allowfullscreen", "title", "loading"],
    video: ["src", "poster", "controls", "width", "height", "preload", "muted", "loop", "playsinline"],
    source: ["src", "type", "media"],
    audio: ["src", "controls", "preload"],
    td: ["colspan", "rowspan", "align"],
    th: ["colspan", "rowspan", "align", "scope"],
    code: ["class"],
    span: ["class"],
    div: ["class", "data-copy"],
    input: ["type", "checked", "disabled"],
    button: ["type", "class", "data-copy", "aria-label"],
  },
  allowedClasses: {
    // "hljs-*" is required for the token classes (<span class="hljs-keyword">)
    // that carry every syntax colour; listing only "hljs" stripped them all.
    "*": ["hljs", "hljs-*", "language-*", "code-block", "code-lang", "code-copy", "toc", "task-list-item", "contains-task-list", "math", "katex"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["http", "https", "data"] },
  allowProtocolRelative: false,
  allowedIframeHostnames: [
    "www.youtube.com", "youtube.com", "player.bilibili.com", "player.vimeo.com", "www.youtube-nocookie.com",
  ],
  transformTags: {
    a: (tagName, attribs) => {
      const href = attribs.href ?? "";
      const external = /^https?:\/\//i.test(href);
      return {
        tagName: "a",
        attribs: {
          ...attribs,
          ...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {}),
        },
      };
    },
  },
};

export interface RenderedMarkdown {
  html: string;
  excerpt: string;
  readingTime: number;
  toc: TocItem[];
  text: string;
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

/**
 * Extracts the table of contents from already-rendered HTML.
 *
 * Re-rendering the Markdown just to list the headings costs a full parse,
 * syntax highlighting and sanitisation pass per request, while `content_html`
 * is stored on every save and already contains the `id` attributes.
 */
export function extractToc(html: string): TocItem[] {
  const toc: TocItem[] = [];
  const headingRe = /<h([23])\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/g;
  let match: RegExpExecArray | null;
  while ((match = headingRe.exec(html))) {
    toc.push({ level: Number(match[1]), id: match[2], text: stripHtml(match[3]) });
  }
  return toc;
}

/**
 * Renders untrusted Markdown into sanitized HTML.
 * All HTML produced here is safe to inject with raw template output.
 */
export function renderMarkdown(markdown: string): RenderedMarkdown {
  const raw = marked.parse(markdown ?? "") as string;
  const html = sanitizeHtml(raw, SANITIZE_OPTIONS);
  // One text extraction feeds both the stored plain text and the reading time
  // estimate (the old code stripped the document twice, once per consumer).
  const text = stripHtml(html);
  return {
    html,
    excerpt: excerptFromMarkdown(markdown),
    readingTime: readingTimeFromText(text),
    toc: extractToc(html),
    text,
  };
}

export { escapeHtml };
