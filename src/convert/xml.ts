// A small reader for the machine-written XML inside Office files. No DTDs, so no entity expansion.

export type XmlNode = {
  /** Name without its namespace prefix. */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element. */
  text: string;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, ref: string) => {
    if (ref[0] !== '#') return ENTITIES[ref] ?? whole;
    const code = ref[1].toLowerCase() === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf('<', at);
    const top = stack[stack.length - 1];
    if (open < 0) break;
    if (open > at) top.text += decode(xml.slice(at, open));
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9);
      if (end < 0) break;
      top.text += xml.slice(open + 9, end);
      at = end + 3;
      continue;
    }
    // An attribute value may contain ">".
    let close = open + 1;
    let quote = '';
    for (; close < xml.length; close++) {
      const c = xml[close];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    const tag = xml.slice(open + 1, close);
    at = close + 1;
    if (tag[0] === '?' || tag[0] === '!') continue;
    if (tag[0] === '/') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const selfClosing = tag.endsWith('/');
    const name = /^[^\s/]+/.exec(tag)?.[0] ?? '';
    const attrs: Record<string, string> = {};
    const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    re.lastIndex = name.length;
    for (let m = re.exec(tag); m; m = re.exec(tag)) attrs[local(m[1])] = decode(m[2] ?? m[3]);
    const node: XmlNode = { name: local(name), attrs, children: [], text: '' };
    top.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

export const child = (n: XmlNode | undefined, name: string) => n?.children.find((c) => c.name === name);
export const childrenOf = (n: XmlNode | undefined, name: string) => n?.children.filter((c) => c.name === name) ?? [];

/** Follows a path of child names. */
export const path = (n: XmlNode | undefined, ...names: string[]) => names.reduce<XmlNode | undefined>(child, n);

export function find(n: XmlNode | undefined, name: string): XmlNode | undefined {
  for (const c of n?.children ?? []) {
    if (c.name === name) return c;
    const hit = find(c, name);
    if (hit) return hit;
  }
  return undefined;
}

export const allText = (n: XmlNode): string => n.text + n.children.map(allText).join('');

/** Relationship id to target, for the part at `partPath`. */
export function relations(files: Record<string, string>, partPath: string): Record<string, { target: string; external: boolean; type: string }> {
  const slash = partPath.lastIndexOf('/') + 1;
  const dir = partPath.slice(0, slash);
  const xml = files[`${dir}_rels/${partPath.slice(slash)}.rels`];
  const out: Record<string, { target: string; external: boolean; type: string }> = {};
  if (!xml) return out;
  for (const r of childrenOf(child(parseXml(xml), 'Relationships'), 'Relationship')) {
    const external = r.attrs.TargetMode === 'External';
    const target = r.attrs.Target ?? '';
    out[r.attrs.Id] = { target: external ? target : resolvePath(dir, target), external, type: r.attrs.Type ?? '' };
  }
  return out;
}

function resolvePath(dir: string, target: string): string {
  const parts = target.startsWith('/') ? [] : dir.split('/').filter(Boolean);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.filter(Boolean).join('/');
}

/** The part an Office file starts from, whatever it is called. */
export function mainPart(files: Record<string, string>): string | undefined {
  return Object.values(relations(files, '')).find((r) => r.type.endsWith('/officeDocument'))?.target;
}
