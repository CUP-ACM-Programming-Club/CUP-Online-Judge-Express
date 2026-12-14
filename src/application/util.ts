import * as crypto from "../shared/encrypt";
import { hashSecret } from "./auth/PasswordHash";
import { userRepository } from "./ports/UserRepository";
import { legacyUtilRepository } from "./ports/LegacyUtilRepository";
import isNumber from "../shared/isNumber";

export function reverse(val: any): string {
	if (typeof val !== "string") {
		return (val + "").split("").reverse().join("");
	} else {
		return val.split("").reverse().join("");
	}
}

/**
 * 保存密码/安全问题答案前的处理：单向哈希（scrypt），不可解密。
 * 函数名和 salt 参数为兼容旧调用点保留；salt 已不再使用。
 */
export function encryptPassword(rawPassword: string, _salt?: string): string {
	return hashSecret(rawPassword);
}

/** 旧的可逆存储格式 AES(明文+salt)。只用于识别/迁移旧数据和测试，新数据不要再用。 */
export function legacyEncryptPassword(rawPassword: string, salt: string): string {
	return crypto.encryptAES(rawPassword + salt, reverse(salt));
}

export function decryptPassword(encryptedPassword: string, salt: string): string {
	return reverse(reverse(crypto.decryptAES(encryptedPassword, reverse(salt))).substring(salt.length));
}

export function generateNewEncryptPassword(user_id: string, rawPassword: string, salt: string): Promise<any> {
	return new Promise((resolve, reject) => {
		userRepository.updateNewPassword(user_id, encryptPassword(rawPassword, salt))
			.then(resolve)
			.catch(reject);
	});
}

export function checkJSON(text: string): boolean {
	return /^[\],:{}\s]*$/.test(text.replace(/\\["\\\/bfnrtu]/g, "@").replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]").replace(/(?:^|:|,)(?:\s*\[)+/g, ""));
}

export function trimProperty(target: any): any {
	for (const property in target) {
		if (Object.prototype.hasOwnProperty.call(target, property) && typeof target[property] === "string") {
			target[property] = target[property].trim();
		}
	}
	return target;
}

export function assertString(str: any): boolean {
	if (typeof str !== "string") {
		throw new Error("variable should be a string");
	}
	return true;
}

export function assertInt(num: any): number {
	if (!isNumber(num)) {
		throw new Error("variable should be a number");
	}
	return parseInt(num);
}

export async function removeAllContestProblem(contest_id: number | string): Promise<void> {
	await legacyUtilRepository.removeAllContestProblem(contest_id);
}

export async function removeAllContestProblemWithTransaction(connection: any, contest_id: number | string): Promise<void> {
	await legacyUtilRepository.removeAllContestProblemWithTransaction(connection, contest_id);
}

export async function removeAllCompetitorPrivilege(contest_id: number | string): Promise<void> {
	await legacyUtilRepository.removeAllCompetitorPrivilege(contest_id);
}

export async function removeAllCompetitorPrivilegeWithTransaction(connection: any, contest_id: number | string): Promise<void> {
	await legacyUtilRepository.removeAllCompetitorPrivilegeWithTransaction(connection, contest_id);
}

export async function addContestProblem(contest_id: number | string, problemList: any[]): Promise<void> {
	await legacyUtilRepository.addContestProblem(contest_id, problemList);
}

export async function addContestProblemWithTransaction(connection: any, contest_id: number | string, problemList: any[]): Promise<void> {
	await legacyUtilRepository.addContestProblemWithTransaction(connection, contest_id, problemList);
}

export async function addContestCompetitor(contest_id: number | string, userList: any[]): Promise<void> {
	await legacyUtilRepository.addContestCompetitor(contest_id, userList);
}

export async function addContestCompetitorWithTransaction(connection: any, contest_id: number | string, userList: any[]): Promise<void> {
	await legacyUtilRepository.addContestCompetitorWithTransaction(connection, contest_id, userList);
}

export function startupInit(): Promise<any> {
	return legacyUtilRepository.startupInit();
}
