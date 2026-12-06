/**
 * SQL text helpers shared by the in-Worker migration runner and the backup
 * importer. Both need the same quote-aware splitting, and keeping one copy
 * means a fix in one place cannot silently diverge from the other.
 */

/** Splits a SQL script on `;` without breaking quoted semicolons. */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    if (quote) {
      current += char;
      if (char === quote) {
        if (sql[i + 1] === quote) {
          current += sql[i + 1];
          i++;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === ";") {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += char;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/**
 * Drops comment lines that precede the actual statement.
 *
 * Only leading lines are touched: a `--` sequence inside a quoted string (post
 * content, for example) must survive, so this deliberately does not strip
 * comments in the middle of a statement.
 */
export function stripLeadingComments(statement: string): string {
  const lines = statement.split("\n");
  let index = 0;
  while (index < lines.length && /^\s*(--.*)?$/.test(lines[index])) index += 1;
  return lines.slice(index).join("\n").trim();
}
