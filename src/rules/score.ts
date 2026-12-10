import { horseOffset } from "./tiles.ts";
import type { WinWay } from "./win.ts";

export type GangKind = "ming" | "bu" | "an";

export type GangEvent = {
  seat: number;
  kind: GangKind;
  fromSeat: number | null;
};

export type HorseDetail = { code: string; offset: number; hit: boolean };

/** 只看落在胡牌者身上的马。中 0 匹乘 1，中 1 匹乘 2，以此类推。 */
export function horseResult(horses: string[], winner: number, dealer: number): { hits: number; details: HorseDetail[] } {
  const rel = (winner - dealer + 4) % 4;
  const details = horses.map((code) => {
    const offset = horseOffset(code);
    return { code, offset, hit: offset === rel };
  });
  return { hits: details.filter((d) => d.hit).length, details };
}

export type ScoreInput = {
  winner: number;
  way: WinWay;
  payer: number | null;
  points: number;
  noGhost: boolean;
  hits: number;
  gangs: GangEvent[];
};

export type ScoreOutput = {
  deltas: [number, number, number, number];
  fanPoints: number;
  unit: number;
};

/**
 * 胡牌分 = 牌型分 ×（无鬼 ? 2 : 1）×（中马数 + 1）
 * 自摸：三家各付一份。点炮：点炮者付一份。抢杠：被抢者付三份。
 * 杠分另计，不跟马、不跟无鬼：明杠点杠者付 3，补杠每家 1，暗杠每家 2。
 */
export function scoreRound(input: ScoreInput): ScoreOutput {
  const fanPoints = input.points * (input.noGhost ? 2 : 1);
  const unit = fanPoints * (1 + input.hits);
  const deltas: [number, number, number, number] = [0, 0, 0, 0];
  const pay = (from: number, to: number, amount: number) => {
    deltas[from] -= amount;
    deltas[to] += amount;
  };
  if (input.way === "zimo") {
    for (let i = 0; i < 4; i++) if (i !== input.winner) pay(i, input.winner, unit);
  } else if (input.way === "dianpao") {
    if (input.payer === null) throw new Error("点炮缺少付分的人");
    pay(input.payer, input.winner, unit);
  } else {
    if (input.payer === null) throw new Error("抢杠缺少付分的人");
    pay(input.payer, input.winner, unit * 3);
  }
  for (const gang of input.gangs) {
    if (gang.kind === "ming") {
      if (gang.fromSeat === null) throw new Error("明杠缺少放杠的人");
      pay(gang.fromSeat, gang.seat, 3);
    } else if (gang.kind === "bu") {
      for (let i = 0; i < 4; i++) if (i !== gang.seat) pay(i, gang.seat, 1);
    } else {
      for (let i = 0; i < 4; i++) if (i !== gang.seat) pay(i, gang.seat, 2);
    }
  }
  return { deltas, fanPoints, unit };
}

export function formulaText(opts: {
  name: string;
  bei: number;
  points: number;
  noGhost: boolean;
  hits: number;
  way: WinWay;
  fourGhosts: boolean;
}): string {
  const bits = [`${opts.name}${opts.fourGhosts ? "（按鸡胡计）" : ""} ${opts.bei}倍（${opts.points}分）`];
  if (opts.noGhost) bits.push("无鬼×2");
  bits.push(`中马${opts.hits}（×${opts.hits + 1}）`);
  if (opts.way === "zimo") bits.push("自摸，三家各付");
  else if (opts.way === "dianpao") bits.push("点炮，一家付");
  else bits.push("抢杠，包三家");
  return bits.join(" · ");
}
