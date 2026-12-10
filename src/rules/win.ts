/**
 * 胡牌与番型。
 * 只取最高一种牌型，不叠番。鬼牌可代替任何一张牌。
 * 鸡胡不能点炮，可以自摸，也可以抢杠。
 */

import { ALL_CODES, countCodes } from "./tiles.ts";

export type MeldType = "peng" | "minggang" | "angang" | "bugang";

export type OpenMeld = {
  type: MeldType;
  code: string;
};

export type WinWay = "zimo" | "dianpao" | "qianggang";

export type PatternId =
  | "shisanyao"
  | "ziyise"
  | "quanyaojiu"
  | "qingyaojiu"
  | "qingqidui"
  | "qingpeng"
  | "menqingqing"
  | "zayaojiu"
  | "zaqidui"
  | "zapeng"
  | "qingyise"
  | "pengpeng"
  | "qidui"
  | "zase"
  | "jihu";

export type PatternInfo = { name: string; bei: number; points: number };

/** 倍数来自惠州本地赛事/聚闲口径；分数 = 倍数 × 3，与聚闲「鸡胡 3 分」同一把尺子，方便和杠分对齐。 */
export const PATTERNS: Record<PatternId, PatternInfo> = {
  shisanyao: { name: "十三幺", bei: 13, points: 39 },
  ziyise: { name: "字一色", bei: 13, points: 39 },
  quanyaojiu: { name: "全幺九", bei: 13, points: 39 },
  qingyaojiu: { name: "清幺九", bei: 8, points: 24 },
  qingqidui: { name: "清七对", bei: 8, points: 24 },
  qingpeng: { name: "清碰", bei: 8, points: 24 },
  menqingqing: { name: "门清清一色", bei: 8, points: 24 },
  zayaojiu: { name: "杂幺九", bei: 5, points: 15 },
  zaqidui: { name: "杂七对", bei: 5, points: 15 },
  zapeng: { name: "杂碰", bei: 5, points: 15 },
  qingyise: { name: "清一色", bei: 5, points: 15 },
  pengpeng: { name: "碰碰胡", bei: 3, points: 9 },
  qidui: { name: "七对", bei: 2, points: 6 },
  zase: { name: "杂色", bei: 2, points: 6 },
  jihu: { name: "鸡胡", bei: 1, points: 3 },
};

const PRIORITY: PatternId[] = [
  "shisanyao",
  "ziyise",
  "quanyaojiu",
  "qingyaojiu",
  "qingqidui",
  "qingpeng",
  "menqingqing",
  "zayaojiu",
  "zaqidui",
  "zapeng",
  "qingyise",
  "pengpeng",
  "qidui",
  "zase",
  "jihu",
];

const YAO = new Set<number>([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);

export type JudgeInput = {
  /** 手里的牌。自摸时含胡的那张；点炮/抢杠时不含别人打出的那张。 */
  concealed: string[];
  claimed?: string | null;
  melds: OpenMeld[];
  ghostCode: string;
  way: WinWay;
};

export type JudgeResult = {
  id: PatternId;
  name: string;
  bei: number;
  points: number;
  noGhost: boolean;
  fourGhosts: boolean;
};

export function judge(input: JudgeInput): JudgeResult | null {
  const codes = input.concealed.slice();
  if (input.claimed) codes.push(input.claimed);
  const expected = 14 - 3 * input.melds.length;
  if (codes.length !== expected) return null;

  const { counts, ghosts } = countCodes(codes, input.ghostCode);
  const setsNeeded = 4 - input.melds.length;
  const noMelds = input.melds.length === 0;
  const seven = noMelds && isSevenPairs(counts, ghosts);
  const thirteen = noMelds && isThirteenOrphans(counts, ghosts);
  const standard = canStandard(counts, ghosts, setsNeeded);
  const allPungs = standard && canAllPungs(counts, ghosts, setsNeeded);
  const bareFour = ghosts >= 4 && !standard && !seven && !thirteen;
  if (!standard && !seven && !thirteen && !bareFour) return null;

  const concealedOnly = input.melds.every((m) => m.type === "angang");
  const info = inspect(codes.concat(input.melds.map((m) => m.code)), input.ghostCode);
  const id = pickPattern({
    thirteen,
    seven,
    allPungs,
    standard: standard || seven || thirteen,
    concealedOnly,
    info,
  });
  if (id === "jihu" && input.way === "dianpao") return null;

  const pattern = PATTERNS[id];
  return {
    id,
    name: bareFour ? "四鬼" : pattern.name,
    bei: pattern.bei,
    points: pattern.points,
    noGhost: ghosts === 0,
    fourGhosts: bareFour,
  };
}

export function isTenpai(concealed: string[], melds: OpenMeld[], ghostCode: string): boolean {
  if (concealed.length !== 13 - 3 * melds.length) return false;
  for (const code of ALL_CODES) {
    if (
      judge({
        concealed,
        claimed: code,
        melds,
        ghostCode,
        way: "zimo",
      })
    ) {
      return true;
    }
  }
  return false;
}

export function canPeng(hand: string[], tile: string, ghostCode: string): boolean {
  if (tile === ghostCode) return false;
  return hand.filter((c) => c === tile).length >= 2;
}

export function canMingGang(hand: string[], tile: string, ghostCode: string): boolean {
  if (tile === ghostCode) return false;
  return hand.filter((c) => c === tile).length >= 3;
}

export function anGangCodes(hand: string[], ghostCode: string): string[] {
  const tally = new Map<string, number>();
  for (const code of hand) {
    if (code === ghostCode) continue;
    tally.set(code, (tally.get(code) ?? 0) + 1);
  }
  return [...tally.entries()].filter(([, n]) => n >= 4).map(([code]) => code);
}

export function buGangCodes(hand: string[], melds: OpenMeld[], ghostCode: string): string[] {
  const held = new Set(hand);
  return melds
    .filter((m) => m.type === "peng" && m.code !== ghostCode && held.has(m.code))
    .map((m) => m.code);
}

type SuitInfo = {
  numberSuits: Set<string>;
  terminalSuits: Set<string>;
  hasHonor: boolean;
  hasTerminal: boolean;
  hasMiddle: boolean;
};

function inspect(codes: string[], ghostCode: string): SuitInfo {
  const numberSuits = new Set<string>();
  const terminalSuits = new Set<string>();
  let hasHonor = false;
  let hasTerminal = false;
  let hasMiddle = false;
  for (const code of codes) {
    if (code === ghostCode) continue;
    if (code[0] === "z") {
      hasHonor = true;
      continue;
    }
    numberSuits.add(code[0] ?? "");
    const n = Number(code[1]);
    if (n === 1 || n === 9) {
      hasTerminal = true;
      terminalSuits.add(code[0] ?? "");
    } else {
      hasMiddle = true;
    }
  }
  return { numberSuits, terminalSuits, hasHonor, hasTerminal, hasMiddle };
}

function pickPattern(flags: {
  thirteen: boolean;
  seven: boolean;
  allPungs: boolean;
  standard: boolean;
  concealedOnly: boolean;
  info: SuitInfo;
}): PatternId {
  const { thirteen, seven, allPungs, standard, concealedOnly, info } = flags;
  const oneSuit = info.numberSuits.size === 1;
  const noSuit = info.numberSuits.size === 0;
  const candidates = new Set<PatternId>();
  candidates.add("jihu");
  if (thirteen) candidates.add("shisanyao");
  if (standard && noSuit && info.hasHonor) candidates.add("ziyise");
  if (allPungs && !info.hasHonor && !info.hasMiddle && info.hasTerminal) candidates.add("quanyaojiu");
  if (allPungs && info.hasHonor && !info.hasMiddle && info.hasTerminal && info.terminalSuits.size === 1) {
    candidates.add("qingyaojiu");
  }
  if (seven && oneSuit && !info.hasHonor) candidates.add("qingqidui");
  if (allPungs && oneSuit && !info.hasHonor) candidates.add("qingpeng");
  if (concealedOnly && standard && !allPungs && !seven && oneSuit && !info.hasHonor) {
    candidates.add("menqingqing");
  }
  if (allPungs && info.hasHonor && !info.hasMiddle && info.hasTerminal && info.terminalSuits.size >= 2) {
    candidates.add("zayaojiu");
  }
  if (seven && oneSuit && info.hasHonor) candidates.add("zaqidui");
  if (allPungs && oneSuit && info.hasHonor) candidates.add("zapeng");
  if (standard && !allPungs && !seven && oneSuit && !info.hasHonor && !concealedOnly) candidates.add("qingyise");
  if (allPungs) candidates.add("pengpeng");
  if (seven) candidates.add("qidui");
  if (standard && !allPungs && !seven && oneSuit && info.hasHonor) candidates.add("zase");

  let best: PatternId = "jihu";
  for (const id of PRIORITY) {
    if (!candidates.has(id)) continue;
    if (PATTERNS[id].bei > PATTERNS[best].bei) best = id;
    else if (best === "jihu" && id !== "jihu" && PATTERNS[id].bei === PATTERNS[best].bei) best = id;
    else if (PATTERNS[id].bei === PATTERNS[best].bei && best === "jihu") best = id;
  }
  // Same multiplier: earlier entry in PRIORITY wins.
  for (const id of PRIORITY) {
    if (candidates.has(id) && PATTERNS[id].bei === PATTERNS[best].bei) return id;
  }
  return best;
}

export function isSevenPairs(counts: number[], ghosts: number): boolean {
  let sum = ghosts;
  let odd = 0;
  for (const c of counts) {
    sum += c;
    if (c % 2 === 1) odd += 1;
  }
  if (sum !== 14) return false;
  if (ghosts < odd) return false;
  return (ghosts - odd) % 2 === 0;
}

export function isThirteenOrphans(counts: number[], ghosts: number): boolean {
  let sum = ghosts;
  let present = 0;
  let extra = 0;
  for (let i = 0; i < 34; i++) {
    const c = counts[i] ?? 0;
    sum += c;
    if (c === 0) continue;
    if (!YAO.has(i)) return false;
    present += 1;
    if (c > 1) extra += c - 1;
  }
  if (sum !== 14) return false;
  const missing = 13 - present;
  if (missing < 0 || ghosts < missing) return false;
  return extra + (ghosts - missing) === 1;
}

export function canStandard(countsIn: number[], ghosts: number, setsNeeded: number): boolean {
  const total = countsIn.reduce((a, b) => a + b, 0) + ghosts;
  if (setsNeeded < 0 || total !== setsNeeded * 3 + 2) return false;
  const counts = countsIn.slice();
  const memo = new Map<string, boolean>();
  if (ghosts >= 2 && canMelds(counts, ghosts - 2, setsNeeded, memo)) return true;
  for (let i = 0; i < 34; i++) {
    const c = counts[i] ?? 0;
    if (c >= 2) {
      counts[i] = c - 2;
      if (canMelds(counts, ghosts, setsNeeded, memo)) return true;
      counts[i] = c;
    } else if (c === 1 && ghosts >= 1) {
      counts[i] = 0;
      if (canMelds(counts, ghosts - 1, setsNeeded, memo)) return true;
      counts[i] = c;
    }
  }
  return false;
}

export function canAllPungs(countsIn: number[], ghosts: number, setsNeeded: number): boolean {
  const total = countsIn.reduce((a, b) => a + b, 0) + ghosts;
  if (setsNeeded < 0 || total !== setsNeeded * 3 + 2) return false;
  const counts = countsIn.slice();
  const memo = new Map<string, boolean>();
  if (ghosts >= 2 && canPungMelds(counts, ghosts - 2, setsNeeded, memo)) return true;
  for (let i = 0; i < 34; i++) {
    const c = counts[i] ?? 0;
    if (c >= 2) {
      counts[i] = c - 2;
      if (canPungMelds(counts, ghosts, setsNeeded, memo)) return true;
      counts[i] = c;
    } else if (c === 1 && ghosts >= 1) {
      counts[i] = 0;
      if (canPungMelds(counts, ghosts - 1, setsNeeded, memo)) return true;
      counts[i] = c;
    }
  }
  return false;
}

function canMelds(counts: number[], ghosts: number, need: number, memo: Map<string, boolean>): boolean {
  const key = `${need}|${ghosts}|${counts.join(",")}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  const ok = searchMelds(counts, ghosts, need, memo);
  memo.set(key, ok);
  return ok;
}

function searchMelds(counts: number[], ghosts: number, need: number, memo: Map<string, boolean>): boolean {
  if (need === 0) return ghosts === 0 && counts.every((c) => c === 0);
  let i = 0;
  while (i < 34 && counts[i] === 0) i += 1;
  if (i === 34) return ghosts === need * 3;
  const c = counts[i] ?? 0;
  const tries: Array<[number, number]> = [];
  if (c >= 3) tries.push([3, 0]);
  if (c >= 2 && ghosts >= 1) tries.push([2, 1]);
  if (c >= 1 && ghosts >= 2) tries.push([1, 2]);
  for (const [real, g] of tries) {
    counts[i] = c - real;
    if (canMelds(counts, ghosts - g, need - 1, memo)) {
      counts[i] = c;
      return true;
    }
    counts[i] = c;
  }
  if (i < 27) {
    const rank = i % 9;
    for (const off of [0, -1, -2]) {
      const start = rank + off;
      if (start < 0 || start > 6) continue;
      const base = i - rank + start;
      const seq = [base, base + 1, base + 2];
      if (consumeSeq(counts, ghosts, seq, need, memo)) return true;
    }
  }
  return false;
}

function consumeSeq(
  counts: number[],
  ghosts: number,
  seq: number[],
  need: number,
  memo: Map<string, boolean>,
): boolean {
  let g = ghosts;
  const used: number[] = [];
  for (const idx of seq) {
    if ((counts[idx] ?? 0) > 0) {
      counts[idx] = (counts[idx] ?? 0) - 1;
      used.push(idx);
    } else if (g > 0) g -= 1;
    else {
      for (const u of used) counts[u] = (counts[u] ?? 0) + 1;
      return false;
    }
  }
  const ok = canMelds(counts, g, need - 1, memo);
  for (const u of used) counts[u] = (counts[u] ?? 0) + 1;
  return ok;
}

function canPungMelds(counts: number[], ghosts: number, need: number, memo: Map<string, boolean>): boolean {
  const key = `p${need}|${ghosts}|${counts.join(",")}`;
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  const ok = searchPungs(counts, ghosts, need, memo);
  memo.set(key, ok);
  return ok;
}

function searchPungs(counts: number[], ghosts: number, need: number, memo: Map<string, boolean>): boolean {
  if (need === 0) return ghosts === 0 && counts.every((c) => c === 0);
  let i = 0;
  while (i < 34 && counts[i] === 0) i += 1;
  if (i === 34) return ghosts === need * 3;
  const c = counts[i] ?? 0;
  const tries: Array<[number, number]> = [];
  if (c >= 3) tries.push([3, 0]);
  if (c >= 2 && ghosts >= 1) tries.push([2, 1]);
  if (c >= 1 && ghosts >= 2) tries.push([1, 2]);
  for (const [real, g] of tries) {
    counts[i] = c - real;
    if (canPungMelds(counts, ghosts - g, need - 1, memo)) {
      counts[i] = c;
      return true;
    }
    counts[i] = c;
  }
  return false;
}
