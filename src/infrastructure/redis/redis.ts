import {createRedisClient, wrapRedisClient, IRedis} from "./redis-client";

export type {IRedis, RedisClient, RedisConfig} from "./redis-client";

declare global {
	namespace NodeJS {
		interface Global {
			unit_test: string | undefined
		}
	}
}

let redisClient: IRedis;

if (global.unit_test === "autotest") {
	redisClient = {
		lrangeAsync: async () => ["test"],
		rpushAsync: async () => 1,
		quit: () => undefined
	} as unknown as IRedis;
} else {
	const client = createRedisClient(global.config.redis);
	// an "error" event without a listener throws and kills the process; log it and let the client reconnect
	client.on("error", (err: any) => {
		console.error("redis error", err && err.message ? err.message : err);
	});
	client.connect().catch((err: any) => {
		console.error("redis connect failed", err && err.message ? err.message : err);
	});
	redisClient = wrapRedisClient(client);
}

export default redisClient;
