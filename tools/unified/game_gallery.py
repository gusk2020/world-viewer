#!/usr/bin/env python3
"""Comparison images for the game's terrain-change ladders (EVOLVE.md section 9).

Reads <dir>/<body>_<run>.f32 and .json from tools/unified/split_compare.mjs
(real numeric terrain results; runs g<n>l<m> = the game's coast level n with
land level m, s<n>l0 = PR #39's comparison shore levels) and writes, per body:
  A  coastline only, OFF / 20 / 40 / 60 / 80 / 100x (land OFF)
  B  land smoothing only, OFF / 5 / 10 / 20 / 35 / 50x (coast OFF), the
     comparison gallery's levels; each bed is checked cell for cell against
     PR #39's result of the same level when that directory is given
  C  coastline 20 / 60 / 100x x land smoothing 10 / 20 / 50x
  D  PR #39's shore 20 / 50 / 100x settings (top) against the game's
     coastline 20 / 60 / 100x (bottom)
as a whole-globe map and a crater-field close-up (Mercury also as the globe
seen from above 7.4 S 59.6 W, the user's playtest view). Same body = same view,
sea (0 m), temperature (14 C), colours and light; ice OFF. Writes index.html
(phone page) and game.json (all measurements, bed hashes, engine sha256).

usage: game_gallery.py <dir> <out-dir> <pr39-dir|-> <body> [...]
"""
import json, sys, pathlib, hashlib
import numpy as np
from PIL import Image
from split_gallery import colour, ortho, sheet, NAME, ZOOM, ORTHO, W, H

A_RUNS = ["g0l0", "g1l0", "g2l0", "g3l0", "g4l0", "g5l0"]
B_RUNS = ["g0l0", "g0l1", "g0l2", "g0l3", "g0l4", "g0l5"]
C_RUNS = ["g1l2", "g1l3", "g1l5", "g3l2", "g3l3", "g3l5", "g5l2", "g5l3", "g5l5"]
D_RUNS = ["s3l0", "s4l0", "s5l0", "g1l0", "g3l0", "g5l0"]
LV = ["OFF", "微", "弱", "中", "強", "極"]


def label(m):
    if not m["game"]:
        return (f"PR #39 比較用 海岸線{m['shoreTarget']}倍設定", f"実測 海岸帯×{m['factorBand']:.1f}")
    if not m["shore"] and not m["land"]:
        return ("OFF（元の地形）", "海岸線 OFF・地表ならし OFF")
    s = "OFF" if not m["shore"] else f"{LV[m['shore']]}（{m['shoreTarget']}倍）"
    l = "OFF" if not m["land"] else f"{LV[m['land']]}（{m['landTarget']}倍）"
    return (f"海岸線 {s}・地表ならし {l}", f"実測 海岸帯×{m['factorBand']:.1f}・陸×{m['factorLand']:.1f}")


def main():
    src, dst, prev, bodies = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4:]
    dst.mkdir(parents=True, exist_ok=True)
    allm, shas, same = {}, set(), {}
    for b in bodies:
        runs = sorted({*A_RUNS, *B_RUNS, *C_RUNS, *D_RUNS})
        meta = {r: json.loads((src / f"{b}_{r}.json").read_text()) for r in runs}
        shas |= {m["engineSha256"] for m in meta.values()}
        allm[b] = meta
        raw = {r: np.fromfile(src / f"{b}_{r}.f32", np.float32) for r in runs}
        # land levels and PR #39's shore levels must be PR #39's beds exactly
        if prev != "-":
            for r, p in [*[(f"g0l{n}", f"s0l{n}") for n in range(1, 6)], *[(f"s{n}l0", f"s{n}l0") for n in (3, 4, 5)]]:
                old = np.fromfile(pathlib.Path(prev) / f"{b}_{p}.f32", np.float32)
                same[f"{b} {r} = PR39 {p}"] = bool(np.array_equal(raw[r], old))
        beds = {r: z.reshape(H, W)[::-1] for r, z in raw.items()}
        lo, hi = float(np.percentile(beds["g0l0"], 0.5)), float(np.percentile(beds["g0l0"], 99.5))
        cell = np.pi * meta["g0l0"]["radiusMetres"] / H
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
    if same and not all(same.values()):
        raise SystemExit(f"differs from PR #39: {[k for k, v in same.items() if not v]}")
    page(dst, allm, bodies, shas.pop(), same)


def page(dst, allm, bodies, sha, same):
    data = {"engineSha256": sha, "sameAsPR39": same, "bodies": allm}
    (dst / "game.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    sec = {"A": "A：海岸線のみ（地表ならし OFF）", "B": "B：地表ならしのみ（海岸線 OFF）", "C": "C：海岸線 微/中/極 × 地表ならし 弱/中/極",
           "D": "D：PR #39 の比較用 海岸線 20/50/100倍設定（上段）と今回の海岸線 微20/中60/極100倍（下段）"}
    parts = []
    for b in bodies:
        m = allm[b]
        rowA = "".join(f"<td>{m[r]['factorBand']:.1f}<br><small>陸{m[r]['factorLand']:.0f}・面積{m[r]['factorShoreArea']:.0f}・内陸{m[r]['interiorMeanAbsDz']:.0f}m・{m[r]['seconds']:.0f}秒</small></td>" for r in A_RUNS[1:])
        rowB = "".join(f"<td>{m[r]['factorLand']:.1f}<br><small>海岸帯{m[r]['factorBand']:.0f}・{m[r]['seconds']:.0f}秒</small></td>" for r in B_RUNS[1:])
        bal = max(m[r]["balanceRelative"] for r in m)
        parts.append(f"<h2 id='{b}'>{NAME[b]}</h2>")
        parts.append(f"<table><tr><th>海岸線</th><th>微20</th><th>弱40</th><th>中60</th><th>強80</th><th>極100</th></tr><tr><th>実測<br><small>海岸帯</small></th>{rowA}</tr>"
                     f"<tr><th>地表ならし</th><th>微5</th><th>弱10</th><th>中20</th><th>強35</th><th>極50</th></tr><tr><th>実測<br><small>陸</small></th>{rowB}</tr></table>"
                     f"<p class='n'>土砂収支の誤差（最大、移動量比）{bal:.0e}。秒は開発環境のnodeでの計算時間（4本同時実行）。</p>")
        for key in "ABCD":
            parts.append(f"<h3>{sec[key]}</h3>")
            for vk in (["view"] if b in ORTHO else []) + ["zoom", "globe"]:
                f = f"{b}_{key}_{vk}.jpg"
                parts.append(f"<a href='{f}'><img src='{f}' loading='lazy' alt='{NAME[b]} {key} {vk}'></a>")
    nav = " ".join(f"<a href='#{b}'>{NAME[b]}</a>" for b in bodies)
    sm = (f"地表ならしの5段階とPR #39の海岸線20/50/100倍設定は、PR #39 の比較画像と同じ地形になることを1セル単位で確認しました（{sum(same.values())}/{len(same)} 件一致）。" if same else "")
    html = f"""<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Anti-KyTerra 海岸線・地表ならし ゲーム版 比較画像</title>
<style>body{{font-family:sans-serif;margin:8px;max-width:980px}}img{{width:100%;margin:4px 0 12px}}table{{border-collapse:collapse;font-size:13px;width:100%}}
td,th{{border:1px solid #bbb;padding:2px;text-align:center}}small{{color:#555;font-size:10px}}.n{{font-size:12px;color:#444}}h2{{margin-top:28px}}</style></head><body>
<h1>海岸線・地表ならし（ゲーム組み込み版）比較画像</h1>
<p>{nav} ／ <a href="../index.html">試遊版を開く</a></p>
<p class="n">すべて試遊版と同じ計算エンジンによる実際の数値地形計算の結果です（画像生成AIは使っていません）。同じ天体では視点・拡大率・海面（0 m）・気温（14℃）・配色・陰影は同じです。氷床は OFF。画像を押すと拡大できます。</p>
<p class="n"><b>倍率の物差し</b>：どちらも「旧 極」（PR #35 の極、PR #37〜#39 と同じ基準）に対する倍率。
海岸線は<b>海岸帯の平均の高さ変化</b>（元の海岸線から8セル以内、水星で約85 km）、地表ならしは<b>陸全体の平均の高さ変化</b>。段階名の倍率は目標で、表の数字が実測です。強度は水星に合わせて調整しており、他の天体では倍率が変わります。</p>
<p class="n"><b>海岸線 極（100倍）</b>：土砂を消さずにならす限り、水星では海岸帯を完全に海面の高さまで平らにしても約101倍で、実測は約87倍が上限です。極はモデルで最も強い設定（海岸から内陸へ約64セル＝水星で約680 kmまでの範囲をならす）で、強さを下げたものではありません。強・極では海岸の位置が大きく動き、内陸も平均で数百 m変わります（表の「内陸」）。</p>
<p class="n">{sm}</p>
{''.join(parts)}
<p class="n">計算エンジン evolve-core.js sha256: {sha}</p>
</body></html>"""
    (dst / "index.html").write_text(html, encoding="utf-8")


if __name__ == "__main__":
    main()
