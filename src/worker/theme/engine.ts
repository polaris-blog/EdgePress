import type { ThemePackage } from "../../shared/theme";

/* ------------------------------------------------------------------ *
 * A small, safe Liquid-style template engine that runs inside Workers.
 * - No eval / new Function: templates are interpreted as an AST.
 * - Auto-escaping by default; `{{{ }}}` or `| safe` for trusted HTML.
 * - Supports inheritance (extends/block), include, if/elif/else,
 *   for, set, raw, dot paths and filters.
 * ------------------------------------------------------------------ */

type ExprNode =
  | { kind: "literal"; value: unknown }
  | { kind: "path"; parts: (string | number)[] }
  | { kind: "unary"; op: "not" | "-"; value: ExprNode }
  | { kind: "binary"; op: string; left: ExprNode; right: ExprNode }
  | { kind: "member"; object: ExprNode; property: ExprNode }
  | { kind: "filter"; input: ExprNode; name: string; args: ExprNode[] };

type Node =
  | { kind: "text"; value: string }
  | { kind: "output"; expr: ExprNode; raw: boolean }
  | { kind: "if"; branches: { condition: ExprNode; body: Node[] }[]; otherwise: Node[] }
  | { kind: "for"; itemName: string; indexName: string | null; list: ExprNode; body: Node[]; otherwise: Node[] }
  | { kind: "include"; name: ExprNode }
  | { kind: "block"; name: string; body: Node[] }
  | { kind: "set"; name: string; expr: ExprNode }
  | { kind: "extends"; name: ExprNode };

interface Token {
  type: "text" | "output" | "raw" | "tag";
  value: string;
  line: number;
}

/**
 * Parsed templates keyed by the theme package object, not by a
 * `id@version:name` string: the same package instance is reused for a whole
 * render, which removes a string concatenation and hash per include.
 */
let astCache = new Map<ThemePackage, Map<string, { source: string; nodes: Node[] }>>();

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateError";
  }
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const re = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}|\{%([\s\S]*?)%\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let line = 1;
  const countLines = (text: string) => (text.match(/\n/g) ?? []).length;
  while ((match = re.exec(source))) {
    if (match.index > last) {
      const text = source.slice(last, match.index);
      tokens.push({ type: "text", value: text, line });
      line += countLines(text);
    }
    const startLine = line;
    if (match[1] !== undefined) {
      tokens.push({ type: "raw", value: match[1].trim(), line: startLine });
    } else if (match[2] !== undefined) {
      tokens.push({ type: "output", value: match[2].trim(), line: startLine });
    } else {
      tokens.push({ type: "tag", value: (match[3] ?? "").trim(), line: startLine });
    }
    line += countLines(match[0]);
    last = re.lastIndex;
  }
  if (last < source.length) tokens.push({ type: "text", value: source.slice(last), line });
  return tokens;
}

/* ----------------------------- expressions ----------------------------- */

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quote) {
      current += char;
      if (char === quote && input[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth++;
    if (char === ")" || char === "]" || char === "}") depth--;
    if (char === separator && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

class ExprParser {
  private tokens: string[] = [];
  private pos = 0;

  constructor(private readonly input: string) {
    this.tokens = this.lex(input);
  }

  private lex(input: string): string[] {
    const tokens: string[] = [];
    let i = 0;
    while (i < input.length) {
      const char = input[i];
      if (/\s/.test(char)) {
        i++;
        continue;
      }
      if (char === '"' || char === "'") {
        let value = char;
        i++;
        while (i < input.length && input[i] !== char) {
          if (input[i] === "\\" && i + 1 < input.length) {
            value += input[i] + input[i + 1];
            i += 2;
            continue;
          }
          value += input[i];
          i++;
        }
        value += char;
        i++;
        tokens.push(value);
        continue;
      }
      if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(input[i + 1] ?? ""))) {
        let value = char;
        i++;
        while (i < input.length && /[0-9.]/.test(input[i])) {
          value += input[i];
          i++;
        }
        tokens.push(value);
        continue;
      }
      if (/[A-Za-z_$]/.test(char)) {
        let value = char;
        i++;
        while (i < input.length && /[A-Za-z0-9_$]/.test(input[i])) {
          value += input[i];
          i++;
        }
        tokens.push(value);
        continue;
      }
      const two = input.slice(i, i + 2);
      if (["==", "!=", ">=", "<=", "&&", "||"].includes(two)) {
        tokens.push(two);
        i += 2;
        continue;
      }
      tokens.push(char);
      i++;
    }
    return tokens;
  }

  parse(): ExprNode {
    const expr = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new TemplateError(`无法解析表达式：${this.input}`);
    }
    return expr;
  }

  private peek(): string | undefined {
    return this.tokens[this.pos];
  }

  private consume(value?: string): string {
    const token = this.tokens[this.pos];
    if (token === undefined || (value !== undefined && token !== value)) {
      throw new TemplateError(`表达式语法错误：${this.input}`);
    }
    this.pos++;
    return token;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek() === "or" || this.peek() === "||") {
      this.consume();
      left = { kind: "binary", op: "or", left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseNot();
    while (this.peek() === "and" || this.peek() === "&&") {
      this.consume();
      left = { kind: "binary", op: "and", left, right: this.parseNot() };
    }
    return left;
  }

  private parseNot(): ExprNode {
    if (this.peek() === "not") {
      this.consume();
      return { kind: "unary", op: "not", value: this.parseNot() };
    }
    return this.parseComparison();
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (["==", "!=", ">", "<", ">=", "<=", "in"].includes(this.peek() ?? "")) {
      const op = this.consume();
      left = { kind: "binary", op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseUnary();
    while (["+", "-"].includes(this.peek() ?? "")) {
      const op = this.consume();
      left = { kind: "binary", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    if (this.peek() === "-") {
      this.consume();
      return { kind: "unary", op: "-", value: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): ExprNode {
    let node = this.parsePrimary();
    while (true) {
      const token = this.peek();
      if (token === ".") {
        this.consume();
        const prop = this.consume();
        if (node.kind === "path") node.parts.push(prop);
        else node = { kind: "path", parts: [prop] };
      } else if (token === "[") {
        this.consume();
        const index = this.parseOr();
        this.consume("]");
        if (node.kind === "path" && index.kind === "literal") node.parts.push(index.value as string | number);
        else node = { kind: "member", object: node, property: index };
      } else {
        break;
      }
    }
    return node;
  }

  private parsePrimary(): ExprNode {
    const token = this.peek();
    if (token === undefined) throw new TemplateError(`表达式不完整：${this.input}`);
    if (token === "(") {
      this.consume();
      const expr = this.parseOr();
      this.consume(")");
      return expr;
    }
    if (token.startsWith('"') || token.startsWith("'")) {
      this.consume();
      return { kind: "literal", value: token.slice(1, -1).replace(/\\(.)/g, "$1") };
    }
    if (/^-?[0-9.]+$/.test(token)) {
      this.consume();
      return { kind: "literal", value: Number(token) };
    }
    if (token === "true" || token === "false") {
      this.consume();
      return { kind: "literal", value: token === "true" };
    }
    if (token === "null" || token === "nil" || token === "undefined") {
      this.consume();
      return { kind: "literal", value: null };
    }
    if (/^[A-Za-z_$]/.test(token)) {
      this.consume();
      return { kind: "path", parts: [token] };
    }
    throw new TemplateError(`表达式语法错误：${this.input}`);
  }
}

function parseExpression(input: string): ExprNode {
  const [first, ...filters] = splitTopLevel(input, "|");
  let node = new ExprParser(first).parse();
  for (const filterPart of filters) {
    const [name, argsPart] = filterPart.split(":", 2);
    const args = argsPart ? splitTopLevel(argsPart, ",").map((arg) => parseExpression(arg)) : [];
    node = { kind: "filter", input: node, name: name.trim(), args };
  }
  return node;
}

/* ------------------------------- parser -------------------------------- */

function parseNodes(tokens: Token[], start = 0, stopTags: string[] = []): { nodes: Node[]; index: number; stoppedBy?: string } {
  const nodes: Node[] = [];
  let i = start;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.type === "text") {
      nodes.push({ kind: "text", value: token.value });
      i++;
      continue;
    }
    if (token.type === "output" || token.type === "raw") {
      nodes.push({ kind: "output", expr: parseExpression(token.value), raw: token.type === "raw" });
      i++;
      continue;
    }
    const tag = token.value;
    const [keyword, ...rest] = tag.split(/\s+/);
    const argument = rest.join(" ");
    if (stopTags.includes(keyword)) return { nodes, index: i, stoppedBy: keyword };
    if (keyword === "if") {
      const branches: { condition: ExprNode; body: Node[] }[] = [];
      let otherwise: Node[] = [];
      let condition = parseExpression(argument);
      let cursor = i + 1;
      while (true) {
        const parsed = parseNodes(tokens, cursor, ["elif", "else", "endif"]);
        branches.push({ condition, body: parsed.nodes });
        cursor = parsed.index;
        const next = tokens[cursor];
        if (!next || next.type !== "tag") throw new TemplateError(`{% if %} 未闭合（第 ${token.line} 行）`);
        if (next.value.startsWith("elif")) {
          condition = parseExpression(next.value.slice(4).trim());
          cursor++;
          continue;
        }
        if (next.value === "else") {
          const elseParsed = parseNodes(tokens, cursor + 1, ["endif"]);
          otherwise = elseParsed.nodes;
          cursor = elseParsed.index;
          if (!tokens[cursor]) throw new TemplateError(`{% endif %} 缺失（第 ${token.line} 行）`);
          i = cursor + 1;
          break;
        }
        i = cursor + 1;
        break;
      }
      nodes.push({ kind: "if", branches, otherwise });
      continue;
    }
    if (keyword === "for") {
      const match = argument.match(/^([A-Za-z_$][\w$]*)(?:\s*,\s*([A-Za-z_$][\w$]*))?\s+in\s+(.+)$/);
      if (!match) throw new TemplateError(`for 语法错误：${tag}`);
      const parsed = parseNodes(tokens, i + 1, ["else", "endfor"]);
      let otherwise: Node[] = [];
      let cursor = parsed.index;
      if (tokens[cursor]?.value === "else") {
        const elseParsed = parseNodes(tokens, cursor + 1, ["endfor"]);
        otherwise = elseParsed.nodes;
        cursor = elseParsed.index;
      }
      if (!tokens[cursor]) throw new TemplateError(`{% endfor %} 缺失（第 ${token.line} 行）`);
      nodes.push({
        kind: "for",
        itemName: match[1],
        indexName: match[3] ? match[2] : null,
        list: parseExpression(match[3]),
        body: parsed.nodes,
        otherwise,
      });
      i = cursor + 1;
      continue;
    }
    if (keyword === "include") {
      nodes.push({ kind: "include", name: parseExpression(argument) });
      i++;
      continue;
    }
    if (keyword === "extends") {
      nodes.push({ kind: "extends", name: parseExpression(argument) });
      i++;
      continue;
    }
    if (keyword === "block") {
      const parsed = parseNodes(tokens, i + 1, ["endblock"]);
      if (!tokens[parsed.index]) throw new TemplateError(`{% endblock %} 缺失（第 ${token.line} 行）`);
      nodes.push({ kind: "block", name: argument.trim(), body: parsed.nodes });
      i = parsed.index + 1;
      continue;
    }
    if (keyword === "set") {
      const match = argument.match(/^([A-Za-z_$][\w$]*)\s*=\s*(.+)$/);
      if (!match) throw new TemplateError(`set 语法错误：${tag}`);
      nodes.push({ kind: "set", name: match[1], expr: parseExpression(match[2]) });
      i++;
      continue;
    }
    if (keyword === "raw") {
      let buffer = "";
      i++;
      while (i < tokens.length && tokens[i].value !== "endraw") {
        const current = tokens[i];
        buffer += current.type === "text" ? current.value : `{{ ${current.value} }}`;
        i++;
      }
      nodes.push({ kind: "text", value: buffer });
      i++;
      continue;
    }
    if (keyword === "comment") {
      let depth = 0;
      i++;
      while (i < tokens.length) {
        if (tokens[i].value.startsWith("comment")) depth++;
        if (tokens[i].value === "endcomment") {
          if (depth === 0) break;
          depth--;
        }
        i++;
      }
      i++;
      continue;
    }
    if (["endif", "endfor", "endblock", "else"].includes(keyword)) return { nodes, index: i, stoppedBy: keyword };
    throw new TemplateError(`未知模板标签：{% ${tag} %}（第 ${token.line} 行）`);
  }
  return { nodes, index: i };
}

function getAst(theme: ThemePackage, templateName: string, source: string): Node[] {
  let perTheme = astCache.get(theme);
  if (!perTheme) {
    perTheme = new Map();
    astCache.set(theme, perTheme);
  }
  const cached = perTheme.get(templateName);
  if (cached && cached.source === source) return cached.nodes;
  const parsed = parseNodes(tokenize(source));
  perTheme.set(templateName, { source, nodes: parsed.nodes });
  return parsed.nodes;
}

/* ------------------------------ evaluation ----------------------------- */

const NEEDS_ESCAPE = /[&<>"']/;

function escapeHtml(value: unknown): string {
  const text = String(value);
  // Most rendered values (titles, dates, URLs without query strings, slugs) have
  // no special characters: one regex test beats five replace passes.
  if (!NEEDS_ESCAPE.test(text)) return text;
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getPath(context: Record<string, unknown>, parts: (string | number)[]): unknown {
  let current: unknown = context;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[part as string];
  }
  return current;
}

/**
 * `Intl.DateTimeFormat` construction is one of the most expensive things a
 * template can do: a comment list used to build one formatter per rendered
 * date. Formatters are stateless, so they are cached per locale + style.
 */
const FORMATTER_LIMIT = 16;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(style: "date" | "datetime", locale: string): Intl.DateTimeFormat {
  const key = `${style}|${locale}`;
  const cached = formatterCache.get(key);
  if (cached) return cached;
  const options: Intl.DateTimeFormatOptions =
    style === "date"
      ? { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }
      : { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "UTC" };
  const created = new Intl.DateTimeFormat(locale, options);
  if (formatterCache.size >= FORMATTER_LIMIT) formatterCache.clear();
  formatterCache.set(key, created);
  return created;
}

const FILTERS: Record<string, (value: unknown, args: unknown[]) => unknown> = {
  safe: (value) => value,
  escape: (value) => escapeHtml(value),
  default: (value, args) => (value === undefined || value === null || value === "" ? args[0] ?? "" : value),
  upper: (value) => String(value ?? "").toUpperCase(),
  lower: (value) => String(value ?? "").toLowerCase(),
  length: (value) => (Array.isArray(value) ? value.length : String(value ?? "").length),
  truncate: (value, args) => {
    const text = String(value ?? "");
    const length = Number(args[0] ?? 100);
    return text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;
  },
  date: (value, args) => {
    if (!value) return "";
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return "";
    return formatter("date", String(args[0] ?? "zh-CN")).format(date);
  },
  datetime: (value, args) => {
    if (!value) return "";
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) return "";
    return formatter("datetime", String(args[0] ?? "zh-CN")).format(date);
  },
  join: (value, args) => (Array.isArray(value) ? value.join(String(args[0] ?? ", ")) : String(value ?? "")),
  urlencode: (value) => encodeURIComponent(String(value ?? "")),
  slice: (value, args) => String(value ?? "").slice(Number(args[0] ?? 0), Number(args[1] ?? undefined)),
  replace: (value, args) => String(value ?? "").split(String(args[0] ?? "")).join(String(args[1] ?? "")),
  strip_html: (value) => String(value ?? "").replace(/<[^>]+>/g, ""),
  json: (value) => JSON.stringify(value),
};

function evaluate(expr: ExprNode, context: Record<string, unknown>): unknown {
  switch (expr.kind) {
    case "literal":
      return expr.value;
    case "path":
      return getPath(context, expr.parts);
    case "unary":
      if (expr.op === "not") return !truthy(evaluate(expr.value, context));
      return -Number(evaluate(expr.value, context) ?? 0);
    case "binary": {
      if (expr.op === "and") return truthy(evaluate(expr.left, context)) ? evaluate(expr.right, context) : false;
      if (expr.op === "or") return truthy(evaluate(expr.left, context)) ? evaluate(expr.left, context) : evaluate(expr.right, context);
      const left = evaluate(expr.left, context);
      const right = evaluate(expr.right, context);
      switch (expr.op) {
        case "==":
          return left === right;
        case "!=":
          return left !== right;
        case ">":
          return Number(left) > Number(right);
        case "<":
          return Number(left) < Number(right);
        case ">=":
          return Number(left) >= Number(right);
        case "<=":
          return Number(left) <= Number(right);
        case "in":
          return Array.isArray(right) ? right.includes(left) : String(right ?? "").includes(String(left ?? ""));
        case "+":
          return Number(left) + Number(right);
        case "-":
          return Number(left) - Number(right);
        default:
          return false;
      }
    }
    case "member": {
      const object = evaluate(expr.object, context);
      const property = evaluate(expr.property, context);
      if (object && typeof object === "object") {
        return (object as Record<string | number, unknown>)[property as string];
      }
      return undefined;
    }
    case "filter": {
      const value = evaluate(expr.input, context);
      const fn = FILTERS[expr.name];
      if (!fn) throw new TemplateError(`未知过滤器：${expr.name}`);
      return fn(value, expr.args.map((arg) => evaluate(arg, context)));
    }
    default:
      return undefined;
  }
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

/**
 * Loop scopes copy the context (`{ ...context, ...extra }`).
 *
 * A prototype-chained scope allocates less per iteration, but V8 then serves
 * every `site.*` / `meta.*` lookup through the prototype chain and the object
 * goes into dictionary mode: an interleaved benchmark measured the spread
 * version 6% faster end-to-end than the prototype one. Micro-allocation wins
 * are not worth slower property access on the hot path.
 */
function childScope(context: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  return { ...context, ...extra };
}

function findExtends(nodes: Node[]): string | null {
  for (const node of nodes) {
    if (node.kind === "extends") {
      const name = evaluate(node.name, {}) ;
      return typeof name === "string" ? name : null;
    }
    if (node.kind === "text") continue;
    if (node.kind === "block") continue;
  }
  return null;
}

function collectBlocks(nodes: Node[], into: Map<string, Node[]>, preserveExisting = false): void {
  for (const node of nodes) {
    if (node.kind === "block" && (!preserveExisting || !into.has(node.name))) {
      into.set(node.name, node.body);
    }
  }
}

interface RenderState {
  theme: ThemePackage;
  overrides: Map<string, Node[]>;
  stack: string[];
}

function resolveTemplateFile(theme: ThemePackage, name: string): { file: string; source: string } {
  const mapped = theme.templates[name] ?? name;
  const file = theme.files[mapped] !== undefined ? mapped : Object.keys(theme.files).find((path) => path.endsWith(`/${name}`) || path === name);
  if (!file) throw new TemplateError(`主题 ${theme.id} 缺少模板：${name}`);
  return { file, source: theme.files[file] };
}

function renderNodes(nodes: Node[], context: Record<string, unknown>, state: RenderState): string {
  let output = "";
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        output += node.value;
        break;
      case "output": {
        const value = evaluate(node.expr, context);
        const isSafe = node.raw || (node.expr.kind === "filter" && node.expr.name === "safe");
        output += value === undefined || value === null ? "" : isSafe ? String(value) : escapeHtml(value);
        break;
      }
      case "if": {
        let matched = false;
        for (const branch of node.branches) {
          if (truthy(evaluate(branch.condition, context))) {
            output += renderNodes(branch.body, context, state);
            matched = true;
            break;
          }
        }
        if (!matched) output += renderNodes(node.otherwise, context, state);
        break;
      }
      case "for": {
        const list = evaluate(node.list, context);
        if (Array.isArray(list) && list.length) {
          list.forEach((item, index) => {
            const loop = { index: index + 1, index0: index, first: index === 0, last: index === list.length - 1, length: list.length };
            const extra: Record<string, unknown> = { [node.itemName]: item, loop };
            if (node.indexName) extra[node.indexName] = index;
            output += renderNodes(node.body, childScope(context, extra), state);
          });
        } else {
          output += renderNodes(node.otherwise, context, state);
        }
        break;
      }
      case "include": {
        const name = evaluate(node.name, context);
        if (typeof name !== "string") break;
        output += renderTemplate(name, context, state, true);
        break;
      }
      case "block": {
        const override = state.overrides.get(node.name);
        output += override ? renderNodes(override, context, state) : renderNodes(node.body, context, state);
        break;
      }
      case "set":
        context[node.name] = evaluate(node.expr, context);
        break;
      case "extends":
        break;
    }
  }
  return output;
}

const MAX_TEMPLATE_DEPTH = 24;

function renderTemplate(name: string, context: Record<string, unknown>, state: RenderState, isInclude = false): string {
  const { file, source } = resolveTemplateFile(state.theme, name);
  if (!isInclude && state.stack.includes(file)) {
    throw new TemplateError(`模板循环继承：${file}`);
  }
  // Includes are allowed to repeat, so they are bounded by depth instead of an
  // exact-match check (a template including itself would otherwise blow the
  // stack and surface as an opaque 500).
  if (state.stack.length >= MAX_TEMPLATE_DEPTH) {
    throw new TemplateError(`模板嵌套过深（可能存在循环 include）：${file}`);
  }
  const nodes = getAst(state.theme, file, source);
  const extendsName = findExtends(nodes);
  const nextState: RenderState = { ...state, stack: [...state.stack, file] };
  if (extendsName) {
    const blocks = new Map(state.overrides);
    collectBlocks(nodes, blocks, blocks.size > 0);
    return renderTemplate(extendsName, context, { ...nextState, overrides: blocks }, true);
  }
  return renderNodes(nodes, context, nextState);
}

export function renderThemeTemplate(
  theme: ThemePackage,
  templateName: string,
  context: Record<string, unknown>,
): string {
  const mapped = theme.templates[templateName] ? templateName : fallbackTemplateName(theme, templateName);
  try {
    return renderTemplate(mapped, { ...context }, { theme, overrides: new Map(), stack: [] });
  } catch (error) {
    if (error instanceof TemplateError) throw error;
    throw new TemplateError(error instanceof Error ? error.message : String(error));
  }
}

function fallbackTemplateName(theme: ThemePackage, name: string): string {
  const fallbacks: Record<string, string[]> = {
    category: ["archive", "index"],
    tag: ["archive", "index"],
    archive: ["index"],
    search: ["index"],
    page: ["post", "index"],
    404: ["index"],
  };
  for (const candidate of fallbacks[name] ?? []) {
    if (theme.templates[candidate]) return candidate;
  }
  if (theme.templates.index) return "index";
  throw new TemplateError(`主题 ${theme.id} 缺少模板：${name}`);
}

export function clearTemplateCache(): void {
  astCache = new Map();
}
