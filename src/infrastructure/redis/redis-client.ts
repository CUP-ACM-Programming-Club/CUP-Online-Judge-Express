import {createClient} from "redis";

/**
 * Redis access for the whole backend.
 *
 * Callers keep the promise-style "xxxAsync" names that bluebird.promisifyAll used to add to the
 * redis v3 client, so the swap to node-redis v6 stays inside this file. Return values follow the
 * v3 semantics callers were written against (e.g. HGETALL of a missing key is null, not {}).
 * Commands are limited to ones that exist on Redis 3.2 (acm's server), e.g. HMSET instead of
 * multi-field HSET.
 */
export interface IRedis {
	getAsync(key: string): Promise<string | null>;
	setexAsync(key: string, seconds: number, value: string | number): Promise<unknown>;
	delAsync(key: string): Promise<number>;
	hgetAsync(key: string, field: string): Promise<string | null>;
	hgetallAsync(key: string): Promise<Record<string, string> | null>;
	hmsetAsync(key: string, payload: Array<[string, unknown]> | Record<string, unknown>): Promise<unknown>;
	hdelAsync(key: string, field: string): Promise<number>;
	llenAsync(key: string): Promise<number>;
	lpopAsync(key: string): Promise<string | null>;
	rpushAsync(key: string, value: string | number): Promise<number>;
	lrangeAsync(key: string, start: number, stop: number): Promise<string[]>;
	quit(): Promise<unknown> | void;
	/** The underlying node-redis client (used by the session store). Undefined in unit tests. */
	raw?: RedisClient;
}

export type RedisClient = ReturnType<typeof createClient>;

export interface RedisConfig {
	host?: string;
	port?: number;
	password?: string;
	db?: number;
}

export function createRedisClient(config: RedisConfig = {}): RedisClient {
	// options typed as any: with the RESP literal TypeScript 4.9 spends minutes inferring createClient's generics
	const options: any = {
		// RESP2: acm's Redis 3.2 has no HELLO, and node-redis 6 defaults to RESP3 (connect then loops on
		// "unknown command 'HELLO'"). RESP2 also keeps reply shapes identical to the old v3 client.
		RESP: 2,
		socket: {
			host: config.host || "127.0.0.1",
			port: config.port || 6379,
			// back off up to 3 s between reconnect attempts, never give up
			reconnectStrategy: (retries: number) => Math.min(retries * 100, 3000)
		},
		password: config.password || undefined,
		database: config.db || undefined
	};
	return createClient(options) as unknown as RedisClient;
}

function flattenHash(payload: Array<[string, unknown]> | Record<string, unknown>): string[] {
	const entries = Array.isArray(payload) ? payload : Object.entries(payload);
	const args: string[] = [];
	for (const [field, value] of entries) {
		args.push(String(field), String(value));
	}
	return args;
}

export function wrapRedisClient(client: RedisClient): IRedis {
	return {
		raw: client,
		getAsync: key => client.get(key) as Promise<string | null>,
		setexAsync: (key, seconds, value) => client.setEx(key, seconds, String(value)),
		delAsync: key => client.del(key) as Promise<number>,
		hgetAsync: (key, field) => client.hGet(key, field) as Promise<string | null>,
		hgetallAsync: async key => {
			const hash = await client.hGetAll(key) as Record<string, string>;
			return Object.keys(hash).length === 0 ? null : {...hash};
		},
		hmsetAsync: (key, payload) => client.sendCommand(["HMSET", key, ...flattenHash(payload)]),
		hdelAsync: (key, field) => client.hDel(key, field) as Promise<number>,
		llenAsync: key => client.lLen(key) as Promise<number>,
		lpopAsync: key => client.lPop(key) as Promise<string | null>,
		rpushAsync: (key, value) => client.rPush(key, String(value)) as Promise<number>,
		lrangeAsync: (key, start, stop) => client.lRange(key, start, stop) as Promise<string[]>,
		quit: () => client.isOpen ? client.quit() : undefined
	};
}
