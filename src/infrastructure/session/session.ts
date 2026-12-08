import session from "express-session";
// @ts-ignore
import Random from "meteor-random";
import redisClient from "../redis/redis";
import {RedisSessionStore} from "./redis-session-store";
import { Request, Response, NextFunction } from "express";

// tests swap this module for a shared MemoryStore (src/test/setup/mock-external.ts)
const RedisStore = RedisSessionStore;
// @ts-ignore
const config = global.config;
const secretKey = config.session_secret || Random.secret(128);
const oneDay = 86400000;

const sessionMiddleware = function (req: Request, res: Response, next: NextFunction) {
	const host = req && req.get && req.get("host");
	const domain = config.cookie ? config.cookie.domain : null;

	// Helper to create store options
	const storeOptions = { client: redisClient.raw! };

	// Cookie options
	const cookieOptions = {
		maxAge: oneDay * 31
	};

	if (typeof host === "string" && domain && host.includes(domain)) {
		Object.assign(cookieOptions, config.cookie);
	}

	return session({
		store: new RedisStore(storeOptions),
		saveUninitialized: false,
		ttl: oneDay * 31,
		resave: false,
		secret: secretKey,
		cookie: cookieOptions
	} as any)(req, res, next);
};

export { sessionMiddleware };
export const sessionStore = RedisStore;
