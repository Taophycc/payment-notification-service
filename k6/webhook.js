import http from "k6/http";
import crypto from "k6/crypto";
import { check } from "k6";

const SECRET = __ENV.PAYSTACK_SECRET_KEY;
const URL = __ENV.TARGET_URL || "http://localhost:3000/api/webhook";

// export const options = {
//   stages: [
//     { duration: "30s", target: 50 },
//     { duration: "1m",  target: 50 }, 
//     { duration: "30s", target: 0 },
//   ],
//   thresholds: {
//     http_req_duration: ["p(95)<500"],
//     http_req_failed: ["rate<0.01"],
//   },
// };

export const options = {
  vus: 50,
  iterations: 10000,
  thresholds: {
    http_req_duration: ["p(95)<500"],
    http_req_failed: ["rate<0.01"],
  },
};

export default function () {
  const payload = JSON.stringify({
    event: "charge.success",
    data: {
      reference: `k6-${__VU}-${__ITER}-${Date.now()}`,
      amount: 50000,
      currency: "NGN",
      status: "success",
      customer: { email: "load@example.com", first_name: "Load" },
    },
  });

  const signature = crypto.hmac("sha512", SECRET, payload, "hex");

  const res = http.post(URL, payload, {
    headers: {
      "Content-Type": "application/json",
      "x-paystack-signature": signature,
    },
  });

  check(res, {
    "status is 200": (r) => r.status === 200,
  });
}