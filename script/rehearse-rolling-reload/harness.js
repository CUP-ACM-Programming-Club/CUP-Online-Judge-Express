// 演练：4 个 worker、16 路并发持续请求下做滚动重启（正常版本 / 起不来的坏版本 / worker 崩溃自动补位）。
// 用法：node script/rehearse-rolling-reload/harness.js "$(pwd)"  期望：reload-good、reload-broken 阶段 0 失败
const cluster = require("cluster"); const http = require("http"); const fs = require("fs");
const BE = process.argv[2]; process.env.KC_BE = BE;
require(BE + "/node_modules/ts-node").register({ transpileOnly: true, project: BE + "/tsconfig.json" });
cluster.setupPrimary({ exec: __dirname + "/worker.js" });
global.workers = []; global.restart = true;
const hr = require(BE + "/src/main/cluster/hot-reload");
hr.configure({ statusFile: __dirname + "/status.json", drainTimeoutMs: 10000 });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const agent = new http.Agent({ keepAlive: false, maxSockets: 16 });
let ok = 0, fail = 0; let phase = "warm"; const failBy = {}; const vers = {}; let stop = false;
function hit() { return new Promise(res => {
  const r = http.get({ host: "127.0.0.1", port: 18766, agent }, s => { let b=""; s.on("data", d => b += d); s.on("end", () => { try { const j = JSON.parse(b); vers[j.ver] = (vers[j.ver]||0)+1; ok++; } catch { fail++; } res(); }); });
  r.on("error", e => { fail++; failBy[phase] = (failBy[phase]||0)+1; res(); }); }); }
async function load() { while (!stop) await hit(); }
(async () => {
  fs.writeFileSync(__dirname + "/version", "v1");
  for (let i = 0; i < 4; i++) hr.forkManaged(i);
  await sleep(1500);
  const loaders = Array.from({ length: 16 }, load);
  await sleep(1500);
  const pidsBefore = global.workers.map(w => w.process.pid);
  // 1) good new version
  fs.writeFileSync(__dirname + "/version", "v2");
  phase = "reload-good"; const t1 = Date.now(); const r1 = await hr.restart(); const goodMs = Date.now() - t1; phase = "after-good";
  await sleep(1500);
  const pidsAfter = global.workers.map(w => w.process.pid);
  // 2) broken new version: must stop and keep serving
  fs.writeFileSync(__dirname + "/version", "broken");
  phase = "reload-broken"; const r2 = await hr.restart(); phase = "after-broken";
  await sleep(1500);
  // 3) a worker crash is still auto-respawned after reloads
  fs.writeFileSync(__dirname + "/version", "v3");
  phase = "crash"; global.workers[0].process.kill("SIGKILL");
  await sleep(2500);
  stop = true; await Promise.all(loaders);
  console.log(JSON.stringify({ goodReloadMs: goodMs, r1: { ok: r1.ok, replaced: r1.replaced, total: r1.total }, r2: { ok: r2.ok, replaced: r2.replaced, error: r2.error },
    allReplaced: pidsBefore.every(p => !pidsAfter.includes(p)), workersAlive: global.workers.filter(w => !w.isDead()).length,
    requestsOk: ok, requestsFailed: fail, failBy, versions: vers, statusFile: JSON.parse(fs.readFileSync(__dirname + "/status.json")).ok }));
  global.restart = false; global.workers.forEach(w => w.kill()); setTimeout(() => process.exit(0), 500);
})();
