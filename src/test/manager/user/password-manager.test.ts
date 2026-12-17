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

	it("比赛账号密码：不含易混字符 0 O o 1 l I，长度正确，字符分布大致均匀", function () {
		const counts = {};
		for (let i = 0; i < 2000; i++) {
			const pw = PasswordManager.generateReadablePassword(10);
			expect(pw).to.have.length(10);
			expect(pw).to.match(/^[23456789A-HJ-NP-Za-km-np-z]{10}$/);
			expect(pw).to.not.match(/[0Oo1lI]/);
			for (const ch of pw) counts[ch] = (counts[ch] || 0) + 1;
		}
		const alphabet = require("../../../application/auth/PasswordManager").READABLE_PASSWORD_ALPHABET;
		expect(Object.keys(counts).length).to.equal(alphabet.length);
		const expected = 20000 / alphabet.length;
		for (const ch of Object.keys(counts)) {
			expect(counts[ch]).to.be.within(expected * 0.6, expected * 1.4);
		}
	});

	it("比赛账号密码：长度非正数返回空串", function () {
		expect(PasswordManager.generateReadablePassword(0)).to.equal("");
		expect(PasswordManager.generateReadablePassword(-3)).to.equal("");
	});
});
