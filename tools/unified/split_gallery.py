#!/usr/bin/env python3
"""Comparison images for the coast / land split (EVOLVE.md section 8).

Reads <dir>/<body>_<run>.f32 and .json written by tools/unified/split_compare.mjs
(real numeric terrain results, nothing painted by hand) and writes, per body:
  A  shore model only, OFF / 5 / 10 / 20 / 50 / 100x (land OFF)
  B  land model only, OFF / 5 / 10 / 20 / 35 / 50x (shore OFF)
  C  shore 20 / 50 / 100x x land 10 / 20 / 50x (all nine)
  D  PR #38's single model (20 / 100 / 500x) against the new models
each as a whole-globe map and a crater-field close-up; Mercury also as a
globe seen from above 7.4 S 59.6 W (the view the user played). Same body =
same view, sea level (0 m), temperature (base, 14 C), colours and light;
ice OFF. Writes index.html (phone page) and split.json (all measurements and
the sha256 of the engine that made them).

usage: split_gallery.py <dir> <out-dir> <body> [...]
"""
import json, sys, pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H = 1440, 720
NAME = {"mercury": "水星", "moon": "月", "mars": "火星", "kasoku-sekai": "地球（現在）"}
# close-up windows (lon0, lon1, lat0, lat1); Mercury's is centred on 59.6 W 7.4 S
ZOOM = {"mercury": (-94.6, -24.6, -30.4, 15.6), "moon": (-60, 10, -40, 6), "mars": (-130, -60, -10, 36), "kasoku-sekai": (90, 160, 0, 46)}
ORTHO = {"mercury": (-59.6, -7.4)}
A_RUNS = ["s0l0", "s1l0", "s2l0", "s3l0", "s4l0", "s5l0"]
B_RUNS = ["s0l0", "s0l1", "s0l2", "s0l3", "s0l4", "s0l5"]
C_RUNS = ["s3l2", "s3l3", "s3l5", "s4l2", "s4l3", "s4l5", "s5l2", "s5l3", "s5l5"]
D_RUNS = ["p1", "p3", "p5", "s3l2", "s4l3", "s5l5"]


def font(sz):
    for f in ["/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
              "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"]:
        if pathlib.Path(f).exists():
            return ImageFont.truetype(f, sz)
    return ImageFont.load_default()


def colour(z, lo, hi, cell_m):
    """the same height colours and fixed upper-left light as the PR #38 gallery"""
    land = z >= 0
    t = np.clip(z / max(hi, 1), 0, 1)
    stops = np.array([[0, 92, 140, 80], [0.15, 160, 170, 100], [0.4, 190, 165, 120], [0.7, 150, 120, 95], [1, 240, 240, 240]], float)
    rgb = np.zeros(z.shape + (3,))
    for c in range(3):
        rgb[..., c] = np.interp(t, stops[:, 0], stops[:, c + 1])
    d = np.clip(-z / max(-lo, 1), 0, 1)
    sea = np.stack([60 - 40 * d, 120 - 80 * d, 190 - 100 * d], -1)
    rgb[~land] = sea[~land]
    gy, gx = np.gradient(z.astype(np.float64), cell_m)
    shade = np.clip(1 + (-gx + gy) * 6, 0.45, 1.5)
    return np.clip(rgb * shade[..., None], 0, 255).astype(np.uint8)


def ortho(img, lon0, lat0, size):
    """orthographic view of an equirectangular (north-up) image from above lon0, lat0"""
    h, w = img.shape[:2]
    v, u = np.mgrid[1:-1:size * 1j, -1:1:size * 1j]
    r2 = u * u + v * v
    zc = np.sqrt(np.clip(1 - r2, 0, 1))
    p0 = np.radians(lat0)
    lat = np.arcsin(np.clip(zc * np.sin(p0) + v * np.cos(p0), -1, 1))
    lon = np.radians(lon0) + np.arctan2(u, zc * np.cos(p0) - v * np.sin(p0))
    x = ((np.degrees(lon) + 180) % 360) / 360 * w
    y = (90 - np.degrees(lat)) / 180 * h
    xi = np.clip(x.astype(int), 0, w - 1)
    yi = np.clip(y.astype(int), 0, h - 1)
    out = img[yi, xi].copy()
    out[r2 > 1] = (16, 16, 24)
    return out


def sheet(panels, labels, cols, note):
    w, h = panels[0].size
    pad, top = 6, 52
    rows = (len(panels) + cols - 1) // cols
    out = Image.new("RGB", (cols * w + (cols + 1) * pad, rows * (h + top) + (rows + 1) * pad + 30), (250, 250, 250))
    d = ImageDraw.Draw(out)
    f = font(19)
    for n, (p, l) in enumerate(zip(panels, labels)):
        x = pad + (n % cols) * (w + pad)
        y = pad + (n // cols) * (h + top + pad)
        for m, line in enumerate(l.split("\n")):
            d.text((x + 3, y + 2 + m * 24), line, fill=(0, 0, 0), font=f)
        out.paste(p, (x, y + top))
    d.text((pad, out.height - 28), note, fill=(60, 60, 60), font=font(16))
    return out


def label(m):
    if m["pr38"]:
        return (f"PR #38 従来モデル {m['pr38Target']}倍設定",
                f"実測 陸×{m['factorLand']:.0f}・海岸帯×{m['factorBand']:.0f}")
    s = "OFF" if not m["shore"] else f"{m['shoreTarget']}倍"
    l = "OFF" if not m["land"] else f"{m['landTarget']}倍"
    if not m["shore"] and not m["land"]:
        return ("OFF（元の地形）", "海岸線 OFF・陸上 OFF")
    return (f"海岸線 {s}・陸上 {l}", f"実測 海岸帯×{m['factorBand']:.0f}・陸×{m['factorLand']:.0f}")


def main():
    src, dst, bodies = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3:]
    dst.mkdir(parents=True, exist_ok=True)
    allm, shas = {}, set()
    for b in bodies:
        runs = sorted({*A_RUNS, *B_RUNS, *C_RUNS, *D_RUNS, "p2", "p4"})
        meta = {r: json.loads((src / f"{b}_{r}.json").read_text()) for r in runs}
        shas |= {m["engineSha256"] for m in meta.values()}
        allm[b] = meta
        beds = {r: np.fromfile(src / f"{b}_{r}.f32", np.float32).reshape(H, W)[::-1] for r in runs}
        lo, hi = float(np.percentile(beds["s0l0"], 0.5)), float(np.percentile(beds["s0l0"], 99.5))
        cell = np.pi * meta["s0l0"]["radiusMetres"] / H
        col = {r: colour(z, lo, hi, cell) for r, z in beds.items()}
        lon0, lon1, lat0, lat1 = ZOOM[b]
        i0, i1 = int((lon0 + 180) / 360 * W), int((lon1 + 180) / 360 * W)
        j0, j1 = int((90 - lat1) / 180 * H), int((90 - lat0) / 180 * H)
        base = f"{NAME[b]}・仮想海面 0 m・平均気温 14℃（基準）・氷床 OFF・同じ色と陰影"
        views = {
            "globe": (lambda r: Image.fromarray(col[r]).resize((720, 360), Image.LANCZOS), "全球（正距円筒）"),
            "zoom": (lambda r: Image.fromarray(col[r][j0:j1, i0:i1]).resize((560, int(560 * (j1 - j0) / (i1 - i0))), Image.LANCZOS),
                     f"拡大 経度{lon0:g}〜{lon1:g}°・緯度{lat0:g}〜{lat1:g}°"),
        }
        if b in ORTHO:
            lo0, la0 = ORTHO[b]
            views["view"] = (lambda r: Image.fromarray(ortho(col[r], lo0, la0, 900)).resize((450, 450), Image.LANCZOS),
                             f"球面 中心 南緯{-la0:g}° 西経{-lo0:g}°（試遊時の視点）")
        for key, runs_, cols in (("A", A_RUNS, 2), ("B", B_RUNS, 2), ("C", C_RUNS, 3), ("D", D_RUNS, 3)):
            for vk, (fn, vname) in views.items():
                c = cols if not (vk == "globe" and key in "CD") else 3
                img = sheet([fn(r) for r in runs_], ["\n".join(label(meta[r])) for r in runs_], c, f"{base}・{vname}")
                img.save(dst / f"{b}_{key}_{vk}.jpg", quality=82)
        print(b, "written")
    if len(shas) != 1:
        raise SystemExit(f"runs came from {len(shas)} different engines: {shas}")
    page(dst, allm, bodies, shas.pop())


def page(dst, allm, bodies, sha):
    data = {"engineSha256": sha, "bodies": allm}
    (dst / "split.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    sec = {"A": "A：海岸線のみ（陸上 OFF）", "B": "B：陸上地形のみ（海岸線 OFF）", "C": "C：海岸線 20/50/100倍 × 陸上 10/20/50倍",
           "D": "D：PR #38 従来モデル（上段）と新モデル（下段）"}
    parts = []
    for b in bodies:
        m = allm[b]
        rowA = "".join(f"<td>{m[r]['factorBand']:.0f}<br><small>陸{m[r]['factorLand']:.0f}・面積{m[r]['factorShoreArea']:.0f}・内陸{m[r]['interiorMeanAbsDz']:.0f}m</small></td>" for r in A_RUNS[1:])
        rowB = "".join(f"<td>{m[r]['factorLand']:.0f}<br><small>海岸帯{m[r]['factorBand']:.0f}・面積{m[r]['factorShoreArea']:.0f}</small></td>" for r in B_RUNS[1:])
        bal = max(m[r]["balanceRelative"] for r in m)
        parts.append(f"<h2 id='{b}'>{NAME[b]}</h2>")
        parts.append(f"<table><tr><th>海岸線</th><th>5</th><th>10</th><th>20</th><th>50</th><th>100</th></tr><tr><th>実測<br><small>海岸帯</small></th>{rowA}</tr>"
                     f"<tr><th>陸上</th><th>5</th><th>10</th><th>20</th><th>35</th><th>50</th></tr><tr><th>実測<br><small>陸</small></th>{rowB}</tr></table>"
                     f"<p class='n'>土砂収支の誤差（最大、移動量比）{bal:.0e}</p>")
        for key in "ABCD":
            parts.append(f"<h3>{sec[key]}</h3>")
            for vk in (["view"] if b in ORTHO else []) + ["zoom", "globe"]:
                f = f"{b}_{key}_{vk}.jpg"
                parts.append(f"<a href='{f}'><img src='{f}' loading='lazy' alt='{NAME[b]} {key} {vk}'></a>")
    nav = " ".join(f"<a href='#{b}'>{NAME[b]}</a>" for b in bodies)
    html = f"""<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Anti-KyTerra 海岸線と陸上地形の分離 比較画像</title>
<style>body{{font-family:sans-serif;margin:8px;max-width:980px}}img{{width:100%;margin:4px 0 12px}}table{{border-collapse:collapse;font-size:13px;width:100%}}
td,th{{border:1px solid #bbb;padding:2px;text-align:center}}small{{color:#555;font-size:10px}}.n{{font-size:12px;color:#444}}h2{{margin-top:28px}}</style></head><body>
<h1>海岸線と陸上地形の分離（比較画像・確認用）</h1>
<p>{nav}</p>
<p class="n">すべて実際の数値地形計算の結果です（画像生成AIは使っていません）。同じ天体では視点・拡大率・海面（0 m）・気温（14℃）・配色・陰影は同じです。氷床は OFF。
画像を押すと拡大できます。まだ試遊版やゲーム画面には入れていません。</p>
<p class="n"><b>倍率の物差し</b>：どちらも「旧 極」（PR #37・#38 の比較と同じ基準＝PR #35 の極）に対する倍率です。
海岸線は作用する範囲が海岸付近だけなので<b>海岸帯の平均の高さ変化</b>（元の海岸線から8セル以内、水星で約85 km、陸側と海側）で測ります。
陸上地形は従来どおり<b>陸全体の平均の高さ変化</b>で測ります。表の小さな数字は、もう一方の物差しでの値・陸と海が入れ替わった面積の倍率・海岸帯の外の内陸の平均変化（m）です。
段階の名前の倍率は目標で、表の数字が実測です。</p>
<p class="n">海岸線の100倍：水星では海岸帯を完全に海面の高さまで平らにしても約101倍で、土砂は消せないため実際には届きません。いちばん強い設定の実測は水星64倍・月80倍・火星71倍・地球79倍です。この設定では海岸の位置が大きく動くため、元の海岸帯の外側（内陸）も平均で数十〜三百m変わります（表の「内陸」）。</p>
{''.join(parts)}
<p class="n">計算エンジン evolve-core.js sha256: {sha}</p>
</body></html>"""
    (dst / "index.html").write_text(html, encoding="utf-8")


if __name__ == "__main__":
    main()
