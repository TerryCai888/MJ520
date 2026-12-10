import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { horseResult, scoreRound } from "../src/rules/score.ts";
import { buildDeck, horseOffset, nextGhostCode, prevIndicatorCode } from "../src/rules/tiles.ts";
import { PATTERNS, judge, type OpenMeld, type PatternId, type WinWay } from "../src/rules/win.ts";

function tiles(spec: string): string[] {
  return spec
    .trim()
    .split(/\s+/)
    .flatMap((part) => {
      const many = part.match(/^([a-z]\d+)\*(\d+)$/);
      if (many) return Array.from({ length: Number(many[2]) }, () => many[1]!);
      return [part];
    });
}

function expectPattern(
  spec: string,
  id: PatternId,
  opts?: { ghost?: string; way?: WinWay; melds?: OpenMeld[]; claimed?: string },
): void {
  const ghost = opts?.ghost ?? "z5";
  const hand = tiles(spec);
  const claimed = opts?.claimed ?? null;
  const result = judge({
    concealed: claimed ? hand : hand,
    claimed,
    melds: opts?.melds ?? [],
    ghostCode: ghost,
    way: opts?.way ?? "zimo",
  });
  assert.ok(result, `应该能胡: ${spec}`);
  assert.equal(result.id, id, `${spec} => ${result.name}`);
  assert.equal(result.bei, PATTERNS[id].bei);
  assert.equal(result.points, PATTERNS[id].points);
}

describe("牌墙和翻鬼", () => {
  it("一副牌 136 张，没有花", () => {
    const deck = buildDeck();
    assert.equal(deck.length, 136);
    assert.equal(new Set(deck.map((t) => t.id)).size, 136);
    assert.equal(deck.some((t) => t.code.startsWith("f")), false);
  });

  it("翻开的下一张是鬼", () => {
    assert.equal(nextGhostCode("w5"), "w6");
    assert.equal(nextGhostCode("w9"), "w1");
    assert.equal(nextGhostCode("b9"), "b1");
    assert.equal(nextGhostCode("t1"), "t2");
    assert.equal(nextGhostCode("z1"), "z2");
    assert.equal(nextGhostCode("z4"), "z1");
    assert.equal(nextGhostCode("z5"), "z6");
    assert.equal(nextGhostCode("z6"), "z7");
    assert.equal(nextGhostCode("z7"), "z5");
    for (const code of ["w1", "w9", "b4", "t8", "z1", "z4", "z5", "z7"]) {
      assert.equal(nextGhostCode(prevIndicatorCode(code)), code);
    }
  });
});

describe("胡牌", () => {
  it("标准鸡胡可以自摸，不能点炮", () => {
    expectPattern("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9 b9", "jihu");
    const concealed = tiles("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9");
    assert.equal(
      judge({ concealed, claimed: "b9", melds: [], ghostCode: "z5", way: "dianpao" }),
      null,
    );
    const robbed = judge({ concealed, claimed: "b9", melds: [], ghostCode: "z5", way: "qianggang" });
    assert.equal(robbed?.id, "jihu");
  });

  it("差一张或形状不对不能胡", () => {
    assert.equal(
      judge({
        concealed: tiles("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9 b1"),
        melds: [],
        ghostCode: "z5",
        way: "zimo",
      }),
      null,
    );
    assert.equal(
      judge({
        concealed: tiles("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9"),
        melds: [],
        ghostCode: "z5",
        way: "zimo",
      }),
      null,
    );
  });

  it("鬼牌可以补成将、顺子或刻子", () => {
    expectPattern("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9 z5", "jihu", { ghost: "z5" });
    assert.equal(
      judge({
        concealed: tiles("w1 w2 w3 w4 w5 w6 w7 w8 w9 t1 t2 t3 b9 z5"),
        melds: [],
        ghostCode: "z6",
        way: "zimo",
      }),
      null,
    );
    expectPattern("w2 z5 w4 t1 t2 t3 t5 t6 t7 b1 b2 b3 b9 b9", "jihu", { ghost: "z5" });
    expectPattern("w1*3 w2*3 w3*3 w4*2 t9*2 z5", "pengpeng", { ghost: "z5" });
    assert.equal(
      judge({
        concealed: tiles("w1*3 w2*3 w3*3 w4*2 t9*2 z5"),
        melds: [],
        ghostCode: "z6",
        way: "zimo",
      }),
      null,
    );
  });

  it("七对、十三幺可以用鬼补齐", () => {
    expectPattern("w1*2 w2*2 w3*2 b1*2 b2*2 t1*2 t3 z5", "qidui", { ghost: "z5" });
    expectPattern("w1*2 w2*2 w3*2 b1*2 b3*2 t2*2 z1*2", "qidui", { ghost: "z5" });
    expectPattern("w1*2 w9 b1 b9 t1 t9 z1 z2 z3 z5 z6 z7 b5", "shisanyao", { ghost: "b5" });
    assert.equal(
      judge({
        concealed: tiles("w1*2 w9 b1 b9 t1 t9 z1 z2 z3 z5 z6 z7 w5"),
        melds: [],
        ghostCode: "b5",
        way: "zimo",
      }),
      null,
    );
  });

  it("四鬼凑不成牌型时按鸡胡，并且可以胡", () => {
    const result = judge({
      concealed: tiles("z5*4 t5 w9*2 t1 t8*2 z6 b8 z3 w7"),
      melds: [],
      ghostCode: "z5",
      way: "zimo",
    });
    assert.ok(result);
    assert.equal(result.fourGhosts, true);
    assert.equal(result.name, "四鬼");
    assert.equal(result.points, 3);
    assert.equal(
      judge({
        concealed: tiles("z5*4 t5 w9*2 t1 t8*2 z6 b8 z3"),
        claimed: "w7",
        melds: [],
        ghostCode: "z5",
        way: "dianpao",
      }),
      null,
    );
  });

  it("番型按惠州倍数取最高的一种", () => {
    expectPattern("w1 w2 w3 w4 w5 w6 w7 w8 w9 w3 w4 w5 w9*2", "menqingqing");
    expectPattern("w4 w5 w6 w7 w8 w9 w3 w4 w5 w9*2", "qingyise", {
      melds: [{ type: "peng", code: "w2" }],
    });
    expectPattern("w1*3 w2*3 w3*3 w4*3 t9*2", "pengpeng");
    expectPattern("w1*3 w2*3 w3*3 w4*3 t9*2", "pengpeng", { way: "dianpao", claimed: undefined });
    const pung = tiles("w1*3 w2*3 w3*3 w4*3 t9");
    const ron = judge({ concealed: pung, claimed: "t9", melds: [], ghostCode: "z5", way: "dianpao" });
    assert.equal(ron?.id, "pengpeng");
    expectPattern("w1*2 w2*2 w3*2 w4*2 w5*2 w6*2 w7*2", "qingqidui");
    expectPattern("w1*2 w2*2 w3*2 w4*2 z1*2 z2*2 z3*2", "zaqidui", { ghost: "b5" });
    expectPattern("w1*2 w2*2 b1*2 b2*2 t1*2 t2*2 z1*2", "qidui");
    expectPattern("w1 w2 w3 w4 w5 w6 w7 w8 w9 w1 w2 w3 z1*2", "zase", { ghost: "b5" });
    expectPattern("z1*3 z2*3 z3*3 z4*3 z5*2", "ziyise", { ghost: "w5" });
    expectPattern("w1*3 w9*3 b1*3 b9*3 t9*2", "quanyaojiu");
    expectPattern("w1*3 w9*3 z1*3 z2*3 z6*2", "qingyaojiu", { ghost: "b5" });
    expectPattern("w1*3 b9*3 z1*3 z2*3 t9*2", "zayaojiu", { ghost: "b5" });
    expectPattern("w1*2 w9 b1 b9 t1 t9 z1 z2 z3 z4 z5 z6 z7", "shisanyao", { ghost: "b5" });
  });
});

describe("买马和算分", () => {
  it("马按庄家逆时针落位，只算胡牌者中的马", () => {
    assert.equal(horseOffset("w1"), 0);
    assert.equal(horseOffset("b5"), 0);
    assert.equal(horseOffset("t9"), 0);
    assert.equal(horseOffset("z1"), 0);
    assert.equal(horseOffset("z5"), 0);
    assert.equal(horseOffset("w2"), 1);
    assert.equal(horseOffset("t6"), 1);
    assert.equal(horseOffset("z2"), 1);
    assert.equal(horseOffset("z6"), 1);
    assert.equal(horseOffset("w3"), 2);
    assert.equal(horseOffset("z3"), 2);
    assert.equal(horseOffset("z7"), 2);
    assert.equal(horseOffset("w4"), 3);
    assert.equal(horseOffset("b8"), 3);
    assert.equal(horseOffset("z4"), 3);

    const result = horseResult(["w1", "b5", "z2", "z7"], 0, 0);
    assert.equal(result.hits, 2);
    assert.deepEqual(
      result.details.map((d) => d.hit),
      [true, true, false, false],
    );
    const next = horseResult(["w1", "w2", "w6"], 1, 0);
    assert.equal(next.hits, 2);
  });

  it("自摸、点炮、抢杠、无鬼和杠分都轧平", () => {
    const zimo = scoreRound({
      winner: 0,
      way: "zimo",
      payer: null,
      points: 3,
      noGhost: false,
      hits: 2,
      gangs: [],
    });
    assert.equal(zimo.unit, 9);
    assert.deepEqual(zimo.deltas, [27, -9, -9, -9]);

    const hard = scoreRound({
      winner: 1,
      way: "dianpao",
      payer: 3,
      points: 15,
      noGhost: true,
      hits: 0,
      gangs: [],
    });
    assert.equal(hard.fanPoints, 30);
    assert.equal(hard.unit, 30);
    assert.deepEqual(hard.deltas, [0, 30, 0, -30]);

    const rob = scoreRound({
      winner: 2,
      way: "qianggang",
      payer: 0,
      points: 9,
      noGhost: false,
      hits: 1,
      gangs: [],
    });
    assert.equal(rob.unit, 18);
    assert.deepEqual(rob.deltas, [-54, 0, 54, 0]);

    const withGangs = scoreRound({
      winner: 0,
      way: "zimo",
      payer: null,
      points: 3,
      noGhost: true,
      hits: 0,
      gangs: [
        { seat: 1, kind: "ming", fromSeat: 2 },
        { seat: 3, kind: "an", fromSeat: null },
        { seat: 0, kind: "bu", fromSeat: null },
      ],
    });
    assert.equal(withGangs.unit, 6);
    assert.deepEqual(withGangs.deltas, [19, -6, -12, -1]);
  });
});
