// Geologic periods for grouping the past-Earth maps in the body menu.
// Base ages (Ma) from the International Chronostratigraphic Chart v2024/12
// (International Commission on Stratigraphy), fetched on a runner into
// worlds/_research/reference-facts/ics-chart.txt (ics-chart-url.txt has the
// PDF's address). "~" in the chart (Cretaceous ~143.1, Ediacaran ~635) marks
// a boundary without a fixed GSSP age; the value is used as printed.
export const ICS_SOURCE = "国際層序委員会（ICS）国際年代層序表 v2024/12";
export const PERIODS = [
  { ja: "新第三紀", era: "新生代", base: 23.04 },
  { ja: "古第三紀", era: "新生代", base: 66.0 },
  { ja: "白亜紀", era: "中生代", base: 143.1 },
  { ja: "ジュラ紀", era: "中生代", base: 201.4 },
  { ja: "三畳紀", era: "中生代", base: 251.902 },
  { ja: "ペルム紀", era: "古生代", base: 298.9 },
  { ja: "石炭紀", era: "古生代", base: 358.86 },
  { ja: "デボン紀", era: "古生代", base: 419.62 },
  { ja: "シルル紀", era: "古生代", base: 443.1 },
  { ja: "オルドビス紀", era: "古生代", base: 486.85 },
  { ja: "カンブリア紀", era: "古生代", base: 538.8 },
  { ja: "エディアカラ紀", era: "原生代", base: 635 },
];
// The period an age (Ma, positive into the past) falls in: an age equal to a
// period's base belongs to the older period (the boundary is that period's top).
export function periodOf(ageMa) {
  let top = 2.58;
  for (const p of PERIODS) {
    if (ageMa < p.base && ageMa >= top) return { ...p, top };
    top = p.base;
  }
  return null;
}
