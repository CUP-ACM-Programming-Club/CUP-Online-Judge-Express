import type { Server } from "http";

export interface DrainExitOptions {
	/** 手上请求迟迟不结束时的兜底退出时间，要小于主进程的强杀时间（drainTimeoutMs，默认 30 秒） */
	forceExitMs?: number;
	/** 反复关闭空闲长连接的间隔：请求处理完后 keep-alive 连接会变成空闲，要再关一次 */
	idleSweepMs?: number;
	exit?: (code: number) => void;
}

/**
 * 滚动重启时旧 worker 的收尾：主进程 worker.disconnect() 之后，worker 停止接新连接、
 * 等手上的请求处理完就退出（连接池由 process "exit" 钩子 safe-exit 关闭）。
 *
 * 以前 worker 只在 process "exit" 时关连接池，但 MySQL/Redis/判题机连接会一直撑着事件循环，
 * 进程永远等不到 "exit"，每个旧 worker 都要等满 30 秒被主进程强杀，一轮滚动重启约 4.5 分钟。
 */
export function drainAndExit(server: Server, options: DrainExitOptions = {}): Promise<void> {
	const forceExitMs = options.forceExitMs ?? 20000;
	const idleSweepMs = options.idleSweepMs ?? 200;
	const exit = options.exit ?? ((code: number) => process.exit(code));
	return new Promise((resolve) => {
		let done = false;
		const anyServer = server as Server & { closeIdleConnections?: () => void };
		const sweep = () => {
			if (typeof anyServer.closeIdleConnections === "function") {
				anyServer.closeIdleConnections();
			}
		};
		const sweeper = setInterval(sweep, idleSweepMs);
		const finish = (reason: string) => {
			if (done) {
				return;
			}
			done = true;
			clearInterval(sweeper);
			clearTimeout(forceTimer);
			console.log(`Worker PID: ${process.pid} drained, exiting (${reason})`);
			resolve();
			exit(0);
		};
		const forceTimer = setTimeout(() => finish(`still busy after ${forceExitMs}ms`), forceExitMs);
		if (!server.listening) {
			finish("server not listening");
			return;
		}
		server.close(() => finish("all requests finished"));
		sweep();
	});
}
