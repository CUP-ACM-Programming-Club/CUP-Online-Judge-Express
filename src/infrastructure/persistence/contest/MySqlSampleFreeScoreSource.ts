import fs from "fs";
import path from "path";
import {
	SampleFreeContest, SampleFreeProblem, SampleFreeScoreSource, SampleFreeSubmission, SampleFreeUser
} from "../../../application/ports/SampleFreeScoreSource";
import { query } from "../../db";

const SAMPLE_FILE_MAX = 1 << 20;

function normalize(text: string): string {
	return text.replace(/\r/g, "").split("\n").map(l => l.replace(/\s+$/, "")).join("\n").trim();
}

/** 「去掉样例后的得分」的数据来源：MySQL + 本机题目数据目录（<oj_home>/data/<题号>） */
export class MySqlSampleFreeScoreSource implements SampleFreeScoreSource {
	/** 发现 solution_case_result 表不存在的时间；10 分钟后再试（表建好后不用重启） */
	private caseTableMissingAt = 0;

	constructor(private readonly dataRoot: () => string) {}

	async findContest(cid: number): Promise<SampleFreeContest | null> {
		const rows: any[] = await query("select contest_id, title, date_format(start_time, '%Y-%m-%d %H:%i:%s') start_time, " +
			"date_format(end_time, '%Y-%m-%d %H:%i:%s') end_time, private from contest where contest_id = ?", [cid]);
		return rows && rows.length ? rows[0] : null;
	}

	findProblems(cid: number): Promise<SampleFreeProblem[]> {
		return query("select cp.num, cp.problem_id, p.title, p.sample_input from contest_problem cp " +
			"join problem p on p.problem_id = cp.problem_id where cp.contest_id = ? order by cp.num", [cid]);
	}

	async findSubmissions(cid: number, start: string, end: string): Promise<SampleFreeSubmission[]> {
		const where = "s.contest_id = ? and s.in_date between ? and ? and s.result between 4 and 11";
		if (Date.now() - this.caseTableMissingAt > 10 * 60 * 1000) {
			try {
				return await query("select s.solution_id, s.user_id, s.num, s.problem_id, s.result, s.pass_point, s.pass_rate, c.cases " +
					`from solution s left join solution_case_result c on c.solution_id = s.solution_id where ${where}`, [cid, start, end]);
			} catch (e: any) {
				// db 层 reject 的是 {error, sql, args}，真正的 mysql 错误在 e.error 里
				const err = e && e.error ? e.error : e;
				if (!/doesn't exist|ER_NO_SUCH_TABLE/i.test(`${err && err.code} ${err && err.message}`)) throw e;
				this.caseTableMissingAt = Date.now();
				console.warn("solution_case_result 表不存在，去样例得分按旧提交近似计算（见 sql/2026-12-17-solution_case_result.sql）");
			}
		}
		return query("select s.solution_id, s.user_id, s.num, s.problem_id, s.result, s.pass_point, s.pass_rate, null cases " +
			`from solution s where ${where}`, [cid, start, end]);
	}

	async findParticipants(cid: number): Promise<string[]> {
		const rows: any[] = await query("select user_id from privilege where rightstr = ?", [`c${cid}`]);
		return (rows || []).map(r => r.user_id);
	}

	async findUsers(userIds: string[]): Promise<SampleFreeUser[]> {
		if (!userIds.length) return [];
		return query("select user_id, nick from users where user_id in (?)", [userIds]);
	}

	async countTestCases(problemId: number): Promise<number> {
		const dir = path.join(this.dataRoot(), String(Math.abs(problemId)));
		try {
			const files = new Set(await fs.promises.readdir(dir));
			return [...files].filter(f => f.endsWith(".in") && f.length > 3 && files.has(f.slice(0, -3) + ".out")).length;
		} catch (e) {
			return 0;
		}
	}

	async findSampleCaseNames(problemId: number, sampleInput: string | null): Promise<Set<string>> {
		const dir = path.join(this.dataRoot(), String(Math.abs(problemId)));
		const names = new Set<string>();
		let files: string[] = [];
		try {
			files = await fs.promises.readdir(dir);
		} catch (e) {
			return names;
		}
		const sample = normalize(sampleInput || "");
		for (const f of files) {
			if (!f.endsWith(".in") || f.length <= 3) continue;
			const stem = f.slice(0, -3);
			if (/^sample/i.test(stem)) {
				names.add(stem);
				continue;
			}
			if (!sample) continue;
			try {
				const st = await fs.promises.stat(path.join(dir, f));
				if (st.size > SAMPLE_FILE_MAX) continue;
				if (normalize(await fs.promises.readFile(path.join(dir, f), "utf8")) === sample) names.add(stem);
			} catch (e) { /* 读不到就当不是样例 */ }
		}
		return names;
	}
}

export default new MySqlSampleFreeScoreSource(() => path.join((global as any).config.judger.oj_home, "data"));
