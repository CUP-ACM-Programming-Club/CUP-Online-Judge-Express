import express from "express";
import HttpError from "../../../../domain/errors/HttpError";
import ProblemI18nUseCases from "../../../../application/problem/ProblemI18nUseCases";
const { error } = require("../../../../domain/constants/state");

const router = express.Router();

function fail(res: any, e: any) {
	if (e instanceof HttpError) {
		res.status(e.statusCode).json({ status: e.status, statement: e.statement });
	} else {
		console.log(e);
		res.json(error.internalError);
	}
}

// 题面译文审核列表（管理员 / 题目编辑）：?status=pending|published|rejected&page=1&limit=20，带原文对照
router.get("/review", async (req: any, res: any) => {
	try {
		res.json(await ProblemI18nUseCases.listForReview(req, req.query || {}));
	} catch (e) {
		fail(res, e);
	}
});

// 通过 / 驳回一条译文：{problem_id, lang: en|zh, field, action: approve|reject}
router.post("/review", async (req: any, res: any) => {
	try {
		res.json(await ProblemI18nUseCases.review(req, req.body || {}));
	} catch (e) {
		fail(res, e);
	}
});

// 挂在 /problem 下（父路由已过登录门），权限在用例里按「管理员或题目编辑」判断
module.exports = ["/i18n", router];
