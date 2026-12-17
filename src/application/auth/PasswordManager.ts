import crypto from "crypto";
import {decryptPassword} from "../util";

const AESSalt = global.config.salt || "thisissalt";

// 给人看、要手抄手输的密码（比赛账号等）用的字符表：去掉容易看错的 0 O o 1 l I
export const READABLE_PASSWORD_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";

class PasswordManager {
    checkPassword(originalPassword: string, inputPassword: string, newpassword: string) {
        originalPassword += "";
        inputPassword += "";
        newpassword += "";
        const convertedOriginalPasswordAscii = Buffer.from(originalPassword, "base64").toString("ascii");
        const convertedOriginalPassword = Buffer.from(originalPassword, "base64").toString();
        const salt = convertedOriginalPasswordAscii.substring(20);
        const SHA1Password = crypto.createHash("sha1")
            .update(crypto.createHash("md5")
                .update(inputPassword)
                .digest("hex") + salt)
            .digest() + salt;
        if (SHA1Password === convertedOriginalPassword) {
            return true;
        }
        // newpassword 为空（老账号从未用新方式登录过）或格式不对时，crypto-js 解密会用随机盐，
        // 约 1% 的概率抛出 Malformed UTF-8；以前这个异常没人接，登录请求就一直挂着不返回。
        try {
            return decryptPassword(newpassword, AESSalt) === inputPassword;
        } catch (e) {
            return false;
        }
    }

    /**
     * 生成不含易混字符（0 O o 1 l I）的随机密码，用 crypto 安全随机数，按字符表均匀取样（拒绝采样，无偏差）。
     */
    generateReadablePassword(length: number, alphabet: string = READABLE_PASSWORD_ALPHABET) {
        if (!(length > 0)) {
            return "";
        }
        const n = alphabet.length;
        const limit = 256 - (256 % n);
        let rs = "";
        while (rs.length < length) {
            const bytes = crypto.randomBytes(Math.max(16, (length - rs.length) * 2));
            for (let i = 0; i < bytes.length && rs.length < length; i++) {
                if (bytes[i] < limit) {
                    rs += alphabet[bytes[i] % n];
                }
            }
        }
        return rs;
    }

    generateRandomPassword(length: number) {
        if (length <= 0) {
            return '';
        }
        let rs = '';
        try {
            rs = crypto.randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
        } catch (ex) {
            console.error('Exception generating random string: ' + ex);
            rs = '';
            let r = length % 8, q = (length - r) / 8, i;
            for (i = 0; i < q; i++) {
                rs += Math.random().toString(16).slice(2);
            }
            if (r > 0) {
                rs += Math.random().toString(16).slice(2, i);
            }
        }
        return rs;
    }
}

export default new PasswordManager();
