import {expect} from "chai";
import {wrapRedisClient} from "../../../infrastructure/redis/redis-client";
import {RedisSessionStore} from "../../../infrastructure/session/redis-session-store";

// In-memory stand-in for the node-redis v6 client methods the wrapper and session store use.
function fakeClient() {
	const kv = new Map<string, string>();
	const ttl = new Map<string, number>();
	const hashes = new Map<string, Record<string, string>>();
	const lists = new Map<string, string[]>();
	const calls: any[][] = [];
	const client: any = {
		isOpen: true,
		get: async (k: string) => kv.has(k) ? kv.get(k) : null,
		setEx: async (k: string, s: number, v: string) => { calls.push(["setEx", k, s, v]); kv.set(k, v); ttl.set(k, s); return "OK"; },
		expire: async (k: string, s: number) => { calls.push(["expire", k, s]); ttl.set(k, s); return 1; },
		del: async (k: string) => { const had = kv.delete(k) || hashes.delete(k) || lists.delete(k); return had ? 1 : 0; },
		hGet: async (k: string, f: string) => (hashes.get(k) || {})[f] ?? null,
		hGetAll: async (k: string) => ({...(hashes.get(k) || {})}),
		hDel: async (k: string, f: string) => { const h = hashes.get(k) || {}; const had = f in h; delete h[f]; return had ? 1 : 0; },
		sendCommand: async (args: string[]) => {
			calls.push(args);
			const [cmd, k, ...rest] = args;
			if (cmd === "HMSET") {
				const h = hashes.get(k) || {};
				for (let i = 0; i < rest.length; i += 2) h[rest[i]] = rest[i + 1];
				hashes.set(k, h);
			}
			return "OK";
		},
		lLen: async (k: string) => (lists.get(k) || []).length,
		lPop: async (k: string) => (lists.get(k) || []).shift() ?? null,
		rPush: async (k: string, v: string) => { const l = lists.get(k) || []; l.push(v); lists.set(k, l); return l.length; },
		lRange: async (k: string, a: number, b: number) => (lists.get(k) || []).slice(a, b === -1 ? undefined : b + 1),
		quit: async () => { client.isOpen = false; }
	};
	return {client, kv, ttl, calls};
}

describe("redis client wrapper (node-redis v6 behind the old xxxAsync names)", () => {
	it("HGETALL of a missing hash is null, as with redis v3", async () => {
		const {client} = fakeClient();
		expect(await wrapRedisClient(client).hgetallAsync("none")).to.equal(null);
	});

	it("hmsetAsync flattens field/value pairs into one HMSET (Redis 3.2 has no multi-field HSET)", async () => {
		const {client, calls} = fakeClient();
		const redis = wrapRedisClient(client);
		await redis.hmsetAsync("config", [["a", 1], ["b", "x"]]);
		expect(calls[0]).to.deep.equal(["HMSET", "config", "a", "1", "b", "x"]);
		expect(await redis.hgetallAsync("config")).to.deep.equal({a: "1", b: "x"});
	});

	it("stringifies numbers for setex / rpush", async () => {
		const {client, kv} = fakeClient();
		const redis = wrapRedisClient(client);
		await redis.setexAsync("k", 2, 5);
		await redis.rpushAsync("l", 7);
		expect(kv.get("k")).to.equal("5");
		expect(await redis.lrangeAsync("l", 0, -1)).to.deep.equal(["7"]);
		expect(await redis.lpopAsync("l")).to.equal("7");
		expect(await redis.lpopAsync("l")).to.equal(null);
	});
});

describe("RedisSessionStore keeps connect-redis 5's storage format", () => {
	const cb = <T>(fn: (done: (err: any, v?: T) => void) => void) =>
		new Promise<T | undefined>((resolve, reject) => fn((err, v) => err ? reject(err) : resolve(v)));

	it("stores JSON under sess:<sid> with the TTL taken from cookie.expires", async () => {
		const {client, kv, ttl} = fakeClient();
		const store = new RedisSessionStore({client});
		const sess = {cookie: {expires: new Date(Date.now() + 3600 * 1000).toISOString(), path: "/"}, user_id: "u"};
		await cb(done => store.set("abc", sess, done));
		expect(kv.get("sess:abc")).to.equal(JSON.stringify(sess));
		expect(ttl.get("sess:abc")).to.be.within(3599, 3600);
		expect(await cb(done => store.get("abc", done))).to.deep.equal(sess);
	});

	it("missing session reads as null; destroy removes it; expired cookie is not stored", async () => {
		const {client, kv} = fakeClient();
		const store = new RedisSessionStore({client});
		expect(await cb(done => store.get("nope", done))).to.equal(null);
		kv.set("sess:x", "{}");
		await cb(done => store.destroy("x", done));
		expect(kv.has("sess:x")).to.equal(false);
		await cb(done => store.set("old", {cookie: {expires: new Date(Date.now() - 1000).toISOString()}}, done));
		expect(kv.has("sess:old")).to.equal(false);
	});

	it("sessions without an expiry fall back to one day", async () => {
		const {client, ttl} = fakeClient();
		await cb(done => new RedisSessionStore({client}).set("s", {cookie: {}}, done));
		expect(ttl.get("sess:s")).to.equal(86400);
	});
});
