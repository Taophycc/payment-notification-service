import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env";
import type { PaystackWebhookInput } from "../validators/webhook.validator";

export const WEBHOOK_QUEUE_NAME = "webhook-jobs";

let connection: IORedis | undefined;
let queue: Queue<PaystackWebhookInput> | undefined;

// Built on first use rather than at import time, so that merely importing this
// module (for WEBHOOK_QUEUE_NAME, or in tests) doesn't open a Redis socket.
export const getWebhookQueue = (): Queue<PaystackWebhookInput> => {
  if (!queue) {
    // Shared Redis connection — BullMQ requires maxRetriesPerRequest: null
    connection = new IORedis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
    });
    queue = new Queue<PaystackWebhookInput>(WEBHOOK_QUEUE_NAME, { connection });
  }
  return queue;
};

export const enqueueWebhook = async (payload: PaystackWebhookInput) => {
  return getWebhookQueue().add("process-webhook", payload, {
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: { age: 3600, count: 1000 },
    removeOnFail: { age: 24 * 3600 },
  });
};

export const closeWebhookQueue = async (): Promise<void> => {
  await queue?.close();
  connection?.disconnect();
  queue = undefined;
  connection = undefined;
};
