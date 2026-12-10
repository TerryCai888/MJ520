import { CODE_INDEX } from "../rules/tiles.ts";
import type { Tile } from "../rules/tiles.ts";

export type BotSelf = {
  hu: boolean;
  angang: string[];
  bugang: string[];
};

/** 简单电脑：能胡就胡，能杠就杠，字牌能碰就碰，优先打孤张。 */
export function chooseReaction(
  options: Array<"hu" | "peng" | "gang">,
  tileCode: string,
  hand: Tile[],
  ghostCode: string,
): "hu" | "peng" | "gang" | "pass" {
  if (options.includes("hu")) return "hu";
  if (options.includes("gang")) return "gang";
  if (options.includes("peng")) {
    if (tileCode[0] === "z") return "peng";
    const pairs = countGroups(hand, ghostCode);
    if (pairs >= 3) return "peng";
    const n = Number(tileCode[1] ?? 0);
    if (n >= 2 && n <= 8) return "peng";
    return "pass";
  }
  return "pass";
}

export function chooseSelf(opts: BotSelf | null, hand: Tile[], ghostCode: string): { type: "hu" } | { type: "angang"; code: string } | { type: "bugang"; code: string } | { type: "discard"; tileId: string } {
  if (opts?.hu) return { type: "hu" };
  if (opts && opts.angang.length > 0) return { type: "angang", code: opts.angang[0]! };
  if (opts && opts.bugang.length > 0) return { type: "bugang", code: opts.bugang[0]! };
  const tile = pickDiscard(hand, ghostCode);
  return { type: "discard", tileId: tile.id };
}

function countGroups(hand: Tile[], ghostCode: string): number {
  const tally = new Map<string, number>();
  for (const tile of hand) {
    if (tile.code === ghostCode) continue;
    tally.set(tile.code, (tally.get(tile.code) ?? 0) + 1);
  }
  let groups = 0;
  for (const n of tally.values()) if (n >= 2) groups += 1;
  return groups;
}

export function pickDiscard(hand: Tile[], ghostCode: string): Tile {
  const counts = new Map<string, number>();
  for (const tile of hand) counts.set(tile.code, (counts.get(tile.code) ?? 0) + 1);
  let best = hand[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const tile of hand) {
    const score = discardScore(tile.code, counts, ghostCode);
    if (!best || score < bestScore || (score === bestScore && tile.id < best.id)) {
      best = tile;
      bestScore = score;
    }
  }
  if (!best) throw new Error("没有牌可以打");
  return best;
}

function discardScore(code: string, counts: Map<string, number>, ghostCode: string): number {
  if (code === ghostCode) return 1000;
  const c = counts.get(code) ?? 0;
  let score = 0;
  if (c >= 3) score += 50;
  else if (c === 2) score += 28;
  const idx = CODE_INDEX[code];
  if (idx === undefined) return score;
  if (code[0] !== "z") {
    const rank = idx % 9;
    const base = idx - rank;
    const near = (delta: number) => {
      const r = rank + delta;
      if (r < 0 || r > 8) return 0;
      return counts.get(INDEX_TO_CODE(base + r)) ?? 0;
    };
    if (near(-1) > 0) score += 8;
    if (near(1) > 0) score += 8;
    if (near(-2) > 0) score += 3;
    if (near(2) > 0) score += 3;
  } else if (c === 1) score -= 6;
  return score;
}

function INDEX_TO_CODE(index: number): string {
  if (index < 27) {
    const suit = ["w", "b", "t"][Math.floor(index / 9)] ?? "w";
    return `${suit}${(index % 9) + 1}`;
  }
  return `z${index - 26}`;
}
