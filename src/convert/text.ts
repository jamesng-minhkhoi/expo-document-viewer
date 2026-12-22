import { A4, escapeHtml, type HtmlPages } from './html';
import { tableHtml } from './sheet';

/** Long text is laid out as many short blocks: one block of the same text takes several times longer. */
const LINES_PER_BLOCK = 100;

export function textToHtml(text: string): HtmlPages {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let body = '';
  for (let i = 0; i < lines.length; i += LINES_PER_BLOCK) {
    // A browser drops one line break right after <pre> and one right before </pre>.
    body += `<pre>\n${escapeHtml(lines.slice(i, i + LINES_PER_BLOCK).join('\n'))}\n</pre>`;
  }
  return { body, page: A4, truncated: false };
}

/** The separator that splits the first lines into the most columns. */
function separator(text: string): string {
  const head = text.slice(0, 20000);
  let best = ',';
  let most = 0;
  for (const sep of [',', ';', '\t', '|']) {
    const widths = parseCsv(head, sep).slice(0, 10).map((r) => r.length);
    const score = Math.min(...widths);
    if (score > most) [best, most] = [sep, score];
  }
  return best;
}

export function parseCsv(text: string, sep = separator(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

export function csvToHtml(text: string): HtmlPages {
  const rows = parseCsv(text);
  return tableHtml([{ name: '', rows: rows.map((r) => r.map((value) => ({ value }))), widths: [] }]);
}
