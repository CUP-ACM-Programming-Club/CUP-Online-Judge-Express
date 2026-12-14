const http = require("http"); const fs = require("fs"); const cluster = require("cluster");
const ver = fs.readFileSync(__dirname + "/version", "utf8").trim();
if (ver === "broken") { process.exit(1); }
const server = http.createServer((req, res) => {
  setTimeout(() => res.end(JSON.stringify({ver, pid: process.pid})), 300); // slow request: proves in-flight requests finish
}).listen(18766);
// like the real worker: DB / Redis / judger connections keep the event loop alive forever
if (process.env.KC_HOLD_LOOP !== "0") setInterval(() => {}, 1000);
// same hook as src/main/cluster/hot-reload.ts (worker side); KC_NO_DRAIN=1 reproduces the old behaviour
if (process.env.KC_NO_DRAIN !== "1") {
  cluster.worker.once("disconnect", () => {
    require(process.env.KC_BE + "/src/main/cluster/worker/drain-exit").drainAndExit(server);
  });
}
