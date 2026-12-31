// worker-pool.js: does jobs of page-jobs.js on the other cores.
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

const MAX_WORKERS = 4;
// Sent ahead, so that a worker need not wait for the main thread to be free
const JOBS_PER_WORKER = 2;

export class WorkerPool {
  constructor(size = Math.min(availableParallelism() - 1, MAX_WORKERS)) {
    this.queues = { parse: [], write: [] }; // parsing first: pages wait for it
    this.workers = Array.from({ length: size }, () => {
      const worker = new Worker(new URL("./page-worker.js", import.meta.url));
      const sent = []; // answered in the same order
      worker.on("message", (result) => {
        sent.shift().resolve(result);
        this.#send();
      });
      worker.on("error", (err) => this.#fail(err));
      worker.on("exit", () => this.#fail(new Error("a worker stopped")));
      return { worker, sent };
    });
  }

  run(job, input) {
    const { promise, resolve, reject } = Promise.withResolvers();
    promise.catch(() => {}); // for whoever waits for it, maybe later
    if (this.error) reject(this.error);
    else this.queues[job].push({ job, input, resolve, reject });
    this.#send();
    return promise;
  }

  // A job of this kind that no worker has yet, for the main thread to do. The
  // last one: the workers go on from the first.
  take(job) {
    return this.queues[job].pop();
  }

  #send() {
    for (let n = 0; n < JOBS_PER_WORKER; n++) {
      for (const { worker, sent } of this.workers) {
        if (sent.length > n) continue;
        const next = this.queues.parse.shift() ?? this.queues.write.shift();
        if (!next) return;
        sent.push(next);
        worker.postMessage({ job: next.job, input: next.input });
      }
    }
  }

  // One worker that fails is enough to stop the build
  #fail(error) {
    this.error ??= error;
    const { parse, write } = this.queues;
    const sent = this.workers.flatMap((worker) => worker.sent.splice(0));
    for (const { reject } of [...sent, ...parse.splice(0), ...write.splice(0)]) reject(this.error);
  }

  close() {
    return Promise.all(this.workers.map(({ worker }) => worker.terminate()));
  }
}
