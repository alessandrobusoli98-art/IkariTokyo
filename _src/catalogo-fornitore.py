#!/usr/bin/env python3
"""File Excel per il fornitore: api/_grafiche/_catalogo/sku-ikaritokyo.xlsx.

Fogli: «Leggimi» (come leggere SKU e file), «Prodotti» (una riga per prodotto,
con le miniature di mockup e grafica), «SKU» (una riga per taglia), «Grafiche»
(ogni file con i prodotti che lo usano). Le grafiche non viaggiano per email:
ogni riga ha il link al file su Google Drive (mappa SKU → id in
_src/drive-grafiche.json). Legge i prodotti da api/_lib/sku.js.
Da rilanciare quando cambia il catalogo:

    python3 _src/catalogo-fornitore.py

Le miniature dei mockup si scaricano da Cloudinary (cache nella cartella
temporanea). Il file viene copiato anche in _src/sku-ikaritokyo.xlsx.
"""
import io, json, os, shutil, subprocess, tempfile, urllib.request
from openpyxl import Workbook
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'api', '_grafiche', '_catalogo')
CACHE = os.path.join(tempfile.gettempdir(), 'ikari-mockup-200')
# Copie su Google Drive (cartella «IkariTokyo — Grafiche per la stampa»): SKU base → id del file.
DRIVE = json.load(open(os.path.join(ROOT, '_src', 'drive-grafiche.json')))
DRIVE_CARTELLA = 'https://drive.google.com/drive/folders/1exiYQnCcAOmiQYXkBtC7A_dsY8yxBL79'
DRIVE_SOTTO = {'Maglia': 'https://drive.google.com/drive/folders/1GSRHBgvKCHJ6O6DdN52PZ-I4fua6QwQZ',
               'Felpa': 'https://drive.google.com/drive/folders/1JuB4F8k8mfsW87BBIAbLP1qoe8A0rwzK'}

prodotti = json.loads(subprocess.check_output(
    ['node', '-e', "process.stdout.write(JSON.stringify(require('./api/_lib/sku.js').PRODOTTI))"], cwd=ROOT))
peso = {p['grafica']: os.path.getsize(os.path.join(ROOT, 'api', '_grafiche', p['grafica'])) for p in prodotti if p['grafica']}

COLORE = {'nero': 'Nero', 'bianco': 'Bianco', 'marrone': 'Marrone'}
MANCA = 'MANCANTE — chiedetelo a IkariTokyo'
RED, DARK, MID, LINE = 'C41230', '0C0C0C', '666666', 'DDDDDD'
head_font, head_fill = Font(bold=True, color='FFFFFF'), PatternFill('solid', fgColor=DARK)
red_bold, link = Font(bold=True, color=RED), Font(color=RED, underline='single')
bottom = Border(bottom=Side(style='thin', color=LINE))
top_left = Alignment(vertical='top', wrap_text=True)
center_left = Alignment(vertical='center', wrap_text=True)


def miniatura(p):
    os.makedirs(CACHE, exist_ok=True)
    f = os.path.join(CACHE, p['id'] + '.jpg')
    if not os.path.exists(f) or os.path.getsize(f) == 0:
        url = p['mockup'].replace('f_jpg,q_85,w_900', 'f_jpg,q_80,w_200')
        with urllib.request.urlopen(url, timeout=30) as r, open(f, 'wb') as o:
            o.write(r.read())
    img = XLImage(f)
    img.width, img.height = 64, 80
    return img


def grafica(file, w=64, h=80):
    """Miniatura della grafica originale, su grigio chiaro (così si vedono anche le stampe bianche)."""
    from PIL import Image as PImage
    PImage.MAX_IMAGE_PIXELS = None
    src = os.path.join(ROOT, 'api', '_grafiche', file)
    os.makedirs(CACHE, exist_ok=True)
    f = os.path.join(CACHE, f'graf-{w}x{h}-{int(os.path.getmtime(src))}-{file}.jpg')
    if not os.path.exists(f):
        im = PImage.open(src)
        im.draft('RGB', (w * 4, h * 4))
        im = im.convert('RGBA')
        im.thumbnail((w * 2, h * 2), PImage.LANCZOS)
        fondo = PImage.new('RGBA', im.size, (214, 214, 214, 255))
        fondo.alpha_composite(im)
        fondo.convert('RGB').save(f, 'JPEG', quality=82, optimize=True)
    img = XLImage(f)
    s = min(w / (img.width / 2), h / (img.height / 2))
    img.width, img.height = round(img.width / 2 * s), round(img.height / 2 * s)
    return img


def intestazione(ws, titoli, larghezze):
    ws.append(titoli)
    for c in ws[1]:
        c.font, c.fill, c.alignment = head_font, head_fill, Alignment(vertical='center')
    ws.row_dimensions[1].height = 22
    for i, w in enumerate(larghezze, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = 'A2'


def mockup_link(cell, url):
    cell.value, cell.hyperlink, cell.font = 'apri mockup', url, link


def capo(p):
    return 'Felpa' if p['sku'].startswith('IK-HD') else 'Maglia'


def drive_link(cell, p):
    """«Maglia · nika.png» che apre il file su Drive; se non c'è, lo dice in rosso."""
    if not p['grafica']:
        cell.value, cell.font = MANCA, red_bold
    elif p['sku'] in DRIVE:
        cell.value = f"{capo(p)} · {p['grafica']}"
        cell.hyperlink = f"https://drive.google.com/file/d/{DRIVE[p['sku']]}/view"
        cell.font = link
    else:
        cell.value, cell.font = f"{capo(p)} · {p['grafica']} — non ancora su Drive", red_bold


wb = Workbook()

# ── Leggimi ──────────────────────────────────────────────────────────
ws = wb.active
ws.title = 'Leggimi'
ws.column_dimensions['A'].width = 22
ws.column_dimensions['B'].width = 95
ws.sheet_view.showGridLines = False
n_sku = sum(len(p['taglie']) for p in prodotti)
n_graf = len(peso)
senza = [p for p in prodotti if not p['grafica']]
righe = [
    ('Catalogo IkariTokyo', None),
    (f'{len(prodotti)} prodotti · {n_sku} SKU · {n_graf} grafiche originali', None),
    (None, None),
    ('Fogli', None),
    ('Prodotti', 'Una riga per prodotto, con la miniatura del mockup e della grafica originale, il colore del capo, le taglie, il file della grafica e le note.'),
    ('SKU', 'Una riga per ogni taglia: è lo SKU scritto nelle email degli ordini e in Sendcloud.'),
    ('Grafiche', 'Ogni file di stampa, con l\'anteprima, il peso, i prodotti che lo usano e il link su Drive.'),
    (None, None),
    ('Come leggere uno SKU', None),
    ('Esempio', 'IK-TS14-NE-M'),
    ('IK', 'IkariTokyo'),
    ('TS / HD', 'TS = t-shirt · HD = felpa'),
    ('14', 'numero del prodotto'),
    ('NE / BI / MA', 'colore del capo: NE nero · BI bianco · MA marrone'),
    ('M', 'taglia (XS, S, M, L, XL, XXL; le felpe da S a XXL)'),
    (None, None),
    ('File grafica', 'Il nome del file di stampa. Alcuni file servono per più prodotti.'),
    ('Grafica su Drive', 'Il link apre il file di stampa su Google Drive: il testo dice se è per la maglia o per la felpa e quale grafica è. Da Drive si scarica l\'originale a piena risoluzione.'),
    ('Cartella Drive', 'IkariTokyo — Grafiche per la stampa (sottocartelle Maglie e Felpe)'),
    ('MANCANTE', f'{len(senza)} prodotti non hanno ancora il file di stampa: se arriva un ordine, scriveteci e ve lo mandiamo.'),
    ('Nota', 'Indicazioni di stampa per il singolo prodotto: leggetele prima di stampare.'),
    (None, None),
    ('Contatti', 'info@ikaritokyo.it — oppure rispondete all\'email del catalogo.'),
]
for a, b in righe:
    ws.append([a, b])
    r = ws.max_row
    ws.cell(r, 1).alignment = ws.cell(r, 2).alignment = top_left
for r in (1, 2, 4, 9):
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
    ws.cell(r, 1).alignment = Alignment(vertical='top', wrap_text=False)
ws.row_dimensions[1].height = 28
ws['A1'].font = Font(bold=True, size=18)
ws['A2'].font = Font(color=MID, size=12)
for r in (4, 9):
    ws.cell(r, 1).font = Font(bold=True, color=RED, size=12)
ws['B10'].font = Font(bold=True, size=12)
for r in range(5, ws.max_row + 1):
    if ws.cell(r, 1).value and r != 9:
        ws.cell(r, 1).font = Font(bold=True)
ws['A20'].font = red_bold
ws['B19'].hyperlink, ws['B19'].font = DRIVE_CARTELLA, link

# ── Prodotti (con miniature) ─────────────────────────────────────────
ws = wb.create_sheet('Prodotti')
intestazione(ws, ['Mockup', 'Grafica', 'SKU base', 'Prodotto', 'Serie', 'Tipo', 'Colore capo', 'Taglie', 'Grafica su Drive', 'Nota', 'Link mockup'],
             [11, 11, 14, 28, 22, 9, 12, 17, 54, 48, 13])
for p in prodotti:
    ws.append([None, None, p['sku'], p['nome'], p['serie'], p['tipo'], COLORE.get(p['colore'], p['colore']), ' '.join(p['taglie']),
               None, p['nota'] or '', None])
    r = ws.max_row
    ws.row_dimensions[r].height = 64
    ws.add_image(miniatura(p), f'A{r}')
    if p['grafica']:
        ws.add_image(grafica(p['grafica']), f'B{r}')
    for c in ws[r]:
        c.alignment, c.border = center_left, bottom
    ws.cell(r, 3).font = Font(bold=True)
    drive_link(ws.cell(r, 9), p)
    mockup_link(ws.cell(r, 11), p['mockup'])
ws.auto_filter.ref = f'C1:K{ws.max_row}'

# ── SKU (una riga per taglia) ────────────────────────────────────────
ws = wb.create_sheet('SKU')
intestazione(ws, ['SKU', 'Prodotto', 'Serie', 'Tipo', 'Colore capo', 'Taglia', 'Grafica su Drive', 'Nota', 'Link mockup', 'Id sito'],
             [17, 28, 22, 9, 12, 8, 54, 48, 13, 9])
for p in prodotti:
    for t in p['taglie']:
        ws.append([f"{p['sku']}-{t}", p['nome'], p['serie'], p['tipo'], COLORE.get(p['colore'], p['colore']), t,
                   None, p['nota'] or '', None, p['id']])
        r = ws.max_row
        ws.cell(r, 1).font = Font(bold=True)
        drive_link(ws.cell(r, 7), p)
        mockup_link(ws.cell(r, 9), p['mockup'])
ws.auto_filter.ref = ws.dimensions

# ── Grafiche ─────────────────────────────────────────────────────────
ws = wb.create_sheet('Grafiche')
intestazione(ws, ['Anteprima', 'File grafica', 'Peso (MB)', 'Usata per', 'Su Drive'], [17, 40, 12, 64, 22])
usi = {}
for p in prodotti:
    if p['grafica']:
        usi.setdefault(p['grafica'], []).append(p)
for f in sorted(usi):
    ws.append([None, f, round(peso[f] / 1048576, 1), '\n'.join(f"{p['sku']} — {p['nome']} ({p['tipo']})" for p in usi[f]), None])
    r = ws.max_row
    q = next((p for p in usi[f] if p['sku'] in DRIVE), None)
    ws.row_dimensions[r].height = 92
    ws.add_image(grafica(f, 112, 112), f'A{r}')
    for c in ws[r]:
        c.alignment, c.border = top_left, bottom
    ws.cell(r, 2).font = Font(bold=True)
    ws.cell(r, 3).number_format = '0.0'
    ws.cell(r, 3).alignment = Alignment(horizontal='center', vertical='top')
    if q:
        c = ws.cell(r, 5)
        c.value, c.hyperlink, c.font = 'apri su Drive', f"https://drive.google.com/file/d/{DRIVE[q['sku']]}/view", link
    else:
        ws.cell(r, 5).value, ws.cell(r, 5).font = 'non ancora su Drive', red_bold
ws.auto_filter.ref = f'B1:E{ws.max_row}'

for s in wb.worksheets:  # in stampa / PDF: orizzontale, tutte le colonne in una pagina
    s.page_setup.orientation = 'landscape'
    s.page_setup.paperSize = s.PAPERSIZE_A4
    s.page_setup.fitToWidth, s.page_setup.fitToHeight = 1, 0
    s.sheet_properties.pageSetUpPr.fitToPage = True
    if s.title != 'Leggimi':
        s.print_title_rows = '1:1'
wb.active = 0
os.makedirs(OUT, exist_ok=True)
xlsx = os.path.join(OUT, 'sku-ikaritokyo.xlsx')
wb.save(xlsx)
shutil.copy(xlsx, os.path.join(ROOT, '_src', 'sku-ikaritokyo.xlsx'))
print(f'{len(prodotti)} prodotti, {n_sku} SKU, {n_graf} grafiche → {xlsx} ({os.path.getsize(xlsx) // 1024} KB)')
