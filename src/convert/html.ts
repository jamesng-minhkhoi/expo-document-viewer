export type PageSetup = { width: number; height: number; top: number; right: number; bottom: number; left: number };
export type HtmlPages = { body: string; page: PageSetup; truncated: boolean };

export const A4: PageSetup = { width: 595, height: 842, top: 56, right: 56, bottom: 56, left: 56 };

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? '');

/** In a joined table, iOS draws no line thinner than this (1px). */
export const MIN_LINE = 0.75;

/** Only a plain colour or font name may enter a style attribute. */
export const cssColor = (hex?: string) => (hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : undefined);
export const cssFont = (name?: string) => (name ? `'${name.replace(/[^\p{L}\p{N} _-]/gu, '')}',sans-serif` : undefined);

export function style(rules: Record<string, string | number | undefined | false>): string {
  const css = Object.entries(rules).filter(([, v]) => v !== undefined && v !== false && v !== '').map(([k, v]) => `${k}:${v}`).join(';');
  return css ? ` style="${css}"` : '';
}

export const safeLink = (url?: string) => (url && /^(https?|mailto|tel):/i.test(url) ? url : undefined);

/** The page can load nothing from the network and run no script. */
export function wrapHtml(body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;font:11pt/1.35 sans-serif;color:#000;background:#fff;overflow-wrap:break-word;-webkit-print-color-adjust:exact;print-color-adjust:exact}
p,h1,h2,h3,h4,h5,h6{margin:0;font-size:inherit;font-weight:inherit}
h1,h2,h3,h4,h5,h6{break-after:avoid}
p:empty::before{content:"\\00a0"}
table{border-collapse:collapse}td{vertical-align:top;padding:2pt 5pt}tr,img{break-inside:avoid}
img{max-width:100%}a{color:#0645ad}
pre{margin:0;font:10pt/1.45 monospace;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4}
.sheet td{border:1px solid #d0d0d0;height:1.3em;padding:.2em .55em;line-height:1.3;overflow-wrap:anywhere;white-space:pre-wrap}
.sheet+.name,.break{break-before:page}.name{font-weight:bold;margin:0 0 6pt}
.list{display:flex}.list>span{flex:none;min-width:18pt;padding-right:4pt;box-sizing:border-box}.list>div{flex:1;min-width:0}
</style></head><body>${body}</body></html>`;
}
