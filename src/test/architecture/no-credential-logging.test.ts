import {expect} from "chai";
import fs from "fs";
import path from "path";

// Guards against reintroducing log lines that wrote plaintext passwords (profile update logged the
// current password; login logged the decoded request body {"user_id","password"}).
const SRC = path.join(__dirname, "..", "..");
const LOG_CALL = /(console\.(log|info|warn|error|debug)|\blog(ger)?\.(info|debug|warn|error|trace))\(([^)]*)\)/g;
const SENSITIVE = /\b(password|newpassword|repeatpassword|confirmanswer|passwd|receive|req\.body)\b/;

function walk(dir: string, out: string[] = []): string[] {
	for (const name of fs.readdirSync(dir)) {
		const p = path.join(dir, name);
		if (name === "test") continue;
		if (fs.statSync(p).isDirectory()) walk(p, out);
		else if (/\.(ts|js)$/.test(name)) out.push(p);
	}
	return out;
}

describe("no credentials in logs", () => {
	it("no log call passes a password, the raw request body or the decoded login payload", () => {
		const hits: string[] = [];
		for (const file of walk(SRC)) {
			const text = fs.readFileSync(file, "utf8");
			for (const m of text.matchAll(LOG_CALL)) {
				if (SENSITIVE.test(m[5])) hits.push(`${path.relative(SRC, file)}: ${m[0].slice(0, 80)}`);
			}
		}
		expect(hits).to.deep.equal([]);
	});
});
