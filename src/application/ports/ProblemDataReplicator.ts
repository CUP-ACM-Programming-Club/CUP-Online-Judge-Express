import { definePort } from "./registry";

/**
 * 把一道题的测试数据目录同步到另一台判题服务器（oj 与 acm 各有一份 /home/judge/data，
 * 各自的判题机只读本机那份；不同步的话，在一台后台上传的数据另一台判不到）。
 *
 * 调用方在写完数据后调用，不等待结果：同步失败只记录，不影响上传本身。
 * 实现：infrastructure/storage/RsyncProblemDataReplicator（未配置对端时什么也不做）。
 */
export interface ProblemDataReplicator {
	/** 整个题目目录（不含 ac/）推到对端；同一题短时间内多次调用会合并成一次 */
	replicate(problemId: string | number): void;
	/** 对端删除同名文件（本机已删除） */
	replicateRemoval(problemId: string | number, fileName: string): void;
}

export const problemDataReplicator = definePort<ProblemDataReplicator>("ProblemDataReplicator");
