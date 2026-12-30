import { Resend } from "resend";
import { env } from "../config/env";
import { db } from "../db/index";
import { notifications } from "../db/schema";
import { eq } from "drizzle-orm";
import { paymentConfirmationTemplate } from "../templates/paymentConfirmation";
import { PaystackWebhookInput } from "../validators/webhook.validator";
import { getErrorMessage } from "../utils/errors";

type Notification = typeof notifications.$inferSelect;

const resend = new Resend(env.RESEND_API_KEY);

export const sendPaymentNotification = async (
  body: PaystackWebhookInput,
  transactionId: string,
): Promise<void> => {
  const notifications_result: Notification[] = await db
    .insert(notifications)
    .values({
      paymentId: transactionId,
      type: "payment_confirmation",
      status: "pending",
      message: `Payment of ${body.data.amount / 100} ${body.data.currency} confirmed`,
    })
    .returning();

  const notification: Notification | undefined = notifications_result[0];

  if (!notification) {
    throw new Error("Failed to create notification record");
  }

  const html = paymentConfirmationTemplate({
    firstName: body.data.customer.first_name ?? "Customer",
    amount: body.data.amount / 100,
    currency: body.data.currency,
    reference: body.data.reference,
    date: new Date().toLocaleDateString("en-NG", { timeZone: "Africa/Lagos" }),
  });

  if (env.NODE_ENV === "loadtest") {
    await db
      .update(notifications)
      .set({ status: "sent", sentAt: new Date() })
      .where(eq(notifications.id, notification.id));
    return;
  }

  try {
    await resend.emails.send({
      from: "onboarding@resend.dev",
      to: env.NODE_ENV === "production" ? body.data.customer.email : env.TEST_EMAIL!,
      subject: "Payment Confirmed",
      html,
    });

    await db
      .update(notifications)
      .set({ status: "sent", sentAt: new Date() })
      .where(eq(notifications.id, notification.id));
  } catch (err) {
    await db
      .update(notifications)
      .set({ status: "failed" })
      .where(eq(notifications.id, notification.id));

    console.error("Failed to send notification email:", getErrorMessage(err));
  }
};
