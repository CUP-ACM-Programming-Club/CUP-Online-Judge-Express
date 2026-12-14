import { expect } from "chai";
import http from "http";
import { AddressInfo } from "net";
import { drainAndExit } from "../../../main/cluster/worker/drain-exit";

function get(port: number, agent?: http.Agent): Promise<string> {
	return new Promise((resolve, reject) => {
		http.get({ host: "127.0.0.1", port, agent }, (res) => {
			let body = "";
			res.on("data", (d) => body += d);
			res.on("end", () => resolve(body));
		}).on("error", reject);
	});
}

function listen(handler: http.RequestListener): Promise<http.Server> {
	return new Promise((resolve) => {
		const server = http.createServer(handler);
		server.listen(0, "127.0.0.1", () => resolve(server));
	});
}

describe("drainAndExit (rolling reload: retired worker exits once idle)", () => {
	it("finishes in-flight requests, closes idle keep-alive connections and exits right away", async () => {
		const server = await listen((req, res) => setTimeout(() => res.end("done"), 200));
		const port = (server.address() as AddressInfo).port;
		const agent = new http.Agent({ keepAlive: true });
		const inFlight = get(port, agent);
		await new Promise((r) => setTimeout(r, 50));
		const exits: number[] = [];
		const started = Date.now();
		await drainAndExit(server, { exit: (c) => exits.push(c), forceExitMs: 5000 });
		expect(await inFlight).to.equal("done");
		expect(exits).to.deep.equal([0]);
		expect(Date.now() - started).to.be.lessThan(2000);
		agent.destroy();
	});

	it("falls back to exiting after forceExitMs when a request never ends", async () => {
		const server = await listen(() => { /* never responds */ });
		const port = (server.address() as AddressInfo).port;
		const req = http.get({ host: "127.0.0.1", port });
		req.on("error", () => { /* socket is closed by the test cleanup */ });
		await new Promise((r) => setTimeout(r, 50));
		const exits: number[] = [];
		const started = Date.now();
		await drainAndExit(server, { exit: (c) => exits.push(c), forceExitMs: 300 });
		expect(exits).to.deep.equal([0]);
		expect(Date.now() - started).to.be.within(250, 1500);
		req.destroy();
		(server as any).closeAllConnections?.();
	});

	it("exits immediately when the server is not listening", async () => {
		const server = http.createServer();
		const exits: number[] = [];
		await drainAndExit(server, { exit: (c) => exits.push(c) });
		expect(exits).to.deep.equal([0]);
	});
});
