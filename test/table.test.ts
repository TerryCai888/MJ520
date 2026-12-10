import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseHuSeat, Table } from "../src/game/table.ts";
import { mulberry32 } from "../src/rules/tiles.ts";

function playUntilEnd(table: Table, max = 500): void {
  let steps = 0;
  while (table.phase === "playing" && steps < max) {
    const need = table.who();
    if (!need) throw new Error("没有人可以操作");
    const seat = need.kind === "self" ? need.seat : need.seats[0]!;
    const result = table.action(seat, table.suggested(seat));
    if (!result.ok) throw new Error(result.error);
    const tiles = table.tileInventory();
    assert.equal(tiles.length, 136, `第 ${steps} 步牌数不是 136`);
    assert.equal(new Set(tiles.map((t) => t.id)).size, 136);
    steps += 1;
  }
  assert.equal(table.phase, "settlement");
  assert.ok(steps < max, "牌局没有在有限步数内结束");
}

describe("牌桌", () => {
  it("电脑打完整局，牌不丢，分数轧平", () => {
    let wins = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const table = new Table({ code: "BOTS", rng: mulberry32(seed) });
      const sat = table.sit("小明", "human");
      assert.equal(sat.ok, true);
      assert.equal(table.start().ok, true);
      playUntilEnd(table);
      const scores = table.players.map((p) => p?.score ?? 0);
      assert.equal(
        scores.reduce((sum, n) => sum + n, 0),
        0,
      );
      if (table.settlement?.winner !== null) wins += 1;
      assert.equal(table.view(0).you.hand.length > 0 || table.phase === "settlement", true);
    }
    assert.ok(wins > 0, "12 局里至少要有一把胡牌");
  });

  it("连打两局，庄家随胡牌轮转，总分仍然轧平", () => {
    const table = new Table({ code: "NEXT", rng: mulberry32(7) });
    assert.equal(table.sit("小明", "human").ok, true);
    assert.equal(table.start().ok, true);
    playUntilEnd(table);
    const dealerAfter = table.settlement?.nextDealer ?? 0;
    assert.equal(table.nextRound().ok, true);
    assert.equal(table.dealer, dealerAfter);
    assert.equal(table.round, 2);
    playUntilEnd(table);
    assert.equal(
      table.players.reduce((sum, p) => sum + (p?.score ?? 0), 0),
      0,
    );
  });

  it("别人的手牌、牌墙和马牌不会发给客户端", () => {
    const table = new Table({ code: "HIDE", rng: mulberry32(3) });
    table.sit("甲", "a");
    table.sit("乙", "b");
    table.start();
    const view0 = table.view(0);
    const view1 = table.view(1);
    const hidden = new Set<string>();
    for (const tile of table.players[0]!.hand) hidden.add(tile.id);
    for (const tile of table.wall) hidden.add(tile.id);
    for (const tile of table.horses) hidden.add(tile.id);
    const leaked = JSON.stringify(view1);
    for (const id of hidden) assert.equal(leaked.includes(id), false, id);
    assert.equal(view1.seats[0]?.handCount, 14);
    assert.equal("hand" in (view1.seats[0] as object), false);
    assert.ok(view0.ghostCode);
    assert.ok(view0.indicator);
    assert.equal(view0.horseReserve, 4);
    assert.equal(view0.you.hand.length, 14);
  });

  it("点炮时离出牌者近的人先胡，十三幺可以截胡", () => {
    assert.equal(
      chooseHuSeat(0, [1, 2], () => false),
      1,
    );
    assert.equal(
      chooseHuSeat(0, [1, 2], (seat) => seat === 2),
      2,
    );

    const table = new Table({ code: "RON" });
    table.sit("甲", "a");
    table.start();
    table.loadPosition(
      [
        ["w1", "w8", "w8", "b2", "b2", "b3", "b3", "b4", "b4", "b6", "b6", "b7", "b7", "t2"],
        ["w1", "w2", "w2", "w3", "w3", "w4", "w4", "w5", "w5", "w6", "w6", "w7", "w7"],
        ["w9", "w9", "b1", "b9", "t1", "t9", "z1", "z2", "z3", "z4", "z5", "z6", "z7"],
        ["t3", "t3", "t4", "t4", "t5", "t5", "t7", "t7", "b8", "b8", "w8", "w8", "t2"],
      ],
      "t8",
      { horses: ["t6", "t6", "t6", "t6"], turn: 0 },
    );
    const discard = table.players[0]!.hand.find((t) => t.code === "w1");
    assert.ok(discard);
    assert.equal(table.action(0, { type: "discard", tileId: discard.id }).ok, true);
    const pending = table.pending;
    assert.ok(pending);
    assert.deepEqual(
      pending.eligible.map((e) => e.seat),
      [1, 2],
    );
    assert.equal(table.action(1, { type: "hu" }).ok, true);
    assert.equal(table.action(2, { type: "hu" }).ok, true);
    assert.equal(table.settlement?.winner, 2);
    assert.equal(table.settlement?.name, "十三幺");
    assert.equal(table.settlement?.way, "dianpao");
    assert.equal(
      table.settlement?.deltas.reduce((sum, n) => sum + n, 0),
      0,
    );
  });

  it("过胡之后，同一圈不能再点炮", () => {
    const table = new Table({ code: "PASS" });
    table.sit("甲", "a");
    table.start();
    const passHands = [
      ["t9", "w4", "w4", "w5", "w5", "w6", "w6", "w7", "w7", "t2", "t2", "t3", "t3", "b3"],
      ["w8", "w8", "w9", "w9", "t4", "t4", "t5", "t5", "t6", "t6", "b6", "b6", "z1"],
      ["w1", "w1", "w2", "w2", "w3", "w3", "b1", "b1", "b2", "b2", "t1", "t1", "t9"],
      ["b7", "b7", "b8", "b8", "b9", "b9", "t7", "t7", "t8", "t8", "z2", "z2", "z3"],
    ];
    table.loadPosition(passHands, "b5", { turn: 0 });
    const tile = table.players[0]!.hand.find((t) => t.code === "t9")!;
    assert.equal(table.action(0, { type: "discard", tileId: tile.id }).ok, true);
    assert.equal(table.pending?.eligible.some((e) => e.seat === 2 && e.options.includes("hu")), true);
    assert.equal(table.action(2, { type: "pass" }).ok, true);
    assert.equal(table.passHuOf(2), true);

    const again = new Table({ code: "PASS2" });
    again.sit("甲", "a");
    again.start();
    again.loadPosition(passHands, "b5", { turn: 0 });
    again.markPassHu(2);
    const tile2 = again.players[0]!.hand.find((t) => t.code === "t9")!;
    assert.equal(again.action(0, { type: "discard", tileId: tile2.id }).ok, true);
    const offered = again.pending?.eligible.some((e) => e.seat === 2 && e.options.includes("hu")) ?? false;
    assert.equal(offered, false);
  });

  it("打出的鬼牌不能被碰或胡", () => {
    const table = new Table({ code: "GHOST" });
    table.sit("甲", "a");
    table.start();
    table.loadPosition(
      [
        ["z5", "w1", "w1", "w2", "w2", "w3", "w3", "b3", "b3", "b4", "b4", "t2", "t2", "t3"],
        ["z5", "z5", "w4", "w5", "w6", "w7", "w8", "w9", "t4", "t5", "t6", "t7", "b6"],
        ["w8", "w8", "w9", "w9", "b7", "b7", "b8", "b8", "b9", "b9", "t8", "t8", "z1"],
        ["t9", "t9", "b1", "b1", "b2", "b2", "z2", "z2", "z3", "z3", "z4", "z4", "z6"],
      ],
      "z5",
      { turn: 0 },
    );
    const ghost = table.players[0]!.hand.find((t) => t.code === "z5")!;
    const before = table.players[1]!.hand.length;
    assert.equal(table.action(0, { type: "discard", tileId: ghost.id }).ok, true);
    assert.equal(table.pending, null);
    assert.equal(table.turn, 1);
    assert.equal(table.players[1]!.hand.length, before + 1);
  });

  it("抢杠胡由补杠的人包三家，这杠不算分", () => {
    const table = new Table({ code: "QG" });
    table.sit("甲", "a");
    table.start();
    table.loadPosition(
      [
        ["w9", "w9", "w9", "w9", "w2", "w2", "w2", "w3", "w3", "w3", "w4", "w4", "w4", "w8"],
        ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "t1", "t2", "t3", "b1", "b1"],
        ["z1", "z1", "z2", "z2", "z3", "z3", "z4", "z6", "t6", "t7", "t8", "t9", "b6"],
        ["b3", "b3", "b7", "b7", "b8", "b8", "b9", "b9", "t4", "t4", "t5", "t5", "b6"],
      ],
      "b5",
      { horses: ["z7", "z7", "z7", "z7"], turn: 0 },
    );
    const hand = table.players[0]!.hand;
    const pengTiles = hand.filter((t) => t.code === "w9").slice(0, 3);
    assert.equal(pengTiles.length, 3);
    const ids = new Set(pengTiles.map((t) => t.id));
    table.players[0]!.hand = hand.filter((t) => !ids.has(t.id));
    table.players[0]!.melds.push({ type: "peng", code: "w9", tiles: pengTiles, fromSeat: 2 });
    table.prepareTurn(0);
    const result = table.action(0, { type: "bugang", code: "w9" });
    assert.equal(result.ok, true, "error" in result ? result.error : "");
    assert.equal(table.pending?.kind, "qianggang");
    assert.equal(table.action(1, { type: "hu" }).ok, true);
    assert.equal(table.settlement?.way, "qianggang");
    assert.equal(table.settlement?.payer, 0);
    assert.equal(table.settlement?.name, "鸡胡");
    const deltas = table.settlement?.deltas ?? [];
    assert.equal(deltas[2], 0);
    assert.equal(deltas[3], 0);
    assert.ok((deltas[1] ?? 0) > 0);
    assert.equal(deltas[0], -(deltas[1] ?? 0));
    assert.equal(
      deltas.reduce((sum, n) => sum + n, 0),
      0,
    );
    assert.equal(table.players[0]!.melds[0]?.type, "peng");
  });

  it("明杠先记下，流局时不结杠分", () => {
    const table = new Table({ code: "DRAW" });
    table.sit("甲", "a");
    table.start();
    table.loadPosition(
      [
        ["w9", "w9", "w9", "b5", "w6", "w6", "t3", "t4", "b3", "b7", "b8", "z1", "z3"],
        ["w1", "w1", "w2", "w2", "w3", "w3", "t1", "t1", "t2", "t2", "b1", "b1", "z6"],
        ["w9", "w8", "w8", "t8", "b8", "z1", "z2", "z3", "z4", "z6", "t4", "t3", "b3", "b7"],
        ["w7", "w7", "b6", "b6", "b9", "b9", "t5", "t5", "t6", "t6", "t9", "t9", "z4"],
      ],
      "b5",
      { horses: ["z7", "z7", "z7", "z7"], turn: 2 },
    );
    const discard = table.players[2]!.hand.find((t) => t.code === "w9")!;
    assert.equal(table.action(2, { type: "discard", tileId: discard.id }).ok, true);
    assert.equal(table.action(0, { type: "gang" }).ok, true);
    assert.equal(table.gangs.length, 1);
    assert.deepEqual(
      table.players.map((p) => p?.score ?? 0),
      [0, 0, 0, 0],
    );
    table.wall.splice(0, table.wall.length);
    const ghost = table.players[0]!.hand.find((t) => t.code === "b5");
    assert.ok(ghost);
    assert.equal(table.action(0, { type: "discard", tileId: ghost.id }).ok, true);
    assert.equal(table.phase, "settlement");
    assert.equal(table.settlement?.way, "draw");
    assert.deepEqual(
      table.players.map((p) => p?.score ?? 0),
      [0, 0, 0, 0],
    );
  });
});
