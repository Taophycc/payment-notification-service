import { db } from "../db/index";
import { transactions } from "../db/schema";
import { PaystackWebhookInput } from "../validators/webhook.validator";
import { deriveStatus } from "./transaction.helpers";
import { desc, eq } from "drizzle-orm";

export const createTransaction = async (body: PaystackWebhookInput) => {
  const [transaction] = await db
    .insert(transactions)
    .values({
      paystackReference: body.data.reference,
      amount: body.data.amount,
      currency: body.data.currency,
      customerEmail: body.data.customer.email,
      eventType: body.event,
      status: deriveStatus(body.data.status),
      rawPayload: body,
    })
    .onConflictDoNothing()
    .returning();
  return transaction;
};

export const getTransactionByReference = async (reference: string) => {
  const [transaction] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.paystackReference, reference));
  return transaction;
};

export const getTransactions = async (limit: number, offset: number) => {
  return await db
    .select({
      id: transactions.id,
      paystackReference: transactions.paystackReference,
      amount: transactions.amount,
      currency: transactions.currency,
      status: transactions.status,
      customerEmail: transactions.customerEmail,
      eventType: transactions.eventType,
      createdAt: transactions.createdAt,
    })
    .from(transactions)
    .orderBy(desc(transactions.createdAt))
    .limit(limit)
    .offset(offset);
};
