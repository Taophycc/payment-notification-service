import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { Job } from "bullmq";

// Mock the notification service so we don't hit Resend.
vi.mock("../src/services/notification.service.js", () => ({
  sendPaymentNotification: vi.fn().mockResolvedValue(undefined),
}));

import { processWebhookJob } from "../src/workers/webhook.worker.js";
import { sendPaymentNotification } from "../src/services/notification.service.js";
import { db } from "../src/db/index.js";
import { transactions } from "../src/db/schema.js";
import type { PaystackWebhookInput } from "../src/validators/webhook.validator.js";

beforeAll(async () => {
  // No app to build here. This test doesn't touch HTTP.
});

afterAll(async () => {
  // Close the DB pool so Vitest exits cleanly.
  // (If your db module doesn't export the pool, skip this — Vitest will still exit.)
});

beforeEach(async () => {
  await db.execute(sql`TRUNCATE transactions, notifications RESTART IDENTITY CASCADE`);
  vi.clearAllMocks();
});

// Helper — build a fake Job with the shape BullMQ passes to processors.
const buildJob = (payload: PaystackWebhookInput): Job<PaystackWebhookInput> => {
  return {
    id: "test-job",
    name: "process-webhook",
    data: payload,
  } as Job<PaystackWebhookInput>;
};

const buildPayload = (
  overrides: Partial<PaystackWebhookInput["data"]> = {},
  event: PaystackWebhookInput["event"] = "charge.success",
): PaystackWebhookInput => ({
  event,
  data: {
    reference: "worker-ref-1",
    amount: 50000,
    currency: "NGN",
    status: "success",
    customer: {
      email: "customer@example.com",
      first_name: "Test",
    },
    ...overrides,
  },
});

describe("processWebhookJob — worker behavior", () => {
  it("inserts a transaction and sends notification for charge.success", async () => {
    await processWebhookJob(buildJob(buildPayload()));

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].paystackReference).toBe("worker-ref-1");
    expect(rows[0].amount).toBe(50000);
    expect(rows[0].status).toBe("success");

    expect(sendPaymentNotification).toHaveBeenCalledOnce();
  });

  it("inserts a transaction but does NOT notify for charge.failed", async () => {
    await processWebhookJob(
      buildJob(buildPayload({ status: "failed" }, "charge.failed")),
    );

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("failed");

    expect(sendPaymentNotification).not.toHaveBeenCalled();
  });

  it("is idempotent — same reference twice produces one row", async () => {
    const job = buildJob(buildPayload({ reference: "dup-ref" }));

    await processWebhookJob(job);
    await processWebhookJob(job);

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(1);
  });

  it("skips non-charge events entirely", async () => {
    const payload = { ...buildPayload(), event: "subscription.create" };

    await processWebhookJob(buildJob(payload));

    const rows = await db.select().from(transactions);
    expect(rows).toHaveLength(0);

    expect(sendPaymentNotification).not.toHaveBeenCalled();
  });
});