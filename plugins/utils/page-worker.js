// page-worker.js: does the jobs that worker-pool.js sends.
import { parentPort } from "node:worker_threads";
import { JOBS } from "./page-jobs.js";

parentPort.on("message", async ({ job, input }) => {
  parentPort.postMessage(await JOBS[job](input));
});
