import HttpError from "../../domain/errors/HttpError";
import { error } from "../../domain/constants/state";
import { canSeeContestSensitive } from "../../domain/policy/predicates";
import { Viewer } from "../../domain/policy/Viewer";
import {
	sampleFreeScoreSource, SampleFreeProblem, SampleFreeSubmission, SampleFreeUser
} from "../ports/SampleFreeScoreSource";

const ACCEPT = 4;
const COMPILE_ERROR = 11;

/**
 * 每份提交的得分来源：
 * - exact：有每个测试点的结果，按非样例测试点算；或编译错误（0）、全对（1）、一个点都没过（0）
 * - approx：旧提交没有每个测试点的结果，只能用网站原来的通过率（含样例）近似
 * - noNonSample：这道题的测试点全是样例，只能按全部测试点算
 */
export type ScoreBasis = "exact" | "approx" | "noNonSample";

export interface SubmissionScore { score: number; basis: ScoreBasis }

export function parseCases(raw: string | null): Array<[string, number]> | null {
	if (!raw) return null;
	try {
		const v = JSON.parse(raw);
		if (Array.isArray(v) && v.length > 0 && v.every(c => Array.isArray(c) && c.length >= 2)) {
			return v.map(c => [String(c[0]), Number(c[1])]);
		}
	} catch (e) { /* 坏数据按旧提交处理 */ }
	return null;
}

/** 一份提交去掉样例后的得分（0..1） */
export function scoreSubmission(s: SampleFreeSubmission, sampleNames: Set<string>, allCasesAreSamples = false): SubmissionScore {
	const result = Number(s.result);
	if (result === COMPILE_ERROR) {
		return { score: 0, basis: "exact" };
	}
	const cases = parseCases(s.cases);
	if (cases) {
		const nonSample = cases.filter(([name]) => !sampleNames.has(name));
		if (nonSample.length > 0) {
			return { score: nonSample.filter(([, v]) => v === ACCEPT).length / nonSample.length, basis: "exact" };
		}
		return { score: cases.filter(([, v]) => v === ACCEPT).length / cases.length, basis: "noNonSample" };
	}
	if (result === ACCEPT) {
		return { score: 1, basis: allCasesAreSamples ? "noNonSample" : "exact" };
	}
	if (!Number(s.pass_point)) {
		return { score: 0, basis: "exact" };
	}
	const rate = Number(s.pass_rate);
	return { score: isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0, basis: "approx" };
}

export interface SampleFreeRow {
	user_id: string;
	nick: string;
	/** 每题最高得分（0..1），按题号顺序 */
	scores: number[];
	/** 每题最高得分的来源 */
	basis: Array<ScoreBasis | "none">;
	/** 每题提交次数（不含测试运行） */
	attempts: number[];
	/** 10 题百分比之和 ÷ 题数 × 100 */
	total: number;
	/** 网站原口径：全部测试点通过的题数 */
	solved: number;
	rank: number;
}

export interface SampleFreeProblemInfo {
	num: number; problem_id: number; title: string;
	sampleCases: string[];
	/** 这道题有提交带了每个测试点结果时，非样例测试点个数；否则 null */
	nonSampleCases: number | null;
}

/** 纯计算：每人每题取所有提交里最高的一次（范老师 2026-12-17 定的口径） */
export function computeSampleFreeScores(problems: SampleFreeProblem[], submissions: SampleFreeSubmission[],
	users: SampleFreeUser[], participantIds: string[], sampleNames: Map<number, Set<string>>,
	caseCounts: Map<number, number> = new Map()) {
	const index = new Map<number, number>();
	problems.forEach((p, i) => index.set(Number(p.num), i));
	const n = problems.length;
	const ids = new Set<string>(participantIds);
	submissions.forEach(s => ids.add(s.user_id));
	const nick = new Map(users.map(u => [u.user_id, u.nick]));
	const rows = new Map<string, SampleFreeRow>();
	for (const id of ids) {
		rows.set(id, {
			user_id: id, nick: nick.get(id) || "", scores: new Array(n).fill(0), basis: new Array(n).fill("none"),
			attempts: new Array(n).fill(0), total: 0, solved: 0, rank: 0
		});
	}
	const solved = new Map<string, Set<number>>();
	const nonSampleCount = new Map<number, number>();
	for (const s of submissions) {
		const i = index.get(Number(s.num));
		if (i === undefined) continue;
		const row = rows.get(s.user_id)!;
		const names = sampleNames.get(Number(problems[i].problem_id)) || new Set<string>();
		const count = caseCounts.get(Number(problems[i].problem_id));
		const r = scoreSubmission(s, names, count !== undefined && count > 0 && names.size >= count);
		row.attempts[i]++;
		if (row.basis[i] === "none" || r.score > row.scores[i] || (r.score === row.scores[i] && r.basis === "exact")) {
			row.scores[i] = r.score;
			row.basis[i] = r.basis;
		}
		if (Number(s.result) === ACCEPT) {
			if (!solved.has(s.user_id)) solved.set(s.user_id, new Set());
			solved.get(s.user_id)!.add(i);
		}
		const cases = parseCases(s.cases);
		if (cases && !nonSampleCount.has(i)) {
			nonSampleCount.set(i, cases.filter(([name]) => !names.has(name)).length);
		}
	}
	const list = [...rows.values()];
	for (const row of list) {
		row.total = n ? row.scores.reduce((a, b) => a + b, 0) / n * 100 : 0;
		row.solved = solved.get(row.user_id)?.size || 0;
	}
	list.sort((a, b) => b.total - a.total || b.solved - a.solved || a.user_id.localeCompare(b.user_id));
	let prev: number | null = null;
	list.forEach((row, k) => {
		const key = Math.round(row.total * 1e6);
		if (key !== prev) {
			row.rank = k + 1;
			prev = key;
		} else {
			row.rank = list[k - 1].rank;
		}
	});
	const problemInfo: SampleFreeProblemInfo[] = problems.map((p, i) => ({
		num: Number(p.num), problem_id: Number(p.problem_id), title: p.title,
		sampleCases: [...(sampleNames.get(Number(p.problem_id)) || [])].sort(),
		nonSampleCases: nonSampleCount.has(i) ? nonSampleCount.get(i)!
			: caseCounts.has(Number(p.problem_id)) ? Math.max(0, caseCounts.get(Number(p.problem_id))! - (sampleNames.get(Number(p.problem_id))?.size || 0)) : null
	}));
	return { problems: problemInfo, rows: list };
}

class SampleFreeScoreUseCases {
	/** 比赛的「去掉样例后的得分」：只给管理员、比赛管理员和该比赛出题人 */
	async getContestScores(req: Viewer, cid: number) {
		if (isNaN(cid) || cid < 1000) {
			throw new HttpError("Invalid Contest ID", 400, error.invalidParams);
		}
		if (!canSeeContestSensitive(req, cid)) {
			throw new HttpError("No privilege", 403, error.noprivilege);
		}
		const contest = await sampleFreeScoreSource.findContest(cid);
		if (!contest) {
			throw new HttpError("Contest not found", 404, error.invalidParams);
		}
		const [problems, submissions, participants] = await Promise.all([
			sampleFreeScoreSource.findProblems(cid),
			sampleFreeScoreSource.findSubmissions(cid, contest.start_time, contest.end_time),
			sampleFreeScoreSource.findParticipants(cid)
		]);
		const ids = new Set<string>(participants);
		submissions.forEach(s => ids.add(s.user_id));
		const users = await sampleFreeScoreSource.findUsers([...ids]);
		const sampleNames = new Map<number, Set<string>>();
		const caseCounts = new Map<number, number>();
		await Promise.all(problems.map(async p => {
			sampleNames.set(Number(p.problem_id), await sampleFreeScoreSource.findSampleCaseNames(Number(p.problem_id), p.sample_input));
			caseCounts.set(Number(p.problem_id), await sampleFreeScoreSource.countTestCases(Number(p.problem_id)));
		}));
		const { problems: problemInfo, rows } = computeSampleFreeScores(problems, submissions, users, participants, sampleNames, caseCounts);
		return {
			status: "OK",
			data: {
				contest: { contest_id: contest.contest_id, title: contest.title, start_time: contest.start_time, end_time: contest.end_time },
				problems: problemInfo,
				rows
			}
		};
	}
}

export default new SampleFreeScoreUseCases();
