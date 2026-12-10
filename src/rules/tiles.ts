/** 136-tile wall: 万筒条 each 1–9 ×4, 东南西北中发白 ×4. No flowers. */

export type Tile = { id: string; code: string };

export const HONOR_NAME: Record<string, string> = {
  z1: "东",
  z2: "南",
  z3: "西",
  z4: "北",
  z5: "中",
  z6: "发",
  z7: "白",
};

export const INDEX_CODE: string[] = [];
export const CODE_INDEX: Record<string, number> = {};

for (const suit of ["w", "b", "t"]) {
  for (let n = 1; n <= 9; n++) {
    const code = `${suit}${n}`;
    CODE_INDEX[code] = INDEX_CODE.length;
    INDEX_CODE.push(code);
  }
}
for (let n = 1; n <= 7; n++) {
  const code = `z${n}`;
  CODE_INDEX[code] = INDEX_CODE.length;
  INDEX_CODE.push(code);
}

export const ALL_CODES = INDEX_CODE.slice();

export function tileName(code: string): string {
  if (HONOR_NAME[code]) return HONOR_NAME[code];
  const num = "一二三四五六七八九"[Number(code[1]) - 1] ?? code[1];
  const suit = code[0] === "w" ? "万" : code[0] === "b" ? "筒" : "条";
  return num + suit;
}

export function suitOf(code: string): string {
  return code[0] ?? "";
}

/** 翻开的牌的下一张是鬼。数牌 1–9 循环，风牌东南西北循环，箭牌中发白循环。 */
export function nextGhostCode(indicator: string): string {
  const suit = indicator[0];
  const n = Number(indicator.slice(1));
  if (suit === "w" || suit === "b" || suit === "t") {
    return `${suit}${n === 9 ? 1 : n + 1}`;
  }
  if (n <= 4) return `z${n === 4 ? 1 : n + 1}`;
  if (n === 5) return "z6";
  if (n === 6) return "z7";
  return "z5";
}

export function prevIndicatorCode(ghost: string): string {
  const suit = ghost[0];
  const n = Number(ghost.slice(1));
  if (suit === "w" || suit === "b" || suit === "t") {
    return `${suit}${n === 1 ? 9 : n - 1}`;
  }
  if (n <= 4) return `z${n === 1 ? 4 : n - 1}`;
  if (n === 5) return "z7";
  if (n === 6) return "z5";
  return "z6";
}

/**
 * 买马落位，相对庄家逆时针：
 * 庄 0：1、5、9、东、中
 * 下家 1：2、6、南、发
 * 对家 2：3、7、西、白
 * 上家 3：4、8、北
 * 无花，所以不使用春梅等花牌马。
 */
export function horseOffset(code: string): number {
  const suit = code[0];
  const n = Number(code.slice(1));
  if (suit === "z") {
    if (n <= 4) return n - 1;
    if (n === 5) return 0;
    if (n === 6) return 1;
    return 2;
  }
  if (n === 1 || n === 5 || n === 9) return 0;
  if (n === 2 || n === 6) return 1;
  if (n === 3 || n === 7) return 2;
  return 3;
}

export function buildDeck(): Tile[] {
  const tiles: Tile[] = [];
  for (const code of ALL_CODES) {
    for (let copy = 0; copy < 4; copy++) tiles.push({ id: `${code}-${copy}`, code });
  }
  return tiles;
}

export function shuffle<T>(items: T[], rng: () => number): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function countCodes(codes: string[], ghostCode: string | null): { counts: number[]; ghosts: number } {
  const counts = new Array<number>(34).fill(0);
  let ghosts = 0;
  for (const code of codes) {
    if (ghostCode && code === ghostCode) ghosts += 1;
    else {
      const idx = CODE_INDEX[code];
      if (idx === undefined) throw new Error(`未知牌: ${code}`);
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  return { counts, ghosts };
}

export function sortTiles<T extends { id: string; code: string }>(tiles: T[], ghostCode: string | null): T[] {
  return tiles.slice().sort((a, b) => {
    const ag = a.code === ghostCode ? 0 : 1;
    const bg = b.code === ghostCode ? 0 : 1;
    if (ag !== bg) return ag - bg;
    const ai = CODE_INDEX[a.code] ?? 99;
    const bi = CODE_INDEX[b.code] ?? 99;
    if (ai !== bi) return ai - bi;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
