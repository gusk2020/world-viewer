"""Point a preview's Earth-era configs at the era data already published in
the earth-eras preview, instead of a second 230 MB copy (GitHub Pages sites are
limited to 1 GB). Only the small config.json / index.json files stay in this
preview; every data file is read from the other folder.

Refuses to run unless every data file it points to is byte-identical (same git
blob) in the published earth-eras preview, so the preview never shows other
data than this branch holds.

usage: python3 share_era_data.py <dest viewer dir> <pages worktree> <shared prefix>
"""
import json, os, subprocess, sys

dest, pages, prefix = sys.argv[1], sys.argv[2], sys.argv[3].rstrip("/") + "/"
ours = "anti-kytera/viewer/worlds/earth-eras"
theirs = "previews/anti-kyterra-earth-eras/anti-kytera/viewer/worlds/earth-eras"

def blobs(repo, ref, path):
    out = subprocess.run(["git", "-C", repo, "ls-tree", "-r", ref, path], check=True, capture_output=True, text=True).stdout
    return {l.split("\t")[1][len(path) + 1:]: l.split()[2] for l in out.splitlines()}

mine = blobs(".", "HEAD", ours)
published = blobs(pages, "HEAD", theirs)
data = {k: v for k, v in mine.items() if not k.endswith((".json", ".md", ".txt"))}
diff = [k for k, v in data.items() if published.get(k) != v]
if diff:
    sys.exit(f"era data differs from the published earth-eras preview ({len(diff)} files, e.g. {diff[:3]}); publish a full copy instead")

root = os.path.join(dest, "worlds/earth-eras")
n = 0
for era in sorted(os.listdir(root)):
    cfg_path = os.path.join(root, era, "config.json")
    if not os.path.isfile(cfg_path):
        continue
    text = open(cfg_path, encoding="utf-8").read()
    text = text.replace('"./worlds/earth-eras/', f'"{prefix}')
    cfg = json.loads(text)
    cfg["stagesBase"] = f"{prefix}{era}/"
    open(cfg_path, "w", encoding="utf-8").write(json.dumps(cfg, ensure_ascii=False, indent=1))
    for name in os.listdir(os.path.join(root, era)):
        p = os.path.join(root, era, name)
        if name != "config.json":
            if os.path.isdir(p):
                subprocess.run(["rm", "-rf", p], check=True)
            else:
                os.remove(p)
    n += 1
print(f"{n} era configs now read their data from {prefix} ({len(data)} files verified identical)")
