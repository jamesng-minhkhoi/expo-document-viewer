import { A4, cssColor, type HtmlPages } from './html';
import { MAX_CELLS, tableHtml, type Cell, type Sheet } from './sheet';
import { child, childrenOf, mainPart, parseXml, relations, type XmlNode } from './xml';

const BUILT_IN: Record<number, string> = {
  1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy',
  18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00',
  45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss', 49: '@',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (n: number) => String(n).padStart(2, '0');

/** "BC12" to zero-based [row, column]. */
export function cellAt(ref: string): [number, number] {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m) return [0, 0];
  let col = 0;
  for (const c of m[1]) col = col * 26 + c.charCodeAt(0) - 64;
  return [Number(m[2]) - 1, col - 1];
}

/** Literal text and escapes removed, to see what kind of format is left. */
const bare = (f: string) => f.replace(/"[^"]*"|\\.|_.|\*.|\[(?![hms]+\])[^\]]*\]/gi, '');

function formatDate(serial: number, format: string, date1904: boolean): string {
  const days = serial + (date1904 ? 1462 : 0);
  // Excel counts a 29 February 1900 that never happened.
  const d = new Date(Math.round((days - 25569 + (days < 60 ? 1 : 0)) * 86400) * 1000);
  const twelve = /am\/pm|a\/p/i.test(format);
  const h = d.getUTCHours();
  let afterHour = false;
  return format.replace(/\[(?![hms]+\])[^\]]*\]/gi, '').replace(/"([^"]*)"|\\(.)|_.|\*.|am\/pm|a\/p|\[h+\]|y+|m+|d+|h+|s+(?:\.0+)?/gi, (t, quoted, escaped, at: number, whole: string) => {
    if (quoted !== undefined) return quoted;
    if (escaped !== undefined) return escaped;
    if (/^[_*]/.test(t)) return '';
    if (/^a/i.test(t)) return h < 12 ? 'AM' : 'PM';
    if (t[0] === '[') {
      afterHour = true;
      return String(Math.floor(serial * 24 + 1e-9));
    }
    const n = t.length;
    switch (t[0].toLowerCase()) {
      case 'y': return n > 2 ? String(d.getUTCFullYear()) : two(d.getUTCFullYear() % 100);
      case 'd': {
        if (n > 2) return n === 3 ? DAYS[d.getUTCDay()].slice(0, 3) : DAYS[d.getUTCDay()];
        return n === 2 ? two(d.getUTCDate()) : String(d.getUTCDate());
      }
      case 'h': {
        afterHour = true;
        const hour = twelve ? h % 12 || 12 : h;
        return n > 1 ? two(hour) : String(hour);
      }
      case 's': return n > 1 ? two(d.getUTCSeconds()) : String(d.getUTCSeconds());
      default: {
        // "m" is minutes next to hours or seconds, and months anywhere else.
        if (n < 3 && (afterHour || /^[^a-z]*s/i.test(whole.slice(at + n)))) {
          afterHour = false;
          return n > 1 ? two(d.getUTCMinutes()) : String(d.getUTCMinutes());
        }
        const month = d.getUTCMonth();
        return n > 3 ? MONTHS[month] : n === 3 ? MONTHS[month].slice(0, 3) : n === 2 ? two(month + 1) : String(month + 1);
      }
    }
  });
}

const general = (n: number) => String(Number(n.toPrecision(11)));

export function formatNumber(n: number, format: string | undefined, date1904 = false): string {
  if (!format || /^(general|@)$/i.test(format)) return general(n);
  const sections = format.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const negative = n < 0 && sections.length > 1;
  const f = negative ? sections[1] : n === 0 && sections.length > 2 ? sections[2] : sections[0];
  if (/general/i.test(f)) return general(n);
  if (/[ymdhs]/i.test(bare(f))) return n < 0 ? general(n) : formatDate(n, f, date1904);
  const core = bare(f);
  if (/e[+-]/i.test(core)) return n.toExponential(/\.([0#]+)/.exec(core)?.[1].length ?? 0).toUpperCase();
  if (/\?+\/\?+|\/\d/.test(core)) return general(n);
  const m = /[#0?][#0?,]*(?:\.([#0?]+))?/.exec(core);
  const decimals = m?.[1] ?? '';
  const percent = core.includes('%');
  const scaled = Math.abs(n) * (percent ? 100 : 1) / 1000 ** (/(,+)(?!.*[#0?])/.exec(core)?.[1].length ?? 0);
  let digits = scaled.toFixed(Math.min(20, decimals.length));
  const optional = /[#?]*$/.exec(decimals)?.[0].length ?? 0;
  for (let i = 0; i < optional && digits.endsWith('0'); i++) digits = digits.slice(0, -1);
  digits = digits.replace(/\.$/, '');
  const zeros = /^[#0?,]*/.exec(m?.[0] ?? '')?.[0].replace(/[^0]/g, '').length ?? 0;
  digits = digits.replace(/^\d+/, (w) => w.padStart(zeros, '0'));
  if (/[#0?],[#0?]/.test(core)) digits = digits.replace(/^\d+/, (w) => w.replace(/\B(?=(\d{3})+$)/g, ','));
  let placed = false;
  const text = f
    .replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/"([^"]*)"|\\(.)|_.|\*.|[#0?][#0?,.]*/g, (t, quoted, escaped) => {
      if (quoted !== undefined) return quoted;
      if (escaped !== undefined) return escaped;
      if (/^[_*]/.test(t) || placed) return '';
      placed = true;
      return digits;
    });
  return n < 0 && !negative && Number(digits.replace(/,/g, '')) !== 0 ? `-${text}` : text;
}

type CellStyle = { format?: string; css: NonNullable<Cell['css']> };

function readStyles(xml?: string): CellStyle[] {
  if (!xml) return [];
  const root = child(parseXml(xml), 'styleSheet');
  const custom: Record<string, string> = {};
  for (const f of childrenOf(child(root, 'numFmts'), 'numFmt')) custom[f.attrs.numFmtId] = f.attrs.formatCode;
  const color = (n?: XmlNode) => cssColor(n?.attrs.rgb?.slice(-6));
  const fonts = childrenOf(child(root, 'fonts'), 'font').map((f) => {
    const on = (name: string) => { const n = child(f, name); return !!n && n.attrs.val !== '0'; };
    return {
      'font-weight': on('b') && 'bold',
      'font-style': on('i') && 'italic',
      'text-decoration': [on('u') && 'underline', on('strike') && 'line-through'].filter(Boolean).join(' '),
      color: color(child(f, 'color')),
    };
  });
  const fills = childrenOf(child(root, 'fills'), 'fill').map((f) => {
    const p = child(f, 'patternFill');
    return p?.attrs.patternType === 'solid' ? color(child(p, 'fgColor')) : undefined;
  });
  return childrenOf(child(root, 'cellXfs'), 'xf').map((xf) => {
    const id = Number(xf.attrs.numFmtId ?? 0);
    const align = child(xf, 'alignment')?.attrs ?? {};
    const horizontal = align.horizontal;
    return {
      format: custom[id] ?? BUILT_IN[id],
      css: {
        ...fonts[Number(xf.attrs.fontId ?? 0)],
        background: fills[Number(xf.attrs.fillId ?? 0)],
        'text-align': horizontal && ['left', 'center', 'right', 'justify'].includes(horizontal) ? horizontal : undefined,
      },
    };
  });
}

/** Shared strings can carry phonetic hints that are not part of the text. */
const stringText = (si: XmlNode) =>
  si.children.map((c) => (c.name === 't' ? c.text : c.name === 'r' ? childrenOf(c, 't').map((t) => t.text).join('') : '')).join('');

export function xlsxToHtml(files: Record<string, string>): HtmlPages {
  const main = mainPart(files) ?? 'xl/workbook.xml';
  const book = child(parseXml(files[main] ?? ''), 'workbook');
  const rels = relations(files, main);
  const part = (type: string) => files[Object.values(rels).find((r) => r.type.endsWith(`/${type}`))?.target ?? ''];
  const strings = childrenOf(child(parseXml(part('sharedStrings') ?? ''), 'sst'), 'si').map(stringText);
  const styles = readStyles(part('styles'));
  const date1904 = /^(1|true)$/.test(child(book, 'workbookPr')?.attrs.date1904 ?? '');
  const visible = childrenOf(child(book, 'sheets'), 'sheet').filter((s) => !s.attrs.state || s.attrs.state === 'visible');
  let cellCount = 0;

  const sheets = visible.flatMap((s): Sheet[] => {
    const xml = files[rels[s.attrs.id]?.target ?? ''];
    const root = xml && child(parseXml(xml), 'worksheet');
    if (!root) return [];
    const widths: (number | undefined)[] = [];
    const hidden = new Set<number>();
    for (const c of childrenOf(child(root, 'cols'), 'col')) {
      for (let i = Number(c.attrs.min) - 1; i < Math.min(Number(c.attrs.max), 1000); i++) {
        if (/^(1|true)$/.test(c.attrs.hidden ?? '')) hidden.add(i);
        else if (c.attrs.width) widths[i] = Math.max(12, Number(c.attrs.width) * 5.25 + 4);
      }
    }
    const grid = new Map<number, (Cell | undefined)[]>();
    let last = -1;
    const hiddenRows = new Set<number>();
    for (const [n, row] of childrenOf(child(root, 'sheetData'), 'row').entries()) {
      const r = row.attrs.r ? Number(row.attrs.r) - 1 : n;
      if (/^(1|true)$/.test(row.attrs.hidden ?? '')) hiddenRows.add(r);
      const cells: (Cell | undefined)[] = [];
      for (const [i, c] of childrenOf(row, 'c').entries()) {
        const col = c.attrs.r ? cellAt(c.attrs.r)[1] : i;
        const st = styles[Number(c.attrs.s ?? 0)];
        const raw = child(c, 'v')?.text ?? '';
        let value = raw;
        let numeric = false;
        switch (c.attrs.t) {
          case 's': value = strings[Number(raw)] ?? ''; break;
          case 'inlineStr': value = child(c, 'is') ? stringText(child(c, 'is')!) : ''; break;
          case 'b': value = raw === '1' ? 'TRUE' : 'FALSE'; break;
          case 'str': case 'e': case 'd': break;
          default:
            numeric = raw !== '' && Number.isFinite(Number(raw));
            if (numeric) value = formatNumber(Number(raw), st?.format, date1904);
        }
        if (value === '' && !st?.css.background) continue;
        cells[col] = { value, css: { ...st?.css, 'text-align': st?.css['text-align'] ?? (numeric && 'right') } };
        last = Math.max(last, r);
      }
      grid.set(r, cells);
      cellCount += cells.length;
      if (cellCount > MAX_CELLS * 2) break;
    }
    // Blank rows are kept, but not thousands of them.
    const order: number[] = [];
    for (let r = 0, blank = 0; r <= last; r++) {
      blank = grid.get(r)?.some(Boolean) ? 0 : blank + 1;
      if (!hiddenRows.has(r) && blank <= 20) order.push(r);
    }
    const shown = new Map(order.map((r, i) => [r, i]));
    const rows = order.map((r) => [...(grid.get(r) ?? [])]);
    for (const m of childrenOf(child(root, 'mergeCells'), 'mergeCell')) {
      const [from, to] = (m.attrs.ref ?? '').split(':').map(cellAt);
      if (!from || !to) continue;
      const cols = [];
      for (let c = from[1]; c <= Math.min(to[1], from[1] + 999); c++) if (!hidden.has(c)) cols.push(c);
      const rs = [];
      for (let r = from[0]; r <= Math.min(to[0], last); r++) if (shown.has(r)) rs.push(shown.get(r)!);
      if (!cols.length || !rs.length) continue;
      const value = grid.get(from[0])?.[from[1]] ?? { value: '' };
      for (const r of rs) for (const c of cols) rows[r][c] = { value: '', covered: true };
      rows[rs[0]][cols[0]] = { ...value, colSpan: cols.length > 1 ? cols.length : undefined, rowSpan: rs.length > 1 ? rs.length : undefined };
    }
    const keep = <T,>(list: T[]) => Array.from(list).filter((_, i) => !hidden.has(i));
    const trim = (row: (Cell | undefined)[]) => {
      while (row.length && !row[row.length - 1]) row.pop();
      return row;
    };
    return [{ name: visible.length > 1 ? s.attrs.name ?? '' : '', rows: rows.map((r) => trim(keep(r))), widths: keep(widths) }];
  });
  if (!sheets.length) return { body: '', page: A4, truncated: false };
  const out = tableHtml(sheets);
  return { ...out, truncated: out.truncated || cellCount > MAX_CELLS * 2 };
}

