import crypto from "crypto";

/**
 * 单向密码哈希（scrypt，node 自带）。用来取代以前「AES(明文+salt)」的可逆存储：
 * 可逆存储下，拿到数据库和配置里的 salt 就能解出所有人的密码原文。
 *
 * 格式：s1$<salt base64>$<hash base64>，共 72 个字符，放得进 users.newpassword(128) 和 users.confirmanswer(100)。
 * 参数 N=16384, r=8, p=1（OWASP 推荐的下限），单次约 20～50ms。
 */
const PREFIX = "s1$";
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;
const SALT_BYTES = 16;

export function isHashed(stored: unknown): boolean {
	return typeof stored === "string" && stored.startsWith(PREFIX);
}

export function hashSecret(raw: string): string {
	const salt = crypto.randomBytes(SALT_BYTES);
	const hash = crypto.scryptSync(String(raw), salt, KEYLEN, { N, r: R, p: P });
	return `${PREFIX}${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyHashed(stored: string, raw: string): boolean {
	if (!isHashed(stored)) {
		return false;
	}
	const parts = stored.slice(PREFIX.length).split("$");
	if (parts.length !== 2) {
		return false;
	}
	const salt = Buffer.from(parts[0], "base64");
	const expected = Buffer.from(parts[1], "base64");
	if (salt.length !== SALT_BYTES || expected.length !== KEYLEN) {
		return false;
	}
	const actual = crypto.scryptSync(String(raw), salt, KEYLEN, { N, r: R, p: P });
	return crypto.timingSafeEqual(actual, expected);
}
