"""Makes public/fonts/jost-condensed.woff2, the lettering of the logo and the navigation.

McMaster-Carr uses Futura Bold Condensed, which is not free. Jost Black squeezed to 60% comes close. Run it with:
    uv run --with fonttools --with brotli scripts/gen_font.py 'Jost[wght].ttf'
Jost is at https://github.com/google/fonts/tree/main/ofl/jost, under the SIL Open Font License 1.1.
"""

import sys

from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SQUEEZE = 0.6
FAMILY = "Jost Condensed"

font = instantiateVariableFont(TTFont(sys.argv[1]), {"wght": 900})
options = subset.Options()
options.layout_features = []  # kerning would need squeezing too
options.name_IDs = [0, 1, 2, 4, 6, 13, 14]
subsetter = subset.Subsetter(options)
subsetter.populate(unicodes=[*range(32, 127), 0x2019])
subsetter.subset(font)

glyphs = font.getGlyphSet()
squeezed = {}
for name in font.getGlyphOrder():
    recording, pen = DecomposingRecordingPen(glyphs), TTGlyphPen(None)
    glyphs[name].draw(recording)
    recording.replay(TransformPen(pen, (SQUEEZE, 0, 0, 1, 0, 0)))
    squeezed[name] = pen.glyph()
for name, glyph in squeezed.items():
    glyph.recalcBounds(font["glyf"])
    font["glyf"][name] = glyph
    font["hmtx"][name] = (round(font["hmtx"][name][0] * SQUEEZE), getattr(glyph, "xMin", 0))

for record in font["name"].names:
    if record.nameID in (1, 4):
        record.string = FAMILY
    elif record.nameID == 6:
        record.string = FAMILY.replace(" ", "")
font.flavor = "woff2"
font.save("public/fonts/jost-condensed.woff2")
