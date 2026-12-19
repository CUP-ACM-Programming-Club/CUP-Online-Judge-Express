/**
 * 题面翻译 problem_i18n 的 SQL。
 * 题面接口每次都会查已发布译文：读沿用题面同样的 2s 缓存；表还没建（sql/2026-12-19-problem_i18n.sql 未执行）时
 * 返回空、10 分钟后再试，题面照常返回、只是没有译文。
 */
import { query, cachedQuery, LEGACY_CACHE_TTL_MS } from "../../db";
import {
	I18nField, I18nLang, I18nStatus, ProblemI18nRepository, ProblemI18nReviewRow, ProblemI18nRow
} from "../../../application/ports/ProblemI18nRepository";

const CACHE = { ttlMs: LEGACY_CACHE_TTL_MS };
const TABLE_RETRY_MS = 10 * 60 * 1000;

const COLUMNS = "i.problem_id, i.lang, i.field, i.content, i.source_hash, i.status, i.model, i.reviewer, " +
	"date_format(i.updated_at, '%Y-%m-%d %H:%i:%s') updated_at";
const ORIGINAL = "case i.field when 'title' then p.title when 'description' then p.description " +
	"when 'input' then p.input when 'output' then p.output when 'hint' then p.hint end original, p.title problem_title";

function isMissingTable(e: any): boolean {
	// db 层 reject 的是 {error, sql, args}，真正的 mysql 错误在 e.error 里
	const err = e && e.error ? e.error : e;
	return /doesn't exist|ER_NO_SUCH_TABLE/i.test(`${err && err.code} ${err && err.message}`);
}

export class MySqlProblemI18nRepository implements ProblemI18nRepository {
	/** 发现 problem_i18n 表不存在的时间 */
	private tableMissingAt = 0;

	async findPublished(problemIds: number[], fields?: readonly I18nField[]): Promise<ProblemI18nRow[]> {
		const ids = problemIds.filter(id => Number.isInteger(id));
		if (!ids.length || Date.now() - this.tableMissingAt < TABLE_RETRY_MS) return [];
		let sql = "select i.problem_id, i.lang, i.field, i.content, i.source_hash, i.status from problem_i18n i " +
			"where i.problem_id in (?) and i.status = 'published'";
		const params: any[] = [ids];
		if (fields && fields.length) {
			sql += " and i.field in (?)";
			params.push(fields);
		}
		try {
			return (await cachedQuery<ProblemI18nRow[]>(sql, params, CACHE)) || [];
		} catch (e) {
			if (!isMissingTable(e)) throw e;
			this.tableMissingAt = Date.now();
			console.warn("problem_i18n 表不存在，题面不带译文（见 sql/2026-12-19-problem_i18n.sql）");
			return [];
		}
	}

	async listByStatus(status: I18nStatus, offset: number, limit: number): Promise<{ total: number; rows: ProblemI18nReviewRow[] }> {
		const [count, rows]: any[] = await Promise.all([
			query("select count(1) total from problem_i18n where status = ?", [status]),
			query(`select ${COLUMNS}, ${ORIGINAL} from problem_i18n i left join problem p on p.problem_id = i.problem_id ` +
				"where i.status = ? order by i.problem_id, i.lang, field(i.field, 'title', 'description', 'input', 'output', 'hint') " +
				"limit ? offset ?", [status, limit, offset])
		]);
		return { total: count && count[0] ? Number(count[0].total) : 0, rows: rows || [] };
	}

	async findOne(problemId: number, lang: I18nLang, field: I18nField): Promise<ProblemI18nReviewRow | null> {
		const rows: any[] = await query(`select ${COLUMNS}, ${ORIGINAL} from problem_i18n i left join problem p on p.problem_id = i.problem_id ` +
			"where i.problem_id = ? and i.lang = ? and i.field = ?", [problemId, lang, field]);
		return rows && rows.length ? rows[0] : null;
	}

	async setStatus(problemId: number, lang: I18nLang, field: I18nField, status: I18nStatus, reviewer: string): Promise<boolean> {
		const r: any = await query("update problem_i18n set status = ?, reviewer = ? where problem_id = ? and lang = ? and field = ?",
			[status, reviewer, problemId, lang, field]);
		return !!(r && r.affectedRows);
	}
}

export default new MySqlProblemI18nRepository();
