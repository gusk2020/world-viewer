#!/usr/bin/env python3
"""Build the strength-tuning preview as an overlay on the published unified preview.

The Pages branch cannot hold a second full copy of the unified preview (GitHub
Pages' 1 GB limit), so this preview carries only the viewer's code
(index.html, js/, css/). index.html gets a <base> pointing at the already
published unified viewer, so every data fetch and image reads that copy, while
the module entry point and the stylesheet are rewritten to this preview's own
absolute paths (imports and the Web Worker resolve from module URLs, so all
code is this branch's).

Refuses (exit 1) unless every data file is unchanged: `git diff` between the
commit the unified preview was published from and HEAD may touch only code,
documentation, tests and workflows.

usage: overlay_preview.py <unified-source-sha> <dest-viewer-dir> <site-prefix> [preview-folder]

preview-folder is this preview's own folder under previews/ (where its js/ and
css/ are served). It defaults to anti-kyterra-unified-strength, the preview
this script was first written for; every other preview must pass its own,
or its page loads that preview's code instead of its own.
"""
import fnmatch, re, subprocess, sys, shutil, pathlib

src_sha, dest, site = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3].rstrip("/")
folder = sys.argv[4] if len(sys.argv) > 4 else "anti-kyterra-unified-strength"
ALLOWED = ["anti-kytera/viewer/js/*", "anti-kytera/viewer/css/*", "anti-kytera/viewer/index.html",
           "anti-kytera/viewer/docs/*", "anti-kytera/viewer/gallery/*", "anti-kytera/viewer/compare-*/*", "*.md", "*.txt", "tools/*", ".github/*"]
changed = subprocess.run(["git", "diff", "--name-only", src_sha, "HEAD"], check=True, capture_output=True, text=True).stdout.split()
bad = [p for p in changed if not any(fnmatch.fnmatch(p, a) for a in ALLOWED)]
if bad:
    sys.exit("data differs from the published unified preview, refusing:\n  " + "\n  ".join(bad))
print(f"{len(changed)} changed paths since {src_sha[:7]}, all code/docs/tests")

v = pathlib.Path("anti-kytera/viewer")
if dest.exists(): shutil.rmtree(dest)
dest.mkdir(parents=True)
shutil.copytree(v / "js", dest / "js")
shutil.copytree(v / "css", dest / "css")
if (v / "gallery").exists(): shutil.copytree(v / "gallery", dest / "gallery")
for extra in sorted(v.glob("compare-*")):   # comparison galleries (images only)
    shutil.copytree(extra, dest / extra.name)
html = (v / "index.html").read_text(encoding="utf-8")
own = f"{site}/previews/{folder}/anti-kytera/viewer"
data = f"{site}/previews/anti-kyterra-unified/anti-kytera/viewer/"
html, n1 = re.subn(r'href="\./css/style\.css"', f'href="{own}/css/style.css"', html)
html, n2 = re.subn(r'src="\./js/main\.js"', f'src="{own}/js/main.js"', html)
html, n3 = re.subn(r'(<meta charset="UTF-8" />)', rf'\1\n  <base href="{data}" />', html, count=1)
if (n1, n2, n3) != (1, 1, 1): sys.exit(f"index.html rewrite failed {(n1, n2, n3)}")
(dest / "index.html").write_text(html, encoding="utf-8")
print("overlay written to", dest)
