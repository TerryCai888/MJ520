import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, randomInt } from "node:crypto";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { Table, type Command } from "../game/table.ts";

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

type Session = {
  ws: WebSocket;
  token: string | null;
  room: Room | null;
};

type Room = {
  code: string;
  table: Table;
  botDelay: number;
  timers: NodeJS.Timeout[];
  leaveTimers: Map<string, NodeJS.Timeout>;
  sessions: Set<Session>;
};

export type RunningServer = {
  port: number;
  close: () => Promise<void>;
};

export function startServer(port = 0, opts?: { botDelay?: number; host?: string }): Promise<RunningServer> {
  const botDelay = opts?.botDelay ?? 420;
  const host = opts?.host ?? "0.0.0.0";
  const rooms = new Map<string, Room>();
  const httpServer = createServer((req, res) => {
    void handleHttp(req, res);
  });
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", (ws) => {
    const session: Session = { ws, token: null, room: null };
    ws.on("message", (data) => {
      try {
        const text = typeof data === "string" ? data : data.toString();
        if (text.length > 20_000) {
          send(ws, { type: "error", message: "消息太长" });
          return;
        }
        const msg = JSON.parse(text) as Record<string, unknown>;
        handleMessage(session, msg, rooms, botDelay);
      } catch {
        send(ws, { type: "error", message: "消息无法识别" });
      }
    });
    ws.on("close", () => onClose(session));
  });

  const ping = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.ping();
    }
  }, 25_000);

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const address = httpServer.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({
        port: bound,
        close: () =>
          new Promise((done, reject) => {
            clearInterval(ping);
            for (const room of rooms.values()) clearRoomTimers(room);
            wss.close();
            httpServer.close((err) => (err ? reject(err) : done()));
          }),
      });
    });
  });
}

function handleMessage(session: Session, msg: Record<string, unknown>, rooms: Map<string, Room>, botDelay: number): void {
  const type = msg.type;
  if (type === "create") {
    leave(session);
    const room = createRoom(rooms, botDelay);
    const token = randomBytes(18).toString("hex");
    const sat = room.table.sit(String(msg.nickname ?? ""), token);
    if (!sat.ok) {
      send(session.ws, { type: "error", message: sat.error });
      return;
    }
    bind(session, room, token);
    send(session.ws, { type: "welcome", token, roomCode: room.code, seat: sat.seat });
    broadcast(room);
    return;
  }
  if (type === "join") {
    const code = String(msg.code ?? "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      send(session.ws, { type: "error", message: "房间不存在" });
      return;
    }
    leave(session);
    const token = randomBytes(18).toString("hex");
    const sat = room.table.sit(String(msg.nickname ?? ""), token);
    if (!sat.ok) {
      send(session.ws, { type: "error", message: sat.error });
      return;
    }
    bind(session, room, token);
    send(session.ws, { type: "welcome", token, roomCode: room.code, seat: sat.seat });
    broadcast(room);
    return;
  }
  if (type === "reconnect") {
    const code = String(msg.roomCode ?? msg.code ?? "").trim().toUpperCase();
    const token = String(msg.token ?? "");
    const room = rooms.get(code);
    if (!room || !token) {
      send(session.ws, { type: "error", message: "无法重连，请重新加入" });
      return;
    }
    const seat = room.table.seatOf(token);
    if (seat === null) {
      send(session.ws, { type: "error", message: "找不到原来的座位" });
      return;
    }
    leave(session);
    room.table.setConnected(seat, true);
    const leaveTimer = room.leaveTimers.get(token);
    if (leaveTimer) {
      clearTimeout(leaveTimer);
      room.leaveTimers.delete(token);
    }
    bind(session, room, token);
    send(session.ws, { type: "welcome", token, roomCode: room.code, seat });
    broadcast(room);
    driveBots(room);
    return;
  }

  const room = session.room;
  const token = session.token;
  if (!room || !token) {
    send(session.ws, { type: "error", message: "还没有加入房间" });
    return;
  }
  const seat = room.table.seatOf(token);
  if (seat === null) {
    send(session.ws, { type: "error", message: "找不到座位" });
    return;
  }
  if (type === "start") {
    if (room.table.hostToken !== token) {
      send(session.ws, { type: "error", message: "只有房主可以开始" });
      return;
    }
    const result = room.table.start();
    if (!result.ok) send(session.ws, { type: "error", message: result.error });
    broadcast(room);
    driveBots(room);
    return;
  }
  if (type === "next") {
    const result = room.table.nextRound();
    if (!result.ok) send(session.ws, { type: "error", message: result.error });
    broadcast(room);
    driveBots(room);
    return;
  }
  if (type === "auto") {
    const result = room.table.setAuto(seat, Boolean(msg.on));
    if (!result.ok) send(session.ws, { type: "error", message: result.error });
    broadcast(room);
    driveBots(room);
    return;
  }
  if (type === "discard") {
    apply(room, seat, { type: "discard", tileId: String(msg.tileId ?? "") });
    return;
  }
  if (type === "act") {
    const action = String(msg.action ?? "");
    const command = toCommand(action, msg.code);
    if (!command) {
      send(session.ws, { type: "error", message: "不认识这个操作" });
      return;
    }
    apply(room, seat, command);
    return;
  }
  send(session.ws, { type: "error", message: "不认识这个消息" });
}

function apply(room: Room, seat: number, command: Command): void {
  const result = room.table.action(seat, command);
  if (!result.ok) {
    const session = [...room.sessions].find((s) => s.token && room.table.seatOf(s.token) === seat);
    if (session) send(session.ws, { type: "error", message: result.error });
  }
  broadcast(room);
  driveBots(room);
}

function toCommand(action: string, code: unknown): Command | null {
  if (action === "hu" || action === "pass" || action === "peng" || action === "gang") return { type: action };
  if ((action === "angang" || action === "bugang") && typeof code === "string" && code) return { type: action, code };
  return null;
}

function createRoom(rooms: Map<string, Room>, botDelay: number): Room {
  let code = "";
  for (let i = 0; i < 20; i++) {
    code = Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    if (!rooms.has(code)) break;
  }
  const room: Room = {
    code,
    table: new Table({ code, rng: Math.random }),
    botDelay,
    timers: [],
    leaveTimers: new Map(),
    sessions: new Set(),
  };
  rooms.set(code, room);
  return room;
}

function bind(session: Session, room: Room, token: string): void {
  session.token = token;
  session.room = room;
  room.sessions.add(session);
}

function leave(session: Session): void {
  const room = session.room;
  const token = session.token;
  if (!room || !token) {
    session.room = null;
    session.token = null;
    return;
  }
  room.sessions.delete(session);
  const seat = room.table.seatOf(token);
  const stillHere = [...room.sessions].some((other) => other.token === token);
  if (seat !== null && !stillHere) {
    room.table.setConnected(seat, false);
    if (room.table.phase === "lobby") {
      const timer = setTimeout(() => {
        if (room.table.phase !== "lobby") return;
        const still = room.table.seatOf(token);
        if (still === null) return;
        const player = room.table.players[still];
        if (player && !player.connected) room.table.releaseLobbySeat(still);
        room.leaveTimers.delete(token);
        broadcast(room);
        if (!room.table.players.some((p) => p && !p.isBot)) {
          clearRoomTimers(room);
          // room map cleanup happens by the caller holding `rooms`; mark code unused via empty humans
        }
      }, 8000);
      room.leaveTimers.set(token, timer);
    }
  }
  session.room = null;
  session.token = null;
  broadcast(room);
}

function onClose(session: Session): void {
  leave(session);
}

function broadcast(room: Room): void {
  for (const session of room.sessions) {
    if (!session.token || session.ws.readyState !== session.ws.OPEN) continue;
    const seat = room.table.seatOf(session.token);
    if (seat === null) continue;
    send(session.ws, { type: "state", state: room.table.view(seat) });
  }
}

function driveBots(room: Room): void {
  for (const timer of room.timers) clearTimeout(timer);
  room.timers = [];
  if (room.table.phase !== "playing") return;
  const need = room.table.who();
  if (!need) return;
  const seats = need.kind === "self" ? [need.seat] : need.seats;
  for (const seat of seats) {
    const player = room.table.players[seat];
    if (!player || (!player.isBot && !player.auto)) continue;
    const timer = setTimeout(() => {
      const again = room.table.who();
      const still =
        again && (again.kind === "self" ? again.seat === seat : again.seats.includes(seat));
      if (!still || room.table.phase !== "playing") return;
      try {
        const result = room.table.action(seat, room.table.suggested(seat));
        if (!result.ok) console.error(`电脑操作失败: ${result.error}`);
      } catch (err) {
        console.error(err);
      }
      broadcast(room);
      driveBots(room);
    }, room.botDelay);
    room.timers.push(timer);
  }
}

function clearRoomTimers(room: Room): void {
  for (const timer of room.timers) clearTimeout(timer);
  for (const timer of room.leaveTimers.values()) clearTimeout(timer);
  room.timers = [];
  room.leaveTimers.clear();
}

function send(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("ok");
    return;
  }
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, {
      "content-type": contentType(filePath),
      "cache-control": "no-cache",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("找不到页面");
  }
}

function contentType(filePath: string): string {
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "text/html; charset=utf-8";
}

function lanUrls(port: number): string[] {
  const urls: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) urls.push(`http://${entry.address}:${port}`);
    }
  }
  return urls;
}

const invoked = process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js");
if (invoked) {
  const port = Number(process.env.PORT ?? 8787);
  const botDelay = Number(process.env.BOT_DELAY_MS ?? 420);
  startServer(port, { botDelay }).then((server) => {
    console.log(`惠州麻将已启动：http://localhost:${server.port}`);
    for (const url of lanUrls(server.port)) console.log(`同一 Wi-Fi 的手机打开：${url}`);
  });
}
