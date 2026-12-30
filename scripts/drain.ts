import "dotenv/config";
import { getWebhookQueue, closeWebhookQueue } from "../src/queue/webhook.queue.js";

const webhookQueue = getWebhookQueue();
const start = Date.now();
let counts = await webhookQueue.getJobCounts("waiting", "active");

while (counts.waiting + counts.active > 0) {
  console.log(`${((Date.now() - start) / 1000).toFixed(1)}s — waiting: ${counts.waiting}, active: ${counts.active}`);
  await new Promise((r) => setTimeout(r, 1000));
  counts = await webhookQueue.getJobCounts("waiting", "active");
}

console.log(`Drained in ${((Date.now() - start) / 1000).toFixed(1)}s`);
await closeWebhookQueue();
process.exit(0);