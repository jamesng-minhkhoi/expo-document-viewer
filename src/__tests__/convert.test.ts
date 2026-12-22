import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

import { preparePdf, type NativeConverter } from '../convert';
import { docxToHtml, listNumber } from '../convert/docx';
import { rtfToHtml } from '../convert/rtf';
import { tableHtml } from '../convert/sheet';
import { csvToHtml, parseCsv, textToHtml } from '../convert/text';
import { cellAt, formatNumber, xlsxToHtml } from '../convert/xlsx';
import { parseXml, relations } from '../convert/xml';

const FIXTURES = path.join(__dirname, '../../conformance/fixtures');
const unzip = (name: string) => {
  const file = path.join(FIXTURES, name);
  const names = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).trim().split('\n').filter((n) => /\.(xml|rels)$/.test(n));
  return Object.fromEntries(names.map((n) => [n, execFileSync('unzip', ['-p', file, n.replace(/[[\]]/g, '\\$&')], { encoding: 'utf8' })]));
};
const visible = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const needles = (html: string) => visible(html).split('QUARTZNEEDLE').length - 1;

describe('xml', () => {
  it('reads entities, CDATA, comments and ">" inside attributes', () => {
    const a = parseXml('<?xml version="1.0"?><x:a v="1 &gt; 0 > -1"><!-- <b/> --><b>&#x41;&#66;&amp;<![CDATA[<c>]]></b><c/></x:a>').children[0];
    expect(a).toMatchObject({ name: 'a', attrs: { v: '1 > 0 > -1' } });
    expect(a.children.map((c) => [c.name, c.text])).toEqual([['b', 'AB&<c>'], ['c', '']]);
  });

  it('does not expand declared entities', () => {
    expect(parseXml('<!DOCTYPE a [<!ENTITY x "boom">]><a>&x;</a>').children.at(-1)?.text).not.toContain('boom');
  });

  it('survives cut-off input', () => {
    expect(() => parseXml('<a><b c="')).not.toThrow();
  });

  it('resolves relationship targets', () => {
    const rel = (t: string) => `<Relationships><Relationship Id="r1" Type="x/image" Target="${t}"/></Relationships>`;
    expect(relations({ 'word/_rels/document.xml.rels': rel('media/a.png') }, 'word/document.xml').r1.target).toBe('word/media/a.png');
    expect(relations({ 'xl/_rels/workbook.xml.rels': rel('/xl/x.xml') }, 'xl/workbook.xml').r1.target).toBe('xl/x.xml');
    expect(relations({ 'xl/a/_rels/b.xml.rels': rel('../c.xml') }, 'xl/a/b.xml').r1.target).toBe('xl/c.xml');
  });
});

describe('docx', () => {
  const { body, page } = docxToHtml(unzip('report.docx'));

  it('keeps every piece of text, once', () => {
    expect(needles(body)).toBe(3);
    for (const t of ['Vaccination record', 'Tiếng Việt: Ký ức của thú cưng', '日本語 中文 한국어', '<script>alert(1)</script> & stays text', 'Rabies', 'Nested bullet']) expect(visible(body)).toContain(t);
    expect(body).not.toContain('<script');
  });

  it('keeps headings, styles, lists, merged cells, pictures, links and page breaks', () => {
    expect(body).toMatch(/<h1[^>]*><span[^>]*>Vaccination record/);
    expect(body).toMatch(/font-weight:bold[^>]*>bold</);
    expect(body).toMatch(/color:#FF0000;font-size:16pt|font-size:16pt;[^"]*color:#FF0000/);
    expect(body).toMatch(/text-align:center[^>]*><span[^>]*>Centered/);
    expect(visible(body)).toMatch(/1\.First step2\.Second step3\.Third step•Bullet one•Bullet two•Nested bullet/);
    expect(body).toMatch(/<td rowspan="2"/);
    expect(body).toMatch(/<td colspan="2"/);
    expect(body).toMatch(/<img [^>]*src="word\/media\/image1\.png" style="width:144pt/);
    expect(body).toContain('<a href="https://example.com/edv-test">');
    expect(body).toContain('class="break"');
    expect(page).toMatchObject({ width: 612, height: 792 });
  });

  it('ignores links that are not web, mail or phone', () => {
    const files = { 'word/document.xml': '<w:document><w:body><w:p><w:hyperlink r:id="a"><w:r><w:t>x</w:t></w:r></w:hyperlink></w:p></w:body></w:document>', 'word/_rels/document.xml.rels': '<Relationships><Relationship Id="a" TargetMode="External" Target="javascript:alert(1)"/></Relationships>' };
    expect(docxToHtml(files).body).not.toContain('javascript');
  });

  it('numbers lists the way Word does', () => {
    expect([1, 26, 27, 28].map((n) => listNumber(n, 'lowerLetter'))).toEqual(['a', 'z', 'aa', 'bb']);
    expect([4, 9, 14, 2026].map((n) => listNumber(n, 'upperRoman'))).toEqual(['IV', 'IX', 'XIV', 'MMXXVI']);
  });

  it('leaves out deleted text and field instructions', () => {
    const doc = '<w:document><w:body><w:p><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:ins><w:r><w:t>new</w:t></w:r></w:ins><w:r><w:instrText>PAGE</w:instrText></w:r></w:p></w:body></w:document>';
    expect(visible(docxToHtml({ 'word/document.xml': doc }).body)).toBe('new');
  });
});

describe('xlsx', () => {
  const { body, page } = xlsxToHtml(unzip('sheet.xlsx'));

  it('shows formatted values and leaves out hidden parts', () => {
    expect(needles(body)).toBe(3);
    for (const t of ['09/03/2026', '31/12/2026', '1,234.50', '-42.00', '25.6%', 'Expenses', 'Wide', 'Col 30']) expect(visible(body)).toContain(t);
    expect(body).not.toContain('HIDDEN');
    expect(body).toContain('colspan="3"');
    expect(body).toContain('background:#1F4E79');
  });

  it('makes the page as wide as the widest sheet', () => {
    expect(page.width).toBeGreaterThan(1000);
  });

  it.each([
    [0.5, '0%', '50%'], [1234567.891, '#,##0.00', '1,234,567.89'], [-5, '0;(0)', '(5)'], [0, '0;-0;"none"', 'none'], [12, '"$"#,##0.00', '$12.00'],
    [3, '[$€-407] #,##0', '€ 3'], [1.5, '0.##', '1.5'], [46090.75, 'yyyy-mm-dd hh:mm', '2026-03-09 18:00'], [46090.75, 'h:mm AM/PM', '6:00 PM'], [0.0625, 'mm:ss', '30:00'],
    [1.5, '[h]:mm', '36:00'], [46090, 'd mmm yyyy', '9 Mar 2026'], [1500, '0,"K"', '2K'], [0.1 + 0.2, 'General', '0.3'], [-0.001, '0.0', '0.0'], [12345, '0.00E+00', '1.23E+4'], [7, '00000', '00007'],
  ])('formats %p as %p', (n, f, want) => expect(formatNumber(n, f)).toBe(want));

  it('reads cell names', () => expect([cellAt('A1'), cellAt('AB12')]).toEqual([[0, 0], [11, 27]]));
});

describe('text, csv and rtf', () => {
  it('escapes text', () => {
    const { body } = textToHtml(fs.readFileSync(path.join(FIXTURES, 'notes.txt'), 'utf8'));
    expect(needles(body)).toBe(3);
    expect(visible(body)).toContain('<b>not bold</b> & </pre> stays text');
    expect(body.match(/<\/pre>/g)).toHaveLength(body.match(/<pre>/g)!.length);
  });

  it('keeps every line of a long text, blank ones included', () => {
    const lines = Array.from({ length: 350 }, (_, i) => (i % 100 === 0 || i % 100 === 99 ? '' : `line ${i}`));
    const { body } = textToHtml(lines.join('\n'));
    const shown = [...body.matchAll(/<pre>\n([^]*?)\n<\/pre>/g)].flatMap((m) => m[1].split('\n'));
    expect(shown).toEqual(lines);
  });

  it('keeps every row of a long table and never splits a merged cell', () => {
    const rows: { value: string; rowSpan?: number; covered?: boolean }[][] = Array.from({ length: 350 }, (_, i) => [{ value: `r${i}` }, { value: 'x' }]);
    rows[98][0].rowSpan = 5;
    for (let i = 99; i < 103; i++) rows[i][0] = { value: '', covered: true };
    const tables = tableHtml([{ name: '', rows, widths: [] }]).body.split('</table>').filter(Boolean);
    expect(tables.map((t) => t.match(/<tr>/g)!.length)).toEqual([103, 100, 100, 47]);
    expect(tables[0]).toContain('rowspan="5"');
  });

  it('parses quotes, line breaks and other separators', () => {
    expect(parseCsv('a,"b,""c""\nd"\r\n1,2')).toEqual([['a', 'b,"c"\nd'], ['1', '2']]);
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
    expect(needles(csvToHtml(fs.readFileSync(path.join(FIXTURES, 'table.csv'), 'utf8')).body)).toBe(3);
  });

  it('says when a table was cut', () => {
    expect(csvToHtml('a,b\n'.repeat(30_000)).truncated).toBe(true);
    expect(csvToHtml('a,b\n'.repeat(300)).truncated).toBe(false);
  });

  it('reads RTF', () => {
    const { body } = rtfToHtml(fs.readFileSync(path.join(FIXTURES, 'letter.rtf'), 'latin1'));
    expect(needles(body)).toBe(3);
    for (const t of ['Tiếng Việt: Ký ức của thú cưng', '日本語 中文 한국어', 'Cell A']) expect(visible(body)).toContain(t);
    expect(body).toMatch(/font-weight:bold[^>]*>bold</);
    expect(body).toMatch(/rgb\(255,0,0\)|rgb\(251,0,7\)/);
    expect(body).toContain('<table>');
  });

  it('reads RTF escapes and pictures', () => {
    const { body } = rtfToHtml("{\\rtf1\\ansi{\\*\\generator x;}\\{caf\\'e9\\} \\u8364?\\par{\\pict\\pngblip\\picwgoal1440 89504e47}}");
    expect(visible(body)).toBe('{café} €');
    expect(body).toContain('src="data:image/png;base64,iVBORw==" style="width:72pt"');
  });
});

describe('preparePdf', () => {
  const native = (over: Partial<NativeConverter> = {}): NativeConverter => ({
    identify: jest.fn().mockResolvedValue({ format: 'text', key: 'k' }),
    imageToPdf: jest.fn().mockResolvedValue('file:///image.pdf'),
    readText: jest.fn().mockResolvedValue({ text: 'hello', truncated: true }),
    unpack: jest.fn(),
    htmlToPdf: jest.fn().mockResolvedValue('file:///text.pdf'),
    ...over,
  });

  it('converts text and says it was cut', async () => {
    const n = native();
    await expect(preparePdf(n, 'file:///a.txt')).resolves.toEqual({ uri: 'file:///text.pdf', format: 'text', truncated: true });
    expect(n.htmlToPdf).toHaveBeenCalledWith(expect.stringContaining("default-src 'none'"), 'k', expect.anything(), true);
  });

  it('reuses an earlier copy', async () => {
    const n = native({ identify: jest.fn().mockResolvedValue({ format: 'docx', key: 'k', pdfUri: 'file:///old.pdf' }) });
    await expect(preparePdf(n, 'file:///a.docx')).resolves.toMatchObject({ uri: 'file:///old.pdf', format: 'docx' });
    expect(n.unpack).not.toHaveBeenCalled();
  });

  it('runs one conversion for callers that ask at once, and starts again after a failure', async () => {
    const identify = jest.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue({ format: 'image', key: 'k' });
    const n = native({ identify });
    await expect(preparePdf(n, 'file:///a.jpg')).rejects.toThrow('x');
    await Promise.all([preparePdf(n, 'file:///a.jpg'), preparePdf(n, 'file:///a.jpg')]);
    expect(n.imageToPdf).toHaveBeenCalledTimes(1);
  });
});
