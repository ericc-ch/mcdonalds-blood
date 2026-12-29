#!/usr/bin/env python3
"""
Generates a pixel-aligned 8x6 (48-tile) antialiased raster industrial hardware sprite sheet
(768x576, 96x96 per tile) in public/img/hardware-sprite.webp. Needs cwebp:
nix shell nixpkgs#python3 nixpkgs#libwebp -c python3 scripts/gen_sprite.py
Each tile corresponds 1:1 to subcategories 0..47 in blood/catalog/model.blood.
"""
import math
import os
import struct
import subprocess
import zlib

COLS = 8
ROWS = 6
TILE = 96
SS = 2  # 2x2 supersampling for crisp antialiased metallic edges
W = COLS * TILE
H = ROWS * TILE


class TileCanvas:
    """192x192 supersampled RGBA buffer for one 96x96 hardware tile."""
    def __init__(self, size=TILE * SS):
        self.n = size
        # Soft light industrial studio background (#f9faf8 -> #f2f4f1)
        self.r = bytearray(size * size)
        self.g = bytearray(size * size)
        self.b = bytearray(size * size)
        for y in range(size):
            t = y / (size - 1)
            br = int(252 - 9 * t)
            bg = int(253 - 8 * t)
            bb = int(251 - 9 * t)
            row_off = y * size
            self.r[row_off:row_off + size] = bytes([br]) * size
            self.g[row_off:row_off + size] = bytes([bg]) * size
            self.b[row_off:row_off + size] = bytes([bb]) * size

    def blend(self, x, y, cr, cg, cb, a=1.0):
        if x < 0 or y < 0 or x >= self.n or y >= self.n or a <= 0.0:
            return
        idx = y * self.n + x
        if a >= 0.999:
            self.r[idx] = max(0, min(255, int(cr)))
            self.g[idx] = max(0, min(255, int(cg)))
            self.b[idx] = max(0, min(255, int(cb)))
        else:
            inv = 1.0 - a
            self.r[idx] = max(0, min(255, int(self.r[idx] * inv + cr * a)))
            self.g[idx] = max(0, min(255, int(self.g[idx] * inv + cg * a)))
            self.b[idx] = max(0, min(255, int(self.b[idx] * inv + cb * a)))

    def metal_rect(self, x0, y0, x1, y1, base, vertical=True, border=True):
        x0i, y0i = max(0, int(x0)), max(0, int(y0))
        x1i, y1i = min(self.n, int(x1)), min(self.n, int(y1))
        br, bg, bb = base
        span = max(1, (y1i - y0i) if vertical else (x1i - x0i))
        for y in range(y0i, y1i):
            for x in range(x0i, x1i):
                t = ((y - y0i) if vertical else (x - x0i)) / span
                # Cylindrical metallic sheen: highlight near 0.28, shadow near 0.85
                sheen = math.exp(-((t - 0.27) / 0.19) ** 2) * 0.42 - ((t - 0.5) ** 2) * 0.45
                mul = 0.88 + sheen
                r = br * mul + max(0.0, sheen) * 68
                g = bg * mul + max(0.0, sheen) * 68
                b = bb * mul + max(0.0, sheen) * 68
                if border and (x == x0i or x == x1i - 1 or y == y0i or y == y1i - 1):
                    r *= 0.48
                    g *= 0.48
                    b *= 0.48
                self.blend(x, y, r, g, b, 1.0)

    def disc(self, cx, cy, rad, base, inner_rad=0.0, outline=True, shine=True):
        x0 = max(0, int(cx - rad - 2))
        x1 = min(self.n, int(cx + rad + 3))
        y0 = max(0, int(cy - rad - 2))
        y1 = min(self.n, int(cy + rad + 3))
        br, bg, bb = base
        for y in range(y0, y1):
            dy = y - cy
            for x in range(x0, x1):
                dx = x - cx
                d = math.hypot(dx, dy)
                if d <= rad + 1.0 and d >= inner_rad - 1.0:
                    a_out = max(0.0, min(1.0, rad + 0.6 - d))
                    a_in = 1.0 if inner_rad <= 0 else max(0.0, min(1.0, d - inner_rad + 0.6))
                    a = a_out * a_in
                    if a <= 0.0:
                        continue
                    nx = dx / max(1.0, rad)
                    ny = dy / max(1.0, rad)
                    light = (-nx * 0.55 - ny * 0.72 + 0.5) if shine else 0.35
                    spec = max(0.0, light) ** 3 * 75 if shine else 0.0
                    mul = 0.72 + max(-0.25, light * 0.36)
                    r = br * mul + spec
                    g = bg * mul + spec
                    b = bb * mul + spec
                    if outline and (abs(d - rad) < 1.3 or (inner_rad > 0 and abs(d - inner_rad) < 1.3)):
                        r *= 0.46
                        g *= 0.46
                        b *= 0.46
                    self.blend(x, y, r, g, b, a)

    def line(self, x0, y0, x1, y1, w, color):
        dist = max(1.0, math.hypot(x1 - x0, y1 - y0))
        steps = int(dist * 1.5) + 1
        r_rad = max(0.7, w * 0.5)
        for i in range(steps + 1):
            t = i / steps
            px = x0 + (x1 - x0) * t
            py = y0 + (y1 - y0) * t
            self.disc(px, py, r_rad, color, 0.0, False, False)

    def polygon(self, pts, base, outline=True):
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        minx, maxx = max(0, int(min(xs)) - 1), min(self.n - 1, int(max(xs)) + 1)
        miny, maxy = max(0, int(min(ys)) - 1), min(self.n - 1, int(max(ys)) + 1)
        br, bg, bb = base
        h_span = max(1.0, maxy - miny)
        n = len(pts)
        for y in range(miny, maxy + 1):
            nodes = []
            j = n - 1
            for i in range(n):
                xi, yi = pts[i]
                xj, yj = pts[j]
                if (yi < y <= yj) or (yj < y <= yi):
                    nodes.append(xi + (y - yi) / (yj - yi) * (xj - xi))
                j = i
            nodes.sort()
            t = (y - miny) / h_span
            sheen = math.exp(-((t - 0.3) / 0.22) ** 2) * 0.32
            mul = 0.84 + sheen - (t * 0.16)
            for k in range(0, len(nodes) - 1, 2):
                sx = max(minx, int(nodes[k]))
                ex = min(maxx, int(nodes[k + 1]))
                for x in range(sx, ex + 1):
                    self.blend(x, y, br * mul + sheen * 55, bg * mul + sheen * 55, bb * mul + sheen * 55, 1.0)
        if outline:
            for i in range(n):
                x0, y0 = pts[i]
                x1, y1 = pts[(i + 1) % n]
                self.line(x0, y0, x1, y1, 2.2, (br * 0.42, bg * 0.42, bb * 0.42))

    def hex_poly(self, cx, cy, rad, angle_deg=0.0):
        pts = []
        for i in range(6):
            a = math.radians(angle_deg + i * 60.0)
            pts.append((cx + math.cos(a) * rad, cy + math.sin(a) * rad))
        return pts

    def shadow_ellipse(self, cx, cy, rx, ry):
        for y in range(max(0, int(cy - ry - 2)), min(self.n, int(cy + ry + 3))):
            for x in range(max(0, int(cx - rx - 2)), min(self.n, int(cx + rx + 3))):
                d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2
                if d < 1.0:
                    self.blend(x, y, 42, 48, 44, (1.0 - d) * 0.14)

    def downsample(self):
        out = bytearray(TILE * TILE * 3)
        for y in range(TILE):
            for x in range(TILE):
                sr = sg = sb = 0
                for dy in range(SS):
                    row = (y * SS + dy) * self.n + (x * SS)
                    for dx in range(SS):
                        idx = row + dx
                        sr += self.r[idx]
                        sg += self.g[idx]
                        sb += self.b[idx]
                o = (y * TILE + x) * 3
                out[o] = sr // (SS * SS)
                out[o + 1] = sg // (SS * SS)
                out[o + 2] = sb // (SS * SS)
        return out


# Material palettes (RGB)
STEEL = (152, 162, 170)
DARK_STEEL = (74, 82, 90)
STAINLESS = (182, 190, 196)
ALUM = (198, 206, 214)
BRASS = (198, 164, 78)
COPPER = (188, 114, 78)
BLACK_OX = (54, 60, 66)
RUBBER = (46, 50, 54)
VITON = (138, 72, 46)
BLUE_ACETAL = (64, 118, 174)
GREEN_IND = (34, 118, 74)
AMBER_IND = (206, 134, 42)
RED_IND = (186, 62, 52)
WHITE_PTFE = (224, 228, 226)
GOLD_ZINC = (192, 166, 94)


def draw_threads(c, x0, y0, x1, y1, pitch=8):
    for x in range(int(x0) + 4, int(x1) - 3, pitch):
        c.line(x, y0 + 2, x + 3, y1 - 2, 1.8, (58, 64, 70))


def draw_tile(idx):
    c = TileCanvas()
    c.shadow_ellipse(96, 156, 58, 11)

    if idx == 0:  # Socket Head Screws
        c.metal_rect(34, 60, 74, 132, BLACK_OX, vertical=True)
        for y in range(65, 130, 6):
            c.line(36, y, 72, y, 1.4, (32, 36, 40))
        c.metal_rect(74, 78, 160, 114, BLACK_OX, vertical=True)
        draw_threads(c, 92, 78, 158, 114, 7)
    elif idx == 1:  # Hex Head Bolts
        c.metal_rect(34, 54, 66, 138, STAINLESS, vertical=True)
        c.line(36, 76, 64, 76, 2.0, (92, 100, 108))
        c.line(36, 116, 64, 116, 2.0, (92, 100, 108))
        c.metal_rect(66, 78, 162, 114, STAINLESS, vertical=True)
        draw_threads(c, 104, 78, 160, 114, 7)
    elif idx == 2:  # Lock & Hex Nuts
        c.polygon(c.hex_poly(96, 96, 54, 30), STAINLESS)
        c.disc(96, 96, 28, BLUE_ACETAL, 20, outline=True, shine=False)
        c.disc(96, 96, 20, (246, 248, 246), 0, outline=True, shine=False)
    elif idx == 3:  # Flat & Lock Washers
        c.disc(96, 96, 54, STAINLESS, 24, outline=True, shine=True)
        c.disc(96, 96, 24, (246, 248, 246), 0, outline=False, shine=False)
    elif idx == 4:  # Aluminum Bars & Plate
        c.polygon([(34, 116), (118, 62), (160, 78), (76, 132)], ALUM)
        c.polygon([(34, 116), (76, 132), (76, 148), (34, 132)], (160, 170, 178))
        c.polygon([(76, 132), (160, 78), (160, 94), (76, 148)], (136, 146, 156))
    elif idx == 5:  # Stainless Rods & Tubing
        c.metal_rect(28, 72, 162, 118, STAINLESS, vertical=True)
        c.disc(160, 95, 23, (124, 132, 140), 12, outline=True, shine=True)
        c.disc(160, 95, 12, (62, 68, 74), 0, outline=False, shine=False)
    elif idx == 6:  # Brass & Copper Stock
        c.metal_rect(30, 68, 146, 124, BRASS, vertical=True)
        c.polygon(c.hex_poly(146, 96, 29, 0), (176, 142, 64))
    elif idx == 7:  # Acetal & Nylon Plastic
        c.polygon([(36, 62), (144, 52), (158, 126), (50, 138)], WHITE_PTFE)
        c.polygon([(50, 138), (158, 126), (158, 142), (50, 152)], (188, 194, 192))
        c.metal_rect(58, 76, 126, 94, BLUE_ACETAL, vertical=True)
    elif idx == 8:  # Threaded Pipe Fittings (90° elbow)
        c.disc(76, 116, 42, BRASS, 12, outline=True, shine=True)
        c.metal_rect(76, 74, 148, 114, BRASS, vertical=True)
        c.metal_rect(34, 114, 74, 156, BRASS, vertical=False)
        c.metal_rect(136, 68, 156, 120, GOLD_ZINC, vertical=True)
        c.metal_rect(28, 144, 80, 162, GOLD_ZINC, vertical=False)
    elif idx == 9:  # Tube Compression Fittings
        c.metal_rect(36, 80, 156, 112, BRASS, vertical=True)
        c.metal_rect(76, 64, 116, 128, GOLD_ZINC, vertical=True)
        c.metal_rect(42, 72, 62, 120, BRASS, vertical=True)
        c.metal_rect(130, 72, 150, 120, BRASS, vertical=True)
    elif idx == 10:  # Ball & Needle Valves
        c.metal_rect(34, 84, 158, 118, BRASS, vertical=True)
        c.disc(96, 101, 26, BRASS, 0, outline=True, shine=True)
        c.metal_rect(88, 56, 104, 82, STAINLESS, vertical=False)
        c.metal_rect(90, 46, 162, 60, GREEN_IND, vertical=True)
    elif idx == 11:  # Flexible Tubing & Hose
        c.disc(96, 96, 54, BLUE_ACETAL, 36, outline=True, shine=True)
        c.disc(96, 96, 36, (246, 248, 246), 0, outline=False, shine=False)
        c.metal_rect(96, 130, 158, 148, BLUE_ACETAL, vertical=True)
    elif idx == 12:  # Ball Bearings
        c.disc(96, 96, 56, STAINLESS, 42, outline=True, shine=True)
        c.disc(96, 96, 42, DARK_STEEL, 28, outline=True, shine=False)
        for k in range(8):
            a = k * math.pi / 4.0
            c.disc(96 + math.cos(a) * 35, 96 + math.sin(a) * 35, 7.5, ALUM, 0, True, True)
        c.disc(96, 96, 28, STAINLESS, 18, outline=True, shine=True)
        c.disc(96, 96, 18, (246, 248, 246), 0, False, False)
    elif idx == 13:  # Sleeve Bearings & Bushings
        c.metal_rect(54, 52, 138, 142, COPPER, vertical=False)
        c.metal_rect(42, 52, 150, 68, BRASS, vertical=False)
        c.disc(96, 56, 22, (74, 58, 42), 0, True, False)
    elif idx == 14:  # Shaft Collars & Couplings
        c.disc(96, 96, 52, BLACK_OX, 24, outline=True, shine=True)
        c.metal_rect(92, 42, 100, 74, (246, 248, 246), vertical=False, border=False)
        c.metal_rect(128, 86, 154, 106, STAINLESS, vertical=True)
    elif idx == 15:  # Gears & Timing Pulleys
        for k in range(12):
            a = k * math.pi / 6.0
            x0, y0 = 96 + math.cos(a) * 44, 96 + math.sin(a) * 44
            x1, y1 = 96 + math.cos(a) * 58, 96 + math.sin(a) * 58
            c.line(x0, y0, x1, y1, 12.0, STEEL)
        c.disc(96, 96, 46, STEEL, 16, outline=True, shine=True)
        c.disc(96, 96, 16, (246, 248, 246), 0, True, False)
    elif idx == 16:  # Air Quick-Disconnects
        c.metal_rect(34, 82, 154, 114, BRASS, vertical=True)
        c.metal_rect(64, 68, 114, 128, GOLD_ZINC, vertical=True)
        for y in range(74, 124, 7):
            c.line(68, y, 110, y, 1.5, (112, 92, 42))
    elif idx == 17:  # Air Cylinders & Actuators
        c.metal_rect(32, 68, 116, 126, ALUM, vertical=True)
        c.metal_rect(30, 64, 46, 130, DARK_STEEL, vertical=True)
        c.metal_rect(104, 64, 120, 130, DARK_STEEL, vertical=True)
        c.metal_rect(120, 88, 166, 106, STAINLESS, vertical=True)
    elif idx == 18:  # Pressure Gauges
        c.metal_rect(86, 132, 106, 162, BRASS, vertical=False)
        c.disc(96, 86, 48, STAINLESS, 40, True, True)
        c.disc(96, 86, 40, (250, 251, 249), 0, True, False)
        c.line(96, 86, 120, 64, 3.2, RED_IND)
        c.disc(96, 86, 6, BLACK_OX, 0, False, False)
    elif idx == 19:  # Regulators & Filters
        c.metal_rect(64, 76, 128, 146, DARK_STEEL, vertical=False)
        c.metal_rect(76, 44, 116, 76, BLACK_OX, vertical=False)
        c.metal_rect(42, 88, 150, 108, STEEL, vertical=True)
        c.disc(96, 122, 16, BLUE_ACETAL, 0, True, True)
    elif idx == 20:  # Terminal Blocks & Connectors
        c.metal_rect(36, 66, 156, 128, DARK_STEEL, vertical=True)
        for x in (56, 82, 108, 134):
            c.disc(x, 86, 9, BRASS, 0, True, True)
            c.line(x - 5, 86, x + 5, 86, 2.0, (70, 56, 24))
            c.metal_rect(x - 7, 104, x + 7, 122, STAINLESS, vertical=False)
    elif idx == 21:  # Wire & Multi-Conductor Cable
        c.metal_rect(26, 76, 118, 116, BLACK_OX, vertical=True)
        c.metal_rect(118, 80, 148, 90, RED_IND, vertical=True)
        c.metal_rect(118, 92, 148, 102, BLUE_ACETAL, vertical=True)
        c.metal_rect(118, 104, 148, 114, GREEN_IND, vertical=True)
        c.metal_rect(148, 82, 166, 88, COPPER, vertical=True)
        c.metal_rect(148, 94, 166, 100, COPPER, vertical=True)
        c.metal_rect(148, 106, 166, 112, COPPER, vertical=True)
    elif idx == 22:  # Circuit Breakers & Fuses
        c.metal_rect(54, 42, 138, 150, BLACK_OX, vertical=False)
        c.metal_rect(74, 78, 118, 114, RED_IND, vertical=True)
        c.metal_rect(82, 88, 110, 102, (236, 240, 238), vertical=True)
    elif idx == 23:  # Pushbutton & Limit Switches
        c.metal_rect(64, 88, 128, 148, DARK_STEEL, vertical=False)
        c.metal_rect(56, 72, 136, 92, STAINLESS, vertical=False)
        c.disc(96, 62, 28, GREEN_IND, 0, True, True)
    elif idx == 24:  # O-Rings (Buna-N & Viton)
        c.disc(96, 96, 54, RUBBER, 34, True, True)
        c.disc(96, 96, 34, (246, 248, 246), 0, False, False)
    elif idx == 25:  # Rotary Shaft Seals
        c.disc(96, 96, 54, DARK_STEEL, 40, True, True)
        c.disc(96, 96, 40, VITON, 24, True, True)
        c.disc(96, 96, 24, (246, 248, 246), 0, False, False)
    elif idx == 26:  # Flange & Ring Gaskets
        c.disc(96, 96, 56, GREEN_IND, 26, True, False)
        for k in range(6):
            a = k * math.pi / 3.0
            c.disc(96 + math.cos(a) * 42, 96 + math.sin(a) * 42, 6, (246, 248, 246), 0, True, False)
    elif idx == 27:  # Sheet Packing & Cord
        c.polygon([(34, 68), (124, 52), (156, 124), (66, 142)], RUBBER)
        c.disc(124, 122, 26, VITON, 14, True, True)
    elif idx == 28:  # Carbide End Mills
        c.metal_rect(30, 80, 96, 112, DARK_STEEL, vertical=True)
        c.metal_rect(96, 80, 162, 112, GOLD_ZINC, vertical=True)
        for x in range(100, 158, 14):
            c.line(x, 82, x + 12, 110, 3.5, (92, 74, 34))
    elif idx == 29:  # Twist Drill Bits
        c.metal_rect(26, 84, 84, 108, BLACK_OX, vertical=True)
        c.metal_rect(84, 84, 152, 108, STAINLESS, vertical=True)
        c.polygon([(152, 84), (168, 96), (152, 108)], STAINLESS)
        for x in range(88, 148, 12):
            c.line(x, 86, x + 10, 106, 3.0, (54, 60, 68))
    elif idx == 30:  # Thread Taps & Dies
        c.metal_rect(30, 86, 102, 106, STAINLESS, vertical=True)
        c.metal_rect(102, 80, 160, 112, STAINLESS, vertical=True)
        draw_threads(c, 104, 80, 158, 112, 6)
        c.metal_rect(108, 92, 154, 100, (92, 100, 108), vertical=True, border=False)
    elif idx == 31:  # Abrasive Discs & Wheels
        c.disc(96, 96, 54, AMBER_IND, 16, True, True)
        c.disc(96, 96, 26, DARK_STEEL, 14, True, False)
        c.disc(96, 96, 14, (246, 248, 246), 0, True, False)
    elif idx == 32:  # T-Slot Aluminum Framing
        c.metal_rect(48, 48, 144, 144, ALUM, vertical=True)
        c.disc(96, 96, 14, (86, 92, 98), 0, True, False)
        c.metal_rect(86, 48, 106, 72, (74, 80, 86), vertical=False, border=False)
        c.metal_rect(86, 120, 106, 144, (74, 80, 86), vertical=False, border=False)
        c.metal_rect(48, 86, 72, 106, (74, 80, 86), vertical=True, border=False)
        c.metal_rect(120, 86, 144, 106, (74, 80, 86), vertical=True, border=False)
    elif idx == 33:  # Gussets & Angle Brackets
        c.polygon([(46, 44), (72, 44), (72, 122), (150, 122), (150, 148), (46, 148)], ALUM)
        c.polygon([(72, 74), (120, 122), (72, 122)], (164, 174, 182))
        c.disc(59, 64, 6, (70, 76, 82), 0, False, False)
        c.disc(128, 135, 6, (70, 76, 82), 0, False, False)
    elif idx == 34:  # Linear Rails & Carriages
        c.metal_rect(26, 86, 166, 114, STAINLESS, vertical=True)
        c.metal_rect(64, 64, 128, 128, GREEN_IND, vertical=True)
        c.metal_rect(76, 74, 116, 118, BLACK_OX, vertical=True)
    elif idx == 35:  # Leveling Mounts & Casters
        c.metal_rect(88, 40, 104, 106, STAINLESS, vertical=False)
        draw_threads(c, 88, 46, 104, 96, 7)
        c.metal_rect(52, 106, 140, 132, BLACK_OX, vertical=True)
        c.metal_rect(46, 132, 146, 144, RUBBER, vertical=True)
    elif idx == 36:  # Threadlockers & Epoxies
        c.metal_rect(66, 68, 126, 148, RED_IND, vertical=False)
        c.metal_rect(74, 86, 118, 132, (244, 246, 244), vertical=True)
        c.polygon([(82, 68), (92, 38), (100, 38), (110, 68)], WHITE_PTFE)
    elif idx == 37:  # Industrial & Kapton Tapes
        c.disc(96, 96, 54, AMBER_IND, 28, True, True)
        c.disc(96, 96, 28, WHITE_PTFE, 22, True, False)
        c.disc(96, 96, 22, (246, 248, 246), 0, False, False)
    elif idx == 38:  # Cutting Oils & Greases
        c.metal_rect(62, 66, 130, 148, BLUE_ACETAL, vertical=False)
        c.metal_rect(82, 42, 110, 66, BLACK_OX, vertical=False)
        c.metal_rect(72, 88, 120, 126, AMBER_IND, vertical=True)
    elif idx == 39:  # Anti-Seize Compounds
        c.metal_rect(58, 72, 134, 146, STEEL, vertical=False)
        c.metal_rect(64, 52, 128, 72, BLACK_OX, vertical=False)
        c.metal_rect(68, 92, 124, 124, COPPER, vertical=True)
    elif idx == 40:  # Compression Springs
        for y in range(48, 142, 16):
            c.line(58, y, 134, y + 8, 8.0, STAINLESS)
            c.line(58, y + 16, 134, y + 8, 6.0, (112, 120, 128))
    elif idx == 41:  # Extension Springs
        c.disc(40, 96, 14, STAINLESS, 8, True, True)
        c.disc(152, 96, 14, STAINLESS, 8, True, True)
        for x in range(54, 138, 9):
            c.metal_rect(x, 78, x + 7, 114, BLACK_OX, vertical=True)
    elif idx == 42:  # Torsion Springs
        c.disc(96, 96, 36, STAINLESS, 20, True, True)
        c.line(68, 76, 34, 46, 7.0, STAINLESS)
        c.line(124, 116, 158, 146, 7.0, STAINLESS)
    elif idx == 43:  # Gas Springs & Struts
        c.line(36, 136, 108, 84, 18.0, BLACK_OX)
        c.line(108, 84, 156, 50, 9.0, STAINLESS)
        c.disc(34, 138, 10, DARK_STEEL, 4, True, True)
        c.disc(158, 48, 10, DARK_STEEL, 4, True, True)
    elif idx == 44:  # Toggle & C-Clamps
        c.metal_rect(42, 122, 148, 142, STEEL, vertical=True)
        c.line(66, 122, 92, 74, 10.0, STAINLESS)
        c.line(92, 74, 136, 52, 14.0, RED_IND)
        c.metal_rect(122, 86, 136, 136, DARK_STEEL, vertical=False)
    elif idx == 45:  # Machine Vises & Workholding
        c.metal_rect(34, 106, 158, 138, BLUE_ACETAL, vertical=True)
        c.metal_rect(44, 72, 72, 108, STEEL, vertical=False)
        c.metal_rect(108, 72, 136, 108, STEEL, vertical=False)
        c.metal_rect(144, 114, 168, 126, STAINLESS, vertical=True)
    elif idx == 46:  # Safety Glasses & Respirators
        c.metal_rect(36, 76, 88, 114, BLUE_ACETAL, vertical=True)
        c.metal_rect(104, 76, 156, 114, BLUE_ACETAL, vertical=True)
        c.metal_rect(86, 82, 106, 94, BLACK_OX, vertical=True)
        c.line(36, 84, 22, 74, 5.0, BLACK_OX)
        c.line(156, 84, 170, 74, 5.0, BLACK_OX)
    else:  # 47: Cut-Resistant Work Gloves
        c.metal_rect(64, 88, 128, 148, DARK_STEEL, vertical=False)
        for x in (68, 84, 100, 116):
            c.metal_rect(x, 48, x + 12, 94, AMBER_IND, vertical=False)
        c.line(64, 108, 44, 84, 14.0, AMBER_IND)

    return c.downsample()


def png_bytes(width, height, rgb_bytes):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        raw.extend(rgb_bytes[y * stride:(y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")


def main():
    sheet = bytearray(W * H * 3)
    for idx in range(COLS * ROWS):
        tile_rgb = draw_tile(idx)
        col = idx % COLS
        row = idx // COLS
        for ty in range(TILE):
            src_off = ty * TILE * 3
            dst_off = ((row * TILE + ty) * W + col * TILE) * 3
            sheet[dst_off:dst_off + TILE * 3] = tile_rgb[src_off:src_off + TILE * 3]
    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "img", "hardware-sprite.webp")
    subprocess.run(["cwebp", "-quiet", "-q", "80", "-m", "6", "-o", out_path, "--", "-"], input=png_bytes(W, H, sheet), check=True)
    print(f"Generated 48-tile sprite sheet: {out_path} ({W}x{H}, {os.path.getsize(out_path):,} bytes)")


if __name__ == "__main__":
    main()
