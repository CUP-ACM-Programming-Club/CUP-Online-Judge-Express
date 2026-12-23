/**
 * 去掉样例后的得分：样例点不计分；每人每题取所有提交里最高的一次；旧提交没有每个测试点结果时近似。
 */
import { expect } from "chai";
import { bindTemporarily } from "../setup/rebind-port";
import { sampleFreeScoreSource, SampleFreeScoreSource, SampleFreeSubmission } from "../../application/ports/SampleFreeScoreSource";
import SampleFreeScoreUseCases, { computeSampleFreeScores, mergeSampleFreeScores, scoreSubmission, parseCases } from "../../application/contest/SampleFreeScoreUseCases";

const sub = (over: Partial<SampleFreeSubmission>): SampleFreeSubmission => ({
	solution_id: 1, user_id: "u1", num: 0, problem_id: 1000, result: 6, pass_point: 0, pass_rate: 0, cases: null, ...over
});
const cases = (...c: Array<[string, number]>) => JSON.stringify(c);

describe("去掉样例后的得分", function () {
	const samples = new Set(["sample", "0"]);

	it("样例点不计分：只过样例得 0，非样例过一半得 0.5", function () {
		expect(scoreSubmission(sub({ cases: cases(["sample", 4], ["0", 4], ["1", 6], ["2", 6]) }), samples))
			.to.deep.equal({ score: 0, basis: "exact" });
		expect(scoreSubmission(sub({ cases: cases(["sample", 6], ["1", 4], ["2", 6]) }), samples))
			.to.deep.equal({ score: 0.5, basis: "exact" });
	});

	it("格式错误等非 Accept 的测试点都不算通过", function () {
		expect(scoreSubmission(sub({ cases: cases(["1", 5], ["2", 4]) }), samples).score).to.equal(0.5);
	});

	it("编译错误为 0；测试点全是样例时按全部测试点算并标出来", function () {
		expect(scoreSubmission(sub({ result: 11 }), samples)).to.deep.equal({ score: 0, basis: "exact" });
		expect(scoreSubmission(sub({ result: 4, cases: cases(["sample", 4]) }), samples))
			.to.deep.equal({ score: 1, basis: "noNonSample" });
	});

	it("旧提交没有每个测试点结果：全对 1、一个没过 0，其余用原通过率近似", function () {
		expect(scoreSubmission(sub({ result: 4, pass_point: 3, pass_rate: 1 }), samples)).to.deep.equal({ score: 1, basis: "exact" });
		expect(scoreSubmission(sub({ result: 6, pass_point: 0, pass_rate: 0 }), samples)).to.deep.equal({ score: 0, basis: "exact" });
		expect(scoreSubmission(sub({ result: 6, pass_point: 1, pass_rate: "0.33" }), samples)).to.deep.equal({ score: 0.33, basis: "approx" });
	});

	it("旧提交全对、但这题测试点全是样例：标成 noNonSample，不当成真对", function () {
		expect(scoreSubmission(sub({ result: 4, pass_point: 1, pass_rate: 1 }), samples, true)).to.deep.equal({ score: 1, basis: "noNonSample" });
	});

	it("旧判题机没写通过率（pass_rate 为 0）但记了通过的测试点数：用测试点数近似，不当成 0 分", function () {
		expect(scoreSubmission(sub({ result: 6, pass_point: 2, pass_rate: 0 }), samples, false, 4)).to.deep.equal({ score: 0.5, basis: "approx" });
		expect(scoreSubmission(sub({ result: 6, pass_point: 9, pass_rate: null }), samples, false, 4).score).to.equal(1);
		expect(scoreSubmission(sub({ result: 6, pass_point: 2, pass_rate: 0 }), samples).score).to.equal(0);
	});

	it("坏的 cases 文本按旧提交处理", function () {
		expect(parseCases("not json")).to.equal(null);
		expect(parseCases("[]")).to.equal(null);
	});

	it("每人每题取最高的一次（不是最后一次），总分按题数折算成百分制并排名", function () {
		const problems = [
			{ num: 0, problem_id: 1000, title: "A", sample_input: "1" },
			{ num: 1, problem_id: 1001, title: "B", sample_input: "2" }
		];
		const subs = [
			sub({ solution_id: 1, user_id: "u1", num: 0, cases: cases(["1", 4], ["2", 4]) }),
			sub({ solution_id: 2, user_id: "u1", num: 0, cases: cases(["1", 4], ["2", 6]) }),
			sub({ solution_id: 3, user_id: "u1", num: 1, result: 4, problem_id: 1001, cases: cases(["sample", 4], ["5", 4]) }),
			sub({ solution_id: 4, user_id: "u2", num: 0, cases: cases(["sample", 4], ["1", 6], ["2", 6]) }),
			sub({ solution_id: 5, user_id: "u3", num: 0, result: 11 })
		];
		const sampleNames = new Map([[1000, new Set(["sample"])], [1001, new Set(["sample"])]]);
		const { problems: info, rows } = computeSampleFreeScores(problems, subs,
			[{ user_id: "u1", nick: "甲" }, { user_id: "u2", nick: "乙" }], ["u1", "u2", "u4"], sampleNames);
		const byId = Object.fromEntries(rows.map(r => [r.user_id, r]));
		expect(byId.u1.scores).to.deep.equal([1, 1]);
		expect(byId.u1.total).to.equal(100);
		expect(byId.u1.solved).to.equal(1);
		expect(byId.u1.attempts).to.deep.equal([2, 1]);
		expect(byId.u2.scores).to.deep.equal([0, 0]);
		expect(byId.u2.basis).to.deep.equal(["exact", "none"]);
		expect(byId.u3.scores).to.deep.equal([0, 0]);
		expect(byId.u4.attempts).to.deep.equal([0, 0]);
		expect(rows[0].user_id).to.equal("u1");
		expect(rows[0].rank).to.equal(1);
		expect(rows.slice(1).every(r => r.rank === 2)).to.equal(true);
		expect(info[0]).to.include({ num: 0, problem_id: 1000, nonSampleCases: 2 });
		expect(info[0].sampleCases).to.deep.equal(["sample"]);
	});

	it("多场合并：题目依次排开、同一账号合一行；没交过题的场次为 null，即使在名单里", function () {
		const info = (id: number) => ({ contest_id: id, title: `t${id}`, start_time: "a", end_time: "b" });
		const prob = (num: number, problem_id: number) => ({ num, problem_id, title: "x", sample_input: "" });
		const none = new Map<number, Set<string>>();
		const a = computeSampleFreeScores([prob(0, 1000), prob(1, 1001)], [
			sub({ user_id: "u1", num: 0, result: 4 }), sub({ user_id: "u1", num: 1, problem_id: 1001, cases: cases(["1", 4], ["2", 6]) })
		], [{ user_id: "u1", nick: "甲" }], ["u1", "u2"], none);
		const b = computeSampleFreeScores([prob(0, 1000)], [
			sub({ user_id: "U1", num: 0, result: 4 }), sub({ user_id: "u3", num: 0, result: 4 })
		], [], ["u1", "u3"], none);
		const m = mergeSampleFreeScores([
			{ contest: info(2001), ...a }, { contest: info(2002), ...b }
		]);
		expect(m.problems.map(p => [p.contest_id, p.num])).to.deep.equal([[2001, 0], [2001, 1], [2002, 0]]);
		const byId = Object.fromEntries(m.rows.map(r => [r.user_id, r]));
		expect(Object.keys(byId).sort()).to.deep.equal(["u1", "u2", "u3"]);
		expect(byId.u1.contestTotals).to.deep.equal([75, 100]);
		expect(byId.u1.attendedAverage).to.equal(87.5);
		expect(byId.u2.contestTotals).to.deep.equal([null, null]);
		expect(byId.u2.attendedAverage).to.equal(0);
		expect(byId.u3.contestTotals).to.deep.equal([null, 100]);
		expect(byId.u3.scores).to.deep.equal([0, 0, 1]);
		expect(byId.u3.attendedAverage).to.equal(100);
		expect(byId.u3.total).to.be.closeTo(100 / 3, 1e-9);
		expect(m.rows.map(r => r.rank)).to.deep.equal([1, 2, 3]);
	});

	describe("用例：权限与组装", function () {
		let restore: () => void;
		const fake: SampleFreeScoreSource = {
			findContest: async () => ({ contest_id: 1575, title: "期末", start_time: "2026-12-17 13:15:00", end_time: "2026-12-17 15:15:00", private: 1 }),
			findProblems: async () => [{ num: 0, problem_id: 6853, title: "乘积", sample_input: "1 2 3" }],
			findSubmissions: async () => [sub({ user_id: "2026C001", problem_id: 6853, cases: cases(["11", 4], ["12", 4], ["13", 6]) })],
			findParticipants: async () => ["2026C001", "2026C002"],
			findUsers: async () => [{ user_id: "2026C001", nick: "2025010590王雅宁" }],
			findSampleCaseNames: async () => new Set(["11"]),
			countTestCases: async () => 3
		};
		beforeEach(function () { restore = bindTemporarily(sampleFreeScoreSource, fake); });
		afterEach(function () { restore(); });

		it("普通学生没有权限", async function () {
			let err: any;
			try { await SampleFreeScoreUseCases.getContestScores({ session: { user_id: "2026C001" } }, 1575); } catch (e) { err = e; }
			expect(err && err.statusCode).to.equal(403);
		});

		it("管理员、比赛管理员、该比赛出题人可以拿到得分表", async function () {
			for (const session of [{ isadmin: true }, { contest_manager: true }, { contest_maker: { m1575: true } }]) {
				const r = await SampleFreeScoreUseCases.getContestScores({ session }, 1575);
				expect(r.status).to.equal("OK");
				const row = r.data.rows.find(x => x.user_id === "2026C001")!;
				expect(row.scores).to.deep.equal([0.5]);
				expect(row.nick).to.equal("2025010590王雅宁");
				expect(r.data.rows.map(x => x.user_id)).to.include("2026C002");
			}
		});

		it("多场：缺任意一场的权限就整体拒绝，都有才返回合并表", async function () {
			let err: any;
			const maker = (...ids: number[]) => ({ session: { contest_maker: Object.fromEntries(ids.map(i => [`m${i}`, true])) } });
			try { await SampleFreeScoreUseCases.getMergedScores(maker(1575), [1575, 1576]); } catch (e) { err = e; }
			expect(err && err.statusCode).to.equal(403);
			err = undefined;
			try { await SampleFreeScoreUseCases.getMergedScores(maker(1575), [1575, NaN]); } catch (e) { err = e; }
			expect(err && err.statusCode).to.equal(400);
			const r = await SampleFreeScoreUseCases.getMergedScores(maker(1575, 1576), [1575, 1576, 1576]);
			expect(r.data.contests).to.have.length(2);
			expect(r.data.rows.find(x => x.user_id === "2026C001")!.contestTotals).to.deep.equal([50, 50]);
		});

		it("比赛号不合法返回 400", async function () {
			let err: any;
			try { await SampleFreeScoreUseCases.getContestScores({ session: { isadmin: true } }, 12); } catch (e) { err = e; }
			expect(err && err.statusCode).to.equal(400);
		});
	});
});

describe("MySqlSampleFreeScoreSource：solution_case_result 表还没建时退回旧算法", function () {
	it("db 层 reject {error: ER_NO_SUCH_TABLE} 时改用不带每个测试点结果的查询", async function () {
		const Module = require("module");
		const previousLoad = Module._load;
		const sqls: string[] = [];
		Module._load = function (request: string, ...rest: any[]) {
			if (/infrastructure\/db$|\.\.\/\.\.\/db$/.test(request)) {
				return {
					query: async (sql: string) => {
						sqls.push(sql);
						if (/solution_case_result/.test(sql)) {
							throw { error: { code: "ER_NO_SUCH_TABLE", message: "Table 'jol.solution_case_result' doesn't exist" }, sql };
						}
						return [{ solution_id: 1, user_id: "u", num: 0, problem_id: 1000, result: 4, pass_point: 1, pass_rate: 1, cases: null }];
					}
				};
			}
			return previousLoad.apply(this, [request, ...rest]);
		};
		const modPath = require.resolve("../../infrastructure/persistence/contest/MySqlSampleFreeScoreSource");
		delete require.cache[modPath];
		try {
			const { MySqlSampleFreeScoreSource } = require(modPath);
			const src = new MySqlSampleFreeScoreSource(() => "/nonexistent");
			const rows = await src.findSubmissions(1575, "a", "b");
			expect(rows).to.have.length(1);
			expect(sqls).to.have.length(2);
			await src.findSubmissions(1575, "a", "b");
			expect(sqls).to.have.length(3);
			expect(sqls[2]).to.not.match(/solution_case_result/);
			expect((await src.findSampleCaseNames(1000, "1")).size).to.equal(0);
		} finally {
			Module._load = previousLoad;
			delete require.cache[modPath];
		}
	});
});
