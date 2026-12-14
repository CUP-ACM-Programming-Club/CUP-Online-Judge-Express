import crypto from "crypto";
import {decryptPassword} from "../util";
import {isHashed, verifyHashed} from "./PasswordHash";

const AESSalt = global.config.salt || "thisissalt";

class PasswordManager {
    checkPassword(originalPassword: string, inputPassword: string, newpassword: string) {
        // 新格式（单向哈希）：只认它。旧的 SHA1 列（originalPassword）可能是改密码之前的，不能再放行
        if (isHashed(newpassword)) {
            try {
                return verifyHashed(newpassword, inputPassword + "");
            } catch (e) {
                return false;
            }
        }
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
