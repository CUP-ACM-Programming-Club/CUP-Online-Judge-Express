const http = require("http"); const fs = require("fs");
const ver = fs.readFileSync(__dirname + "/version", "utf8").trim();
if (ver === "broken") { process.exit(1); }
http.createServer((req, res) => {
  setTimeout(() => res.end(JSON.stringify({ver, pid: process.pid})), 300); // slow request: proves in-flight requests finish
}).listen(18766);
