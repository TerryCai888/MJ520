const HONOR = { z1: "东", z2: "南", z3: "西", z4: "北", z5: "中", z6: "发", z7: "白" };
const NUM = "一二三四五六七八九";
const SUIT = { w: "万", b: "筒", t: "条" };

const params = new URLSearchParams(location.search);
const fresh = params.has("fresh");
const urlRoom = (params.get("room") || "").toUpperCase();

let ws = null;
let state = null;
let selectedId = null;
let token = fresh ? "" : localStorage.getItem("mj-token") || "";
let roomCode = fresh ? "" : localStorage.getItem("mj-room") || "";
let nick = localStorage.getItem("mj-nick") || "";

const $ = (id) => document.getElementById(id);
const stage = $("stage");
const gate = $("gate");

$("nick").value = nick;
if (urlRoom) $("code").value = urlRoom;

$("create").onclick = () => sendCreate();
$("join").onclick = () => sendJoin();
$("close-rules").onclick = () => {
  $("rules").hidden = true;
};
$("show-rules").onclick = () => {
  $("rules").hidden = false;
};
$("code").addEventListener("input", (event) => {
  event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
});

function sendCreate() {
  rememberNick();
  send({ type: "create", nickname: nick });
}

function sendJoin() {
  rememberNick();
  const code = $("code").value.trim().toUpperCase();
  if (code.length < 4) {
    toast("请输入 4 位房间号");
    return;
  }
  send({ type: "join", nickname: nick, code });
}

function rememberNick() {
  nick = $("nick").value.trim().slice(0, 8) || "玩家";
  localStorage.setItem("mj-nick", nick);
}

function connect() {
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    if (!fresh && token && (roomCode || urlRoom)) {
      send({ type: "reconnect", token, roomCode: urlRoom || roomCode });
    }
  };
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "welcome") {
      token = msg.token;
      roomCode = msg.roomCode;
      localStorage.setItem("mj-token", token);
      localStorage.setItem("mj-room", roomCode);
    } else if (msg.type === "state") {
      state = msg.state;
      if (selectedId && !state.you.hand.some((tile) => tile.id === selectedId)) selectedId = null;
      render();
    } else if (msg.type === "error") {
      toast(msg.message);
      if (!state && /重连|座位|房间/.test(msg.message)) gate.hidden = false;
    }
  };
  ws.onclose = () => {
    toast("连接中断，正在重连");
    setTimeout(connect, 1200);
  };
}

function send(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    toast("还没连上服务器");
    return;
  }
  ws.send(JSON.stringify(payload));
}

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2200);
}

function esc(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function tileFace(code) {
  if (code[0] === "z") return { n: HONOR[code] || code, s: Number(code[1]) <= 4 ? "风" : "", suit: code === "z5" || code === "z6" ? code : "z" };
  return { n: NUM[Number(code[1]) - 1] || code[1], s: SUIT[code[0]] || "", suit: code[0] };
}

function tileHTML(tile, extra = "") {
  const face = tileFace(tile.code);
  const cls = `tile ${face.suit}${tile.ghost ? " ghost" : ""} ${extra}`;
  return `<span class="${cls}" data-id="${esc(tile.id)}" data-code="${esc(tile.code)}"><span class="n">${face.n}</span><span class="s">${face.s}</span></span>`;
}

function tileName(code) {
  const face = tileFace(code);
  return face.s === "风" ? face.n : `${face.n}${face.s}`;
}

function render() {
  gate.hidden = true;
  stage.hidden = false;
  if (state.phase === "lobby") renderLobby();
  else renderTable();
  const yourTurn = state.youOptions.discard && state.turn === state.seat;
  if (yourTurn && navigator.vibrate && render.lastTurn !== state.round + ":" + state.log.length) {
    navigator.vibrate(20);
  }
  render.lastTurn = yourTurn ? state.round + ":" + state.log.length : render.lastTurn;
}

function renderLobby() {
  const humans = state.seats.filter((seat) => !seat.empty && !seat.isBot).length;
  const seats = state.seats
    .map((seat) => {
      if (seat.empty) return `<div class="seat"><div class="who"><b>${esc(seat.wind)}位</b></div><div class="backs">空位，开始后由电脑坐</div></div>`;
      return `<div class="seat"><div class="who"><b>${esc(seat.nickname)}</b>${seat.connected ? "" : '<span class="tag">断线</span>'}</div><div class="backs">${esc(seat.wind)}位</div></div>`;
    })
    .join("");
  const share = `${location.origin}/?room=${state.roomCode}`;
  stage.innerHTML = `
    <div class="lobby">
      <div class="topbar"><span class="brand">惠州麻将</span><span class="spacer"></span><button class="icon-btn" data-act="rules" type="button">规则</button></div>
      <p class="eyebrow">房间号</p>
      <div class="big-code">${esc(state.roomCode)}</div>
      <label>发给朋友的链接<input class="share" readonly value="${esc(share)}" /></label>
      <button class="texty" data-act="copy" type="button">复制链接</button>
      <div class="seats">${seats}</div>
      ${state.canStart ? `<button class="primary" data-act="start" type="button">${humans >= 4 ? "开始对局" : "开始（空位由电脑补上）"}</button>` : `<p class="hint">等待房主开始。现在 ${humans} 人。</p>`}
      <p class="hint">${esc(state.message)}</p>
    </div>`;
}

function renderTable() {
  const me = state.seat;
  const right = state.seats[(me + 1) % 4];
  const top = state.seats[(me + 2) % 4];
  const left = state.seats[(me + 3) % 4];
  const opt = state.youOptions;
  const actions = [];
  if (opt.hu) actions.push(`<button class="act hu" data-act="hu" type="button">胡</button>`);
  if (opt.peng) actions.push(`<button class="act" data-act="peng" type="button">碰</button>`);
  if (opt.gang) actions.push(`<button class="act" data-act="gang" type="button">杠</button>`);
  for (const code of opt.angang) actions.push(`<button class="act" data-act="angang" data-code="${esc(code)}" type="button">暗杠 ${tileName(code)}</button>`);
  for (const code of opt.bugang) actions.push(`<button class="act" data-act="bugang" data-code="${esc(code)}" type="button">补杠 ${tileName(code)}</button>`);
  if (opt.pass) actions.push(`<button class="act pass" data-act="pass" type="button">过</button>`);
  if (opt.discard && selectedId) actions.push(`<button class="act" data-act="discard" type="button">打出</button>`);
  const ghost = state.ghostCode
    ? `<div class="ghost-box"><span>鬼牌</span>${tileHTML({ id: "ghost", code: state.ghostCode, ghost: true })}<span>翻开 ${state.indicator ? tileName(state.indicator.code) : ""}</span></div>`
    : "";
  const last = state.lastDiscard
    ? `<div class="discard-box"><span>${esc(state.seats[state.lastDiscard.seat].nickname)} 打出</span>${tileHTML(state.lastDiscard.tile)}</div>`
    : `<div class="discard-box"><span>牌河</span><span>还没有人出牌</span></div>`;
  const mine = state.turn === me;
  stage.innerHTML = `
    <div class="play">
      <div class="topbar">
        <span class="brand">惠州麻将</span>
        <span class="pill">${esc(state.roomCode)}</span>
        <span class="spacer"></span>
        <button class="icon-btn" data-act="auto" type="button">${state.auto ? "取消托管" : "托管"}</button>
        <button class="icon-btn" data-act="rules" type="button">规则</button>
      </div>
      <div class="status">
        <span>第 ${state.round} 局</span>
        <span>余牌 ${state.wallRemaining}</span>
        <span>马 ${state.horseReserve}</span>
        ${state.you.tenpai ? '<span class="tag">听牌</span>' : ""}
        ${state.auto ? '<span class="tag bot">托管中</span>' : ""}
      </div>
      <div class="turn-banner${mine ? " mine" : ""}">${esc(state.message)}</div>
      <div class="table-scroll">
        <div class="opp-top">${seatCard(top)}</div>
        <div class="opp-row">
          <div class="opp-left">${seatCard(left)}</div>
          <div class="opp-right">${seatCard(right)}</div>
          <div class="center">${ghost}${last}</div>
        </div>
        <div class="log">${state.log.map((line) => `<div>${esc(line)}</div>`).join("")}</div>
      </div>
      <div class="my-area">
        <div class="who-line"><b>你 · ${esc(state.seats[me].nickname)}</b> ${state.seats[me].dealer ? '<span class="tag dealer">庄</span>' : ""} <span class="${scoreClass(state.seats[me].score)}">${formatScore(state.seats[me].score)}</span></div>
        <div class="melds">${meldsHTML(state.seats[me].melds)}</div>
        <div class="actions">${actions.join("")}</div>
        <div class="hand">${state.you.hand
          .map((tile) => {
            const cls = `${tile.id === selectedId ? "selected" : ""} ${tile.id === state.you.lastDrawnId ? "drawn" : ""}`;
            return tileHTML(tile, cls).replace("<span ", opt.discard ? '<span data-hand="1" ' : "<span ");
          })
          .join("")}</div>
      </div>
    </div>
    ${state.settlement ? settlementHTML(state.settlement) : ""}`;
}

function seatCard(seat) {
  if (!seat || seat.empty) return "";
  const active = state.turn === seat.seat ? " active" : "";
  return `<div class="seat${active}">
    <div class="who">
      <b>${esc(seat.wind)} ${esc(seat.nickname)}</b>
      ${seat.dealer ? '<span class="tag dealer">庄</span>' : ""}
      ${seat.isBot ? '<span class="tag bot">电脑</span>' : ""}
      ${seat.connected ? "" : '<span class="tag">断线</span>'}
      <span class="score ${scoreClass(seat.score)}">${formatScore(seat.score)}</span>
    </div>
    <div class="backs">${seat.handCount} 张</div>
    <div class="melds">${meldsHTML(seat.melds)}</div>
    <div class="discards">${seat.discards.slice(-8).map((tile) => tileHTML(tile, "small")).join("")}</div>
  </div>`;
}

function meldsHTML(melds) {
  const label = { peng: "碰", minggang: "明杠", angang: "暗杠", bugang: "补杠" };
  return (melds || [])
    .map((meld) => `<span class="meld"><i>${label[meld.type] || ""}</i>${meld.tiles.map((tile) => tileHTML(tile, "small")).join("")}</span>`)
    .join("");
}

function settlementHTML(result) {
  if (result.way === "draw") {
    return `<div class="settle"><div class="settle-card">
      <h2>流局</h2>
      <p>${esc(result.formula)}</p>
      <p>下局庄家：${esc(state.seats[result.nextDealer].nickname)}</p>
      ${scoreTable(result)}
      <button class="primary" data-act="next" type="button">下一局</button>
    </div></div>`;
  }
  const winner = state.seats[result.winner];
  const way = result.way === "zimo" ? "自摸" : result.way === "dianpao" ? "点炮" : "抢杠胡";
  const payer = result.payer === null ? "" : `由 ${esc(state.seats[result.payer].nickname)} 付`;
  const hand = result.hand
    .filter((tile) => tile.id !== result.winTile?.id)
    .map((tile) => tileHTML(tile))
    .join("");
  const win = result.winTile ? tileHTML(result.winTile, "win") : "";
  const horses = result.horses
    .map((horse) => `<div class="horse">${tileHTML(horse, horse.hit ? "hit" : "")}<em>${horse.hit ? "中" : "未中"}</em></div>`)
    .join("");
  return `<div class="settle"><div class="settle-card">
    <p class="eyebrow">${esc(way)} ${payer}</p>
    <h2>${esc(winner.nickname)} · ${esc(result.name)}</h2>
    <p class="formula">${esc(result.formula)}</p>
    ${result.kongDraw ? "<p>杠上开花。惠州这张倍率表没有单独加番，这里只标记。</p>" : ""}
    ${result.noGhost ? "<p>无鬼，胡牌分已经乘 2。</p>" : ""}
    <div class="melds">${meldsHTML(result.melds)}</div>
    <div class="win-hand">${hand}${win}</div>
    <h3>马牌 · 中 ${result.hits} 匹</h3>
    <div class="horse-row">${horses}</div>
    <p class="hint">输赢已含杠分：明杠 3，补杠每家 1，暗杠每家 2。杠分不跟马。</p>
    ${scoreTable(result)}
    <p>下局庄家：${esc(state.seats[result.nextDealer].nickname)}</p>
    <button class="primary" data-act="next" type="button">下一局</button>
  </div></div>`;
}

function scoreTable(result) {
  return result.deltas
    .map((delta, seat) => {
      const player = state.seats[seat];
      return `<div class="score-row"><span>${esc(player.wind)} ${esc(player.nickname)}</span><span class="${scoreClass(delta)}">${formatScore(delta)}</span><span>总分 ${formatScore(result.scores[seat])}</span></div>`;
    })
    .join("");
}

function formatScore(n) {
  if (n > 0) return `+${n}`;
  return String(n);
}
function scoreClass(n) {
  return n > 0 ? "up" : n < 0 ? "down" : "";
}

stage.addEventListener("click", (event) => {
  const act = event.target.closest("[data-act]");
  const handTile = event.target.closest("[data-hand]");
  if (handTile && state?.youOptions.discard) {
    const id = handTile.dataset.id;
    if (selectedId === id) send({ type: "discard", tileId: id });
    else {
      selectedId = id;
      render();
    }
    return;
  }
  if (!act) return;
  const action = act.dataset.act;
  if (action === "rules") $("rules").hidden = false;
  else if (action === "copy") copyLink();
  else if (action === "start") send({ type: "start" });
  else if (action === "next") send({ type: "next" });
  else if (action === "auto") send({ type: "auto", on: !state.auto });
  else if (action === "discard" && selectedId) send({ type: "discard", tileId: selectedId });
  else if (action === "hu" || action === "pass" || action === "peng" || action === "gang") send({ type: "act", action });
  else if (action === "angang" || action === "bugang") send({ type: "act", action, code: act.dataset.code });
});

async function copyLink() {
  const share = `${location.origin}/?room=${state.roomCode}`;
  try {
    await navigator.clipboard.writeText(share);
    toast("链接已复制");
  } catch {
    toast(`房间号 ${state.roomCode}`);
  }
}

document.addEventListener("click", (event) => {
  if (event.target.id === "open-rules") $("rules").hidden = false;
});

connect();
