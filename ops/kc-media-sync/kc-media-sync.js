#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * 两站资源自动核对补齐（KeyClaw 2026-12-18）。由 pm2 常驻，每隔 intervalMinutes 跑一轮：
 *
 * 1. 题面图片 / 上传文件（webroot 下 images、upload、staticdata 里的图片和 pdf）：
 *    - 把本机清单写到 webroot/kc-media-manifest.txt（nginx 只允许对端 IP 读）
 *    - 读对端清单，本机没有的文件从对端下载补上；只新增，不覆盖、不删除
 *    - 两边都有但大小不同的只记录，不处理
 * 2. 判题测试数据（只在配置了 dataSync 的一台跑，用已有的 kc_datasync 钥匙，对端 rrsync 限定在数据目录）：
 *    - rsync --ignore-existing 双向补齐缺的文件；内容不同的只记录
 *
 * 结果写 statusFile（JSON），日志写标准输出（pm2 日志）。不依赖飞书或任何外部服务。
 * 配置：同目录 kc-media-sync.json
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const { execFile } = require("child_process");

const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, "kc-media-sync.json"), "utf8"));
const MEDIA_DIRS = CFG.mediaDirs || ["images", "upload", "staticdata"];
const MEDIA_RE = /\.(?:jpe?g|png|gif|bmp|webp|svgz?|ico|pdf)$/i;
const MANIFEST = "kc-media-manifest.txt";
const MAX_FILE = 30 * 1024 * 1024;

function log(msg) { console.log(`${new Date().toISOString()} ${msg}`); }

function walk(root, rel, out) {
	let entries;
	try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch (e) { return; }
	for (const e of entries) {
		const r = rel ? `${rel}/${e.name}` : e.name;
		if (e.isDirectory()) walk(root, r, out);
		else if (e.isFile() && MEDIA_RE.test(e.name) && !/[\t\n\r]/.test(r)) {
			try { out.set(r, fs.statSync(path.join(root, r)).size); } catch (err) { /* 文件刚被删 */ }
		}
	}
}

function localManifest() {
	const m = new Map();
	for (const d of MEDIA_DIRS) walk(CFG.webroot, d, m);
	return m;
}

function writeManifest(m) {
	const tmp = path.join(CFG.webroot, `.${MANIFEST}.tmp`);
	fs.writeFileSync(tmp, [...m].map(([p, s]) => `${p}\t${s}`).join("\n") + "\n");
	fs.chmodSync(tmp, 0o644);
	fs.renameSync(tmp, path.join(CFG.webroot, MANIFEST));
}

function get(urlPath, timeoutMs) {
	return new Promise((resolve, reject) => {
		const req = http.request({
			host: CFG.peer.ip, port: 80, method: "GET",
			path: urlPath.split("/").map(encodeURIComponent).join("/"),
			headers: { Host: CFG.peer.host, "X-KC-Peer-Fetch": "1" }, timeout: timeoutMs
		}, res => {
			const chunks = []; let n = 0;
			res.on("data", c => { n += c.length; if (n > MAX_FILE) { req.destroy(new Error("too large")); } else chunks.push(c); });
			res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
			res.on("error", reject);
		});
		req.on("timeout", () => req.destroy(new Error("timeout")));
		req.on("error", reject);
		req.end();
	});
}

function chownLike(file) {
	try {
		const st = fs.statSync(path.join(CFG.webroot, "index.html"));
		fs.chownSync(file, st.uid, st.gid);
	} catch (e) { /* 非 root 跑时忽略 */ }
}

function mkdirsOwned(dir) {
	if (fs.existsSync(dir)) return;
	mkdirsOwned(path.dirname(dir));
	fs.mkdirSync(dir);
	chownLike(dir);
}

async function syncMedia(status) {
	const local = localManifest();
	writeManifest(local);
	const r = await get(`/${MANIFEST}`, 20000);
	if (r.status !== 200) throw new Error(`peer manifest HTTP ${r.status}`);
	const peer = new Map();
	for (const line of r.body.toString("utf8").split("\n")) {
		const [p, s] = line.split("\t");
		if (p && MEDIA_RE.test(p) && !p.split("/").includes("..") && MEDIA_DIRS.includes(p.split("/")[0])) peer.set(p, Number(s));
	}
	const missing = [...peer.keys()].filter(p => !local.has(p));
	const sizeDiff = [...peer.keys()].filter(p => local.has(p) && local.get(p) !== peer.get(p));
	let added = 0; const failed = [];
	for (const p of missing.slice(0, CFG.maxFilesPerRun || 2000)) {
		try {
			const f = await get(`/${p}`, 30000);
			if (f.status !== 200 || f.body.length !== peer.get(p)) throw new Error(`HTTP ${f.status} len ${f.body.length}`);
			const dst = path.join(CFG.webroot, p);
			if (fs.existsSync(dst)) continue;
			mkdirsOwned(path.dirname(dst));
			const tmp = `${dst}.kc-tmp-${process.pid}`;
			fs.writeFileSync(tmp, f.body, { flag: "wx", mode: 0o644 });
			chownLike(tmp);
			fs.linkSync(tmp, dst); // 目标已存在时失败，不会覆盖
			fs.unlinkSync(tmp);
			added++;
			log(`media added ${p}`);
		} catch (e) {
			failed.push(`${p}: ${e.message}`);
		}
	}
	status.media = {
		local: local.size, peer: peer.size, missingBefore: missing.length, added,
		failed: failed.slice(0, 50), failedCount: failed.length,
		sizeDiffer: sizeDiff.slice(0, 100), sizeDifferCount: sizeDiff.length
	};
	log(`media local=${local.size} peer=${peer.size} missing=${missing.length} added=${added} failed=${failed.length} sizeDiffer=${sizeDiff.length}`);
}

function run(cmd, args, timeoutMs) {
	return new Promise((resolve, reject) => {
		execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 << 20 }, (err, stdout, stderr) => {
			if (err) reject(new Error(`${cmd} ${err.message} ${String(stderr).slice(0, 500)}`));
			else resolve(String(stdout));
		});
	});
}

async function syncData(status) {
	const d = CFG.dataSync;
	const ssh = `ssh -i ${d.identity} -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10`;
	const local = d.localDir.replace(/\/+$/, "") + "/";
	const remote = `${d.user}@${d.host}:./`;
	// exclude：两站内容待人工定夺的题（如 1644 交互题），不自动补
	// 只自动补测试点文件（.in/.out）；判题器、交互器等其它文件不自动动
	const excl = ["--exclude=ac", ...(d.exclude || []).map(x => `--exclude=/${x}/`), "--include=*/", "--include=*.in", "--include=*.out", "--exclude=*"];
	const base = ["-r", "-t", "--omit-dir-times", "--ignore-existing", ...excl, "--itemize-changes", "-e", ssh];
	// 推到对端：对端是非 root 账号（rrsync 限定数据目录），不改属主
	const push = await run("rsync", [...base, local, remote], 2 * 3600 * 1000);
	// 从对端拉：本机以 root 跑，落地后改成数据目录原来的属主
	const pull = await run("rsync", [...base, `--chown=${d.localChown}`, remote, local], 2 * 3600 * 1000);
	const pushed = push.split("\n").filter(l => /^<f/.test(l)).map(l => l.slice(12));
	const pulled = pull.split("\n").filter(l => /^>f/.test(l)).map(l => l.slice(12));
	// 两边都有但内容不同（按大小+时间比较，只列出，不处理）
	const diff = await run("rsync", ["-r", "-n", "--existing", "--size-only", ...excl, "--itemize-changes", "-e", ssh, local, remote], 2 * 3600 * 1000);
	const onlyPeer = (d.exclude || []).length ? await run("rsync", ["-r", "-n", "--ignore-existing", "--exclude=ac", "--include=*/", "--include=*.in", "--include=*.out", "--exclude=*", "--itemize-changes", "-e", ssh, remote, local], 2 * 3600 * 1000) : "";
	status.dataExcludedPending = onlyPeer.split("\n").filter(l => /^>f/.test(l)).map(l => l.slice(12)).filter(f => (d.exclude || []).includes(f.split("/")[0]));
	const differ = diff.split("\n").filter(l => /^<f/.test(l)).map(l => l.slice(12));
	status.data = {
		pushed: pushed.slice(0, 100), pushedCount: pushed.length, pulled: pulled.slice(0, 100), pulledCount: pulled.length,
		differ: differ.slice(0, 100), differCount: differ.length
	};
	for (const f of pushed) log(`data pushed ${f}`);
	for (const f of pulled) log(`data pulled ${f}`);
	log(`data pushed=${pushed.length} pulled=${pulled.length} differ=${differ.length}`);
}

let running = false;
async function once() {
	if (running) return;
	running = true;
	const status = { startedAt: new Date().toISOString(), host: CFG.name };
	try {
		try { await syncMedia(status); } catch (e) { status.mediaError = e.message; log(`media error ${e.message}`); }
		const hour = new Date().getHours();
		const dataDue = CFG.dataSync && (!CFG.dataSync.hours || CFG.dataSync.hours.includes(hour)) && !once.dataDoneHour?.has?.(`${new Date().toDateString()}-${hour}`);
		if (dataDue) {
			once.dataDoneHour = once.dataDoneHour || new Set();
			once.dataDoneHour.add(`${new Date().toDateString()}-${hour}`);
			try { await syncData(status); } catch (e) { status.dataError = e.message; log(`data error ${e.message}`); }
		} else if (CFG.dataSync) {
			try { status.data = JSON.parse(fs.readFileSync(CFG.statusFile, "utf8")).data; } catch (e) { /* 首次 */ }
		}
	} finally {
		status.finishedAt = new Date().toISOString();
		const tmp = `${CFG.statusFile}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(status, null, 1));
		fs.renameSync(tmp, CFG.statusFile);
		running = false;
	}
}

once();
setInterval(once, (CFG.intervalMinutes || 10) * 60 * 1000);
