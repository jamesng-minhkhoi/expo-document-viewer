import { A4, cssFont, escapeHtml, style, type HtmlPages } from './html';

type State = { b: boolean; i: boolean; u: boolean; strike: boolean; size: number; color: number; font: number; sup: string; hidden: boolean; skip: boolean; uc: number; dest: string };
type Para = { align?: string; left: number; first: number; before: number; after: number; table: boolean };

/** Windows-1252 differs from Latin-1 only in 0x80 to 0x9f. */
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
/** Destinations whose text is not part of the page. */
const SKIP = new Set(['stylesheet', 'info', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'fldinst', 'object', 'themedata', 'listtable', 'listoverridetable', 'filetbl', 'revtbl', 'xe', 'tc', 'bkmkstart', 'bkmkend', 'nonshppict', 'pntext', 'footnote', 'annotation']);
const SYMBOL: Record<string, string> = { emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: '\u2003', enspace: '\u2002', tab: '\t' };
const newPara = (): Para => ({ left: 0, first: 0, before: 0, after: 0, table: false });

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function hexToBase64(hex: string): string {
  let out = '';
  for (let i = 0; i + 1 < hex.length; i += 6) {
    const part = hex.slice(i, i + 6);
    const bytes = part.length >> 1;
    const n = parseInt(part.slice(0, bytes * 2).padEnd(6, '0'), 16);
    out += BASE64[n >> 18] + BASE64[(n >> 12) & 63] + (bytes > 1 ? BASE64[(n >> 6) & 63] : '=') + (bytes > 2 ? BASE64[n & 63] : '=');
  }
  return out;
}

/** `rtf` holds one character per byte of the file. */
export function rtfToHtml(rtf: string): HtmlPages {
  let s: State = { b: false, i: false, u: false, strike: false, size: 12, color: 0, font: 0, sup: '', hidden: false, skip: false, uc: 1, dest: '' };
  const stack: State[] = [];
  let para = newPara();
  let run = '';
  let line = '';
  let body = '';
  let cells: string[] = [];
  let cell = '';
  let rows = '';
  let edges: number[] = [];
  let ignore = 0;
  let color: number[] = [];
  const colors: (string | undefined)[] = [];
  const fonts: Record<number, string> = {};
  let picture = { hex: '', type: '', width: 0 };
  const page = { ...A4 };

  const flush = () => {
    if (!run) return;
    const css = {
      'font-weight': s.b && 'bold', 'font-style': s.i && 'italic', 'text-decoration': [s.u && 'underline', s.strike && 'line-through'].filter(Boolean).join(' '),
      'font-size': `${s.size}pt`, color: colors[s.color], 'font-family': cssFont(fonts[s.font]?.replace(/;.*/, '').trim() || undefined), 'vertical-align': s.sup, 'line-height': s.sup && 0,
    };
    line += `<span${style(css)}>${escapeHtml(run).replace(/\t/g, '<span style="display:inline-block;min-width:24pt">&#9;</span>').replace(/\n/g, '<br>')}</span>`;
    run = '';
  };
  const block = () => {
    flush();
    const css = { 'text-align': para.align, 'margin-left': para.left > 0 && `${para.left}pt`, 'text-indent': para.first !== 0 && `${para.first}pt`, 'margin-top': para.before > 0 && `${para.before}pt`, 'margin-bottom': para.after > 0 && `${para.after}pt` };
    const html = `<p${style(css)}>${line}</p>`;
    line = '';
    return html;
  };
  const endTable = () => {
    if (rows) body += `<table>${rows}</table>`;
    rows = '';
  };
  const text = (t: string) => {
    if (ignore > 0) { ignore--; return; }
    if (s.dest === 'fonttbl') fonts[s.font] = (fonts[s.font] ?? '') + t;
    else if (s.dest === 'colortbl') {
      if (t === ';') { colors.push(color.length ? `rgb(${color[0] ?? 0},${color[1] ?? 0},${color[2] ?? 0})` : undefined); color = []; }
    } else if (s.dest === 'pict') picture.hex += t;
    else if (!s.skip && !s.hidden) run += t;
  };
  const endPicture = () => {
    const hex = picture.hex.replace(/[^\da-f]/gi, '');
    if (picture.type && hex) { flush(); line += `<img alt="" src="data:image/${picture.type};base64,${hexToBase64(hex)}"${style({ width: picture.width > 0 && `${picture.width / 20}pt` })}>`; }
    picture = { hex: '', type: '', width: 0 };
  };

  const word = (name: string, arg: number | undefined) => {
    const isOn = arg !== 0;
    const set = (change: Partial<State>) => { flush(); s = { ...s, ...change }; };
    if (SKIP.has(name)) { set({ skip: true, dest: 'skip' }); return; }
    if (SYMBOL[name]) { text(SYMBOL[name]); return; }
    switch (name) {
      case 'fonttbl': case 'colortbl': set({ dest: name, skip: true }); break;
      case 'pict': set({ dest: 'pict', skip: true }); picture = { hex: '', type: '', width: 0 }; break;
      case 'pngblip': picture.type = 'png'; break;
      case 'jpegblip': picture.type = 'jpeg'; break;
      case 'picwgoal': picture.width = arg ?? 0; break;
      case 'red': color[0] = arg ?? 0; break;
      case 'green': color[1] = arg ?? 0; break;
      case 'blue': color[2] = arg ?? 0; break;
      case 'f': set({ font: arg ?? 0 }); break;
      case 'plain': set({ b: false, i: false, u: false, strike: false, size: 12, color: 0, sup: '', hidden: false }); break;
      case 'b': set({ b: isOn }); break;
      case 'i': set({ i: isOn }); break;
      case 'ul': set({ u: isOn }); break;
      case 'ulnone': set({ u: false }); break;
      case 'strike': set({ strike: isOn }); break;
      case 'v': set({ hidden: isOn }); break;
      case 'fs': set({ size: Math.max(1, (arg ?? 24) / 2) }); break;
      case 'cf': set({ color: arg ?? 0 }); break;
      case 'super': set({ sup: isOn ? 'super' : '' }); break;
      case 'sub': set({ sup: isOn ? 'sub' : '' }); break;
      case 'nosupersub': set({ sup: '' }); break;
      case 'uc': s = { ...s, uc: arg ?? 1 }; break;
      case 'u': if (arg !== undefined) { ignore = 0; text(String.fromCharCode(arg < 0 ? arg + 65536 : arg)); ignore = s.uc; } break;
      case 'line': text('\n'); break;
      case 'pard': para = { ...newPara() }; break;
      case 'intbl': para.table = true; break;
      case 'ql': para.align = 'left'; break;
      case 'qc': para.align = 'center'; break;
      case 'qr': para.align = 'right'; break;
      case 'qj': para.align = 'justify'; break;
      case 'li': para.left = (arg ?? 0) / 20; break;
      case 'fi': para.first = (arg ?? 0) / 20; break;
      case 'sb': para.before = (arg ?? 0) / 20; break;
      case 'sa': para.after = (arg ?? 0) / 20; break;
      case 'par': case 'sect':
        if (s.skip) break;
        if (para.table) cell += block();
        else { flush(); endTable(); body += block(); }
        break;
      case 'page': if (!s.skip) { flush(); endTable(); body += `${line ? block() : ''}<div class="break"></div>`; } break;
      case 'trowd': edges = []; break;
      case 'cellx': edges.push((arg ?? 0) / 20); break;
      case 'cell': if (!s.skip) { cells.push(cell + block()); cell = ''; } break;
      case 'row': {
        rows += `<tr>${cells.map((c, i) => `<td${style({ width: edges[i] !== undefined && `${Math.max(1, edges[i] - (edges[i - 1] ?? 0))}pt`, border: '1px solid #999' })}>${c}</td>`).join('')}</tr>`;
        cells = [];
        break;
      }
      case 'paperw': if (arg) page.width = Math.min(3000, Math.max(100, arg / 20)); break;
      case 'paperh': if (arg) page.height = Math.min(3000, Math.max(100, arg / 20)); break;
      case 'margl': page.left = Math.min(200, (arg ?? 0) / 20); break;
      case 'margr': page.right = Math.min(200, (arg ?? 0) / 20); break;
      case 'margt': page.top = Math.min(200, (arg ?? 0) / 20); break;
      case 'margb': page.bottom = Math.min(200, (arg ?? 0) / 20); break;
    }
  };

  const control = /([a-z]+)(-?\d+)? ?/iy;
  for (let i = 0; i < rtf.length; ) {
    const c = rtf[i];
    if (c === '{') { flush(); stack.push(s); s = { ...s }; ignore = 0; i++; }
    else if (c === '}') {
      flush();
      if (s.dest === 'pict' && stack[stack.length - 1]?.dest !== 'pict') endPicture();
      s = stack.pop() ?? s;
      ignore = 0;
      i++;
    } else if (c === '\\') {
      const next = rtf[i + 1];
      if (next === "'") {
        const code = parseInt(rtf.slice(i + 2, i + 4), 16);
        text(code >= 0x80 && code < 0xa0 ? CP1252[code - 0x80] : String.fromCharCode(code || 32));
        i += 4;
      } else if (next === '*') {
        // An optional destination: skipped, except the wrapper around a modern picture.
        if (!/^\\\*\\shppict/.test(rtf.slice(i, i + 12))) { flush(); s = { ...s, skip: true, dest: 'skip' }; }
        i += 2;
      } else {
        control.lastIndex = i + 1;
        const m = control.exec(rtf);
        if (!m) {
          if (next === '~') text('\u00a0');
          else if (next === '_') text('\u2011');
          else if (next === '\n' || next === '\r') word('par', undefined);
          else if (next === '\\' || next === '{' || next === '}') text(next);
          i += 2;
        } else {
          i = control.lastIndex;
          const arg = m[2] === undefined ? undefined : Number(m[2]);
          if (m[1] === 'bin') i += Math.max(0, arg ?? 0);
          else if (s.dest !== 'skip') word(m[1], arg);
        }
      }
    } else {
      if (c !== '\r' && c !== '\n') text(c);
      i++;
    }
  }
  flush();
  if (line) { endTable(); body += block(); }
  endTable();
  return { body, page, truncated: false };
}
