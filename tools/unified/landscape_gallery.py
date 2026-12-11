#!/usr/bin/env python3
"""Comparison images of the terrain-smoothing levels for the phone gallery.

Reads <dir>/<body>_L<n>.f32 (1440x720 float32 south-first beds written by
tools/unified/landscape_levels.mjs, n = 0 for OFF) and writes, per body, one
JPEG of the whole globe and one of a fixed close-up, each a 2 x 3 grid of
OFF / 微 / 弱 / 中 / 強 / 極, all with the same view, sea level (0 m), colours,
light and scale. Height colours are fixed per body (the original range), so a
flattened level really looks flatter.

usage: landscape_gallery.py <dir> <out-dir> <body> [...]
"""
import json, sys, pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 1440, 720
NAMES = ["OFF（元の地形）", "微 20倍", "弱 50倍", "中 100倍", "強 200倍", "極 500倍"]
ZOOM = {"mercury": (-60, 60, -40, 40), "moon": (-60, 60, -40, 40), "mars": (-150, -30, -30, 50), "kasoku-sekai": (60, 180, -10, 60)}

def font(sz):
    for f in ["/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
              "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"]:
        if pathlib.Path(f).exists(): return ImageFont.truetype(f, sz)
    return ImageFont.load_default()

def colour(z, lo, hi, cell_m):
    land = z >= 0
    t = np.clip(z / max(hi, 1), 0, 1)
    stops = np.array([[0, 92, 140, 80], [0.15, 160, 170, 100], [0.4, 190, 165, 120], [0.7, 150, 120, 95], [1, 240, 240, 240]], float)
    rgb = np.zeros(z.shape + (3,))
    for c in range(3): rgb[..., c] = np.interp(t, stops[:, 0], stops[:, c + 1])
    d = np.clip(-z / max(-lo, 1), 0, 1)
    sea = np.stack([60 - 40 * d, 120 - 80 * d, 190 - 100 * d], -1)
    rgb[~land] = sea[~land]
    gy, gx = np.gradient(z.astype(np.float64), cell_m)
    shade = np.clip(1 + (-gx + gy) * 6, 0.45, 1.5)          # fixed light from the upper left
    return np.clip(rgb * shade[..., None], 0, 255).astype(np.uint8)

def grid(panels, labels, scale_note):
    w, h = panels[0].size
    pad, top = 6, 30
    out = Image.new("RGB", (2 * w + 3 * pad, 3 * (h + top) + 2 * pad + 28), (250, 250, 250))
    d = ImageDraw.Draw(out); f = font(22)
    for n, (p, l) in enumerate(zip(panels, labels)):
        x = pad + (n % 2) * (w + pad); y = pad + (n // 2) * (h + top)
        d.text((x + 4, y + 2), l, fill=(0, 0, 0), font=f); out.paste(p, (x, y + top))
    d.text((pad, out.height - 26), scale_note, fill=(60, 60, 60), font=font(17))
    return out

def main():
    src, dst, bodies = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3:]
    dst.mkdir(parents=True, exist_ok=True)
    meta = json.loads((src / "levels.json").read_text())
    for b in bodies:
        beds = [np.fromfile(src / f"{b}_L{n}.f32", np.float32).reshape(H, W)[::-1] for n in range(6)]
        lo, hi = float(np.percentile(beds[0], 0.5)), float(np.percentile(beds[0], 99.5))
        R = meta[b]["radiusMetres"]; cell = np.pi * R / H
        labels = []
        for n in range(6):
            m = meta[b]["levels"][n]
            labels.append(NAMES[n] if n == 0 else f"{NAMES[n]}（実測 {m['factor']:.0f}倍）")
        # whole globe, downsampled 2x
        g = [Image.fromarray(colour(z, lo, hi, cell)).resize((720, 360), Image.LANCZOS) for z in beds]
        grid(g, labels, f"{meta[b]['name']}・全球（正距円筒）・海面 0 m・同じ色と光・倍率は旧「極」比（水星基準の目標と、この天体での実測）").save(dst / f"{b}_globe.jpg", quality=86)
        lon0, lon1, lat0, lat1 = ZOOM[b]
        i0, i1 = int((lon0 + 180) / 360 * W), int((lon1 + 180) / 360 * W)
        j0, j1 = int((90 - lat1) / 180 * H), int((90 - lat0) / 180 * H)
        z = [Image.fromarray(colour(x, lo, hi, cell)[j0:j1, i0:i1]).resize((720, int(720 * (j1 - j0) / (i1 - i0))), Image.LANCZOS) for x in beds]
        grid(z, labels, f"{meta[b]['name']}・拡大 経度{lon0}〜{lon1}°・緯度{lat0}〜{lat1}°・海面 0 m").save(dst / f"{b}_zoom.jpg", quality=86)
        print(b, "written")
    page(dst, meta, [b for b in ["mercury", "moon", "mars", "kasoku-sekai"] if b in meta])

def page(dst, meta, bodies):
    """gallery/index.html: phone-width page with the measured table and the images"""
    (dst / "levels.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    rows = []
    for b in bodies:
        lv = meta[b]["levels"]
        cells = "".join(f"<td>{l['factor']:.0f}倍<br><small>{l['seconds']:.0f}秒</small></td>" for l in lv[1:])
        rows.append(f"<tr><th>{meta[b]['name']}</th>{cells}</tr>")
    land = []
    for b in bodies:
        lv = meta[b]["levels"]
        cells = "".join(f"<td>{l['landKm2'] / 1e6:.1f}<br><small>山 {l['peakM']:.0f} m</small></td>" for l in lv)
        land.append(f"<tr><th>{meta[b]['name']}</th>{cells}</tr>")
    imgs = "".join(f"<h2>{meta[b]['name']}</h2><p><a href='{b}_zoom.jpg'><img src='{b}_zoom.jpg' alt='{meta[b]['name']} 拡大'></a></p>"
                   f"<p><a href='{b}_globe.jpg'><img src='{b}_globe.jpg' alt='{meta[b]['name']} 全球'></a></p>" for b in bodies)
    html = f"""<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>地形大変化 比較画像</title>
<style>body{{font-family:sans-serif;margin:8px;background:#fafafa;color:#222;font-size:15px}}img{{width:100%;height:auto;border:1px solid #ccc}}
table{{border-collapse:collapse;width:100%;font-size:13px}}th,td{{border:1px solid #bbb;padding:3px;text-align:center}}h2{{font-size:17px;margin:18px 0 4px}}small{{color:#666}}</style></head>
<body>
<h1 style="font-size:19px">地形大変化：強さ別の比較</h1>
<p>同じ範囲・海面 0 m・同じ色と光。倍率は旧「極」（PR #36）に対する、元の陸の平均の高さ変化。目標は 微20・弱50・中100・強200・極500倍（水星で合わせる）。画像をタップすると拡大します。</p>
<table><tr><th>実測</th><th>微</th><th>弱</th><th>中</th><th>強</th><th>極</th></tr>{''.join(rows)}</table>
<p><small>秒は開発機（node）での計算時間。スマホでは長くなります。水星は全面が海面まで平らになる約170倍が物理的な上限で、強・極はそこに近づきます。</small></p>
<table><tr><th>陸 百万km²</th><th>OFF</th><th>微</th><th>弱</th><th>中</th><th>強</th><th>極</th></tr>{''.join(land)}</table>
{imgs}
</body></html>
"""
    (dst / "index.html").write_text(html, encoding="utf-8")

main()
