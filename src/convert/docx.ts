import { A4, MIN_LINE, cssColor, cssFont, escapeHtml, safeLink, style, type HtmlPages, type PageSetup } from './html';
import { child, childrenOf, find, mainPart, parseXml, path, relations, type XmlNode } from './xml';

type Css = Record<string, string | number | undefined | false>;
type Style = { based?: string; ppr?: XmlNode; rpr?: XmlNode; tblPr?: XmlNode };
type Level = { format: string; text: string; start: number; ppr?: XmlNode };

const HIGHLIGHT: Record<string, string> = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080',
  darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000',
};
/** Pictures both platforms' web views can draw. Word's EMF and WMF drawings are not among them. */
const DRAWABLE = /\.(png|jpe?g|gif|bmp|webp)$/i;

const num = (v?: string) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** Twentieths of a point. */
const twips = (v?: string) => { const n = num(v); return n === undefined ? undefined : n / 20; };
const pt = (n?: number) => (n === undefined ? undefined : `${Number(n.toFixed(2))}pt`);
const on = (n?: XmlNode) => !!n && !/^(0|false|none|off)$/.test(n.attrs.val ?? '');

function roman(n: number): string {
  let out = '';
  for (const [v, s] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const) {
    while (n >= v) { out += s; n -= v; }
  }
  return out;
}

export function listNumber(n: number, format: string): string {
  switch (format) {
    case 'lowerRoman': return roman(n);
    case 'upperRoman': return roman(n).toUpperCase();
    case 'lowerLetter': case 'upperLetter': {
      const letter = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
      return format === 'upperLetter' ? letter.toUpperCase() : letter;
    }
    case 'decimalZero': return String(n).padStart(2, '0');
    case 'none': return '';
    default: return String(n);
  }
}

class Docx {
  private styles = new Map<string, Style>();
  private defaults: Style = {};
  private defaultParagraph = '';
  private numbering = new Map<string, Map<number, Level>>();
  private abstractOf = new Map<string, string>();
  private counters = new Map<string, number[]>();
  private rels: ReturnType<typeof relations> = {};
  private notes: string[] = [];
  private noteText = new Map<string, XmlNode>();

  constructor(private files: Record<string, string>, private main: string) {
    this.rels = relations(files, main);
    this.readStyles(this.part('styles'));
    this.readNumbering(this.part('numbering'));
    for (const kind of ['footnote', 'endnote']) {
      const xml = this.part(`${kind}s`);
      if (xml) for (const n of childrenOf(child(parseXml(xml), `${kind}s`), kind)) this.noteText.set(`${kind}${n.attrs.id}`, n);
    }
  }

  private part(type: string): string | undefined {
    return this.files[Object.values(this.rels).find((r) => r.type.endsWith(`/${type}`))?.target ?? ''];
  }

  private readStyles(xml?: string) {
    if (!xml) return;
    const root = child(parseXml(xml), 'styles');
    this.defaults = { ppr: path(root, 'docDefaults', 'pPrDefault', 'pPr'), rpr: path(root, 'docDefaults', 'rPrDefault', 'rPr') };
    for (const s of childrenOf(root, 'style')) {
      this.styles.set(s.attrs.styleId, { based: child(s, 'basedOn')?.attrs.val, ppr: child(s, 'pPr'), rpr: child(s, 'rPr'), tblPr: child(s, 'tblPr') });
      if (s.attrs.type === 'paragraph' && /^(1|true)$/.test(s.attrs.default ?? '')) this.defaultParagraph = s.attrs.styleId;
    }
  }

  private readNumbering(xml?: string) {
    if (!xml) return;
    const root = child(parseXml(xml), 'numbering');
    const abstract = new Map<string, Map<number, Level>>();
    const level = (l: XmlNode): Level => ({
      format: child(l, 'numFmt')?.attrs.val ?? 'decimal', text: child(l, 'lvlText')?.attrs.val ?? '', start: num(child(l, 'start')?.attrs.val) ?? 1, ppr: child(l, 'pPr'),
    });
    for (const a of childrenOf(root, 'abstractNum')) abstract.set(a.attrs.abstractNumId, new Map(childrenOf(a, 'lvl').map((l) => [Number(l.attrs.ilvl), level(l)])));
    for (const n of childrenOf(root, 'num')) {
      const id = child(n, 'abstractNumId')?.attrs.val ?? '';
      const levels = new Map(abstract.get(id));
      let restarts = false;
      for (const o of childrenOf(n, 'lvlOverride')) {
        const i = Number(o.attrs.ilvl);
        const own = child(o, 'lvl');
        const start = num(child(o, 'startOverride')?.attrs.val);
        const base = own ? level(own) : levels.get(i);
        if (base) levels.set(i, { ...base, start: start ?? base.start });
        if (start !== undefined) restarts = true;
      }
      this.numbering.set(n.attrs.numId, levels);
      // Lists that share a definition keep counting unless one of them restarts.
      this.abstractOf.set(n.attrs.numId, restarts ? `num${n.attrs.numId}` : id);
    }
  }

  /** The style and everything it is based on, most general first. */
  private chain(id?: string): Style[] {
    const out: Style[] = [];
    for (let s = id ? this.styles.get(id) : undefined; s && out.length < 20 && !out.includes(s); s = s.based ? this.styles.get(s.based) : undefined) out.unshift(s);
    return out;
  }

  private runCss(sources: (XmlNode | undefined)[]): Css & { hidden?: false; } {
    const css: Css = {};
    let underline = false;
    let strike = false;
    for (const rpr of sources) {
      for (const p of rpr?.children ?? []) {
        const v = p.attrs.val;
        switch (p.name) {
          case 'b': css['font-weight'] = on(p) ? 'bold' : 'normal'; break;
          case 'i': css['font-style'] = on(p) ? 'italic' : 'normal'; break;
          case 'u': underline = on(p); break;
          case 'strike': case 'dstrike': strike = on(p); break;
          case 'color': css.color = cssColor(v); break;
          case 'sz': { const n = num(v); if (n) css['font-size'] = pt(n / 2); break; }
          case 'highlight': css.background = HIGHLIGHT[v ?? '']; break;
          case 'shd': css.background = cssColor(p.attrs.fill) ?? css.background; break;
          case 'rFonts': css['font-family'] = cssFont(p.attrs.ascii ?? p.attrs.hAnsi) ?? css['font-family']; break;
          case 'vertAlign': css['vertical-align'] = v === 'superscript' ? 'super' : v === 'subscript' ? 'sub' : undefined; break;
          case 'caps': css['text-transform'] = on(p) && 'uppercase'; break;
          case 'smallCaps': css['font-variant'] = on(p) && 'small-caps'; break;
          case 'vanish': css.display = on(p) && 'none'; break;
        }
      }
    }
    if (css['vertical-align']) css['line-height'] = 0;
    css['text-decoration'] = [underline && 'underline', strike && 'line-through'].filter(Boolean).join(' ');
    return css;
  }

  private image(n: XmlNode): string {
    const id = find(n, 'blip')?.attrs.embed ?? find(n, 'imagedata')?.attrs.id;
    const rel = id ? this.rels[id] : undefined;
    if (!rel || rel.external || !DRAWABLE.test(rel.target)) return '';
    const size = find(n, 'extent')?.attrs;
    const width = num(size?.cx);
    const src = rel.target.split('/').map(encodeURIComponent).join('/');
    return `<img alt="${escapeHtml(find(n, 'docPr')?.attrs.descr ?? '')}" src="${escapeHtml(src)}"${style({ width: width && pt(width / 12700), height: width && 'auto' })}>`;
  }

  private drawing(n: XmlNode): string {
    const box = find(n, 'txbxContent');
    return this.image(n) + (box ? `<span style="display:block">${this.blocks(box.children).replace(/<(\/?)(p|h[1-6]|div)\b/g, '<$1span data-b').replace(/<span data-b(?: style="([^"]*)")?/g, '<span style="display:block;$1"')}</span>` : '');
  }

  private run(r: XmlNode, inherited: XmlNode[]): string {
    const rpr = child(r, 'rPr');
    const css = this.runCss([...inherited, ...this.chain(child(rpr, 'rStyle')?.attrs.val).map((s) => s.rpr), rpr].filter((x): x is XmlNode => !!x));
    if (css.display === 'none') return '';
    let out = '';
    for (const c of r.children) {
      switch (c.name) {
        case 't': out += escapeHtml(c.text); break;
        case 'tab': out += '<span style="display:inline-block;min-width:24pt">&#9;</span>'; break;
        case 'br': out += c.attrs.type === 'page' ? '<span class="break" style="display:block"></span>' : '<br>'; break;
        case 'cr': out += '<br>'; break;
        case 'noBreakHyphen': out += '\u2011'; break;
        case 'sym': { const code = parseInt(c.attrs.char ?? '', 16); if (code) out += code >= 0xf000 ? '•' : `&#${code};`; break; }
        case 'drawing': case 'pict': case 'object': out += this.drawing(c); break;
        case 'AlternateContent': out += this.drawing(child(c, 'Choice') ?? c); break;
        case 'footnoteReference': case 'endnoteReference': {
          const note = this.noteText.get(c.name.replace('Reference', '') + c.attrs.id);
          if (note) {
            const n = this.notes.push('');
            this.notes[n - 1] = `<div class="list"><span>${n}</span><div>${this.blocks(note.children)}</div></div>`;
            out += `<sup style="line-height:0">${n}</sup>`;
          }
        }
      }
    }
    return out && `<span${style(css)}>${out}</span>`;
  }

  private inline(nodes: XmlNode[], inherited: XmlNode[]): string {
    return nodes.map((n): string => {
      switch (n.name) {
        case 'r': return this.run(n, inherited);
        case 'hyperlink': {
          const url = safeLink(this.rels[n.attrs.id]?.target);
          const inner = this.inline(n.children, inherited);
          return url ? `<a href="${escapeHtml(url)}">${inner}</a>` : inner;
        }
        case 'sdt': return this.inline(child(n, 'sdtContent')?.children ?? [], inherited);
        case 'ins': case 'moveTo': case 'smartTag': case 'fldSimple': case 'customXml': case 'dir': case 'bdo': return this.inline(n.children, inherited);
        case 'oMath': case 'oMathPara': return `<i>${escapeHtml(this.mathText(n))}</i>`;
        default: return '';
      }
    }).join('');
  }

  private mathText = (n: XmlNode): string => (n.name === 't' ? n.text : n.children.map(this.mathText).join(''));

  private marker(ppr: (XmlNode | undefined)[]): { text: string; level: Level } | undefined {
    let id: string | undefined;
    let depth = 0;
    for (const p of ppr) {
      const n = child(p, 'numPr');
      id = child(n, 'numId')?.attrs.val ?? id;
      depth = num(child(n, 'ilvl')?.attrs.val) ?? depth;
    }
    const levels = id && id !== '0' ? this.numbering.get(id) : undefined;
    const level = levels?.get(depth);
    if (!id || !levels || !level) return undefined;
    if (level.format === 'bullet') return { text: depth % 3 === 1 ? '◦' : depth % 3 === 2 ? '▪' : '•', level };
    const key = this.abstractOf.get(id) ?? id;
    const counts = this.counters.get(key) ?? [];
    this.counters.set(key, counts);
    for (let i = 0; i < depth; i++) counts[i] ??= levels.get(i)?.start ?? 1;
    counts[depth] = counts[depth] === undefined ? level.start : counts[depth] + 1;
    counts.length = depth + 1;
    return { text: level.text.replace(/%(\d)/g, (_, d: string) => listNumber(counts[Number(d) - 1] ?? 1, levels.get(Number(d) - 1)?.format ?? 'decimal')), level };
  }

  private paragraph(p: XmlNode): string {
    const own = child(p, 'pPr');
    const styles = this.chain(child(own, 'pStyle')?.attrs.val ?? this.defaultParagraph);
    const pprs = [this.defaults.ppr, ...styles.map((s) => s.ppr), own];
    const mark = this.marker(pprs);
    const sources = mark ? [...pprs.slice(0, -1), mark.level.ppr, own] : pprs;
    const css: Css = {};
    let outline: number | undefined;
    let hanging = 0;
    for (const s of sources) {
      for (const c of s?.children ?? []) {
        const a = c.attrs;
        switch (c.name) {
          case 'jc': css['text-align'] = ({ center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify', left: 'left', start: 'left' } as Record<string, string>)[a.val]; break;
          case 'ind': {
            const left = twips(a.left ?? a.start);
            if (left !== undefined) css['margin-left'] = pt(Math.max(0, left));
            const right = twips(a.right ?? a.end);
            if (right !== undefined) css['margin-right'] = pt(Math.max(0, right));
            if (a.hanging !== undefined) hanging = twips(a.hanging) ?? 0;
            else if (a.firstLine !== undefined) hanging = -(twips(a.firstLine) ?? 0);
            break;
          }
          case 'spacing': {
            if (a.before !== undefined) css['margin-top'] = pt(twips(a.before));
            if (a.after !== undefined) css['margin-bottom'] = pt(twips(a.after));
            const line = num(a.line);
            if (line) css['line-height'] = !a.lineRule || a.lineRule === 'auto' ? Number(((line / 240) * 1.2).toFixed(2)) : a.lineRule === 'exact' ? pt(line / 20) : css['line-height'];
            break;
          }
          case 'shd': css.background = cssColor(a.fill); break;
          case 'bidi': css.direction = on(c) && 'rtl'; break;
          case 'pageBreakBefore': css['break-before'] = on(c) && 'page'; break;
          case 'keepNext': css['break-after'] = on(c) && 'avoid'; break;
          case 'outlineLvl': outline = num(a.val); break;
        }
      }
    }
    const runs = [this.defaults.rpr, ...styles.map((s) => s.rpr)].filter((x): x is XmlNode => !!x);
    const inner = this.inline(p.children, runs);
    const tag = outline !== undefined && outline < 6 ? `h${outline + 1}` : 'p';
    if (mark?.text) {
      const left = parseFloat(String(css['margin-left'] ?? 0));
      const width = hanging > 0 ? hanging : 18;
      css['margin-left'] = pt(Math.max(0, left - width));
      const markCss = this.runCss([...runs, child(own, 'rPr')].filter((x): x is XmlNode => !!x));
      return `<div class="list"${style(css)}><span${style({ ...markCss, 'text-decoration': false, width: pt(width) })}>${escapeHtml(mark.text)}</span><div><${tag}>${inner}</${tag}></div></div>`;
    }
    if (hanging) css['text-indent'] = pt(-hanging);
    // An empty line is as tall as the text it would hold.
    if (!inner) css['font-size'] = this.runCss([...runs, child(own, 'rPr')].filter((x): x is XmlNode => !!x))['font-size'];
    return `<${tag}${style(css)}>${inner}</${tag}>`;
  }

  private borders(n: XmlNode | undefined, sides: Record<string, string>): Css {
    const css: Css = {};
    for (const [name, side] of Object.entries(sides)) {
      const b = child(n, name)?.attrs;
      if (!b) continue;
      css[`border-${side}`] = /^(nil|none)$/.test(b.val) ? 'none' : `${pt(Math.max(MIN_LINE, (num(b.sz) ?? 4) / 8))} ${/dash|dot/i.test(b.val) ? 'dashed' : b.val === 'double' ? 'double' : 'solid'} ${cssColor(b.color) ?? '#000'}`;
    }
    return css;
  }

  private table(t: XmlNode): string {
    const pr = child(t, 'tblPr');
    const inherited = this.chain(child(pr, 'tblStyle')?.attrs.val).map((s) => s.tblPr);
    const borders = [...inherited, pr].map((p) => child(p, 'tblBorders')).filter((b): b is XmlNode => !!b);
    const outer: Css = {};
    const inner: Css = {};
    for (const b of borders) {
      Object.assign(outer, this.borders(b, { top: 'top', left: 'left', start: 'left', bottom: 'bottom', right: 'right', end: 'right' }));
      Object.assign(inner, this.borders(b, { insideH: 'h', insideV: 'v' }));
    }
    const grid = childrenOf(child(t, 'tblGrid'), 'gridCol').map((c) => twips(c.attrs.w) ?? 0);
    const total = grid.reduce((a, b) => a + b, 0);
    type Out = { css: Css; span: number; rows: number; html: string };
    const rows: Out[][] = [];
    const open = new Map<number, Out>();
    const trs = t.children.flatMap((c) => (c.name === 'tr' ? [c] : c.name === 'sdt' ? childrenOf(child(c, 'sdtContent'), 'tr') : []));
    for (const [r, tr] of trs.entries()) {
      const out: Out[] = [];
      let col = num(path(tr, 'trPr', 'gridBefore')?.attrs.val) ?? 0;
      if (col) out.push({ css: { border: 'none' }, span: col, rows: 1, html: '' });
      const tcs = tr.children.flatMap((c) => (c.name === 'tc' ? [c] : c.name === 'sdt' ? childrenOf(child(c, 'sdtContent'), 'tc') : []));
      for (const [i, tc] of tcs.entries()) {
        const p = child(tc, 'tcPr');
        const span = Math.max(1, num(child(p, 'gridSpan')?.attrs.val) ?? 1);
        const merge = child(p, 'vMerge');
        const above = open.get(col);
        if (merge && merge.attrs.val !== 'restart' && above) {
          above.rows++;
          col += span;
          continue;
        }
        const css: Css = {
          'border-top': r === 0 ? outer['border-top'] : inner['border-h'],
          'border-bottom': r === trs.length - 1 ? outer['border-bottom'] : inner['border-h'],
          'border-left': i === 0 ? outer['border-left'] : inner['border-v'],
          'border-right': i === tcs.length - 1 ? outer['border-right'] : inner['border-v'],
          ...this.borders(child(p, 'tcBorders'), { top: 'top', left: 'left', start: 'left', bottom: 'bottom', right: 'right', end: 'right' }),
          background: cssColor(child(p, 'shd')?.attrs.fill),
          'vertical-align': ({ center: 'middle', bottom: 'bottom' } as Record<string, string>)[child(p, 'vAlign')?.attrs.val ?? ''],
        };
        const cell: Out = { css, span, rows: 1, html: this.blocks(tc.children) };
        if (merge) open.set(col, cell);
        else open.delete(col);
        out.push(cell);
        col += span;
      }
      rows.push(out);
    }
    const cols = total ? `<colgroup>${grid.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('')}</colgroup>` : '';
    const jc = child(pr, 'jc')?.attrs.val;
    const css = { width: total ? pt(total) : undefined, 'max-width': '100%', 'table-layout': total ? 'fixed' : undefined, margin: jc === 'center' ? '0 auto' : jc === 'right' || jc === 'end' ? '0 0 0 auto' : undefined };
    const body = rows.map((row) => `<tr>${row.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rows > 1 ? ` rowspan="${c.rows}"` : ''}${style(c.css)}>${c.html}</td>`).join('')}</tr>`).join('');
    return `<table${style(css)}>${cols}${body}</table>`;
  }

  blocks(nodes: XmlNode[]): string {
    return nodes.map((n): string => {
      switch (n.name) {
        case 'p': return this.paragraph(n);
        case 'tbl': return this.table(n);
        case 'sdt': return this.blocks(child(n, 'sdtContent')?.children ?? []);
        case 'ins': case 'moveTo': case 'customXml': return this.blocks(n.children);
        case 'AlternateContent': return this.blocks((child(n, 'Choice') ?? n).children);
        default: return '';
      }
    }).join('');
  }

  convert(): HtmlPages {
    const body = path(parseXml(this.files[this.main] ?? ''), 'document', 'body');
    const html = this.blocks(body?.children ?? []);
    const notes = this.notes.length ? `<hr style="width:33%;margin:18pt 0 6pt;border:0;border-top:.5pt solid #000"><div style="font-size:9pt">${this.notes.join('')}</div>` : '';
    return { body: html + notes, page: pageOf(find(body, 'sectPr')), truncated: false };
  }
}

function pageOf(sect?: XmlNode): PageSetup {
  const size = child(sect, 'pgSz')?.attrs;
  const margin = child(sect, 'pgMar')?.attrs;
  const side = (v: string | undefined, fallback: number, limit: number) => Math.min(limit * 0.4, Math.max(0, Math.abs(twips(v) ?? fallback)));
  const clamp = (v: string | undefined, fallback: number) => Math.min(3000, Math.max(100, twips(v) ?? fallback));
  const width = clamp(size?.w, A4.width);
  const height = clamp(size?.h, A4.height);
  return { width, height, top: side(margin?.top, 72, height), bottom: side(margin?.bottom, 72, height), left: side(margin?.left ?? margin?.start, 72, width), right: side(margin?.right ?? margin?.end, 72, width) };
}

export const docxToHtml = (files: Record<string, string>): HtmlPages => new Docx(files, mainPart(files) ?? 'word/document.xml').convert();
