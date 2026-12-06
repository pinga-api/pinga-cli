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
  return value.replace(/[\r\n\t]+/g, " ");
}

/** Slug entre aspas para mensagens de erro; escapa controles (inclusive DEL), que `JSON.stringify` deixa passar. */
export function quoteSlug(slug: string): string {
  return JSON.stringify(slug).replace(/[\u007f-\u009f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
