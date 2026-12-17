import {getUserIdBySolutionId} from "../user/user";
import Maintainer from "./recorder/Maintainer";
import ScoreboardInvalidator from "./recorder/ScoreboardInvalidator";
import isNumber from "../../shared/isNumber";
import { judgeResultRepository } from "../ports/JudgeResultRepository";

type RawNumber = string | number;


interface RuntimeInfoPayload {
	runtime_info: string | null | undefined,
	solution_id: number | string
}

interface TestRunInfoPayload {
	test_run_result: string | null | undefined,
	solution_id: number | string
}


interface CompileInfoPayload {
	compile_info: string | null | undefined,
	solution_id: number | string
}


interface SubmissionPayload extends RuntimeInfoPayload, TestRunInfoPayload, CompileInfoPayload {
	user_id: string,
	problem_id: number | string,
	time: RawNumber,
	memory: RawNumber,
	result: RawNumber,
	pass_point: RawNumber,
	state: RawNumber,
	pass_rate: RawNumber | null,
	judger: string,
	sim: RawNumber | null | undefined,
	sim_s_id: RawNumber | null | undefined,
	/** 判题机 v2：每个测试点的结果 [测试点名, 判题结果] */
	case_results?: Array<[string, number]> | null
}


async function checkValidSim(simId: any, simSourceId: any) {
	const source = await getUserIdBySolutionId(simSourceId);
	const current = await getUserIdBySolutionId(simId);
	return source !== current;
}

async function isAdministrator(solutionId: string | number) {
	const userId = await getUserIdBySolutionId(solutionId);
	const response = await judgeResultRepository.findAdministratorPrivilege(userId);
	return !!(response && response.length && response.length > 0);

}

async function baseSubmissionStore(payload: SubmissionPayload) {
	payload.result = payload.state;
	let {time, memory, result, pass_point, pass_rate, judger, solution_id, sim, sim_s_id} = payload;
	await judgeResultRepository.updateSolutionResult(time, memory, result, pass_point, pass_rate === null ? 0 : pass_rate, judger, solution_id);
	await storeCaseResults(payload);
	if (isNumber(sim) && parseInt(<string>sim) > 0 && await checkValidSim(solution_id, sim_s_id) && !(await isAdministrator(solution_id))) {
		await judgeResultRepository.upsertSim(solution_id, sim_s_id, sim);
	}
}

/** 每个测试点的结果只用于「去掉样例后的得分」，写失败（例如表还没建）不影响判题结果回写 */
async function storeCaseResults(payload: SubmissionPayload) {
	const cases = payload.case_results;
	if (!Array.isArray(cases) || cases.length === 0 || Number(payload.state) === 13) {
		return;
	}
	try {
		await judgeResultRepository.upsertCaseResults(payload.solution_id, JSON.stringify(cases));
	} catch (e: any) {
		console.warn(`store case results failed for ${payload.solution_id}: ${e && e.message}`);
	}
}

async function compileErrorStore(payload: CompileInfoPayload) {
	const {compile_info, solution_id} = payload;
	await judgeResultRepository.deleteCompileInfo(solution_id);
	await judgeResultRepository.insertCompileInfo(solution_id, compile_info);
}


async function storeToRuntimeError(solution_id: any, info: any) {
	await judgeResultRepository.deleteRuntimeInfo(solution_id);
	await judgeResultRepository.insertRuntimeInfo(solution_id, info);
}

export async function runtimeErrorStore(payload: RuntimeInfoPayload) {
	const {runtime_info, solution_id} = payload;
	await storeToRuntimeError(solution_id, runtime_info);
}

export async function testRunStore(payload: TestRunInfoPayload) {
	const {test_run_result, solution_id} = payload;
	await storeToRuntimeError(solution_id, test_run_result);
}

export async function storeNormalSubmission(payload: SubmissionPayload) {
	await baseSubmissionStore(payload);
	const runtime_info = payload.runtime_info;
	const solution_id = payload.solution_id;
	await runtimeErrorStore({runtime_info, solution_id});
}

export async function storeCompileErrorSubmission(payload: SubmissionPayload) {
	await baseSubmissionStore(payload);
	const compile_info = payload.compile_info;
	const solution_id  = payload.solution_id;
	await compileErrorStore({compile_info, solution_id});
}

export async function storeRuntimeErrorSubmission(payload: SubmissionPayload) {
	await baseSubmissionStore(payload);
	await runtimeErrorStore(payload);
}

export async function storeTestRunSubmission(payload: SubmissionPayload) {
	await baseSubmissionStore(payload);
	await testRunStore(payload);
}

export async function storeSubmission(payload: SubmissionPayload) {
	console.log("storeSubmission: ", payload);
	if (payload.state === 11) {
		await storeCompileErrorSubmission(payload);
	} else if (payload.state === 10) {
		await storeRuntimeErrorSubmission(payload);
	} else if (payload.state === 13) {
		await storeTestRunSubmission(payload);
	} else {
		await storeNormalSubmission(payload);
	}
	// 判题结果已落库：异步清除所属比赛的榜单缓存（不 await，失败只记日志）
	ScoreboardInvalidator.invalidateBySolution(payload.solution_id);
	if (payload.state >= 4) {
		await Maintainer.maintainUserInfo(payload.user_id);
		await Maintainer.maintainProblem((await judgeResultRepository.getSolutionInfo(<number>payload.solution_id))!.problem_id);
	}
	if (payload.runtime_info) {
		delete payload.runtime_info;
	}
	// 每个测试点的结果只落库，不推给网页
	delete payload.case_results;
}
