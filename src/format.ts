/** Tabela em colunas alinhadas, sem bordas — fácil de ler e de passar por `grep`/`awk`. */
export function table(headers: string[], rawRows: string[][]): string {
  const rows = rawRows.map((row) => row.map(clean));
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const render = (cells: string[]) =>
    cells
      .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0)))
      .join("  ")
      .trimEnd();
  return [render(headers), ...rows.map(render)].join("\n");
}

/** Quebras de linha e tabs numa célula desalinhariam a tabela. */
function clean(value: string): string {
  return escapeSlug(value.replace(/[\r\n\t]+/g, " "));
}

/** Controles C0/C1, DEL, zero-width, separadores de linha e bidi que mexeriam no terminal. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** Slug para saída comum: igual ao original, mas com caracteres perigosos como `\uXXXX`. */
export function escapeSlug(slug: string): string {
  return slug.replace(UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * JSON para `--json`: `JSON.stringify` já escapa C0, mas deixa passar DEL, C1, bidi e U+2028/2029.
 * Fora das strings só há C0 da indentação (`\n`), que fica como está; o resto vira `\uXXXX`, JSON válido.
 * Valor não serializável (undefined, função, símbolo) vira `null`, não exceção.
 */
export function stringifyJson(value: unknown): string {
  const json = JSON.stringify(value, null, 2) ?? "null";
  return json.replace(UNSAFE, (c) => (c.charCodeAt(0) < 0x20 ? c : escapeSlug(c)));
}

/** Slug entre aspas para mensagens de erro; escapa o que `JSON.stringify` deixa passar (DEL, C1, bidi...). */
export function quoteSlug(slug: string): string {
  return escapeSlug(JSON.stringify(slug));
}
