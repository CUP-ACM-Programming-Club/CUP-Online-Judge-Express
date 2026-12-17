import { definePort } from "./registry";

/**
 * 「去掉样例后的得分」所需的数据：比赛、题目、提交（含每个测试点结果）、参赛者，以及题目数据目录里哪些测试点是样例。
 * 实现：infrastructure/persistence/contest/MySqlSampleFreeScoreSource。
 */
export interface SampleFreeContest { contest_id: number; title: string; start_time: string; end_time: string; private: number }
export interface SampleFreeProblem { num: number; problem_id: number; title: string; sample_input: string | null }
export interface SampleFreeSubmission {
	solution_id: number; user_id: string; num: number; problem_id: number;
	result: number; pass_point: number | null; pass_rate: number | string | null;
	/** solution_case_result.cases 原文（JSON），旧提交没有 */
	cases: string | null;
}
export interface SampleFreeUser { user_id: string; nick: string }

export interface SampleFreeScoreSource {
	findContest(cid: number): Promise<SampleFreeContest | null>;
	findProblems(cid: number): Promise<SampleFreeProblem[]>;
	/** 比赛时间内的正式提交（结果 4..11，不含测试运行） */
	findSubmissions(cid: number, start: string, end: string): Promise<SampleFreeSubmission[]>;
	/** 有该比赛权限（privilege c<cid>）的账号 */
	findParticipants(cid: number): Promise<string[]>;
	findUsers(userIds: string[]): Promise<SampleFreeUser[]>;
	/** 题目数据目录里属于样例的测试点名（不含 .in）：文件名以 sample 开头，或输入与题面样例输入相同 */
	findSampleCaseNames(problemId: number, sampleInput: string | null): Promise<Set<string>>;
	/** 题目数据目录里的测试点个数（有 .in 和 .out 的） */
	countTestCases(problemId: number): Promise<number>;
}

export const sampleFreeScoreSource = definePort<SampleFreeScoreSource>("SampleFreeScoreSource");
