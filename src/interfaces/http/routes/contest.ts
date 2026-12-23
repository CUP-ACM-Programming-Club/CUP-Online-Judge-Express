/* eslint-disable no-console */
import AutoRouterUse from "../AutoRouterUse";
const router = AutoRouterUse.resolveDirRouter(__dirname, "./contest");
import auth from "../middleware/auth";
import ContestService from "../../../application/services/ContestService";
import HttpError from "../../../domain/errors/HttpError";
import SampleFreeScoreUseCases from "../../../application/contest/SampleFreeScoreUseCases";

router.get("/general/:cid", async (req: any, res: any) => {
	let cid = req.params.cid === undefined || isNaN(req.params.cid) ? -1 : parseInt(req.params.cid);
	try {
		if (~cid) {
			// Original code called 'check' here which validates access.
			// ContestService.getContestGeneralDetail basically gets public info.
			// But wait, the original code had: if (~cid && await check(req, res, cid))
			// So General Info is protected!
			// I should use checkContestAccess in getContestGeneralDetail or check it here.
			await ContestService.checkContestAccess(req, cid);
			const data = await ContestService.getContestGeneralDetail(cid);
			res.json({
				status: "OK",
				data: data
			});
		} else {
			res.json(require("../../../domain/constants/state").error.invalidParams);
		}
	} catch (e) {
		if (e instanceof HttpError) {
			res.status(e.statusCode).json({
				status: e.status,
				statement: e.statement
			});
		} else {
			console.log(e);
			res.json(require("../../../domain/constants/state").error.internalError);
		}
	}
});

router.get("/problem/:cid", async (req: any, res: any) => {
	let cid = req.params.cid === undefined || isNaN(req.params.cid) ? -1 : parseInt(req.params.cid);
	try {
		if (~cid) {
			const data = await ContestService.getContestProblemList(req, cid);
			res.json(data);
		} else {
			res.json(require("../../../domain/constants/state").error.invalidParams);
		}
	} catch (e) {
		if (e instanceof HttpError) {
			res.status(e.statusCode).json({
				status: e.status,
				statement: e.statement
			});
		} else {
			console.log(e);
			res.json(require("../../../domain/constants/state").error.database);
		}
	}
});

router.get("/list", async (req: any, res: any) => {
	res.json(await ContestService.getContestList(req));
});

router.get("/v2/list", async (req: any, res: any) => {
	res.json(await ContestService.getContestListAsObject(req));
});

router.get("/list/all", async (req: any, res: any) => {
	res.json(await ContestService.getAllContestList(req));
});

router.get("/total", async (req: any, res: any) => {
	res.json(await ContestService.getTotalNumber(req));
});

router.get("/statistics/:cid", async (req: any, res: any) => {
	let cid = req.params.cid === undefined || isNaN(req.params.cid) ? -1 : parseInt(req.params.cid);
	try {
		const data = await ContestService.getContestStatistics(req, cid);
		res.json(data);
	} catch (e) {
		if (e instanceof HttpError) {
			res.status(e.statusCode).json({
				status: e.status,
				statement: e.statement
			});
		} else {
			console.log(e);
			res.json(require("../../../domain/constants/state").error.invalidParams);
		}
	}
});

router.post("/password/:cid", async (req: any, res: any) => {
	let cid = req.params.cid === undefined || isNaN(req.params.cid) ? -1 : parseInt(req.params.cid);
	try {
		const result = await ContestService.checkPassword(req, cid, req.body.password);
		res.json(result);
	} catch (e) {
		if (e instanceof HttpError) {
			res.status(e.statusCode).json({
				status: e.status,
				statement: e.statement
			});
		} else {
			console.log(e);
			res.json(require("../../../domain/constants/state").error.invalidParams);
		}
	}
});

// 去掉样例后的得分（每人每题取最高的非样例测试点通过比例），只给管理员 / 比赛管理员 / 该比赛出题人。
// :cid 可以是逗号分隔的多个比赛号（专题排名页），此时返回合并结果，要求对每一场都有权限
router.get("/sample_free_score/:cid", async (req: any, res: any) => {
	let cid = req.params.cid === undefined || isNaN(req.params.cid) ? -1 : parseInt(req.params.cid);
	try {
		if (String(req.params.cid).includes(",")) {
			const cids = String(req.params.cid).split(",").map(v => /^\d+$/.test(v) ? Number(v) : NaN);
			res.json(await SampleFreeScoreUseCases.getMergedScores(req, cids));
			return;
		}
		res.json(await SampleFreeScoreUseCases.getContestScores(req, cid));
	} catch (e) {
		if (e instanceof HttpError) {
			res.status(e.statusCode).json({
				status: e.status,
				statement: e.statement
			});
		} else {
			console.log(e);
			res.json(require("../../../domain/constants/state").error.internalError);
		}
	}
});

export = ["/contest", auth, router];
