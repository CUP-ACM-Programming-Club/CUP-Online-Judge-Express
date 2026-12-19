import { definePort } from "./registry";

/**
 * 题面翻译（problem_i18n 表，sql/2026-12-19-problem_i18n.sql）的读写。
 * 实现：infrastructure/persistence/problem/MySqlProblemI18nRepository。
 */
export type I18nLang = "en" | "zh";
export type I18nField = "title" | "description" | "input" | "output" | "hint";
export type I18nStatus = "published" | "pending" | "rejected";

export interface ProblemI18nRow {
	problem_id: number;
	lang: I18nLang;
	field: I18nField;
	content: string;
	/** 翻译时原文的 sha256（十六进制小写） */
	source_hash: string;
	status: I18nStatus;
	model: string | null;
	reviewer: string | null;
	updated_at?: string;
}

/** 审核列表的一行：译文 + 当前原文 */
export interface ProblemI18nReviewRow extends ProblemI18nRow {
	/** problem 表里该字段现在的原文 */
	original: string | null;
	/** 题目现在的标题（方便审核人认题） */
	problem_title: string | null;
}

export interface ProblemI18nRepository {
	/** 这些题已发布的译文（不校验哈希，由调用方比对）；fields 不传为全部字段。表还没建时返回 [] */
	findPublished(problemIds: number[], fields?: readonly I18nField[]): Promise<ProblemI18nRow[]>;
	/** 某状态的译文，带原文，按题号、语言、字段排序 */
	listByStatus(status: I18nStatus, offset: number, limit: number): Promise<{ total: number; rows: ProblemI18nReviewRow[] }>;
	findOne(problemId: number, lang: I18nLang, field: I18nField): Promise<ProblemI18nReviewRow | null>;
	/** 改状态并记下审核人；返回是否改到了行 */
	setStatus(problemId: number, lang: I18nLang, field: I18nField, status: I18nStatus, reviewer: string): Promise<boolean>;
}

export const problemI18nRepository = definePort<ProblemI18nRepository>("ProblemI18nRepository");
