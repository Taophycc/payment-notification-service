import { Resend } from "resend";
import { env } from "../config/env";
import { db } from "../db/index";
import { notifications } from "../db/schema";
import { and, eq } from "drizzle-orm";
import { paymentConfirmationTemplate } from "../templates/paymentConfirmation";
import { PaystackWebhookInput } from "../validators/webhook.validator";

type Notification = typeof notifications.$inferSelect;

const resend = new Resend(env.RESEND_API_KEY);

const markSent = async (notificationId: string): Promise<void> => {
  await db
    .update(notifications)
    .set({ status: "sent", sentAt: new Date() })
    .where(eq(notifications.id, notificationId));
};

// Reuses the existing row so a retried job doesn't record a second notification.
const findOrCreateNotification = async (
  body: PaystackWebhookInput,
  transactionId: string,
): Promise<Notification> => {
  const [existing] = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.paymentId, transactionId),
        eq(notifications.type, "payment_confirmation"),
      ),
    )
    .orderBy(notifications.createdAt)
    .limit(1);

  if (existing) return existing;

  const created: Notification[] = await db
    .insert(notifications)
    .values({
      paymentId: transactionId,
      type: "payment_confirmation",
      status: "pending",
      message: `Payment of ${body.data.amount / 100} ${body.data.currency} confirmed`,
    })
    .returning();

  if (!created[0]) {
    throw new Error("Failed to create notification record");
  }

  return created[0];
};

/**
 * Sends the confirmation email at most once per transaction. Returns false when
 * it had already been sent. Throws when sending fails, so the job is retried.
 */
export const sendPaymentNotification = async (
  body: PaystackWebhookInput,
  transactionId: string,
): Promise<boolean> => {
  const notification = await findOrCreateNotification(body, transactionId);

  if (notification.status === "sent") return false;

  if (env.NODE_ENV === "loadtest") {
    await markSent(notification.id);
    return true;
  }

  const html = paymentConfirmationTemplate({
    firstName: body.data.customer.first_name ?? "Customer",
    amount: body.data.amount / 100,
    currency: body.data.currency,
    reference: body.data.reference,
    // Fixed per notification: Resend rejects a reused idempotency key if the
    // email content differs between attempts.
    date: notification.createdAt.toLocaleDateString("en-NG", { timeZone: "Africa/Lagos" }),
  });

  try {
    // The SDK reports API failures through `error` rather than by throwing.
    const { error } = await resend.emails.send(
      {
        from: "onboarding@resend.dev",
        to: env.NODE_ENV === "production" ? body.data.customer.email : env.TEST_EMAIL!,
        subject: "Payment Confirmed",
        html,
      },
      { idempotencyKey: `payment-confirmation/${transactionId}` },
    );

    if (error) {
      throw new Error(`Resend rejected the email: ${error.message}`);
    }
  } catch (err) {
    await db
      .update(notifications)
      .set({ status: "failed" })
      .where(eq(notifications.id, notification.id));
    throw err;
  }

  await markSent(notification.id);
  return true;
};
