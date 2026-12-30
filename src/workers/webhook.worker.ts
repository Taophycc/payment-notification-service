import "dotenv/config";
import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { env } from "../config/env";
import { registry, jobsProcessed, jobDuration, queueDepth } from "../metrics/index";
import { WEBHOOK_QUEUE_NAME, getWebhookQueue } from "../queue/webhook.queue";
import { createTransaction, getTransactionByReference } from "../services/transaction.service";
import { sendPaymentNotification } from "../services/notification.service";
import type { PaystackWebhookInput } from "../validators/webhook.validator";
import { getErrorMessage } from "../utils/errors";

const CHARGE_EVENTS = ["charge.success", "charge.failed", "charge.pending"];

export const processWebhookJob = async (job: Job<PaystackWebhookInput>): Promise<void> => {
  const payload = job.data;
  console.log(`[worker] Processing job ${job.id} — ${payload.event} / ${payload.data.reference}`);

  if (!CHARGE_EVENTS.includes(payload.event)) {
    console.log(`[worker] Skipping non-charge event: ${payload.event}`);
    return;
  }

  const stopTimer = jobDuration.startTimer({ event: payload.event });

  try {
    const created = await createTransaction(payload);
    // An existing row is either a duplicate webhook or a retry of a job that
    // saved the transaction but failed to send the email.
    const transaction = created ?? (await getTransactionByReference(payload.data.reference));

    let emailSent = false;
    if (payload.event === "charge.success" && transaction?.status === "success") {
      emailSent = await sendPaymentNotification(payload, transaction.id);
    }

    if (!created && !emailSent) {
      console.log(`[worker] Duplicate reference ${payload.data.reference} — nothing to do`);
      jobsProcessed.inc({ event: payload.event, outcome: "duplicate" });
      return;
    }

    jobsProcessed.inc({ event: payload.event, outcome: "completed" });
    console.log(`[worker] Completed job ${job.id}`);
  } catch (err) {
    jobsProcessed.inc({ event: payload.event, outcome: "failed" });
    console.error(`[worker] Error processing job ${job.id}:`, getErrorMessage(err));
    throw err; // Re-throw to let BullMQ handle retries and failure logging
  } finally {
    stopTimer();
  }
};

// Refreshed on each scrape rather than via the gauge's `collect` hook, so the
// metrics module stays free of a dependency on the queue.
const refreshQueueDepth = async (): Promise<void> => {
  const counts = await getWebhookQueue().getJobCounts("waiting", "active", "delayed", "failed");
  queueDepth.set({ state: "waiting" }, counts.waiting);
  queueDepth.set({ state: "active" }, counts.active);
  queueDepth.set({ state: "delayed" }, counts.delayed);
  queueDepth.set({ state: "failed" }, counts.failed);
};

export const startMetricsServer = () => {
  const port = Number(process.env.WORKER_METRICS_PORT ?? 9100);

  const server = http.createServer((req, res) => {
    if (req.url !== "/metrics") {
      res.writeHead(404);
      res.end();
      return;
    }

    refreshQueueDepth()
      .then(() => registry.metrics())
      .then((body) => {
        res.writeHead(200, { "Content-Type": registry.contentType });
        res.end(body);
      })
      .catch((err: unknown) => {
        console.error("[worker] Failed to render metrics:", getErrorMessage(err));
        res.writeHead(500);
        res.end();
      });
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`[worker] Metrics on :${port}/metrics`);
  });

  return server;
};

export const startWorker = () => {
  const connection = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker<PaystackWebhookInput>(WEBHOOK_QUEUE_NAME, processWebhookJob, {
    connection,
    concurrency: 5,
  });

  worker.on("completed", (job) => {
    console.log(`[worker] ✓ Job ${job.id} done`);
  });

  worker.on("failed", (job, err) => {
    console.error(`[worker] ✗ Job ${job?.id} failed:`, getErrorMessage(err));
  });

  console.log(`[worker] Started, listening on queue "${WEBHOOK_QUEUE_NAME}"`);

  return worker;
};

// Only boot the worker when this file is the process entrypoint, so that
// importing processWebhookJob (in tests) doesn't open a Redis connection or
// bind the metrics port.
const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startWorker();
  startMetricsServer();
}
