"""Build .twenty's original ASCII-only pixel numerals (fontTools + Brotli).

Development tooling only; neither package is a runtime dependency.
The source grid is 5 by 7. Equal advance widths avoid counter/timer jitter.
"""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

DIGITS = [
    ['01110','11001','11001','10101','10011','10011','01110'],
    ['00100','01100','00100','00100','00100','00100','01110'],
    ['01110','10001','00001','00010','00100','01000','11111'],
    ['11110','00001','00001','01110','00001','00001','11110'],
    ['00010','00110','01010','10010','11111','00010','00010'],
    ['11111','10000','10000','11110','00001','00001','11110'],
    ['00110','01000','10000','11110','10001','10001','01110'],
    ['11111','00001','00010','00100','01000','01000','01000'],
    ['01110','10001','10001','01110','10001','10001','01110'],
    ['01110','10001','10001','01111','00001','00010','01100'],
]

def build(bold):
    fb = FontBuilder(1000, isTTF=True)
    names = ['.notdef'] + [f'digit{i}' for i in range(10)]
    fb.setupGlyphOrder(names)
    fb.setupCharacterMap({48+i: names[i+1] for i in range(10)})
    glyphs = {'.notdef': TTGlyphPen(None).glyph()}
    for i, grid in enumerate(DIGITS):
        pen = TTGlyphPen(None)
        # Unjoined pixel rectangles preserve squared details at any zoom.
        for row, cells in enumerate(grid):
            for col, filled in enumerate(cells):
                if filled != '1':
                    continue
                x, y = 50 + col*100, (6-row)*100
                thick = 112 if bold else 100
                pen.moveTo((x,y)); pen.lineTo((x+thick,y))
                pen.lineTo((x+thick,y+thick)); pen.lineTo((x,y+thick)); pen.closePath()
        glyphs[names[i+1]] = pen.glyph()
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({name:(620,50) for name in names})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    style = 'Bold' if bold else 'Regular'
    fb.setupNameTable({'familyName':'Twenty Digits','styleName':style,
        'uniqueFontIdentifier':f'TwentyDigits-1.0-{style}',
        'fullName':f'Twenty Digits {style}','psName':f'TwentyDigits-{style}',
        'version':'Version 1.0', 'copyright':'Original pixel numerals for .twenty, 2026. MIT License.'})
    fb.setupOS2(sTypoAscender=800,sTypoDescender=-200,usWinAscent=800,
        usWinDescent=200,usWeightClass=700 if bold else 400,
        sxHeight=500,sCapHeight=700,fsSelection=32 if bold else 64)
    fb.setupPost(isFixedPitch=1)
    fb.setupMaxp()
    fb.font['head'].macStyle = 1 if bold else 0
    # Reproducible font build independent of the wall clock.
    fb.font['head'].created = fb.font['head'].modified = 3880224000
    fb.font.recalcTimestamp = False
    fb.font.flavor = 'woff2'
    out = Path(__file__).resolve().parents[1] / 'public/fonts/twenty-digits'
    out.mkdir(parents=True,exist_ok=True)
    fb.save(out/f'TwentyDigits-{style}.woff2')

if __name__ == '__main__':
    build(False)
    build(True)
