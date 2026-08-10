import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";

import { buildApp } from "../src/app.js";
import { getWebhookQueue } from "../src/queue/webhook.queue.js";

const webhookQueue = getWebhookQueue();

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await webhookQueue.close();   // release the Redis connection
});

beforeEach(async () => {
  // Clear the queue before every test so we're asserting fresh state.
  await webhookQueue.obliterate({ force: true });
});

const buildPayload = () => ({
  event: "charge.success",
  data: {
    reference: "test-ref-12345",
    amount: 50000,
    currency: "NGN",
    status: "success",
    customer: {
      email: "customer@example.com",
      first_name: "Test",
    },
  },
});

const sign = (body: string) =>
  crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY!).update(body).digest("hex");

const WEBHOOK_URL = "/api/webhook";

describe("POST /api/webhook — controller behavior", () => {
  it("enqueues a job and returns 200 for a valid signed webhook", async () => {
    const body = JSON.stringify(buildPayload());

    const response = await app.inject({
      method: "POST",
      url: WEBHOOK_URL,
      headers: {
        "x-paystack-signature": sign(body),
        "content-type": "application/json",
      },
      payload: body,
    });

    expect(response.statusCode).toBe(200);

    const jobs = await webhookQueue.getJobs(["waiting", "delayed"]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].data.event).toBe("charge.success");
    expect(jobs[0].data.data.reference).toBe("test-ref-12345");
  });

  it("returns 401 and enqueues nothing for an invalid signature", async () => {
    const body = JSON.stringify(buildPayload());

    const response = await app.inject({
      method: "POST",
      url: WEBHOOK_URL,
      headers: {
        "x-paystack-signature": "deadbeef",
        "content-type": "application/json",
      },
      payload: body,
    });

    expect(response.statusCode).toBe(401);

    const jobs = await webhookQueue.getJobs(["waiting", "delayed"]);
    expect(jobs).toHaveLength(0);
  });

  it("returns 200 but does not enqueue for non-charge events", async () => {
    const payload = { ...buildPayload(), event: "subscription.create" };
    const body = JSON.stringify(payload);

    const response = await app.inject({
      method: "POST",
      url: WEBHOOK_URL,
      headers: {
        "x-paystack-signature": sign(body),
        "content-type": "application/json",
      },
      payload: body,
    });

    expect(response.statusCode).toBe(200);

    const jobs = await webhookQueue.getJobs(["waiting", "delayed"]);
    expect(jobs).toHaveLength(0);
  });
});