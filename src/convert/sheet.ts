import { A4, escapeHtml, style, type HtmlPages } from './html';

export type Cell = { value: string; css?: Record<string, string | number | undefined | false>; colSpan?: number; rowSpan?: number; covered?: boolean };
export type Sheet = { name: string; rows: (Cell | undefined)[][]; widths: (number | undefined)[] };

/** Above this the phone would spend many seconds laying out a table nobody can read there. */
export const MAX_CELLS = 50_000;
const MARGIN = 28;
const MIN_COL = 36;
const MAX_COL = 220;
const CHAR = 5.2;
const WORD_CHAR = 6;
/** Laying out one long table takes far more than twice as long for twice the rows, so it is drawn as many short ones. */
const ROWS_PER_TABLE = 100;
const MAX_GROW = 2.5;

/** Tables get a page as wide as they need, so columns keep their size and the reader zooms. */
export function tableHtml(sheets: Sheet[]): HtmlPages {
  let left = MAX_CELLS;
  let truncated = false;
  const measured = sheets.map((sheet) => {
    const columns = sheet.rows.reduce((n, r) => Math.max(n, r.length), 0);
    const widths = Array.from({ length: columns }, (_, c) => {
      const known = sheet.widths[c];
      let chars = 0;
      let word = 0;
      for (const r of sheet.rows.slice(0, 300)) {
        const cell = r[c];
        if (!cell || cell.colSpan) continue;
        for (const line of cell.value.split('\n')) chars = Math.max(chars, line.length);
        for (const w of cell.value.split(/\s+/)) word = Math.max(word, w.length);
      }
      // Excel lets a long word run into the next cell. Here the column grows, so the word stays whole and searchable.
      return Math.max(known ?? Math.min(MAX_COL, Math.max(MIN_COL, chars * CHAR + 12)), Math.min(MAX_COL, word * WORD_CHAR + 12));
    });
    return { ...sheet, columns, widths, total: widths.reduce((a, b) => a + b, 0) };
  });
  const width = Math.max(A4.width, Math.ceil(Math.max(...measured.map((s) => s.total))) + MARGIN * 2);
  const body = measured.map(({ columns, widths, total, ...sheet }) => {
    // A narrow sheet beside a wide one is drawn larger, or it would be too small to read.
    const grow = Math.min(MAX_GROW, Math.max(1, (width - MARGIN * 2) / Math.max(1, total)));
    const tables: string[] = [];
    let html = '';
    let rowsInTable = 0;
    let spanned = 0;
    for (const row of sheet.rows) {
      left -= Math.max(1, columns);
      if (left < 0) {
        truncated = true;
        html += `<tr><td colspan="${Math.max(1, columns)}">…</td></tr>`;
        break;
      }
      let cells = '';
      for (let c = 0; c < columns; c++) {
        const cell = row[c];
        if (cell?.covered) continue;
        const span = (cell?.colSpan ? ` colspan="${cell.colSpan}"` : '') + (cell?.rowSpan ? ` rowspan="${cell.rowSpan}"` : '');
        cells += `<td${span}${style(cell?.css ?? {})}>${escapeHtml(cell?.value ?? '')}</td>`;
      }
      html += `<tr>${cells}</tr>`;
      rowsInTable++;
      spanned = Math.max(spanned - 1, ...row.map((cell) => (cell?.rowSpan ?? 1) - 1));
      if (rowsInTable >= ROWS_PER_TABLE && spanned <= 0) {
        tables.push(html);
        html = '';
        rowsInTable = 0;
      }
    }
    if (html || !tables.length) tables.push(html);
    const zoom = width > A4.width ? grow : 1;
    const cols = widths.map((w) => `<col style="width:${(w * zoom).toFixed(1)}pt">`).join('');
    const title = sheet.name ? `<p class="name"${style({ 'font-size': zoom > 1 && `${(11 * zoom).toFixed(1)}pt` })}>${escapeHtml(sheet.name)}</p>` : '';
    const open = `<table class="sheet" style="table-layout:fixed;width:${(total * zoom).toFixed(1)}pt;font-size:${(9 * zoom).toFixed(1)}pt"><colgroup>${cols}</colgroup>`;
    return title + tables.map((t) => `${open}${t}</table>`).join('');
  }).join('');
  return {
    body,
    page: { width, height: Math.round(Math.max(A4.height, width * 0.7)), top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
    truncated,
  };
}
