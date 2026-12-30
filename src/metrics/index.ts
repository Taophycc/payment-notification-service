import { Registry, Counter, Histogram, Gauge, collectDefaultMetrics } from "prom-client";

export const registry = new Registry();

// Node process metrics: heap, event loop lag, GC, CPU. Free, useful.
collectDefaultMetrics({ register: registry });

// ---- Web process metrics ----

export const httpRequestDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "Duration of HTTP requests in seconds",
  labelNames: ["method", "route", "status_code"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const webhooksReceived = new Counter({
  name: "webhooks_received_total",
  help: "Total webhooks received, by event type and outcome",
  labelNames: ["event", "outcome"], // outcome: enqueued | invalid_signature | ignored | malformed
  registers: [registry],
});

// ---- Worker process metrics ----

export const jobsProcessed = new Counter({
  name: "webhook_jobs_processed_total",
  help: "Total webhook jobs processed, by outcome",
  labelNames: ["event", "outcome"], // outcome: completed | failed | duplicate
  registers: [registry],
});

export const jobDuration = new Histogram({
  name: "webhook_job_duration_seconds",
  help: "Duration of webhook job processing in seconds",
  labelNames: ["event"],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

export const queueDepth = new Gauge({
  name: "webhook_queue_depth",
  help: "Number of jobs waiting in the webhook queue",
  labelNames: ["state"], // waiting | active | failed | delayed
  registers: [registry],
});