const expect = require("chai").expect;
const PasswordManager = require("../../../application/auth/PasswordManager").default || require("../../../application/auth/PasswordManager");
const util = require("../../../application/util");
const crypto = require("crypto");

describe("PasswordManager", function () {
	it("should validate password with newpassword", function () {
		const raw = "secret";
		const salt = global.config.salt || "testsalt";
		const newpassword = util.encryptPassword(raw, salt);
		const result = PasswordManager.checkPassword("invalid", raw, newpassword);
		expect(result).to.equal(true);
	});

	it("newpassword 为空（老账号）时不会抛异常：多次校验都只返回 true/false", function () {
		// crypto-js 解密非法密文会用随机盐，偶尔抛 Malformed UTF-8；以前这会让登录请求挂起
		for (let i = 0; i < 500; i++) {
			expect(PasswordManager.checkPassword("invalid", "123456", null)).to.equal(false);
		}
	});

	it("should generate random password", function () {
		const result = PasswordManager.generateRandomPassword(10);
		expect(result).to.have.length(10);
	});

	it("should fallback when crypto fails", function () {
		const original = crypto.randomBytes;
		crypto.randomBytes = () => { throw new Error("fail"); };
		const result = PasswordManager.generateRandomPassword(9);
		crypto.randomBytes = original;
		expect(result).to.be.a("string");
	});

	it("should return empty when length is not positive", function () {
		expect(PasswordManager.generateRandomPassword(0)).to.equal("");
		expect(PasswordManager.generateRandomPassword(-1)).to.equal("");
	});

	describe("单向哈希（s1$）", function () {
		const { hashSecret, verifyHashed, isHashed } = require("../../../application/auth/PasswordHash");
		// 旧 SHA1 格式：base64(sha1(md5hex(pw)+salt4) + salt4)
		const legacySha1 = (pw: string) => {
			const s = "abcd";
			return Buffer.concat([crypto.createHash("sha1").update(crypto.createHash("md5").update(pw).digest("hex") + s).digest(), Buffer.from(s)]).toString("base64");
		};

		it("hash 格式能校验、错误密码拒绝、不同次哈希不同", function () {
			const h = hashSecret("p@ss 中文");
			expect(isHashed(h)).to.equal(true);
			expect(h.length).to.equal(72);
			expect(verifyHashed(h, "p@ss 中文")).to.equal(true);
			expect(verifyHashed(h, "p@ss")).to.equal(false);
			expect(hashSecret("p@ss 中文")).to.not.equal(h);
		});

		it("损坏的 s1$ 值不会抛异常，只返回 false", function () {
			for (const bad of ["s1$", "s1$abc", "s1$!!$!!", "s1$" + "A".repeat(24) + "$short"]) {
				expect(PasswordManager.checkPassword("", "x", bad)).to.equal(false);
			}
		});

		it("newpassword 是哈希时只认哈希：旧 SHA1 列里的老密码不再能登录", function () {
			const stale = legacySha1("oldpass");
			expect(PasswordManager.checkPassword(stale, "oldpass", "")).to.equal(true); // 前提：旧格式本身有效
			const h = hashSecret("newpass");
			expect(PasswordManager.checkPassword(stale, "newpass", h)).to.equal(true);
			expect(PasswordManager.checkPassword(stale, "oldpass", h)).to.equal(false);
		});

		it("还没迁移的 AES 行照样能登录（过渡期）", function () {
			const salt = global.config.salt || "thisissalt";
			const aes = util.legacyEncryptPassword("abc123", salt);
			expect(PasswordManager.checkPassword("", "abc123", aes)).to.equal(true);
			expect(PasswordManager.checkPassword("", "nope", aes)).to.equal(false);
		});
	});
});
