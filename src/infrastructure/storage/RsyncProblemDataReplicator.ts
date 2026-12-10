import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { ProblemDataReplicator } from "../../application/ports/ProblemDataReplicator";

/** config.judger.data_peer */
export interface DataPeerConfig {
	/** 对端地址，例如 202.204.194.16 */
	host: string;
	user: string;
	port?: number;
	/** 专用私钥（对端 authorized_keys 里应限制为只能 rsync 到数据目录） */
	identity: string;
	/** 对端数据目录，默认与本机相同（<oj_home>/data）。对端用 rrsync 限定目录时填 "."（rrsync 只接受相对路径） */
	remoteDir?: string;
	/** 同步失败的题号追加到这个文件，供每日比对脚本补同步；默认 <cwd>/logs/data-sync-failed.log */
	failureLog?: string;
	/** 合并同一题连续写入的等待时间，默认 3000ms */
	debounceMs?: number;
}

type Runner = (cmd: string, args: string[]) => Promise<void>;

const defaultRunner: Runner = (cmd, args) => new Promise((resolve, reject) => {
	execFile(cmd, args, { timeout: 10 * 60 * 1000, maxBuffer: 1 << 20 }, (err, _stdout, stderr) => {
		if (err) {
			reject(new Error(`${cmd} exited: ${err.message} ${String(stderr).slice(0, 500)}`));
		} else {
			resolve();
		}
	});
});

const SAFE_ID = /^[0-9]+$/;
const SAFE_NAME = /^[^/\\\0]+$/;

export class RsyncProblemDataReplicator implements ProblemDataReplicator {
	private readonly timers = new Map<string, NodeJS.Timeout>();
	private readonly running = new Map<string, Promise<void>>();

	constructor(
		private readonly localDataDir: string,
		private readonly peer: DataPeerConfig,
		private readonly run: Runner = defaultRunner,
		private readonly log: (msg: string) => void = (m) => console.error(m)
	) {}

	private ssh(): string[] {
		return ["ssh", "-i", this.peer.identity, "-p", String(this.peer.port || 22),
			"-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10"];
	}

	private remote(rel: string): string {
		const dir = (this.peer.remoteDir || this.localDataDir).replace(/\/+$/, "");
		return `${this.peer.user}@${this.peer.host}:${dir}/${rel}`;
	}

	replicate(problemId: string | number): void {
		const id = String(problemId);
		if (!SAFE_ID.test(id)) {
			return;
		}
		const old = this.timers.get(id);
		if (old) {
			clearTimeout(old);
		}
		this.timers.set(id, setTimeout(() => {
			this.timers.delete(id);
			this.enqueue(id, () => this.push(id));
		}, this.peer.debounceMs ?? 3000));
	}

	replicateRemoval(problemId: string | number, fileName: string): void {
		const id = String(problemId);
		if (!SAFE_ID.test(id) || !SAFE_NAME.test(fileName) || fileName === "." || fileName === "..") {
			return;
		}
		// --delete limited to this one file: sync the directory with only that name included
		this.enqueue(id, () => this.run("rsync", ["-a", "--no-owner", "--no-group", "--delete", "--include", fileName, "--exclude", "*",
			"-e", this.ssh().join(" "), path.join(this.localDataDir, id) + "/", this.remote(id + "/")])
			.catch((e) => this.fail(id, `remove ${fileName}: ${e.message}`)));
	}

	/** 当前排队/进行中的同步全部结束（测试与优雅退出用） */
	async flush(): Promise<void> {
		for (const [id, t] of this.timers) {
			clearTimeout(t);
			this.timers.delete(id);
			this.enqueue(id, () => this.push(id));
		}
		await Promise.all([...this.running.values()]);
	}

	private enqueue(id: string, job: () => Promise<void>) {
		const prev = this.running.get(id) || Promise.resolve();
		const next = prev.then(job, job).finally(() => {
			if (this.running.get(id) === next) {
				this.running.delete(id);
			}
		});
		this.running.set(id, next);
	}

	private async push(id: string): Promise<void> {
		const local = path.join(this.localDataDir, id);
		try {
			if (!fs.existsSync(local)) {
				return;
			}
			// files belong to the receiving account (the peer may log in as a non-root user that cannot chown)
			// --checksum: a re-uploaded file can have the same size and mtime second as the old one
			await this.run("rsync", ["-a", "--no-owner", "--no-group", "--checksum", "--exclude", "ac/", "-e", this.ssh().join(" "), local + "/", this.remote(id + "/")]);
		} catch (e: any) {
			this.fail(id, e.message);
		}
	}

	private fail(id: string, message: string) {
		this.log(`problem data sync failed for ${id}: ${message}`);
		const file = this.peer.failureLog || path.join(process.cwd(), "logs", "data-sync-failed.log");
		try {
			fs.appendFileSync(file, `${new Date().toISOString()} ${id}\n`);
		} catch {
			// logging is best effort
		}
	}
}

export class NoopProblemDataReplicator implements ProblemDataReplicator {
	replicate(): void { /* no peer configured */ }
	replicateRemoval(): void { /* no peer configured */ }
}

export function createProblemDataReplicator(config: any): ProblemDataReplicator {
	const peer: DataPeerConfig | undefined = config && config.judger && config.judger.data_peer;
	if (!peer || !peer.host || !peer.user || !peer.identity) {
		return new NoopProblemDataReplicator();
	}
	return new RsyncProblemDataReplicator(path.join(config.judger.oj_home, "data"), peer);
}
