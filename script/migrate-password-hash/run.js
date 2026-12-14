// 把 users 表里可逆加密（AES）的密码和安全问题答案，一次性转成单向哈希（scrypt，s1$ 格式）。
//
// 用法（在服务器上，新代码已部署后）：
//   node run.js <后台目录> --dry-run                  只统计，不写库
//   node run.js <后台目录> --apply --backup <目录>     先把要改的行备份到 <目录>/users-before.jsonl（600），再逐行改
//   node run.js <后台目录> --restore <备份文件>         按备份把这些行改回去（只改仍是本脚本写入值的行）
//
// 规则：
//   - newpassword 是 AES 且能用配置里的 salt 正确解开 → 换成 hashSecret(明文)，同时清空旧 SHA1 列 password
//     （旧 SHA1 可能是改密码之前的，留着会让旧密码继续能登录）
//   - confirmanswer 是 AES 且能解开 → 换成 hashSecret(明文)
//   - 解不开的不动，只计数；只有旧 SHA1（newpassword 为空）的用户不动，下次登录时自动升级
//   - 每行用 compare-and-set 更新（三列都和读出来时一样才改），避免和同时发生的登录/改密冲突
// 任何明文、密文、哈希都不打印。
"use strict";
const fs = require("fs");
const path = require("path");

const BE = process.argv[2];
const MODE = process.argv[3];
if (!BE || !["--dry-run", "--apply", "--restore"].includes(MODE)) {
	console.log("usage: node run.js <backend dir> --dry-run | --apply --backup <dir> | --restore <file>");
	process.exit(2);
}
const cfg = require(path.join(BE, "config.json"));
const CryptoJS = require(path.join(BE, "node_modules/crypto-js"));
const mysql = require(path.join(BE, "node_modules/mysql2/promise"));
const { hashSecret, isHashed, verifyHashed } = require(path.join(BE, "dist/application/auth/PasswordHash"));
const salt = cfg.salt || "thisissalt";
const reverse = (s) => String(s).split("").reverse().join("");

/** 解开旧格式 AES(明文+salt)；解不开或格式不对返回 null */
function legacyDecrypt(enc) {
	if (typeof enc !== "string" || enc === "" || isHashed(enc)) {
		return null;
	}
	let full;
	try {
		full = CryptoJS.AES.decrypt(enc, reverse(salt)).toString(CryptoJS.enc.Utf8);
	} catch (e) {
		return null;
	}
	if (!full || !full.endsWith(salt)) {
		return null;
	}
	return full.slice(0, full.length - salt.length);
}

async function connect() {
	const m = cfg.mysql;
	return mysql.createConnection({ host: m.host, port: m.port, user: m.user, password: m.password, database: m.database });
}

async function plan(db) {
	const [rows] = await db.query("select user_id, password, newpassword, confirmanswer from users");
	const stat = { total: rows.length, pw_hashed_already: 0, pw_aes_ok: 0, pw_aes_bad: 0, pw_legacy_only: 0, pw_none: 0,
		legacy_cleared: 0, ans_hashed_already: 0, ans_aes_ok: 0, ans_aes_bad: 0, ans_empty: 0, rows_to_change: 0 };
	const changes = [];
	for (const r of rows) {
		const next = { password: r.password, newpassword: r.newpassword, confirmanswer: r.confirmanswer };
		let changed = false;
		if (isHashed(r.newpassword)) {
			stat.pw_hashed_already++;
		} else if (r.newpassword) {
			const raw = legacyDecrypt(r.newpassword);
			if (raw === null) {
				stat.pw_aes_bad++;
			} else {
				next.newpassword = hashSecret(raw);
				if (!verifyHashed(next.newpassword, raw)) {
					throw new Error("self-check failed");
				}
				if (r.password) {
					stat.legacy_cleared++;
				}
				next.password = "";
				stat.pw_aes_ok++;
				changed = true;
			}
		} else if (r.password) {
			stat.pw_legacy_only++;
		} else {
			stat.pw_none++;
		}
		if (isHashed(r.confirmanswer)) {
			stat.ans_hashed_already++;
		} else if (r.confirmanswer) {
			const raw = legacyDecrypt(r.confirmanswer);
			if (raw === null) {
				stat.ans_aes_bad++;
			} else {
				next.confirmanswer = hashSecret(raw);
				stat.ans_aes_ok++;
				changed = true;
			}
		} else {
			stat.ans_empty++;
		}
		if (changed) {
			stat.rows_to_change++;
			changes.push({ before: r, after: next });
		}
	}
	return { stat, changes };
}

const CAS = "update users set password = ?, newpassword = ?, confirmanswer = ? " +
	"where user_id = ? and password <=> ? and newpassword <=> ? and confirmanswer <=> ?";

async function main() {
	const db = await connect();
	try {
		if (MODE === "--restore") {
			const file = process.argv[4];
			const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
			let restored = 0, skipped = 0;
			for (const line of lines) {
				const { before, after } = JSON.parse(line);
				const [res] = await db.query(CAS, [before.password, before.newpassword, before.confirmanswer,
					before.user_id, after.password, after.newpassword, after.confirmanswer]);
				if (res.affectedRows === 1) restored++; else skipped++;
			}
			console.log(JSON.stringify({ restored, skipped_changed_since: skipped }));
			return;
		}
		const t0 = Date.now();
		const { stat, changes } = await plan(db);
		stat.plan_seconds = Math.round((Date.now() - t0) / 1000);
		if (MODE === "--dry-run") {
			console.log(JSON.stringify(stat));
			return;
		}
		const dir = process.argv[5];
		if (process.argv[4] !== "--backup" || !dir) {
			throw new Error("--apply needs --backup <dir>");
		}
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		const file = path.join(dir, "users-before.jsonl");
		const fd = fs.openSync(file, "wx", 0o600);
		for (const c of changes) {
			fs.writeSync(fd, JSON.stringify({ before: c.before, after: { user_id: c.before.user_id, ...c.after } }) + "\n");
		}
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		let updated = 0, raced = 0;
		for (const c of changes) {
			const b = c.before, a = c.after;
			const [res] = await db.query(CAS, [a.password, a.newpassword, a.confirmanswer, b.user_id, b.password, b.newpassword, b.confirmanswer]);
			if (res.affectedRows === 1) updated++; else raced++;
		}
		const [[left]] = await db.query("select sum(newpassword <> '' and newpassword not like 's1$%') pw_not_hashed, " +
			"sum(confirmanswer <> '' and confirmanswer not like 's1$%') ans_not_hashed, sum(newpassword like 's1$%') pw_hashed from users");
		console.log(JSON.stringify({ ...stat, updated, raced_skipped: raced, backup: file, after: left }));
	} finally {
		await db.end();
	}
}

main().catch((e) => {
	console.log("ERR " + e.message);
	process.exit(1);
});
