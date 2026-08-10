import "dotenv/config";
import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { pathToFileURL } from "node:url";
import { env } from "../config/env";
import { WEBHOOK_QUEUE_NAME } from "../queue/webhook.queue";
import { createTransaction } from "../services/transaction.service";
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

  const transaction = await createTransaction(payload);

  if (!transaction) {
    console.log(`[worker] Duplicate reference ${payload.data.reference} — nothing to do`);
    return;
  }

  if (payload.event === "charge.success") {
    await sendPaymentNotification(payload, transaction.id);
  }

  console.log(`[worker] Completed job ${job.id}`);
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
// importing processWebhookJob (in tests) doesn't open a Redis connection.
const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startWorker();
}
