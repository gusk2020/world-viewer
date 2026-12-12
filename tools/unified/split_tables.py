#!/usr/bin/env python3
"""Markdown tables of the split comparison (EVOLVE.md section 8) from
anti-kytera/viewer/compare-split/split.json. usage: split_tables.py <split.json>"""
import json, sys
d = json.load(open(sys.argv[1]))
NAME = {"mercury": "水星", "moon": "月", "mars": "火星", "kasoku-sekai": "地球"}
B = d["bodies"]
def tab(title, runs, key, hdr):
    print(f"\n{title}\n\n| 天体 | " + " | ".join(hdr) + " |\n| --- |" + " --- |" * len(hdr))
    for b, m in B.items():
        print(f"| {NAME[b]} | " + " | ".join(key(m[r]) for r in runs) + " |")
A = ["s1l0", "s2l0", "s3l0", "s4l0", "s5l0"]; L = ["s0l1", "s0l2", "s0l3", "s0l4", "s0l5"]
tab("A 海岸線のみ：海岸帯の倍率 / 陸の倍率 / 陸海入れ替わり面積の倍率 / 海岸帯の外の内陸平均変化 m", A,
    lambda x: f"{x['factorBand']:.1f} / {x['factorLand']:.1f} / {x['factorShoreArea']:.1f} / {x['interiorMeanAbsDz']:.0f}", ["5倍", "10倍", "20倍", "50倍", "100倍"])
tab("B 陸上地形のみ：陸の倍率 / 海岸帯の倍率 / 面積の倍率 / 粗さ（元=1）", L,
    lambda x: f"{x['factorLand']:.1f} / {x['factorBand']:.1f} / {x['factorShoreArea']:.1f} / {x['rough']:.2f}", ["5倍", "10倍", "20倍", "35倍", "50倍"])
C = ["s3l2", "s3l3", "s3l5", "s4l2", "s4l3", "s4l5", "s5l2", "s5l3", "s5l5"]
tab("C 組み合わせ（海岸帯の倍率 / 陸の倍率）", C, lambda x: f"{x['factorBand']:.0f} / {x['factorLand']:.0f}",
    ["海20陸10", "海20陸20", "海20陸50", "海50陸10", "海50陸20", "海50陸50", "海100陸10", "海100陸20", "海100陸50"])
P = ["p1", "p2", "p3", "p4", "p5"]
tab("D PR #38 従来モデル（陸の倍率 / 海岸帯の倍率）", P, lambda x: f"{x['factorLand']:.0f} / {x['factorBand']:.0f}", ["微20", "弱50", "中100", "強200", "極500"])
allr = [x for m in B.values() for x in m.values()]
print(f"\n収支誤差の最大（移動量比）: {max(x['balanceRelative'] for x in allr):.1e}")
print("計算時間（node・このサンドボックス・4並列、秒）：海岸線のみ " + ", ".join(f"{NAME[b]} {'/'.join(str(round(m[r]['seconds'])) for r in A)}" for b, m in B.items()))
print("陸上のみ " + ", ".join(f"{NAME[b]} {'/'.join(str(round(m[r]['seconds'])) for r in L)}" for b, m in B.items()))
