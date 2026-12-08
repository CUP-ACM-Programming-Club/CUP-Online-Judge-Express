import session from "express-session";
import type {RedisClient} from "../redis/redis-client";

// the installed @types/express-session predates SessionData; sessions are plain JSON objects
type SessionData = any;

/**
 * express-session store on node-redis v6.
 *
 * Replaces connect-redis 5 and keeps its exact storage format so logged-in users stay logged in
 * across the switch: key "sess:<sid>", value JSON.stringify(session), TTL in seconds taken from
 * cookie.expires (fallback one day). Only GET / SET EX / EXPIRE / DEL are used, all of which exist
 * on Redis 3.2.
 */
export class RedisSessionStore extends session.Store {
	private readonly client: RedisClient;
	private readonly prefix: string;
	private readonly defaultTtl: number;

	constructor(options: {client: RedisClient, prefix?: string, ttl?: number}) {
		super();
		this.client = options.client;
		this.prefix = options.prefix ?? "sess:";
		this.defaultTtl = options.ttl ?? 86400;
	}

	private ttlOf(sess: SessionData): number {
		const expires = sess && sess.cookie && sess.cookie.expires;
		if (expires) {
			return Math.ceil((new Date(expires).getTime() - Date.now()) / 1000);
		}
		return this.defaultTtl;
	}

	get = (sid: string, callback: (err: any, session?: SessionData | null) => void): void => {
		this.client.get(this.prefix + sid)
			.then(data => {
				if (!data) {
					return callback(null, null);
				}
				let parsed: SessionData;
				try {
					parsed = JSON.parse(String(data));
				} catch (err) {
					return callback(err);
				}
				callback(null, parsed);
			})
			.catch(err => callback(err));
	};

	set = (sid: string, sess: SessionData, callback?: (err?: any) => void): void => {
		const ttl = this.ttlOf(sess);
		if (ttl <= 0) {
			return this.destroy(sid, callback);
		}
		this.client.setEx(this.prefix + sid, ttl, JSON.stringify(sess))
			.then(() => callback && callback())
			.catch(err => callback && callback(err));
	};

	touch = (sid: string, sess: SessionData, callback?: (err?: any) => void): void => {
		this.client.expire(this.prefix + sid, Math.max(this.ttlOf(sess), 1))
			.then(() => callback && callback())
			.catch(err => callback && callback(err));
	};

	destroy = (sid: string, callback?: (err?: any) => void): void => {
		this.client.del(this.prefix + sid)
			.then(() => callback && callback())
			.catch(err => callback && callback(err));
	};
}
