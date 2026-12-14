// 演练：本地临时 MySQL + 合成数据（不碰真实数据）跑 run.js 的 --dry-run / --apply / --restore，逐行核对结果。
// 用法：node rehearse.js <假后台目录>   （目录里要有 config.json(mysql/salt)、node_modules、dist 指向新构建）
"use strict";
const path = require("path");
const { execFileSync } = require("child_process");
const fs = require("fs");
const BE = process.argv[2];
const cfg = require(path.join(BE, "config.json"));
const CryptoJS = require(path.join(BE, "node_modules/crypto-js"));
const mysql = require(path.join(BE, "node_modules/mysql2/promise"));
const crypto = require("crypto");
const { hashSecret, verifyHashed, isHashed } = require(path.join(BE, "dist/application/auth/PasswordHash"));
const reverse = (s) => String(s).split("").reverse().join("");
const aes = (raw, salt) => CryptoJS.AES.encrypt(raw + salt, reverse(salt)).toString();
const sha1 = (pw) => { const s = "abcd"; return Buffer.concat([crypto.createHash("sha1").update(crypto.createHash("md5").update(pw).digest("hex") + s).digest(), Buffer.from(s)]).toString("base64"); };
const run = (...a) => execFileSync("node", [path.join(__dirname, "run.js"), BE, ...a], { encoding: "utf8" }).trim().split("\n").pop();
const checksum = async (db) => (await db.query("select md5(group_concat(concat_ws('|',user_id,password,newpassword,confirmanswer) order by user_id)) h from users"))[0][0].h;

(async () => {
	const m = cfg.mysql;
	const root = await mysql.createConnection({ host: m.host, port: m.port, user: m.user, password: m.password, multipleStatements: true });
	await root.query("drop database if exists " + m.database + "; create database " + m.database + "; use " + m.database + ";" +
		"create table users (user_id varchar(48) primary key, password varchar(32), newpassword varchar(128), confirmanswer varchar(100), nick varchar(100))");
	await root.query("set session group_concat_max_len = 100000000");
	const kinds = ["aes", "aes+legacy", "legacy", "hashed", "badaes", "empty", "aes-noanswer", "unicode"];
	const expect = {};
	const rows = [];
	for (let i = 0; i < Number(process.env.KC_N || 1200); i++) {
		const kind = kinds[i % kinds.length];
		const id = "u" + i;
		const pw = kind === "unicode" ? "密码🔑 " + i : "pw" + i + "!@#";
		const ans = "answer " + i;
		let password = "", newpassword = "", confirmanswer = aes(ans, cfg.salt);
		if (kind === "aes" || kind === "unicode") newpassword = aes(pw, cfg.salt);
		if (kind === "aes+legacy") { newpassword = aes(pw, cfg.salt); password = sha1("old" + pw); }
		if (kind === "legacy") { password = sha1(pw); }
		if (kind === "hashed") { newpassword = hashSecret(pw); confirmanswer = hashSecret(ans); }
		if (kind === "badaes") { newpassword = aes(pw, "othersalt"); confirmanswer = aes(ans, "othersalt"); }
		if (kind === "empty") { confirmanswer = ""; }
		if (kind === "aes-noanswer") { newpassword = aes(pw, cfg.salt); confirmanswer = null; }
		rows.push([id, password, newpassword, confirmanswer, "n"]);
		expect[id] = { kind, pw, ans, password, newpassword, confirmanswer };
	}
	await root.query("insert into users values ?", [rows]);
	const before = await checksum(root);

	const dry = JSON.parse(run("--dry-run"));
	if (await checksum(root) !== before) throw new Error("dry-run changed data");
	const bdir = fs.mkdtempSync("/tmp/kc-ph-bak-");
	const t0 = Date.now();
	const applied = JSON.parse(run("--apply", "--backup", bdir + "/b"));
	const applyMs = Date.now() - t0;
	const mode = (fs.statSync(applied.backup).mode & 0o777).toString(8);

	const [after] = await root.query("select * from users");
	const bad = [];
	for (const r of after) {
		const e = expect[r.user_id];
		const migratedPw = ["aes", "aes+legacy", "aes-noanswer", "unicode"].includes(e.kind);
		if (migratedPw) {
			if (!isHashed(r.newpassword) || !verifyHashed(r.newpassword, e.pw) || r.password !== "") bad.push([r.user_id, "pw"]);
		} else if (e.kind === "hashed") {
			if (r.newpassword !== e.newpassword) bad.push([r.user_id, "hashed pw changed"]);
		} else if (r.newpassword !== e.newpassword || r.password !== e.password) bad.push([r.user_id, "pw should be untouched"]);
		const migratedAns = !["hashed", "badaes", "empty", "aes-noanswer"].includes(e.kind);
		if (migratedAns) {
			if (!isHashed(r.confirmanswer) || !verifyHashed(r.confirmanswer, e.ans)) bad.push([r.user_id, "ans"]);
		} else if (r.confirmanswer !== e.confirmanswer) bad.push([r.user_id, "ans should be untouched"]);
		for (const v of [r.newpassword, r.confirmanswer]) if (v && (v.includes(e.pw) || v.includes(e.ans))) bad.push([r.user_id, "plaintext leaked"]);
	}
	const again = JSON.parse(run("--dry-run"));
	const restored = JSON.parse(run("--restore", applied.backup));
	const back = await checksum(root);
	console.log(JSON.stringify({
		dry, applied: { ...applied, backup: undefined }, applyMs, backupMode: mode, rowMismatches: bad.length, sample: bad.slice(0, 5),
		secondDryRunRowsToChange: again.rows_to_change, restored, restoredIdentical: back === before
	}, null, 1));
	await root.query("drop database " + m.database);
	await root.end();
	fs.rmSync(bdir, { recursive: true, force: true });
	process.exit(bad.length === 0 && back === before && again.rows_to_change === 0 && mode === "600" ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
