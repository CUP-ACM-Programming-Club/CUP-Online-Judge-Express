import { default as cluster, Worker } from "cluster";
import fs from "fs";
import path from "path";
import AwaitLock from "await-lock";
import { IReload } from "./reload";
import { BaseReload } from "./BaseReload";

const lock = new AwaitLock();

declare global {
	namespace NodeJS {
		interface Global {
			workers: Worker[],
			restart: boolean | undefined
		}
	}
}

/** 一次滚动重启的结果，写到 logs/rolling-reload.json 供上线脚本轮询 */
interface RollingReloadResult {
	id: string;
	startedAt: string;
	finishedAt?: string;
	ok?: boolean;
	replaced: number;
	total: number;
	error?: string;
}

interface RollingReloadOptions {
	/** 新 worker 开始监听端口的最长等待时间 */
	listenTimeoutMs?: number;
	/** 旧 worker 处理完手上请求的最长等待时间，超时强制结束 */
	drainTimeoutMs?: number;
	/** 结果文件；默认 <cwd>/logs/rolling-reload.json */
	statusFile?: string;
}

type ManagedWorker = Worker & { kcRetired?: boolean };

const isPrimary = (): boolean => {
	const c: any = cluster;
	return c.isPrimary !== undefined ? c.isPrimary : c.isMaster;
};

/**
 * HTTP 集群的滚动重启（无感升级第 2 步）。
 *
 * 主进程常驻，worker 逐个替换：先起一个新 worker、等它真正开始监听端口，再让对应的旧 worker
 * 停止接新连接、把手上的请求处理完后退出（超时才强制结束）。任何时刻都至少有 N 个 worker 在服务，
 * 新代码起不来时立即停止，剩下的旧 worker 保持原样，不会把整个集群换成坏版本。
 *
 * 触发方式：主进程收到 SIGHUP，或 worker 发 {hotReload:true, method:"restart"}（后台管理接口）。
 */
class HotReloadManager extends BaseReload implements IReload {
	private options: Required<Omit<RollingReloadOptions, "statusFile">> & { statusFile?: string } = {
		listenTimeoutMs: 30000,
		drainTimeoutMs: 30000
	};

	constructor() {
		super();
		if (isPrimary()) {
			cluster.on("online", (worker: Worker) => {
				worker.on("message", (data: any) => {
					if (data && data.hotReload && data.method === "restart") {
						this.restart().catch((e) => console.error("rolling reload failed", e));
					}
				});
			});
		} else {
			process.on("exit", () => {
				const safeExit = require("./worker/safe-exit");
				safeExit();
			});
			// 被滚动重启替换（主进程 worker.disconnect()）后：停止接新连接，手上请求处理完立即退出，
			// 不再等主进程 30 秒后强杀；连接池在上面的 "exit" 钩子里关
			const self = cluster.worker;
			if (self) {
				self.once("disconnect", () => {
					const { server } = require("../init/http-server");
					const { drainAndExit } = require("./worker/drain-exit");
					drainAndExit(server);
				});
			}
		}
	}

	configure(options: RollingReloadOptions) {
		this.options = { ...this.options, ...options };
		return this;
	}

	/** 主进程收到 SIGHUP 时滚动重启（pm2 不会发 SIGHUP，避免和它自己的信号冲突） */
	installSignalHandler() {
		process.on("SIGHUP", () => {
			console.log("SIGHUP: rolling reload of HTTP workers");
			this.restart().catch((e) => console.error("rolling reload failed", e));
		});
		return this;
	}

	/** fork 一个受管 worker：意外退出时（不是被滚动重启替换掉的）在同一位置自动补一个 */
	forkManaged(index: number): ManagedWorker {
		const worker: ManagedWorker = cluster.fork();
		global.workers[index] = worker;
		worker.on("exit", () => {
			if (worker.kcRetired || !global.restart) {
				return;
			}
			if (global.workers[index] !== worker) {
				return;
			}
			console.log("respawning worker", index);
			this.forkManaged(index);
		});
		return worker;
	}

	private waitListening(worker: Worker, timeoutMs: number): Promise<void> {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				cleanup();
				reject(new Error(`worker ${worker.process.pid} did not start listening within ${timeoutMs}ms`));
			}, timeoutMs);
			const onListening = () => {
				cleanup();
				resolve();
			};
			const onExit = (code: number, signal: string) => {
				cleanup();
				reject(new Error(`worker ${worker.process.pid} exited before listening (code ${code}, signal ${signal})`));
			};
			const cleanup = () => {
				clearTimeout(timer);
				worker.removeListener("listening", onListening);
				worker.removeListener("exit", onExit);
			};
			worker.on("listening", onListening);
			worker.on("exit", onExit);
		});
	}

	/** 让旧 worker 停止接新连接、处理完手上请求后退出；超时强制结束 */
	private retire(worker: ManagedWorker, timeoutMs: number): Promise<void> {
		worker.kcRetired = true;
		return new Promise((resolve) => {
			if (worker.isDead()) {
				resolve();
				return;
			}
			const timer = setTimeout(() => {
				if (!worker.isDead()) {
					console.log(`worker ${worker.process.pid} still busy after ${timeoutMs}ms, killing`);
					worker.process.kill("SIGKILL");
				}
			}, timeoutMs);
			worker.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
			try {
				worker.disconnect();
			} catch (e) {
				worker.process.kill("SIGTERM");
			}
		});
	}

	private writeStatus(result: RollingReloadResult) {
		const file = this.options.statusFile || path.join(process.cwd(), "logs", "rolling-reload.json");
		try {
			fs.writeFileSync(file + ".tmp", JSON.stringify(result));
			fs.renameSync(file + ".tmp", file);
		} catch (e) {
			// status file is best effort
		}
	}

	async restart(): Promise<RollingReloadResult> {
		await lock.acquireAsync();
		const workers = global.workers || [];
		const result: RollingReloadResult = {
			id: `${Date.now()}-${process.pid}`,
			startedAt: new Date().toISOString(),
			replaced: 0,
			total: workers.length
		};
		this.writeStatus(result);
		try {
			for (let i = 0; i < workers.length; ++i) {
				const old = workers[i] as ManagedWorker;
				const fresh = this.forkManaged(i);
				try {
					await this.waitListening(fresh, this.options.listenTimeoutMs);
				} catch (e: any) {
					// new code does not come up: drop the new worker, put the old one back and stop here
					fresh.kcRetired = true;
					if (!fresh.isDead()) {
						fresh.process.kill("SIGKILL");
					}
					global.workers[i] = old;
					throw e;
				}
				await this.retire(old, this.options.drainTimeoutMs);
				result.replaced++;
				console.log(`rolling reload: worker ${i + 1}/${workers.length} replaced (pid ${fresh.process.pid})`);
			}
			result.ok = true;
		} catch (e: any) {
			result.ok = false;
			result.error = e && e.message ? e.message : String(e);
			console.error("rolling reload stopped:", result.error);
		} finally {
			result.finishedAt = new Date().toISOString();
			this.writeStatus(result);
			lock.release();
		}
		return result;
	}

	restartNotify() {
		process.send!({
			hotReload: true,
			method: "restart"
		});
		return this;
	}
}

export = new HotReloadManager();
