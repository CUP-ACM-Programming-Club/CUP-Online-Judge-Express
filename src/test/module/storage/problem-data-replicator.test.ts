import { expect } from "chai";
import fs from "fs";
import os from "os";
import path from "path";
import { RsyncProblemDataReplicator, NoopProblemDataReplicator, createProblemDataReplicator } from "../../../infrastructure/storage/RsyncProblemDataReplicator";
import { PortHarness } from "../../helpers/problem-port-harness";
import { problemDataReplicator } from "../../../application/ports/ProblemDataReplicator";
import { problemDataStorage } from "../../../application/ports/ProblemDataStorage";
import { ProblemDataUseCases } from "../../../application/problem/ProblemDataUseCases";

describe("problem data replication between judge servers", () => {
	let dir: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-data-"));
		fs.mkdirSync(path.join(dir, "1001"));
		fs.writeFileSync(path.join(dir, "1001", "1.in"), "1");
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	const peer = (extra: object = {}) => ({ host: "10.0.0.2", user: "sync", identity: "/k/id", debounceMs: 5, failureLog: path.join(os.tmpdir(), "kc-sync-fail-test.log"), ...extra });

	it("pushes the problem directory (without ac/) to the same path on the peer, once per burst", async () => {
		const calls: string[][] = [];
		const r = new RsyncProblemDataReplicator(dir, peer(), async (cmd, args) => { calls.push([cmd, ...args]); });
		r.replicate(1001); r.replicate("1001"); r.replicate(1001);
		await new Promise(res => setTimeout(res, 30));
		await r.flush();
		expect(calls).to.have.length(1);
		const c = calls[0];
		expect(c[0]).to.equal("rsync");
		expect(c).to.include.members(["-a", "--checksum", "--exclude", "ac/"]);
		expect(c).to.not.include("--delete");
		expect(c[c.length - 2]).to.equal(path.join(dir, "1001") + "/");
		expect(c[c.length - 1]).to.equal(`sync@10.0.0.2:${dir}/1001/`);
		expect(c.join(" ")).to.contain("BatchMode=yes").and.contain("StrictHostKeyChecking=yes").and.contain("-i /k/id");
	});

	it("uses remoteDir when the peer keeps data elsewhere", async () => {
		const calls: string[][] = [];
		const r = new RsyncProblemDataReplicator(dir, peer({ remoteDir: "/data/judge/" }), async (_c, a) => { calls.push(a); });
		r.replicate(1001); await r.flush();
		expect(calls[0][calls[0].length - 1]).to.equal("sync@10.0.0.2:/data/judge/1001/");
	});

	it("removal deletes only that file on the peer", async () => {
		const calls: string[][] = [];
		const r = new RsyncProblemDataReplicator(dir, peer(), async (_c, a) => { calls.push(a); });
		r.replicateRemoval(1001, "2.out"); await r.flush();
		expect(calls[0]).to.include.members(["--delete", "--include", "2.out", "--exclude", "*"]);
	});

	it("ignores ids and names that could escape the data directory", async () => {
		const calls: string[][] = [];
		const r = new RsyncProblemDataReplicator(dir, peer(), async (_c, a) => { calls.push(a); });
		r.replicate("../etc"); r.replicate("1001/.."); r.replicateRemoval(1001, "../x"); r.replicateRemoval(1001, "..");
		await new Promise(res => setTimeout(res, 30)); await r.flush();
		expect(calls).to.have.length(0);
	});

	it("a failed push is logged and recorded for the daily reconcile, never thrown", async () => {
		const logged: string[] = [];
		const failLog = path.join(dir, "failed.log");
		const r = new RsyncProblemDataReplicator(dir, peer({ failureLog: failLog }), async () => { throw new Error("ssh: connect timed out"); }, m => logged.push(m));
		r.replicate(1001); await r.flush();
		expect(logged[0]).to.contain("1001").and.contain("timed out");
		expect(fs.readFileSync(failLog, "utf8")).to.match(/ 1001\n$/);
	});

	it("is a no-op when no peer is configured", () => {
		expect(createProblemDataReplicator({ judger: { oj_home: "/home/judge" } })).to.be.instanceOf(NoopProblemDataReplicator);
		expect(createProblemDataReplicator({ judger: { oj_home: "/home/judge", data_peer: { host: "h", user: "u", identity: "/k" } } })).to.be.instanceOf(RsyncProblemDataReplicator);
	});

	describe("use cases trigger replication after writing", () => {
		const ports = new PortHarness();
		const events: string[] = [];
		beforeEach(() => {
			events.length = 0;
			ports.bind(problemDataStorage, {
				getProblemPath: () => "", getFilePath: () => "", listFiles: async () => [],
				touchFolder: async () => { events.push("touch"); },
				setSingleFile: async (_p: string, f: any) => { events.push("write " + f.originalname); },
				removeFile: async (_p: string, n: string) => { events.push("remove " + n); }
			} as any);
			ports.bind(problemDataReplicator, {
				replicate: (id: any) => events.push("replicate " + id),
				replicateRemoval: (id: any, n: string) => events.push(`replicate-removal ${id} ${n}`)
			});
		});
		afterEach(() => ports.restore());

		it("upload, multi-upload and delete", async () => {
			const uc = new ProblemDataUseCases();
			await uc.setSingleFile("1001", { originalname: "1.in", path: "/tmp/x" });
			await uc.setMultipleFiles("1002", [{ originalname: "a.in", path: "" }, { originalname: "a.out", path: "" }]);
			await uc.removeFile("1003", "b.out");
			expect(events).to.deep.equal(["write 1.in", "replicate 1001", "touch", "write a.in", "touch", "write a.out", "replicate 1002", "remove b.out", "replicate-removal 1003 b.out"]);
		});
	});
});
