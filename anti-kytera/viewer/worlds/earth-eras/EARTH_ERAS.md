# Anti-KyTerra: past and future Earth

Branch `claude/clever-edison-6iwviy` (own Draft PR, based on PR #31's head
`65b50dc`, never merged by Claude). Everything era-specific is data under this
folder plus one module, `js/earth-eras.js`; the common viewer code changed in
four small places listed under "Integration".

Choosing 地球 shows a 年代 row under the 天体 row: **過去 / 現在 / 未来**.

- 現在 is the existing Earth, unchanged (GEBCO_2026 bedrock, observed teachers).
- 過去: every PALEOMAP PaleoDEM map from **5 to 540 million years ago, 5 Myr
  steps (108 eras)**; a slider plus ◀ ▶.
- 未来: four scenarios (Pangaea Ultima/Proxima, Novopangaea, Aurica, Amasia),
  every 25 Myr to the end of each published model (+250, +200, +250, +200 Myr:
  36 eras), plus the two terrains Way et al. (2021) published (Aurica +250,
  Amasia +200).

Each era loads as its own world (`./worlds/earth-eras/<id>/`), so 標準, 標高色,
the seven stages, the sea level and mean temperature sliders and 3D/2D all
work exactly as on any body. Moving between eras keeps the view, 2D/3D, the
sea level and the chosen stage, so one place can be compared through time.

## What is data and what is estimate

| | terrain | what it is |
| --- | --- | --- |
| 過去 | Scotese & Wright (2018) PALEOMAP PaleoDEM, 0.1°, CC BY 4.0 | a **published geological reconstruction**, not an observation. 0 m = sea level of that time; land heights are the surface (ice tops where ice existed). Nothing changed but resampling. |
| 未来 (25 Myr steps) | Davies, Green & Duarte (2018) plate rotations, CC BY-NC 3.0 | **continent positions are the published model; every height and ocean depth is this app's estimate** (rules below). One possible future, not a prediction of the future. |
| 未来・公表地形 | Way et al. (2021) ROCKE-3D input grids, 4°×5°, CC BY 4.0 | heights/depths **published by the researchers** (derived from Davies' configurations), but very coarse. |
| all eras: stages 3-7 | the Earth-trained rules of `anti-kytera/stat/predict_planet.py` | the same terrain-only rules used for the other bodies. Obliquity 23.44°, present day length, present Sun and atmosphere are assumed for every era -- not reconstructed. No teacher exists for any era; no era/scenario/place name or longitude is used. |

Nothing is shown for ages without a published map. Ages between the 5 Myr
(past) and 25 Myr (future) steps are not interpolated; no animation.

### Source checks (from the original files, on a GitHub runner)

- **PaleoDEM** (zenodo record 5460860, `Scotese_Wright_2018_Maps_1-88_6minX6min_PaleoDEMS_nc.zip`,
  207 MB, md5 `89eb50d8645707ab221b023078535bda`): 116 netCDF files, 1801×3601
  nodes, lat −90..90, lon −180..180 (180 repeated), variable `z` float32 metres,
  no missing values. Every 5 Myr age 0..540 exists; 385/390 also appear once
  more as 385.2/390.5 (the same file; used once). The file description gives
  the stratigraphic age (e.g. the "5 Ma" map is Pliocene 4.0 Ma, "540" is
  541 Ma): shown as the era's 時代 and kept in `config.json` (`era.strat`).
  0 Ma is used only for the orientation check (`validation.json`
  `presentDayCheck`). Licence CC BY 4.0 (record metadata).
- **Davies et al. 2018** (Mendeley Data 342zcbtvw9 v1, CC BY-NC 3.0): one
  `.rot` per scenario, schematic ridges and subduction zones redrawn every
  25 Myr, Matthews et al. (2016) continental-lithosphere polygons. GPlates
  clock: 300 = present, 300 − T = T Myr ahead. Model ends: Pangaea Ultima
  +250, Novopangaea +200, Aurica +250, Amasia +200. **No elevation grids.**
  Copies used are in `../_research/earth-eras/mendeley/`.
- **Way et al. 2021** (OSF 4yxnk, CC BY 4.0): `Z72X46N_aurica_250f` and
  `Z72X46N_amasia_200f2` (`zatmocean`, 72×46, 4°×5°). The `rand_*` variants
  are randomised test worlds and are not used. Aurica's grid is centred 180°
  away from the Davies frame: land/sea agreement with the Davies-based
  reconstruction is 62.6% unshifted and **92.7% shifted 180°**; Amasia matches
  unshifted (**93.1%**, 79.4% shifted). The shift is applied and recorded.
- Mendeley's and OSF's `Pangaea Proxima` naming: Davies calls the scenario
  "Pangea Ultima"; the app shows "パンゲア・ウルティマ（Pangaea Ultima / Proxima）".

## Future terrain rules (`tools/earth_eras/future_terrain.py`)

All assumptions, recorded in every future era's `config.json`:

1. **Plates**: each cell of the present Anti-KyTerra bedrock (GEBCO_2026 sub-ice,
   2048×1024) is assigned a plate from the Matthews polygons (exact spherical
   point-in-polygon; the pole cells between the two Antarctic polygons take
   their row's nearest plate). Each plate's cells move with its finite rotation
   at 300 − T; their heights are carried unchanged (no erosion, no isostasy).
2. **Collision**: where two plates claim a cell the higher value is kept and
   +3000 m is added, smoothed over ~250 km (order of today's Himalaya–Tibet).
3. **Arcs**: continental cells within 300 km of that time's subduction lines
   gain up to +1500 m (Andean-type margin).
4. **New ocean floor**: depth from Stein & Stein (1992) GDH1 with age =
   distance to that time's nearest ridge ÷ 25 km/Myr (assumed half spreading
   rate); blends to −2000 m within 200 km of a continent (slope); trenches
   up to −3000 m within ~80 km of a subduction line.

Check: at T = 1 Myr the rebuilt surface correlates 0.93 with the present
bedrock over the continental polygons (land/sea agreement 97.5%, area-weighted;
the difference is the new ocean-floor rule replacing real shelves); at the
published end times the land/sea pattern agrees with Way et al.'s published
grids 92.7% (Aurica +250) and 93.1% (Amasia +200), area-weighted.

## Files and sizes

Per era: `config.json`, `terrain.png` (1024×512 rg16, offset 12000 -- the
mesh; 1024 wide because the 255-segment cube-sphere carries ~1020 vertices
round the equator and a finer grid adds nothing the phone can show),
`relief.jpg` (2048×1024 shaded colour-by-height picture for 標準; not a
photograph), `stages/` (`fields.bin.gz`, `veg_fields.bin.gz` and their JSON).
The stage file stores each field once: the hold-out slots point at the fit
bytes and the teacher slots at one block of zeros. About 0.8-2.3 MB per era;
totals in `validation.json`.

Only `index.json` (tens of KB) is fetched when Earth is shown; an era's files
are fetched when it is chosen; the previous era's globe and arrays are
released with it (one WebGL context, as for any body switch).

## Build, verify, test

- `.github/workflows/build-earth-eras.yml` (6 shards on GitHub runners; the
  sandbox cannot reach zenodo): downloads PaleoDEM, runs
  `tools/earth_eras/build_eras.py`, then `--index-only` and
  `tools/earth_eras/verify_eras.py --paleodem`, and commits only this folder.
  Re-run by editing `tools/earth_eras/build_trigger.txt`.
- `verify_eras.py`: per era the files exist, the gzip blocks hold what the
  JSON says, `terrain.png` matches the stage bedrock (r ≥ 0.98), climate values
  are finite and in physical ranges, vegetation codes 11..25, land share
  5-70%; plus the 0 Ma PaleoDEM against the present bedrock (best east-west
  shift must be 0).
- `tools/smoke_earth_eras.mjs`: phone width (393×851); past and every future
  scenario, all stages, sea level and temperature, 2D and 2D kept across an
  era switch, eight repeated switches leave one canvas, Mars hides the rows.

## Integration with the parallel body-addition branch

Common code touched (all additive, each guarded so existing worlds behave as
before):

| file | change | merge note |
| --- | --- | --- |
| `index.html` | `era-row`, `era-step-row`, `era-readout` inside `#bottom-panel`, after `#nav-row` | if the other branch edits `#bottom-panel`, keep both blocks |
| `css/style.css` | rules appended at the end (`#era-*`) | append-only |
| `js/main.js` | import + `createEraControl` after the world list; `withinEarth` keeps view/2D/sea/stage across eras; `selectId` keeps 天体 at 地球; 標準/標高色 notes from `config.era`; `eras.sync(world)` after load and failure | the likeliest conflict: `loadWorld` and `renderLegend`. Resolve by keeping both sides' lines; nothing here depends on the body list |
| `js/stage-data.js` | `loadBin` inflates `.gz` (DecompressionStream) and throws on HTTP errors; file names from `display.json` `binary` | existing worlds have no `binary` key -> unchanged file names |
| `js/stage-panel.js` | `S.panelNote`, `S.panelTail`, `S.seaWord` override the planetary wording | absent on existing worlds -> unchanged text |

`worlds/index.json` (the body list) is **not** changed: eras are reached only
through Earth, so new bodies from the other branch merge without touching
this. Nothing under Great Journey / two-population / ship-designer was touched.

## Results (2026-12-10)

- **Built**: 146 eras -- 108 past (p005..p540) and 38 future (36 Davies-based,
  2 Way grids) -- by run 48526453518 (6 shards, all green); `verify_eras.py`:
  0 failures. 229 MB in all, 0.8-3.0 MB per era.
- **Orientation**: PaleoDEM 0 Ma against the present Anti-KyTerra bedrock:
  r = 0.995 with no shift (best shift 0 columns), r = −0.06 upside down, land/sea
  agreement 98.4%.
- **Land share at 0 m** across all eras: 14.5%..36.8% (present 27.7%).
- **Local phone-width tests** (Chromium, software WebGL, 393×851; not a
  Pixel 7a): `smoke_earth_eras.mjs` PASS -- past first/250/100/540 Ma and
  ▶×3 settle into one load; all 4 scenarios and both published grids; every
  stage; sea −120 m and 6 °C; 2D kept across an era switch with the sea level
  kept; one canvas after 8 switches; Mars hides the rows. One era loads in
  3-4.5 s locally. `smoke_expanded.mjs` (the eight bodies) PASS. Screenshots of
  Mars, Moon, Titan, Pluto (標準/植生/気温) are **pixel-identical** to the PR #31
  head; Earth differs only in the bottom panel (the new 年代 row).
- **Memory**: 20 successive past-era switches, heap after GC 101-102 MB
  throughout (present Earth alone 80 MB): the previous era is released.
- **Not verified**: on a real Pixel 7a (frame rate, touch feel, load time on a
  mobile connection).

Model behaviour worth knowing before reading the colours: every era uses the
present Sun, atmosphere and obliquity, so e.g. the Paleocene (60 Ma) grows
polar ice where Antarctica stood high near the pole, although the real
Paleocene was ice-free. That is the stated assumption, not a reconstruction;
the mean-temperature slider is the way to explore warmer worlds.
