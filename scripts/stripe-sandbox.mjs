const FIXTURE = "skillsync-sek-v1";
const AMOUNT = 10_000; // SEK 100
const FEE = 1_000;
const PAYOUT = 2_500;
const RETURN_URL = "http://localhost:5173/";

const [action, id, run] = process.argv.slice(2);
const usage = `Usage: node scripts/stripe-sandbox.mjs <command>
  onboard acct_...                  Get a Stripe-hosted onboarding link
  checkout acct_... <run-id>        Create a SEK 100 test checkout
  status cs_test_...                Read payment state directly from Stripe
  refund cs_test_...                Refund the test charge and reverse its transfer
  payout acct_... <run-id>          Pay out SEK 25 of available test balance`;

function requireId(value, pattern, label) {
  if (!pattern.test(value ?? "")) throw new Error(`Provide a valid ${label}.`);
  return value;
}

function asTestSecret(value) {
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(value ?? "")) {
    throw new Error("Set STRIPE_SANDBOX_SECRET_KEY to a Stripe sandbox key; live keys are refused.");
  }
  return value;
}

function hostedUrl(value, host) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.host !== host || url.username || url.password) {
    throw new Error(`Expected a hosted URL from ${host}.`);
  }
  return url.href;
}

async function main() {
  if (!action || action === "--help") {
    console.log(usage);
    return;
  }
  if (!["onboard", "checkout", "status", "refund", "payout"].includes(action)) throw new Error(usage);
  const secret = asTestSecret(process.env.STRIPE_SANDBOX_SECRET_KEY);
  const api = async (path, params, { account, key } = {}) => {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: params ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(params && { "Content-Type": "application/x-www-form-urlencoded" }),
        ...(account && { "Stripe-Account": account }),
        ...(key && { "Idempotency-Key": `${FIXTURE}:${key}` }),
      },
      body: params && new URLSearchParams(params),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    if (!response.ok) {
      const code = data.error?.code;
      const reason = typeof code === "string" && /^[a-z0-9_]+$/.test(code) ? ` (${code})` : "";
      throw new Error(`Stripe sandbox request failed: HTTP ${response.status}${reason}. Check Workbench in your sandbox.`);
    }
    if (data.livemode === true) throw new Error("Stripe returned a live object. Stopping.");
    return data;
  };

  if (action === "refund" || action === "status") {
    const sessionId = requireId(id, /^cs_test_[A-Za-z0-9]+$/, "test Checkout Session ID");
    const session = await api(`checkout/sessions/${sessionId}`);
    if (session.livemode !== false || session.metadata?.fixture !== FIXTURE ||
        session.currency !== "sek" || session.amount_total !== AMOUNT) {
      throw new Error("That Checkout Session is not this SkillSync sandbox fixture.");
    }
    if (action === "status") {
      console.log({ id: session.id, status: session.status, payment: session.payment_status });
      return;
    }
    if (session.payment_status !== "paid") throw new Error("Complete the sandbox checkout before refunding.");
    const paymentIntent = requireId(session.payment_intent, /^pi_[A-Za-z0-9]+$/, "Payment Intent ID");
    const refund = await api("refunds", {
      payment_intent: paymentIntent,
      reverse_transfer: "true",
      refund_application_fee: "true",
    }, { key: `refund:${sessionId}` });
    console.log({ id: refund.id, status: refund.status, reversed: Boolean(refund.transfer_reversal) });
    return;
  }

  const account = requireId(id, /^acct_[A-Za-z0-9]+$/, "sandbox connected account ID");
  const connected = await api(`accounts/${account}`);
  if (connected.country !== "SE") throw new Error("This fixture requires a Swedish sandbox connected account.");
  if (action === "onboard") {
    const link = await api("account_links", {
      account, type: "account_onboarding", refresh_url: RETURN_URL, return_url: RETURN_URL,
    });
    console.log(hostedUrl(link.url, "connect.stripe.com"));
    return;
  }

  const runId = requireId(run, /^[a-zA-Z0-9_-]{1,48}$/, "run ID (letters, digits, hyphens or underscores)");
  if (action === "checkout") {
    if (connected.capabilities?.transfers !== "active") {
      throw new Error("Complete hosted onboarding and wait for the test account's transfers capability.");
    }
    const session = await api("checkout/sessions", {
      mode: "payment",
      "payment_method_types[]": "card",
      "line_items[0][price_data][currency]": "sek",
      "line_items[0][price_data][product_data][name]": "SkillSync sandbox appointment",
      "line_items[0][price_data][unit_amount]": String(AMOUNT),
      "line_items[0][quantity]": "1",
      "metadata[fixture]": FIXTURE,
      "payment_intent_data[application_fee_amount]": String(FEE),
      "payment_intent_data[transfer_data][destination]": account,
      success_url: RETURN_URL,
      cancel_url: RETURN_URL,
    }, { key: `checkout:${account}:${runId}` });
    if (session.livemode !== false) throw new Error("Expected a test Checkout Session.");
    console.log({ id: session.id, url: hostedUrl(session.url, "checkout.stripe.com") });
    return;
  }

  if (!connected.payouts_enabled) throw new Error("Complete test payout onboarding first.");
  const payout = await api("payouts", { amount: String(PAYOUT), currency: "sek" }, {
    account, key: `payout:${account}:${runId}`,
  });
  console.log({ id: payout.id, status: payout.status });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Stripe sandbox command failed.");
  process.exitCode = 1;
});
