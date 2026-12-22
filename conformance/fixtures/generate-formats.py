"""Writes the non-PDF fixtures. Needs python-docx, openpyxl, python-pptx and Pillow, plus macOS `sips` and `textutil`.

The Office files come from independent writers, so our readers are not tested on files shaped for them.
Every text format holds QUARTZNEEDLE exactly three times.
"""
import subprocess, sys
from datetime import datetime
from pathlib import Path
from PIL import Image, ImageDraw
import docx, openpyxl, pptx
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.shared import Pt, RGBColor, Inches
from openpyxl.styles import Font, PatternFill, Alignment

OUT = Path(__file__).parent
N = 'QUARTZNEEDLE'
VI = 'Tiếng Việt: Ký ức của thú cưng'
CJK = '日本語 中文 한국어'

def corners(w, h, mode='RGB', bg=(200, 200, 200)):
    """Red top left, green top right, blue bottom left, yellow bottom right."""
    im = Image.new(mode, (w, h), bg)
    d = ImageDraw.Draw(im)
    s = min(w, h) // 4
    for x, y, c in [(0, 0, (255, 0, 0)), (w - s, 0, (0, 160, 0)), (0, h - s, (0, 0, 255)), (w - s, h - s, (255, 220, 0))]:
        d.rectangle([x, y, x + s - 1, y + s - 1], fill=c)
    return im

# The pixels lie on their side and EXIF says so: a reader that ignores it shows red at the top right.
photo = corners(600, 800)
exif = Image.Exif(); exif[0x0112] = 6
photo.transpose(Image.Transpose.ROTATE_90).save(OUT / 'photo-rotated.jpg', quality=90, exif=exif)
photo.save(OUT / 'photo.webp', quality=85)
clear = corners(600, 800, 'RGBA', (0, 0, 0, 0)); clear.save(OUT / 'clear.png')
photo.save(OUT / '_t.png'); subprocess.run(['sips', '-s', 'format', 'heic', str(OUT / '_t.png'), '--out', str(OUT / 'photo.heic')], check=True, stdout=subprocess.DEVNULL)
(OUT / '_t.png').unlink()
frames = [Image.new('RGB', (300, 200), c) for c in [(255, 0, 0), (0, 0, 255)]]
frames[0].save(OUT / 'moving.gif', save_all=True, append_images=frames[1:], duration=600, loop=0)

lines = [f'Plain text file {N}', VI, CJK, 'Quotes “curly” and a tab:\tafter', '<b>not bold</b> & </pre> stays text']
lines += [f'Line {i}' + (f' {N}' if i in (60, 150) else '') for i in range(1, 181)]
(OUT / 'notes.txt').write_text('\n'.join(lines), 'utf-8')
(OUT / 'notes-utf16.txt').write_bytes('\r\n'.join(lines).encode('utf-16'))
(OUT / 'notes-1252.txt').write_bytes(f'Café “{N}” costs 5 €\n{N}\n{N}\n'.encode('cp1252'))
(OUT / 'table.csv').write_text('Name,Note,Amount\n' + f'Mochi,"Comma, ""quoted"" {N}",12.50\n' + f'"Two\nlines",{N},7\n{VI},{N},{CJK}\n', 'utf-8')

d = docx.Document()
d.add_heading('Vaccination record', 1)
p = d.add_paragraph('Normal, '); p.add_run('bold').bold = True; p.add_run(', '); p.add_run('italic').italic = True
r = p.add_run(' and red 16pt'); r.font.color.rgb = RGBColor(255, 0, 0); r.font.size = Pt(16)
d.add_paragraph(f'Centered {N}').alignment = WD_ALIGN_PARAGRAPH.CENTER
d.add_paragraph(VI); d.add_paragraph(CJK); d.add_paragraph('<script>alert(1)</script> & stays text')
for t in ('First step', 'Second step', 'Third step'): d.add_paragraph(t, style='List Number')
for t in ('Bullet one', 'Bullet two'): d.add_paragraph(t, style='List Bullet')
d.add_paragraph('Nested bullet', style='List Bullet 2')
t = d.add_table(rows=4, cols=3); t.style = 'Table Grid'
for i, row in enumerate([['Vaccine', 'Date', 'Clinic'], ['Rabies', '2026-01-02', 'Main St'], ['DHPP', '2026-02-03', N], ['Lepto', '2026-03-04', 'Main St']]):
    for j, v in enumerate(row): t.cell(i, j).text = v
t.cell(1, 2).merge(t.cell(2, 2)); t.cell(3, 0).merge(t.cell(3, 1))
corners(300, 200).save(OUT / '_p.png'); d.add_picture(str(OUT / '_p.png'), width=Inches(2)); (OUT / '_p.png').unlink()
rel = d.part.relate_to('https://example.com/edv-test', docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
h = docx.oxml.parse_xml(f'<w:hyperlink xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="{rel}"><w:r><w:t>A web link</w:t></w:r></w:hyperlink>')
d.add_paragraph()._p.append(h)
d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
d.add_paragraph(f'Second page {N}')
d.save(OUT / 'report.docx')

b = openpyxl.Workbook(); s = b.active; s.title = 'Expenses'
s.append(['Date', 'Item', 'Amount', 'Share'])
for c in s[1]: c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='1F4E79')
for row in [(datetime(2026, 3, 9), f'Food {N}', 1234.5, 0.256), (datetime(2026, 12, 31), VI, -42, 0.5)]: s.append(row)
for r in (2, 3): s.cell(r, 1).number_format = 'dd/mm/yyyy'; s.cell(r, 3).number_format = '#,##0.00'; s.cell(r, 4).number_format = '0.0%'
s['A5'] = f'Merged {N}'; s.merge_cells('A5:C5'); s['A5'].alignment = Alignment(horizontal='center')
s.column_dimensions['B'].width = 40; s['F1'] = 'HIDDENCOLUMN'; s.column_dimensions['F'].hidden = True
w = b.create_sheet('Wide'); w.append([f'Col {i}' for i in range(1, 31)]); w.append([N] + list(range(2, 31)))
b.create_sheet('Secret').append(['HIDDENSHEET']); b['Secret'].sheet_state = 'hidden'
b.save(OUT / 'sheet.xlsx')

q = pptx.Presentation(); q.slides.add_slide(q.slide_layouts[6]); q.save(OUT / 'slides.pptx')
html = OUT / '_l.html'
html.write_text(f'<meta charset="utf-8"><p>Letter <b>bold</b> {N}</p><p style="color:red">{VI}</p><p>{CJK}</p><p align="center">{N}</p><table border=1><tr><td>Cell A</td><td>{N}</td></tr></table>', 'utf-8')
for kind in ('rtf', 'doc'): subprocess.run(['textutil', '-convert', kind, str(html), '-output', str(OUT / ('letter.rtf' if kind == 'rtf' else 'old-word.doc'))], check=True)
html.unlink()
(OUT / 'broken.docx').write_bytes((OUT / 'report.docx').read_bytes()[:6000])
(OUT / 'unknown.bin').write_bytes(bytes(range(256)) * 8)
