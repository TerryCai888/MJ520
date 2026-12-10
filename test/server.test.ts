import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WebSocket } from "ws";
import { startServer } from "../src/server/index.ts";

type Msg = { type: string; token?: string; roomCode?: string; seat?: number; state?: Record<string, unknown>; message?: string };

function collect(ws: WebSocket): Msg[] {
  const msgs: Msg[] = [];
  ws.on("message", (data) => msgs.push(JSON.parse(data.toString()) as Msg));
  return msgs;
}

async function waitFor(msgs: Msg[], pred: (msg: Msg) => boolean): Promise<Msg> {
  const start = Date.now();
  while (Date.now() - start < 3000) {
    const found = msgs.find(pred);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`等消息超时: ${JSON.stringify(msgs.slice(-4))}`);
}

describe("房间服务器", () => {
  it("创建、加入、开始后看不到别人的暗牌，刷新还能坐回原位", async () => {
    const server = await startServer(0, { botDelay: 5000, host: "127.0.0.1" });
    const host = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    const guest = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    await Promise.all([opened(host), opened(guest)]);
    const hostMsgs = collect(host);
    const guestMsgs = collect(guest);
    host.send(JSON.stringify({ type: "create", nickname: "小明" }));
    const welcome = await waitFor(hostMsgs, (m) => m.type === "welcome");
    const lobby = await waitFor(hostMsgs, (m) => m.type === "state" && (m.state as { phase?: string })?.phase === "lobby");
    assert.equal((lobby.state as { canStart?: boolean }).canStart, true);

    guest.send(JSON.stringify({ type: "join", nickname: "小红", code: welcome.roomCode }));
    const guestWelcome = await waitFor(guestMsgs, (m) => m.type === "welcome");
    assert.equal(guestWelcome.seat, 1);

    host.send(JSON.stringify({ type: "start" }));
    const playing = await waitFor(hostMsgs, (m) => m.type === "state" && (m.state as { phase?: string })?.phase === "playing");
    const state = playing.state as {
      you: { hand: Array<{ id: string }> };
      seats: Array<{ handCount: number; isBot: boolean }>;
      ghostCode: string;
      horseReserve: number;
    };
    assert.equal(state.you.hand.length, 14);
    assert.equal(state.ghostCode.length, 2);
    assert.equal(state.horseReserve, 4);
    assert.equal(state.seats[1]?.handCount, 13);
    assert.equal(state.seats[2]?.isBot, true);
    assert.equal(JSON.stringify(state.seats).includes(state.you.hand[0]!.id), false);

    const again = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    await opened(again);
    const againMsgs = collect(again);
    again.send(JSON.stringify({ type: "reconnect", token: welcome.token, roomCode: welcome.roomCode }));
    const back = await waitFor(againMsgs, (m) => m.type === "welcome");
    assert.equal(back.seat, 0);
    const restored = await waitFor(againMsgs, (m) => m.type === "state");
    const restoredHand = (restored.state as { you: { hand: Array<{ id: string }> } }).you.hand.map((t) => t.id);
    assert.deepEqual(
      restoredHand,
      state.you.hand.map((t) => t.id),
    );
    host.close();
    guest.close();
    again.close();
    await server.close();
  });
});

function opened(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
}
