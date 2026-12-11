# Anti-KyTerra 統合版（branch `claude/anti-kytera-unified`）

線A（Draft PR #34：16天体・距離スケール・地形修正、head `e4e8cab`）と
線B（Draft PR #33：地球 5億4000万年前〜2億5000万年後、147年代、head `e42aec4`）を
独立ブランチで統合し、その上に長期変動・天体メニュー・16色気候図・画面整理を加えた版。
既存PR（#33・#34 ほか）は変更・merge・Ready化していない。

## 復元点

| 状態 | コミット | 内容 |
| --- | --- | --- |
| 統合直後（機能追加前） | `e035953`（merge）／`cf81423`（参考データ取得のみ追加） | #33＋#34 を統合しただけ。衝突は CLAUDE.md のみ（両方を残した） |
| 統合版の最終 | このPRの head | 下記すべて |

タグの push はこの環境では拒否された（HTTP 403）ので、コミットIDで記録している。
統合直後の状態は `git checkout cf81423` で戻せる。

統合直後に `tools/smoke_expanded.mjs`（16天体×7段階×2D/3D）と
`tools/smoke_earth_eras.mjs`（年代）が両方合格することを確認してから先へ進んだ。

## 追加したもの

| 機能 | ファイル | 説明 |
| --- | --- | --- |
| 長期変動（海岸・氷床） | `js/evolve-core.js`, `js/evolve-worker.js`, `js/evolve-ui.js` | EVOLVE.md |
| 天体メニュー（ファイラー） | `js/filer.js`, `js/geo-periods.js`, `worlds/body-facts.json` | 下記 |
| 気温×降水量 16色 | `js/stage-draw.js`（`CLIMATE16`、GLSL の stage 5）, `js/main.js`（凡例・読み取り） | 下記 |
| 海面・気温の ↺ | `index.html`, `js/main.js` | その天体・年代の初期値（海面 0 m、気温 14℃）へ |
| 2D 地図 | `js/map2d.js`, `js/stage-draw.js` | 極の外は黒、上下に繰り返さない、横は無限に回る、縮尺は緯度とズームに追従 |
| 画面整理 | `index.html`, `css/style.css` | 下記 |

### 天体メニュー

- 最上段：惑星・準惑星・小惑星と「土星」（地形データがないのでフォルダだけ）。
  衛星は親の下（月は地球、土星の6衛星は土星、カロンは冥王星）。
- 地球の下に 月／過去／現在／未来 を同じ階層で。
- 過去：PALEOMAP の108地図を地質時代ごとのフォルダに（古い順）。区分は ICS 国際
  年代層序表 v2024/12（`worlds/_research/reference-facts/ics-chart.txt`、ランナーで取得した
  PDF のテキスト）。境界年代ちょうどの地図は古い側の紀に入れる。
- 未来：4シナリオ（Davies et al. 2018 の回転＋このアプリの規則で作った地形＝「推定」）と、
  Way et al. 2021 の公表格子（「公表」）を区別して表示。
- 並べ替え：名前・大きさ（平均半径）・距離（太陽からの軌道長半径、衛星は親から）を昇順／降順。
  衛星は親から離れず、年代は時間順のまま。値は NASA/JPL のページ（ランナーで取得し
  `worlds/_research/reference-facts/` に保存）から `body-facts.json` に転記。推測値はない。
- 選んだら閉じる。開くと現在の天体・年代に印（●）とスクロール。
- 下段の ◀ ▶ で地球の年代を時間順に移動（現在は過去と未来の間）。

### 気温×降水量 16色

年平均気温 4段（0/10/20℃）× 年降水量 4段（250/500/1000 mm/年）。区切りは全天体共通で固定。
寒く乾燥＝白・薄い灰、寒く湿潤＝青・水色、暖かく乾燥＝黄・金、暖かく湿潤＝緑。
白っぽい色は氷ではない：陸の氷・浮いた氷・海氷は紫系の別色。地形の陰影付き。
凡例は小さな4×4（気温は右へ、降水は上へ増える、実際の区切り値と単位つき）で、タップで拡大。
配色の考え方は2変量の気候図に倣ったが、画像や配色表は写していない（色はこのアプリで決めた）。

### 画面整理（Pixel 7a 相当の CSS 画面で計測）

`tools/unified/measure_layout.mjs`、画面のうち操作部品に覆われていない割合：

| 画面 | 旧（統合直後） | 新 |
| --- | --- | --- |
| 縦 412×915・標準 | 64.4% | **77.1%** |
| 縦・植生 | 46.3% | **59.3%** |
| 縦・気温×降水 | — | 65.6% |
| 横 915×412・標準 | 64.4% | **80.2%** |
| 横・植生 | 60.4% | **65.9%** |

上部：旧 151 px（植生 209 px）→ 新 87 px（植生 141 px）。下部：旧 191 px → 新 126 px（標準）。
変えたこと：表示の選択を横スクロールの1行に、海の濃さ・線色・版表示は「⚙」の中へ、
天体・年代は下段のボタンから開くシートへ、長期変動も「変動」から開くシートへ、
凡例は小さく（タップで拡大）、説明は「説明」を押したときだけ。「▁」で全部隠せる
（右下の「操作 ▴」で戻る）。横向きでは上部を左端、下部を右端へ寄せる。safe-area 対応。
数値は `tools/unified/layout_before.json` と `layout_after.json`。

## テスト

| テスト | 種類 | 結果 |
| --- | --- | --- |
| `tools/smoke_expanded.mjs` | ローカル（ブラウザ、ソフトウェア描画） | 合格：16天体×（標準・標高色・7段階・16色）、簡略植生、2D/3D、スライダー |
| `tools/smoke_earth_eras.mjs` | ローカル | 合格：過去・未来4シナリオ・公表2格子、段階、海面・気温、2D のまま年代切替、8回切替でキャンバス1枚 |
| `tools/unified/smoke_unified.mjs` | ローカル | 合格：メニュー構造と6通りの並べ替え、地質時代フォルダ、選択で閉じる、◀▶、↺、16色凡例と読み取り、長期変動の適用・中止・再利用・比較・全OFFで元に完全一致・天体切替で破棄、2D の極外が黒・横回り・縮尺（ズーム4倍、60°で半分）・表示位置保持、最小化 |
| `tools/unified/test_evolve.mjs` | ローカル（node） | 下記 |
| 公開版での同じテスト | CI（GitHub Actions、`publish-anti-kytera-unified.yml`） | `UNIFIED-live-check.txt` に記録 |

`test_evolve.mjs`：OFF は何も変えない／海岸の侵食量＝堆積量（誤差 10⁻¹² 程度）／同じ設定の再適用で
同一／高地は川の谷が刻まれるだけ／陸橋傾向・入り組みの効き方／暖・現在は凍らず、寒冷で海面低下、
より寒いほど多く、−24 K で全球凍結（氷の下に液体の海）、再加温で解ける／再現性／海岸＋氷の併用／
16天体すべて（`BODIES=all`）・147年代すべて（`ERAS=all`）で有限値と収支。

ブラウザでの計算時間（このサンドボックスのソフトウェア描画、Worker）：海岸 弱＋氷床 中 で
約4秒（Worker 内）、同じ条件の再適用はキャッシュから。**Pixel 7a 実機の速度・メモリは未計測**。

## データとライセンス

- 天体の大きさ・距離：NASA NSSDCA Planetary/Moon/Pluto Fact Sheets、JPL Solar System Dynamics
  （衛星の軌道要素・物理量）、JPL SBDB（ケレス・ベスタ）。米国政府の公開情報。
- 地質時代：ICS International Chronostratigraphic Chart v2024/12（ICS の表示条件に従い出典を明記）。
- 過去の地形：PALEOMAP PaleoDEM（Scotese & Wright 2018、CC BY 4.0）。
- 未来：Davies et al. 2018（CC BY-NC 3.0：非営利の個人利用の範囲）、Way et al. 2021。
- その他の天体・地球のデータは各 README / OUTER_BODIES.md / MORE_BODIES.md のとおり。

## 統合で変わった共通コード

- `js/main.js`：年代の行（`js/earth-eras.js`、削除）をメニュー（`js/filer.js`）と ◀▶ に置き換え。
  `#world-select` はスクリプト用に隠して残した。`window.__ak.go(id)` で天体・年代を読み込める。
- `js/stages.js`：長期変動の結果を元の岩盤とは別に持つ（`setEnvironment`、`originals`、
  `bedIsOriginal`）。
- `js/stage-respond.js`：`update(..., force)`、`bedChanged()`。
- `js/globe3d.js`：長期変動で地形・氷面が変わったら段階メッシュを作り直す。
- `js/map2d.js`：上記の 2D 変更。

## 強さの調整（2026-12-11、別ブランチ `claude/anti-kytera-unified-strength`）

長期変動の強さを作り直した（新 中＝旧 極、強・極はさらに大きく）。詳細・比較表・
画像は `EVOLVE.md` 第5節と `docs/strength/`。試遊版は
`previews/anti-kyterra-unified-strength/`（コードだけを載せ、データはこの統合版の
公開物を読む。`tools/unified/overlay_preview.py` がデータの同一性を確かめる）。
この統合版の公開物と PR #35 は変更しない。

海岸モデルを「地形のならし」中心に作り直した（陸の斜面拡散を追加、入り組み・陸橋傾向は廃止、
極は水星で旧 極の約20倍）。詳細は `EVOLVE.md` 第6節と `docs/smoothing/`。試遊版は
`previews/anti-kyterra-coast-smoothing/`（コードだけのオーバーレイ）。既存の試遊版と PR #35 / #36 は変更しない。

地形の変化量を大きく上げた（目標 微20/弱50/中100/強200/極500倍、旧 極比。水星は約170倍が物理的上限）。
陰解法の斜面拡散＋多重格子前処理つき共役勾配法、水域ごとの岸からの埋め立て。詳細は `EVOLVE.md` 第7節、
比較画像は `gallery/index.html`。試遊版は `previews/anti-kyterra-landscape-500x/`。PR #37 の試遊版は
PR #36 のコードを読んでいた（変更していない）。
