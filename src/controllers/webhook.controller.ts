import { FastifyRequest, FastifyReply } from "fastify";
import { webhooksReceived } from "../metrics/index.js";
import verifySignature from "../services/webhook.service";
import { enqueueWebhook } from "../queue/webhook.queue";
import { paystackWebhookSchema } from "../validators/webhook.validator";

const chargeEvents = ["charge.success", "charge.failed", "charge.pending"];


export const handleWebhook = async (req: FastifyRequest, reply: FastifyReply) => {
  if (!verifySignature(req.rawBody, req.headers["x-paystack-signature"] as string | undefined)) {
    webhooksReceived.inc({ event: "unknown", outcome: "invalid_signature" });
    req.log.warn({ msg: "Invalid signature detected", ip: req.ip });
    return reply.status(401).send({ message: "Invalid signature" });
  }

  const parsed = paystackWebhookSchema.safeParse(req.body);

  if (!parsed.success) {
    webhooksReceived.inc({ event: "unknown", outcome: "malformed" });
    req.log.warn({ msg: "Invalid webhook delivery" });
    return reply.status(200).send({ received: true });
  }

  const body = parsed.data;

  if (!chargeEvents.includes(body.event)) {
    webhooksReceived.inc({ event: body.event, outcome: "ignored" });
    req.log.info({ event: body.event, msg: "Ignoring non-charge event" });
    return reply.status(200).send({ received: true });
  }

  const job = await enqueueWebhook(body);
  webhooksReceived.inc({ event: body.event, outcome: "enqueued" });

  req.log.info({
    jobId: job.id,
    event: body.event,
    reference: body.data.reference,
    amount: body.data.amount,
    currency: body.data.currency,
    msg: "Webhook enqueued for processing",
  });

  return reply.status(200).send({ received: true });
};
