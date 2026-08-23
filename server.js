/* =========================================================
   贪吃蛇（网页版）联机服务器
   零依赖，纯 Node.js，Render 免费版直接跑
   功能：排行榜全服共享 / 交流群互通 / 私信真送达 / 改名同步
   ========================================================= */
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const INDEX = path.join(__dirname, "web_snake.html");
const DATA_FILE = path.join(__dirname, "data.json");

/* ---------- 数据（存在内存里，定期写到 data.json） ---------- */
let db = { players: {}, chat: [], pms: {} };
try {
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  if (raw) db = Object.assign(db, JSON.parse(raw));
} catch (e) { /* 第一次运行没有数据文件，正常 */ }

let dirty = false;
function markDirty() { dirty = true; }
function flush() {
  if (!dirty) return;
  dirty = false;
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(db)); } catch (e) {}
}
setInterval(flush, 5000);
process.on("SIGTERM", () => { flush(); process.exit(0); });

/* ---------- 工具 ---------- */
function readBody(req) {
  return new Promise((resolve) => {
    let buf = "";
    req.on("data", (c) => { buf += c; if (buf.length > 20000) req.destroy(); });
    req.on("end", () => {
      try { resolve(JSON.parse(buf || "{}")); } catch (e) { resolve({}); }
    });
  });
}
function json(res, code, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(s);
}
function clean(str, max) {
  if (typeof str !== "string") return "";
  return str.replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);
}
/* 名字被别人占了的话，自动加个后缀 */
function uniqueName(want, myId) {
  want = clean(want, 25) || "游客";
  if (!nameTaken(want, myId)) return want;
  for (let i = 2; i < 50; i++) {
    const cand = want + i;
    if (!nameTaken(cand, myId)) return cand;
  }
  return want + "-" + Math.floor(Math.random() * 9999);
}
function nameTaken(name, myId) {
  for (const id in db.players) {
    if (id !== myId && db.players[id].name === name) return true;
  }
  return false;
}
function findIdByName(name) {
  for (const id in db.players) {
    if (db.players[id].name === name) return id;
  }
  return null;
}
function topBoard(n) {
  return Object.values(db.players)
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((p) => ({ name: p.name, av: p.av, score: p.score }));
}
function touchPlayer(id, name, av) {
  if (!db.players[id]) db.players[id] = { id, name, av, score: 0, seen: 0 };
  const p = db.players[id];
  if (name) p.name = name;
  if (av) p.av = clean(av, 10) || "🐍";
  p.seen = Date.now();
  markDirty();
  return p;
}

/* ---------- API ---------- */
async function handleApi(req, res, url) {
  const send = (obj) => json(res, 200, obj);

  if (url.pathname === "/api/hello") return send({ ok: true, now: Date.now() });

  if (url.pathname === "/api/reg" && req.method === "POST") {
    const b = await readBody(req);
    const id = clean(b.id, 20);
    if (!id) return send({ ok: false });
    const want = clean(b.name, 25);
    const name = want ? uniqueName(want, id) : undefined;
    const p = touchPlayer(id, name || undefined, b.av);
    return send({ ok: true, name: p.name });
  }

  if (url.pathname === "/api/name" && req.method === "POST") {
    const b = await readBody(req);
    const id = clean(b.id, 20);
    if (!id || !db.players[id]) return send({ ok: false });
    const name = uniqueName(clean(b.name, 25), id);
    db.players[id].name = name;
    if (b.av) db.players[id].av = clean(b.av, 10) || "🐍";
    markDirty();
    return send({ ok: true, name });
  }

  if (url.pathname === "/api/score" && req.method === "POST") {
    const b = await readBody(req);
    const id = clean(b.id, 20);
    if (!id || !db.players[id]) return send({ ok: false });
    const sc = Math.max(0, Math.min(5000, Number(b.score) || 0));
    if (sc > db.players[id].score) db.players[id].score = sc;
    if (b.av) db.players[id].av = clean(b.av, 10) || "🐍";
    markDirty();
    return send({ ok: true, best: db.players[id].score });
  }

  if (url.pathname === "/api/chat" && req.method === "POST") {
    const b = await readBody(req);
    const id = clean(b.id, 20);
    if (!id || !db.players[id]) return send({ ok: false });
    const text = clean(b.text, 200);
    if (!text) return send({ ok: false });
    const p = touchPlayer(id, b.name, b.av);
    db.chat.push({ who: p.name, av: p.av, text, t: Date.now() });
    if (db.chat.length > 200) db.chat = db.chat.slice(-200);
    markDirty();
    return send({ ok: true });
  }

  if (url.pathname === "/api/pm" && req.method === "POST") {
    const b = await readBody(req);
    const id = clean(b.id, 20);
    if (!id || !db.players[id]) return send({ ok: false, reason: "notreg" });
    const text = clean(b.text, 300);
    if (!text) return send({ ok: false });
    const to = clean(b.to, 25);
    const targetId = findIdByName(to);
    if (!targetId) return send({ ok: false, reason: "notfound" });
    const p = touchPlayer(id, b.name, b.av);
    if (!db.pms[targetId]) db.pms[targetId] = [];
    db.pms[targetId].push({ from: p.name, fromAv: p.av, text, t: Date.now() });
    if (db.pms[targetId].length > 100) db.pms[targetId] = db.pms[targetId].slice(-100);
    markDirty();
    return send({ ok: true });
  }

  if (url.pathname === "/api/state" && req.method === "GET") {
    const id = clean(url.searchParams.get("id") || "", 20);
    const since = Number(url.searchParams.get("since")) || 0;
    const chat = db.chat.filter((m) => m.t > since).slice(-50);
    let pms = [];
    if (id && db.pms[id]) {
      pms = db.pms[id];
      db.pms[id] = [];
      markDirty();
    }
    if (id && db.players[id]) { db.players[id].seen = Date.now(); markDirty(); }
    return send({ ok: true, now: Date.now(), chat, pms, board: topBoard(20) });
  }

  return json(res, 404, { ok: false });
}

/* ---------- 静态页面 ---------- */
let pageCache = null;
function loadPage() {
  try {
    pageCache = fs.readFileSync(INDEX);
  } catch (e) {
    pageCache = Buffer.from("<h1>web_snake.html 不见了！把它和 server.js 放在同一个文件夹里</h1>");
  }
}
loadPage();
fs.watchFile(INDEX, { interval: 2000 }, () => loadPage());  /* 改了页面不用重启 */

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
  if (url.pathname === "/favicon.ico") { res.writeHead(204); return res.end(); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(pageCache);
});

server.listen(PORT, () => console.log("🐍 贪吃蛇服务器已启动，端口 " + PORT));
