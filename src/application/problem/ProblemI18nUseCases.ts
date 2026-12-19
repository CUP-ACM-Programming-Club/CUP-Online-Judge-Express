import crypto from "crypto";
import HttpError from "../../domain/errors/HttpError";
import { error } from "../../domain/constants/state";
import { canEditProblem } from "../../domain/policy/predicates";
import { Viewer } from "../../domain/policy/Viewer";
import {
	I18nField, I18nLang, I18nStatus, problemI18nRepository, ProblemI18nReviewRow, ProblemI18nRow
} from "../ports/ProblemI18nRepository";

export const I18N_LANGS: readonly I18nLang[] = ["en", "zh"];
export const I18N_FIELDS: readonly I18nField[] = ["title", "description", "input", "output", "hint"];
const STATUSES: readonly I18nStatus[] = ["published", "pending", "rejected"];

/** 随题面返回的译文：只含已发布且原文没改过的字段 */
export type ProblemI18n = Record<I18nLang, Partial<Record<I18nField, string>>>;

/** 原文的 sha256：problem 表里的原始字符串按 UTF-8 编码，不做规范化（与生成译文时的口径一致） */
export function sourceHash(text: string | null | undefined): string {
	return crypto.createHash("sha256").update(text == null ? "" : String(text), "utf8").digest("hex");
}

/**
 * 从译文行挑出能展示的：status = published，且 source_hash 等于现在原文的 sha256（原文改过的译文自动隐藏）。
 * 原文为空的字段不配译文。
 */
export function buildI18n(original: Partial<Record<I18nField, any>>, rows: ProblemI18nRow[]): ProblemI18n {
	const out: ProblemI18n = { en: {}, zh: {} };
	const hashes = new Map<I18nField, string>();
	for (const r of rows || []) {
		if (r.status !== "published" || !I18N_LANGS.includes(r.lang) || !I18N_FIELDS.includes(r.field)) continue;
		const text = original[r.field];
		if (text == null || String(text).length === 0) continue;
		if (!hashes.has(r.field)) hashes.set(r.field, sourceHash(text));
		if (String(r.source_hash || "").toLowerCase() !== hashes.get(r.field)) continue;
		out[r.lang][r.field] = r.content;
	}
	return out;
}

function logSkip(e: any) {
	console.warn("题面译文读取失败，本次不带译文", e && (e.message || e.error || e));
}

export interface ReviewRequest { problem_id: any; lang: any; field: any; action: any }

class ProblemI18nUseCases {
	/**
	 * 给本地题题面挂上 i18n 字段（就地修改并返回 problem）。读译文出错时不带 i18n，不影响题面。
	 */
	async attachToProblem<T extends Record<string, any>>(problem: T): Promise<T> {
		const id = Number(problem && problem.problem_id);
		if (!Number.isInteger(id)) return problem;
		try {
			const rows = await problemI18nRepository.findPublished([id]);
			(problem as any).i18n = buildI18n(problem, (rows || []).filter(r => Number(r.problem_id) === id));
		} catch (e) {
			logSkip(e);
		}
		return problem;
	}

	/**
	 * 给题目列表（比赛题目列表等）里的本地题挂上标题译文：row.i18n = {en: {title}, zh: {title}}。
	 * idOf 取题号（比赛进行中题号会被隐藏，须在隐藏前调用）；isLocal 过滤掉 vjudge 题。
	 */
	async attachTitles<T extends Record<string, any>>(list: T[], idOf: (row: T) => any, isLocal: (row: T) => boolean = () => true): Promise<T[]> {
		const local = (list || []).filter(r => isLocal(r) && Number.isInteger(Number(idOf(r))));
		if (!local.length) return list;
		try {
			const rows = await problemI18nRepository.findPublished([...new Set(local.map(r => Number(idOf(r))))], ["title"]);
			const byId = new Map<number, ProblemI18nRow[]>();
			for (const r of rows || []) {
				const k = Number(r.problem_id);
				if (!byId.has(k)) byId.set(k, []);
				byId.get(k)!.push(r);
			}
			for (const row of local) {
				(row as any).i18n = buildI18n({ title: row.title }, byId.get(Number(idOf(row))) || []);
			}
		} catch (e) {
			logSkip(e);
		}
		return list;
	}

	/** 审核列表：管理员 / 题目编辑可用；带原文、是否已过期（原文改过） */
	async listForReview(req: Viewer, opts: { status?: any; page?: any; limit?: any }) {
		if (!canEditProblem(req)) {
			throw new HttpError("No privilege", 403, error.noprivilege);
		}
		const status: I18nStatus = opts.status === undefined || opts.status === "" ? "pending" : opts.status;
		if (!STATUSES.includes(status)) {
			throw new HttpError("Invalid status", 400, error.invalidParams);
		}
		const page = Math.max(1, parseInt(opts.page, 10) || 1);
		const limit = Math.min(100, Math.max(1, parseInt(opts.limit, 10) || 20));
		const { total, rows } = await problemI18nRepository.listByStatus(status, (page - 1) * limit, limit);
		return {
			status: "OK",
			data: {
				total, page, limit,
				rows: (rows || []).map((r: ProblemI18nReviewRow) => ({ ...r, stale: sourceHash(r.original) !== String(r.source_hash || "").toLowerCase() }))
			}
		};
	}

	/** 通过（published）/ 驳回（rejected）。原文已改过的译文不能通过（发布了也不会展示），只能驳回 */
	async review(req: Viewer, body: ReviewRequest) {
		if (!canEditProblem(req)) {
			throw new HttpError("No privilege", 403, error.noprivilege);
		}
		const problemId = Number(body && body.problem_id);
		const lang = body && body.lang;
		const field = body && body.field;
		const action = body && body.action;
		if (!Number.isInteger(problemId) || !I18N_LANGS.includes(lang) || !I18N_FIELDS.includes(field) ||
			(action !== "approve" && action !== "reject")) {
			throw new HttpError("Invalid params", 400, error.invalidParams);
		}
		const row = await problemI18nRepository.findOne(problemId, lang, field);
		if (!row) {
			throw new HttpError("Translation not found", 404, error.errorMaker("Translation not found"));
		}
		if (action === "approve" && sourceHash(row.original) !== String(row.source_hash || "").toLowerCase()) {
			throw new HttpError("Source changed", 409, error.errorMaker("原文已修改，译文已过期，请重新翻译"));
		}
		const status: I18nStatus = action === "approve" ? "published" : "rejected";
		await problemI18nRepository.setStatus(problemId, lang, field, status, String(req.session!.user_id));
		return { status: "OK", data: { problem_id: problemId, lang, field, status } };
	}
}

export default new ProblemI18nUseCases();
