/**
 * 题面译文：只展示已发布且原文没改过（哈希对得上）的译文；审核接口只给管理员 / 题目编辑。
 */
import { expect } from "chai";
import { bindTemporarily } from "../setup/rebind-port";
import {
	problemI18nRepository, ProblemI18nRepository, ProblemI18nReviewRow, ProblemI18nRow
} from "../../application/ports/ProblemI18nRepository";
import ProblemI18nUseCases, { buildI18n, sourceHash } from "../../application/problem/ProblemI18nUseCases";

const row = (over: Partial<ProblemI18nRow>): ProblemI18nRow => ({
	problem_id: 1000, lang: "en", field: "title", content: "A + B", source_hash: "", status: "published",
	model: "m", reviewer: null, ...over
});

describe("题面译文", function () {
	const problem = {
		problem_id: 1000,
		title: "加法",
		description: "<p>输入两个数，输出它们的和。</p>\r\n",
		input: "两个整数",
		output: "",
		hint: null
	};

	it("sha256 按原始字符串计算（不去掉 \\r、不 trim），null 当空串", function () {
		expect(sourceHash("abc")).to.equal("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
		expect(sourceHash("a\r\n")).to.not.equal(sourceHash("a\n"));
		expect(sourceHash(null)).to.equal(sourceHash(""));
	});

	it("只带哈希对得上的译文：原文改过的（哈希不符）自动隐藏", function () {
		const i18n = buildI18n(problem, [
			row({ field: "title", content: "Addition", source_hash: sourceHash("加法") }),
			row({ field: "description", content: "<p>Read two numbers.</p>", source_hash: sourceHash("<p>旧题面</p>") }),
			row({ field: "input", content: "Two integers", source_hash: sourceHash("两个整数").toUpperCase() })
		]);
		expect(i18n).to.deep.equal({ en: { title: "Addition", input: "Two integers" }, zh: {} });
	});

	it("没发布的、原文为空的、未知语言 / 字段的都不带", function () {
		const i18n = buildI18n(problem, [
			row({ field: "title", status: "pending", source_hash: sourceHash("加法") }),
			row({ field: "title", lang: "zh", status: "rejected", source_hash: sourceHash("加法") }),
			row({ field: "output", content: "x", source_hash: sourceHash("") }),
			row({ field: "hint", content: "x", source_hash: sourceHash("") }),
			row({ field: "sample_input" as any, content: "x", source_hash: sourceHash("") }),
			row({ lang: "fr" as any, source_hash: sourceHash("加法") })
		]);
		expect(i18n).to.deep.equal({ en: {}, zh: {} });
	});

	it("英文原题配中文译文放在 zh 下", function () {
		const en = { problem_id: 1, title: "The 3n + 1 problem" };
		expect(buildI18n(en, [row({ lang: "zh", content: "3n + 1 问题", source_hash: sourceHash("The 3n + 1 problem") })]))
			.to.deep.equal({ en: {}, zh: { title: "3n + 1 问题" } });
	});

	describe("挂到题面 / 题目列表", function () {
		let restore: () => void;
		let calls: Array<[number[], any]>;
		let failWith: any;
		const fake: ProblemI18nRepository = {
			findPublished: async (ids, fields) => {
				calls.push([ids, fields]);
				if (failWith) throw failWith;
				return [
					row({ problem_id: 1000, field: "title", content: "Addition", source_hash: sourceHash("加法") }),
					row({ problem_id: 1000, field: "input", content: "Two integers", source_hash: sourceHash("两个整数") }),
					row({ problem_id: 1001, field: "title", content: "Stale", source_hash: sourceHash("旧标题") })
				];
			},
			listByStatus: async () => ({ total: 0, rows: [] }),
			findOne: async () => null,
			setStatus: async () => true
		};
		beforeEach(function () { calls = []; failWith = undefined; restore = bindTemporarily(problemI18nRepository, fake); });
		afterEach(function () { restore(); });

		it("题面加 i18n 字段，原有字段不变", async function () {
			const p: any = { ...problem };
			await ProblemI18nUseCases.attachToProblem(p);
			expect(p.title).to.equal("加法");
			expect(p.i18n).to.deep.equal({ en: { title: "Addition", input: "Two integers" }, zh: {} });
			expect(calls[0][0]).to.deep.equal([1000]);
		});

		it("读译文出错（如表还没建）时题面照常返回，只是没有 i18n", async function () {
			failWith = new Error("boom");
			const p: any = { ...problem };
			await ProblemI18nUseCases.attachToProblem(p);
			expect(p).to.not.have.property("i18n");
			expect(p.title).to.equal("加法");
		});

		it("比赛题目列表：只查标题，过期的不带，vjudge 题不查", async function () {
			const list: any[] = [
				{ pid: 1000, title: "加法", oj_name: "LOCAL" },
				{ pid: 1001, title: "新标题" },
				{ pid: 1000, title: "POJ 题", oj_name: "POJ" }
			];
			await ProblemI18nUseCases.attachTitles(list, r => r.pid, r => !r.oj_name || r.oj_name === "LOCAL");
			expect(calls).to.deep.equal([[[1000, 1001], ["title"]]]);
			expect(list[0].i18n).to.deep.equal({ en: { title: "Addition" }, zh: {} });
			expect(list[1].i18n).to.deep.equal({ en: {}, zh: {} });
			expect(list[2]).to.not.have.property("i18n");
		});
	});

	describe("审核：权限、通过、驳回", function () {
		let restore: () => void;
		let updates: any[];
		const stored: Record<string, ProblemI18nReviewRow> = {};
		const fake: ProblemI18nRepository = {
			findPublished: async () => [],
			listByStatus: async (status, offset, limit) => ({
				total: 2,
				rows: [
					{ ...row({ status, field: "title", source_hash: sourceHash("加法") }), original: "加法", problem_title: "加法", offset, limit } as any,
					{ ...row({ status, field: "input", source_hash: sourceHash("旧输入") }), original: "两个整数", problem_title: "加法" }
				]
			}),
			findOne: async (pid, lang, field) => stored[`${pid}/${lang}/${field}`] || null,
			setStatus: async (pid, lang, field, status, reviewer) => { updates.push([pid, lang, field, status, reviewer]); return true; }
		};
		beforeEach(function () {
			updates = [];
			stored["1000/en/title"] = { ...row({ status: "pending", source_hash: sourceHash("加法") }), original: "加法", problem_title: "加法" };
			stored["1000/en/input"] = { ...row({ field: "input", status: "pending", source_hash: sourceHash("旧输入") }), original: "两个整数", problem_title: "加法" };
			restore = bindTemporarily(problemI18nRepository, fake);
		});
		afterEach(function () { restore(); });

		const students = [{ session: { user_id: "s1" } }, { session: { user_id: "c", contest_manager: true, source_browser: true } }, {}];

		it("普通学生 / 比赛管理员 / 未登录不能看审核列表，也不能审核", async function () {
			for (const req of students) {
				for (const call of [
					() => ProblemI18nUseCases.listForReview(req as any, {}),
					() => ProblemI18nUseCases.review(req as any, { problem_id: 1000, lang: "en", field: "title", action: "approve" })
				]) {
					let err: any;
					try { await call(); } catch (e) { err = e; }
					expect(err && err.statusCode).to.equal(403);
				}
			}
			expect(updates).to.deep.equal([]);
		});

		it("管理员 / 题目编辑能看待审列表（默认 pending，分页），过期的标出来", async function () {
			for (const session of [{ user_id: "a", isadmin: true }, { user_id: "e", editor: true }]) {
				const r = await ProblemI18nUseCases.listForReview({ session } as any, { page: "2", limit: "10" });
				expect(r.status).to.equal("OK");
				expect(r.data).to.include({ total: 2, page: 2, limit: 10 });
				expect(r.data.rows[0]).to.include({ status: "pending", original: "加法", stale: false, offset: 10, limit: 10 });
				expect(r.data.rows[1].stale).to.equal(true);
			}
			let err: any;
			try { await ProblemI18nUseCases.listForReview({ session: { isadmin: true } } as any, { status: "bogus" }); } catch (e) { err = e; }
			expect(err && err.statusCode).to.equal(400);
		});

		it("通过：状态改为 published，记下审核人", async function () {
			const r = await ProblemI18nUseCases.review({ session: { user_id: "e", editor: true } } as any,
				{ problem_id: "1000", lang: "en", field: "title", action: "approve" });
			expect(r.data.status).to.equal("published");
			expect(updates).to.deep.equal([[1000, "en", "title", "published", "e"]]);
		});

		it("驳回：状态改为 rejected；原文已改的译文也能驳回", async function () {
			await ProblemI18nUseCases.review({ session: { user_id: "a", isadmin: true } } as any,
				{ problem_id: 1000, lang: "en", field: "input", action: "reject" });
			expect(updates).to.deep.equal([[1000, "en", "input", "rejected", "a"]]);
		});

		it("原文已改的译文不能通过（409）；参数不对 400；没有这条 404", async function () {
			const admin = { session: { user_id: "a", isadmin: true } } as any;
			const cases: Array<[any, number]> = [
				[{ problem_id: 1000, lang: "en", field: "input", action: "approve" }, 409],
				[{ problem_id: 1000, lang: "fr", field: "title", action: "approve" }, 400],
				[{ problem_id: 1000, lang: "en", field: "source", action: "approve" }, 400],
				[{ problem_id: "x", lang: "en", field: "title", action: "approve" }, 400],
				[{ problem_id: 1000, lang: "en", field: "title", action: "publish" }, 400],
				[{ problem_id: 1000, lang: "zh", field: "title", action: "approve" }, 404]
			];
			for (const [body, code] of cases) {
				let err: any;
				try { await ProblemI18nUseCases.review(admin, body); } catch (e) { err = e; }
				expect(err && err.statusCode, JSON.stringify(body)).to.equal(code);
			}
			expect(updates).to.deep.equal([]);
		});
	});
});

describe("MySqlProblemI18nRepository：problem_i18n 表还没建时题面不带译文", function () {
	it("db 层 reject {error: ER_NO_SUCH_TABLE} 时返回空，10 分钟内不再查", async function () {
		const Module = require("module");
		const previousLoad = Module._load;
		const sqls: string[] = [];
		Module._load = function (request: string, ...rest: any[]) {
			if (/infrastructure\/db$|\.\.\/\.\.\/db$/.test(request)) {
				const fail = async (sql: string) => {
					sqls.push(sql);
					throw { error: { code: "ER_NO_SUCH_TABLE", message: "Table 'jol.problem_i18n' doesn't exist" }, sql };
				};
				return { query: fail, cachedQuery: fail, LEGACY_CACHE_TTL_MS: 2000 };
			}
			return previousLoad.apply(this, [request, ...rest]);
		};
		const modPath = require.resolve("../../infrastructure/persistence/problem/MySqlProblemI18nRepository");
		delete require.cache[modPath];
		try {
			const { MySqlProblemI18nRepository } = require(modPath);
			const repo = new MySqlProblemI18nRepository();
			expect(await repo.findPublished([1000], ["title"])).to.deep.equal([]);
			expect(sqls).to.have.length(1);
			expect(sqls[0]).to.match(/status = 'published'/);
			expect(await repo.findPublished([1000])).to.deep.equal([]);
			expect(sqls).to.have.length(1);
			expect(await new MySqlProblemI18nRepository().findPublished([])).to.deep.equal([]);
			expect(sqls).to.have.length(1);
		} finally {
			Module._load = previousLoad;
			delete require.cache[modPath];
		}
	});
});
