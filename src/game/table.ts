import { chooseReaction, chooseSelf } from "./bot.ts";
import { formulaText, horseResult, scoreRound, type GangEvent } from "../rules/score.ts";
import {
  buildDeck,
  mulberry32,
  nextGhostCode,
  prevIndicatorCode,
  shuffle,
  sortTiles,
  tileName,
  type Tile,
} from "../rules/tiles.ts";
import {
  anGangCodes,
  buGangCodes,
  canMingGang,
  canPeng,
  isTenpai,
  judge,
  type MeldType,
  type OpenMeld,
  type WinWay,
} from "../rules/win.ts";

const WINDS = ["东", "南", "西", "北"] as const;
const BOT_NAMES = ["电脑·东", "电脑·南", "电脑·西", "电脑·北"];

export type Command =
  | { type: "discard"; tileId: string }
  | { type: "hu" }
  | { type: "pass" }
  | { type: "peng" }
  | { type: "gang" }
  | { type: "angang"; code: string }
  | { type: "bugang"; code: string };

export type ActionResult = { ok: true } | { ok: false; error: string };

export type Need = { kind: "self"; seat: number } | { kind: "react"; seats: number[] };

export type TileDTO = { id: string; code: string; ghost: boolean };

export type MeldDTO = {
  type: MeldType;
  code: string;
  fromSeat: number | null;
  tiles: TileDTO[];
};

export type SeatView = {
  seat: number;
  empty: boolean;
  nickname: string;
  isBot: boolean;
  connected: boolean;
  score: number;
  wind: string;
  dealer: boolean;
  handCount: number;
  melds: MeldDTO[];
  discards: TileDTO[];
};

export type SettlementView = {
  winner: number | null;
  way: WinWay | "draw";
  payer: number | null;
  name: string;
  bei: number;
  points: number;
  noGhost: boolean;
  fourGhosts: boolean;
  hits: number;
  horses: Array<{ id: string; code: string; hit: boolean }>;
  hand: TileDTO[];
  winTile: TileDTO | null;
  melds: MeldDTO[];
  deltas: number[];
  scores: number[];
  kongDraw: boolean;
  formula: string;
  nextDealer: number;
};

export type ClientView = {
  roomCode: string;
  seat: number;
  phase: "lobby" | "playing" | "settlement";
  round: number;
  host: boolean;
  canStart: boolean;
  auto: boolean;
  wallRemaining: number;
  horseReserve: number;
  ghostCode: string | null;
  indicator: TileDTO | null;
  turn: number | null;
  lastDiscard: { seat: number; tile: TileDTO } | null;
  you: { hand: TileDTO[]; lastDrawnId: string | null; tenpai: boolean };
  seats: SeatView[];
  youOptions: {
    discard: boolean;
    hu: boolean;
    peng: boolean;
    gang: boolean;
    angang: string[];
    bugang: string[];
    pass: boolean;
  };
  settlement: SettlementView | null;
  log: string[];
  message: string;
};

type Meld = { type: MeldType; code: string; tiles: Tile[]; fromSeat: number | null };

type Player = {
  token: string;
  nickname: string;
  isBot: boolean;
  auto: boolean;
  connected: boolean;
  score: number;
  hand: Tile[];
  melds: Meld[];
  discards: Tile[];
  passHu: boolean;
  lastDrawnId: string | null;
};

type Pending = {
  kind: "discard" | "qianggang";
  tile: Tile;
  fromSeat: number;
  eligible: { seat: number; options: Array<"hu" | "peng" | "gang"> }[];
  answers: Record<number, "hu" | "peng" | "gang" | "pass" | undefined>;
};

type SelfOptions = { hu: boolean; angang: string[]; bugang: string[] };

export function chooseHuSeat(fromSeat: number, seats: number[], isThirteen: (seat: number) => boolean): number {
  const special = seats.filter((seat) => isThirteen(seat));
  const pool = special.length > 0 ? special : seats;
  for (let step = 1; step <= 3; step++) {
    const seat = (fromSeat + step) % 4;
    if (pool.includes(seat)) return seat;
  }
  return pool[0] ?? fromSeat;
}

export class Table {
  readonly code: string;
  readonly rng: () => number;
  hostToken: string | null = null;
  players: Array<Player | null> = [null, null, null, null];
  phase: "lobby" | "playing" | "settlement" = "lobby";
  round = 0;
  dealer = 0;
  turn = 0;
  wall: Tile[] = [];
  horses: Tile[] = [];
  indicator: Tile | null = null;
  ghostCode: string | null = null;
  pending: Pending | null = null;
  selfOptions: SelfOptions | null = null;
  mustDiscard = false;
  lastDiscard: { seat: number; tile: Tile } | null = null;
  gangs: GangEvent[] = [];
  settlement: SettlementView | null = null;
  log: string[] = [];
  drewFromKong = false;

  constructor(opts: { code?: string; rng?: () => number } = {}) {
    this.code = opts.code ?? "TEST";
    this.rng = opts.rng ?? mulberry32(1);
  }

  seatOf(token: string): number | null {
    const seat = this.players.findIndex((p) => p?.token === token);
    return seat < 0 ? null : seat;
  }

  sit(nickname: string, token: string): { ok: true; seat: number } | { ok: false; error: string } {
    const existing = this.seatOf(token);
    if (existing !== null) {
      const player = this.player(existing);
      player.connected = true;
      if (nickname.trim()) player.nickname = cleanNick(nickname);
      return { ok: true, seat: existing };
    }
    if (this.phase !== "lobby") return { ok: false, error: "对局已经开始" };
    const seat = this.players.findIndex((p) => p === null);
    if (seat < 0) return { ok: false, error: "房间已满" };
    this.players[seat] = this.makePlayer(token, cleanNick(nickname), false);
    if (!this.hostToken) this.hostToken = token;
    this.pushLog(`${cleanNick(nickname)} 加入了`);
    return { ok: true, seat };
  }

  releaseLobbySeat(seat: number): void {
    if (this.phase !== "lobby") return;
    const player = this.players[seat];
    if (!player || player.isBot) return;
    const wasHost = player.token === this.hostToken;
    this.players[seat] = null;
    if (wasHost) {
      const next = this.players.find((p) => p && !p.isBot);
      this.hostToken = next ? next.token : null;
    }
  }

  setConnected(seat: number, connected: boolean): void {
    const player = this.players[seat];
    if (player) player.connected = connected;
  }

  setAuto(seat: number, on: boolean): ActionResult {
    const player = this.players[seat];
    if (!player || player.isBot) return { ok: false, error: "这个座位不能托管" };
    player.auto = on;
    this.pushLog(on ? `${player.nickname} 打开托管` : `${player.nickname} 取消托管`);
    return { ok: true };
  }

  start(): ActionResult {
    if (this.phase !== "lobby") return { ok: false, error: "对局已经开始" };
    if (!this.players.some((p) => p && !p.isBot)) return { ok: false, error: "至少要有一位玩家" };
    for (let seat = 0; seat < 4; seat++) {
      if (!this.players[seat]) {
        this.players[seat] = this.makePlayer(`bot-${this.code}-${seat}`, BOT_NAMES[seat] ?? "电脑", true);
      }
    }
    this.round = 1;
    this.dealer = 0;
    this.deal();
    return { ok: true };
  }

  nextRound(): ActionResult {
    if (this.phase !== "settlement" || !this.settlement) return { ok: false, error: "这局还没结束" };
    this.dealer = this.settlement.nextDealer;
    this.round += 1;
    this.deal();
    return { ok: true };
  }

  who(): Need | null {
    if (this.phase !== "playing") return null;
    if (this.pending) {
      const seats = this.pending.eligible
        .map((e) => e.seat)
        .filter((seat) => this.pending?.answers[seat] === undefined);
      return seats.length > 0 ? { kind: "react", seats } : null;
    }
    if (this.mustDiscard) return { kind: "self", seat: this.turn };
    return null;
  }

  suggested(seat: number): Command {
    const player = this.player(seat);
    const ghost = this.ghostCode ?? "";
    if (this.pending) {
      const eligible = this.pending.eligible.find((e) => e.seat === seat);
      const choice = chooseReaction(eligible?.options ?? [], this.pending.tile.code, player.hand, ghost);
      if (choice === "hu" || choice === "peng" || choice === "gang" || choice === "pass") return { type: choice };
    }
    const self = chooseSelf(this.selfOptions, player.hand, ghost);
    return self;
  }

  action(seat: number, cmd: Command): ActionResult {
    if (this.phase !== "playing") return { ok: false, error: "现在不能操作" };
    if (this.pending) return this.answerPending(seat, cmd);
    if (this.turn !== seat || !this.mustDiscard) return { ok: false, error: "还没轮到你" };
    if (cmd.type === "hu") return this.huSelf(seat);
    if (cmd.type === "angang") return this.doAnGang(seat, cmd.code);
    if (cmd.type === "bugang") return this.doBuGang(seat, cmd.code);
    if (cmd.type === "discard") return this.doDiscard(seat, cmd.tileId);
    if (cmd.type === "pass") return { ok: true };
    return { ok: false, error: "现在不能这样操作" };
  }

  markPassHu(seat: number): void {
    this.player(seat).passHu = true;
  }

  /** 测试改完手牌或副露之后，重新计算这一家能做的操作。 */
  prepareTurn(seat: number): void {
    this.refreshSelf(seat, true);
  }

  passHuOf(seat: number): boolean {
    return this.player(seat).passHu;
  }

  /**
   * 测试摆牌。hands[seat] 是牌面编码。出牌的那家要给满 14 张（没有副露时），其余 13 张。
   * 会重发剩余牌墙，保留原来的分数。
   */
  loadPosition(hands: string[][], ghostCode: string, opts?: { horses?: string[]; turn?: number }): void {
    for (let seat = 0; seat < 4; seat++) {
      if (!this.players[seat]) {
        this.players[seat] = this.makePlayer(`bot-${seat}`, BOT_NAMES[seat] ?? "电脑", true);
      }
    }
    const deck = buildDeck();
    const take = (code: string): Tile => {
      const index = deck.findIndex((tile) => tile.code === code);
      if (index < 0) throw new Error(`牌不够: ${code}`);
      const [tile] = deck.splice(index, 1);
      return tile!;
    };
    for (let seat = 0; seat < 4; seat++) {
      const player = this.player(seat);
      player.hand = (hands[seat] ?? []).map(take);
      player.melds = [];
      player.discards = [];
      player.passHu = false;
      player.lastDrawnId = player.hand[player.hand.length - 1]?.id ?? null;
    }
    this.ghostCode = ghostCode;
    this.indicator = take(prevIndicatorCode(ghostCode));
    this.horses = (opts?.horses ?? []).map(take);
    while (this.horses.length < 4 && deck.length > 0) this.horses.push(deck.pop()!);
    this.wall = deck;
    this.gangs = [];
    this.pending = null;
    this.settlement = null;
    this.lastDiscard = null;
    this.drewFromKong = false;
    this.phase = "playing";
    this.log = [];
    if (this.round < 1) this.round = 1;
    this.refreshSelf(opts?.turn ?? 0, true);
  }

  tileInventory(): Tile[] {
    const out: Tile[] = [...this.wall, ...this.horses];
    if (this.indicator) out.push(this.indicator);
    if (this.pending?.kind === "qianggang") out.push(this.pending.tile);
    for (const player of this.players) {
      if (!player) continue;
      out.push(...player.hand, ...player.discards);
      for (const meld of player.melds) out.push(...meld.tiles);
    }
    return out;
  }

  view(seat: number): ClientView {
    const you = this.players[seat];
    const ghost = this.ghostCode;
    const tenpai =
      !!you &&
      !!ghost &&
      this.phase === "playing" &&
      you.hand.length === 13 - 3 * you.melds.length &&
      isTenpai(
        you.hand.map((t) => t.code),
        you.melds.map((m) => ({ type: m.type, code: m.code })),
        ghost,
      );
    return {
      roomCode: this.code,
      seat,
      phase: this.phase,
      round: this.round,
      host: !!you && you.token === this.hostToken,
      canStart: !!you && you.token === this.hostToken && this.phase === "lobby" && this.players.some((p) => p && !p.isBot),
      auto: !!you && you.auto,
      wallRemaining: this.wall.length,
      horseReserve: this.horses.length,
      ghostCode: ghost,
      indicator: this.indicator ? this.dto(this.indicator) : null,
      turn: this.phase === "playing" ? this.turn : null,
      lastDiscard: this.lastDiscard
        ? { seat: this.lastDiscard.seat, tile: this.dto(this.lastDiscard.tile) }
        : null,
      you: {
        hand: you ? sortTiles(you.hand, ghost).map((t) => this.dto(t)) : [],
        lastDrawnId: you?.lastDrawnId ?? null,
        tenpai,
      },
      seats: [0, 1, 2, 3].map((s) => this.seatView(s)),
      youOptions: this.optionsFor(seat),
      settlement: this.settlement,
      log: this.log.slice(-8),
      message: this.statusMessage(seat),
    };
  }

  private seatView(seat: number): SeatView {
    const player = this.players[seat];
    const wind = WINDS[(seat - this.dealer + 4) % 4] ?? "东";
    if (!player) {
      return {
        seat,
        empty: true,
        nickname: "",
        isBot: false,
        connected: false,
        score: 0,
        wind,
        dealer: false,
        handCount: 0,
        melds: [],
        discards: [],
      };
    }
    return {
      seat,
      empty: false,
      nickname: player.nickname,
      isBot: player.isBot,
      connected: player.connected,
      score: player.score,
      wind,
      dealer: this.phase !== "lobby" && seat === this.dealer,
      handCount: player.hand.length,
      melds: player.melds.map((m) => this.meldDto(m)),
      discards: player.discards.map((t) => this.dto(t)),
    };
  }

  private optionsFor(seat: number): ClientView["youOptions"] {
    const empty = { discard: false, hu: false, peng: false, gang: false, angang: [] as string[], bugang: [] as string[], pass: false };
    if (this.phase !== "playing") return empty;
    if (this.pending) {
      const eligible = this.pending.eligible.find((e) => e.seat === seat && this.pending?.answers[seat] === undefined);
      if (!eligible) return empty;
      return {
        discard: false,
        hu: eligible.options.includes("hu"),
        peng: eligible.options.includes("peng"),
        gang: eligible.options.includes("gang"),
        angang: [],
        bugang: [],
        pass: true,
      };
    }
    if (this.turn !== seat || !this.mustDiscard || !this.selfOptions) return empty;
    return {
      discard: true,
      hu: this.selfOptions.hu,
      peng: false,
      gang: false,
      angang: this.selfOptions.angang,
      bugang: this.selfOptions.bugang,
      pass: false,
    };
  }

  private statusMessage(seat: number): string {
    if (this.phase === "lobby") return "把房间号发给朋友。人不够也可以开始，空位由电脑补上。";
    if (this.phase === "settlement") {
      if (!this.settlement || this.settlement.winner === null) return "流局";
      return `${this.player(this.settlement.winner).nickname} 胡牌`;
    }
    if (this.pending) {
      const mine = this.pending.eligible.find((e) => e.seat === seat && this.pending?.answers[seat] === undefined);
      if (mine) return "轮到你选择：碰、杠、胡，或者过";
      return "等待其他玩家选择";
    }
    if (this.turn === seat && this.mustDiscard) {
      return this.selfOptions?.hu ? "可以胡，也可以打出一张牌" : "请打出一张牌";
    }
    const name = this.players[this.turn]?.nickname ?? "下家";
    return `等待 ${name}`;
  }

  private deal(): void {
    const deck = shuffle(buildDeck(), this.rng);
    let cursor = 0;
    const hands: Tile[][] = [[], [], [], []];
    for (let round = 0; round < 13; round++) {
      for (let step = 0; step < 4; step++) {
        const seat = (this.dealer + step) % 4;
        hands[seat]!.push(deck[cursor++]!);
      }
    }
    const extra = deck[cursor++]!;
    hands[this.dealer]!.push(extra);
    const rest = deck.slice(cursor);
    const indicator = rest.pop()!;
    const horses: Tile[] = [];
    for (let i = 0; i < 4 && rest.length > 0; i++) horses.push(rest.pop()!);
    for (let seat = 0; seat < 4; seat++) {
      const player = this.player(seat);
      player.hand = hands[seat]!;
      player.melds = [];
      player.discards = [];
      player.passHu = false;
      player.lastDrawnId = null;
    }
    this.player(this.dealer).lastDrawnId = extra.id;
    this.wall = rest;
    this.horses = horses;
    this.indicator = indicator;
    this.ghostCode = nextGhostCode(indicator.code);
    this.pending = null;
    this.gangs = [];
    this.settlement = null;
    this.lastDiscard = null;
    this.drewFromKong = false;
    this.phase = "playing";
    this.log = [];
    this.pushLog(
      `第 ${this.round} 局，庄家 ${this.player(this.dealer).nickname}。翻开 ${tileName(indicator.code)}，鬼牌 ${tileName(this.ghostCode)}`,
    );
    this.refreshSelf(this.dealer, true);
  }

  private answerPending(seat: number, cmd: Command): ActionResult {
    const pending = this.pending;
    if (!pending) return { ok: false, error: "现在不能操作" };
    const eligible = pending.eligible.find((e) => e.seat === seat);
    if (!eligible) return { ok: false, error: "现在不能操作" };
    if (pending.answers[seat] !== undefined) return { ok: false, error: "已经操作过了" };
    if (cmd.type !== "hu" && cmd.type !== "peng" && cmd.type !== "gang" && cmd.type !== "pass") {
      return { ok: false, error: "现在不能这样操作" };
    }
    if (cmd.type !== "pass" && !eligible.options.includes(cmd.type)) return { ok: false, error: "不能这样操作" };
    pending.answers[seat] = cmd.type;
    return this.resolvePending();
  }

  private resolvePending(): ActionResult {
    const pending = this.pending;
    if (!pending) return { ok: true };
    if (pending.eligible.some((e) => pending.answers[e.seat] === undefined)) return { ok: true };
    for (const e of pending.eligible) {
      if (e.options.includes("hu") && pending.answers[e.seat] !== "hu") this.player(e.seat).passHu = true;
    }
    const huSeats = pending.eligible.filter((e) => pending.answers[e.seat] === "hu").map((e) => e.seat);
    if (huSeats.length > 0) {
      const way: WinWay = pending.kind === "qianggang" ? "qianggang" : "dianpao";
      const winner = chooseHuSeat(pending.fromSeat, huSeats, (seat) => {
        const player = this.player(seat);
        const judged = judge({
          concealed: player.hand.map((t) => t.code),
          claimed: pending.tile.code,
          melds: this.openMelds(player),
          ghostCode: this.ghostCode ?? "",
          way,
        });
        return judged?.id === "shisanyao";
      });
      if (way === "dianpao") this.removeDiscard(pending.fromSeat, pending.tile.id);
      this.pending = null;
      return this.finishWin(winner, way, pending.fromSeat, pending.tile);
    }
    if (pending.kind === "qianggang") return this.commitBuGang(pending.fromSeat, pending.tile);
    const gangSeat = pending.eligible.find((e) => pending.answers[e.seat] === "gang");
    if (gangSeat) return this.doMingGang(gangSeat.seat, pending.tile, pending.fromSeat);
    const pengSeat = pending.eligible.find((e) => pending.answers[e.seat] === "peng");
    if (pengSeat) return this.doPeng(pengSeat.seat, pending.tile, pending.fromSeat);
    const from = pending.fromSeat;
    this.pending = null;
    this.drawTo((from + 1) % 4, false);
    return { ok: true };
  }

  private huSelf(seat: number): ActionResult {
    if (!this.selfOptions?.hu) return { ok: false, error: "现在不能胡" };
    const player = this.player(seat);
    const win = player.hand.find((t) => t.id === player.lastDrawnId) ?? player.hand[player.hand.length - 1];
    if (!win) return { ok: false, error: "没有可胡的牌" };
    return this.finishWin(seat, "zimo", null, win);
  }

  private doDiscard(seat: number, tileId: string): ActionResult {
    const player = this.player(seat);
    const index = player.hand.findIndex((t) => t.id === tileId);
    if (index < 0) return { ok: false, error: "手里没有这张牌" };
    if (player.hand.length !== 14 - 3 * player.melds.length) return { ok: false, error: "手牌数量不对，不能打" };
    const [tile] = player.hand.splice(index, 1);
    if (!tile) return { ok: false, error: "手里没有这张牌" };
    player.discards.push(tile);
    player.lastDrawnId = null;
    this.mustDiscard = false;
    this.selfOptions = null;
    this.lastDiscard = { seat, tile };
    this.drewFromKong = false;
    this.pushLog(`${player.nickname} 打出 ${tileName(tile.code)}`);
    if (tile.code === this.ghostCode) {
      this.pushLog("鬼牌打出，别人不能碰、杠、胡");
      this.drawTo((seat + 1) % 4, false);
      return { ok: true };
    }
    const eligible: Pending["eligible"] = [];
    for (let step = 1; step <= 3; step++) {
      const other = (seat + step) % 4;
      const rival = this.player(other);
      const codes = rival.hand.map((t) => t.code);
      const options: Array<"hu" | "peng" | "gang"> = [];
      if (
        !rival.passHu &&
        judge({
          concealed: codes,
          claimed: tile.code,
          melds: this.openMelds(rival),
          ghostCode: this.ghostCode ?? "",
          way: "dianpao",
        })
      ) {
        options.push("hu");
      }
      if (this.wall.length > 0 && canMingGang(codes, tile.code, this.ghostCode ?? "")) options.push("gang");
      if (canPeng(codes, tile.code, this.ghostCode ?? "")) options.push("peng");
      if (options.length > 0) eligible.push({ seat: other, options });
    }
    if (eligible.length === 0) {
      this.drawTo((seat + 1) % 4, false);
      return { ok: true };
    }
    this.pending = { kind: "discard", tile, fromSeat: seat, eligible, answers: {} };
    return { ok: true };
  }

  private doPeng(seat: number, tile: Tile, fromSeat: number): ActionResult {
    const player = this.player(seat);
    const taken = this.takeCodes(player, tile.code, 2);
    if (!taken) return { ok: false, error: "碰不了" };
    this.removeDiscard(fromSeat, tile.id);
    player.melds.push({ type: "peng", code: tile.code, tiles: [...taken, tile], fromSeat });
    this.pending = null;
    this.pushLog(`${player.nickname} 碰 ${tileName(tile.code)}`);
    this.refreshSelf(seat, false);
    return { ok: true };
  }

  private doMingGang(seat: number, tile: Tile, fromSeat: number): ActionResult {
    const player = this.player(seat);
    const taken = this.takeCodes(player, tile.code, 3);
    if (!taken) return { ok: false, error: "杠不了" };
    this.removeDiscard(fromSeat, tile.id);
    player.melds.push({ type: "minggang", code: tile.code, tiles: [...taken, tile], fromSeat });
    this.gangs.push({ seat, kind: "ming", fromSeat });
    this.pending = null;
    this.pushLog(`${player.nickname} 明杠 ${tileName(tile.code)}`);
    this.drawTo(seat, true);
    return { ok: true };
  }

  private doAnGang(seat: number, code: string): ActionResult {
    if (code === this.ghostCode) return { ok: false, error: "鬼牌不能杠" };
    if (this.wall.length === 0) return { ok: false, error: "没有牌可以补，不能杠" };
    if (!this.selfOptions?.angang.includes(code)) return { ok: false, error: "不能暗杠" };
    const player = this.player(seat);
    const taken = this.takeCodes(player, code, 4);
    if (!taken) return { ok: false, error: "杠不了" };
    player.melds.push({ type: "angang", code, tiles: taken, fromSeat: null });
    this.gangs.push({ seat, kind: "an", fromSeat: null });
    this.pushLog(`${player.nickname} 暗杠 ${tileName(code)}`);
    this.drawTo(seat, true);
    return { ok: true };
  }

  private doBuGang(seat: number, code: string): ActionResult {
    if (code === this.ghostCode) return { ok: false, error: "鬼牌不能杠" };
    if (this.wall.length === 0) return { ok: false, error: "没有牌可以补，不能杠" };
    if (!this.selfOptions?.bugang.includes(code)) return { ok: false, error: "不能补杠" };
    const player = this.player(seat);
    const meld = player.melds.find((m) => m.type === "peng" && m.code === code);
    if (!meld) return { ok: false, error: "不能补杠" };
    const taken = this.takeCodes(player, code, 1);
    const tile = taken?.[0];
    if (!tile) return { ok: false, error: "手里没有这张牌" };
    const eligible: Pending["eligible"] = [];
    for (let step = 1; step <= 3; step++) {
      const other = (seat + step) % 4;
      const rival = this.player(other);
      if (rival.passHu) continue;
      if (
        judge({
          concealed: rival.hand.map((t) => t.code),
          claimed: code,
          melds: this.openMelds(rival),
          ghostCode: this.ghostCode ?? "",
          way: "qianggang",
        })
      ) {
        eligible.push({ seat: other, options: ["hu"] });
      }
    }
    if (eligible.length === 0) return this.commitBuGang(seat, tile);
    this.pending = { kind: "qianggang", tile, fromSeat: seat, eligible, answers: {} };
    this.mustDiscard = false;
    this.selfOptions = null;
    this.pushLog(`${player.nickname} 补杠 ${tileName(code)}，别人可以抢杠`);
    return { ok: true };
  }

  private commitBuGang(seat: number, tile: Tile): ActionResult {
    const player = this.player(seat);
    const meld = player.melds.find((m) => m.type === "peng" && m.code === tile.code);
    if (!meld) return { ok: false, error: "补杠失败" };
    meld.type = "bugang";
    meld.tiles.push(tile);
    this.gangs.push({ seat, kind: "bu", fromSeat: null });
    this.pending = null;
    this.pushLog(`${player.nickname} 补杠 ${tileName(tile.code)}`);
    this.drawTo(seat, true);
    return { ok: true };
  }

  private drawTo(seat: number, fromKong: boolean): void {
    if (this.wall.length === 0) {
      this.endDraw();
      return;
    }
    const tile = fromKong ? this.wall.pop() : this.wall.shift();
    if (!tile) {
      this.endDraw();
      return;
    }
    const player = this.player(seat);
    player.hand.push(tile);
    player.lastDrawnId = tile.id;
    player.passHu = false;
    this.drewFromKong = fromKong;
    this.pending = null;
    this.refreshSelf(seat, true);
  }

  private finishWin(winner: number, way: WinWay, payer: number | null, winTile: Tile): ActionResult {
    const player = this.player(winner);
    const judged = judge({
      concealed: player.hand.map((t) => t.code),
      claimed: way === "zimo" ? null : winTile.code,
      melds: this.openMelds(player),
      ghostCode: this.ghostCode ?? "",
      way,
    });
    if (!judged) return { ok: false, error: "这手牌不能胡" };
    const horses = horseResult(
      this.horses.map((t) => t.code),
      winner,
      this.dealer,
    );
    const scored = scoreRound({
      winner,
      way,
      payer,
      points: judged.points,
      noGhost: judged.noGhost,
      hits: horses.hits,
      gangs: this.gangs,
    });
    for (let seat = 0; seat < 4; seat++) this.player(seat).score += scored.deltas[seat] ?? 0;
    if (way !== "zimo") player.hand.push(winTile);
    const wayText = way === "zimo" ? "自摸" : way === "dianpao" ? "点炮胡" : "抢杠胡";
    this.phase = "settlement";
    this.pending = null;
    this.mustDiscard = false;
    this.selfOptions = null;
    this.settlement = {
      winner,
      way,
      payer,
      name: judged.name,
      bei: judged.bei,
      points: judged.points,
      noGhost: judged.noGhost,
      fourGhosts: judged.fourGhosts,
      hits: horses.hits,
      horses: this.horses.map((tile, index) => ({
        id: tile.id,
        code: tile.code,
        hit: horses.details[index]?.hit ?? false,
      })),
      hand: sortTiles(player.hand, this.ghostCode).map((t) => this.dto(t)),
      winTile: this.dto(winTile),
      melds: player.melds.map((m) => this.meldDto(m)),
      deltas: [...scored.deltas],
      scores: this.players.map((p) => p?.score ?? 0),
      kongDraw: way === "zimo" && this.drewFromKong,
      formula: formulaText({
        name: judged.name,
        bei: judged.bei,
        points: judged.points,
        noGhost: judged.noGhost,
        hits: horses.hits,
        way,
        fourGhosts: judged.fourGhosts,
      }),
      nextDealer: winner,
    };
    this.pushLog(`${player.nickname} ${wayText}，${judged.name}`);
    return { ok: true };
  }

  private endDraw(): void {
    this.phase = "settlement";
    this.pending = null;
    this.mustDiscard = false;
    this.selfOptions = null;
    this.settlement = {
      winner: null,
      way: "draw",
      payer: null,
      name: "流局",
      bei: 0,
      points: 0,
      noGhost: false,
      fourGhosts: false,
      hits: 0,
      horses: [],
      hand: [],
      winTile: null,
      melds: [],
      deltas: [0, 0, 0, 0],
      scores: this.players.map((p) => p?.score ?? 0),
      kongDraw: false,
      formula: "流局，庄家连庄。本局不计杠分，也不买马。",
      nextDealer: this.dealer,
    };
    this.pushLog("流局");
  }

  private refreshSelf(seat: number, allowHu: boolean): void {
    const player = this.player(seat);
    const codes = player.hand.map((t) => t.code);
    const melds = this.openMelds(player);
    const hu =
      allowHu &&
      !!judge({
        concealed: codes,
        melds,
        ghostCode: this.ghostCode ?? "",
        way: "zimo",
      });
    this.selfOptions = {
      hu,
      angang: this.wall.length > 0 ? anGangCodes(codes, this.ghostCode ?? "") : [],
      bugang: this.wall.length > 0 ? buGangCodes(codes, melds, this.ghostCode ?? "") : [],
    };
    this.turn = seat;
    this.mustDiscard = true;
  }

  private openMelds(player: Player): OpenMeld[] {
    return player.melds.map((m) => ({ type: m.type, code: m.code }));
  }

  private takeCodes(player: Player, code: string, count: number): Tile[] | null {
    const found = player.hand.filter((t) => t.code === code);
    if (found.length < count) return null;
    const taken = found.slice(0, count);
    const ids = new Set(taken.map((t) => t.id));
    player.hand = player.hand.filter((t) => !ids.has(t.id));
    return taken;
  }

  private removeDiscard(seat: number, tileId: string): void {
    const discards = this.player(seat).discards;
    const index = discards.findIndex((t) => t.id === tileId);
    if (index >= 0) discards.splice(index, 1);
  }

  private dto(tile: Tile): TileDTO {
    return { id: tile.id, code: tile.code, ghost: tile.code === this.ghostCode };
  }

  private meldDto(meld: Meld): MeldDTO {
    return {
      type: meld.type,
      code: meld.code,
      fromSeat: meld.fromSeat,
      tiles: meld.tiles.map((t) => this.dto(t)),
    };
  }

  private makePlayer(token: string, nickname: string, isBot: boolean): Player {
    return {
      token,
      nickname,
      isBot,
      auto: false,
      connected: true,
      score: 0,
      hand: [],
      melds: [],
      discards: [],
      passHu: false,
      lastDrawnId: null,
    };
  }

  private player(seat: number): Player {
    const player = this.players[seat];
    if (!player) throw new Error(`座位 ${seat} 是空的`);
    return player;
  }

  private pushLog(text: string): void {
    this.log.push(text);
    if (this.log.length > 40) this.log.shift();
  }
}

function cleanNick(nickname: string): string {
  const text = nickname.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 8);
  return text || "玩家";
}
