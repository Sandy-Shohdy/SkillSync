const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { test } = require('node:test');

const script = join(__dirname, '../../scripts/stripe-sandbox.mjs');
function run(args, key, verifyRequest) {
  const stub = `import assert from 'node:assert/strict';\n` +
    `globalThis.fetch = ${verifyRequest?.toString() ?? '() => assert.fail("Unexpected provider request")'};`;
  return spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(stub)}`, script, ...args,
  ], {
    encoding: 'utf8',
    env: { ...process.env, STRIPE_SANDBOX_SECRET_KEY: key },
  });
}

test('sandbox runner refuses live keys and live session IDs before any network call', () => {
  const liveKey = run(['checkout', 'acct_example', 'first'], 'sk_live_placeholder');
  assert.equal(liveKey.status, 1);
  assert.match(liveKey.stderr, /live keys are refused/);
  const liveSession = run(['refund', 'cs_live_placeholder'], 'sk_test_placeholder');
  assert.equal(liveSession.status, 1);
  assert.match(liveSession.stderr, /test Checkout Session ID/);
});

test('sandbox checkout sends a fixed SEK fixture to the onboarded account with a stable retry key', () => {
  const result = run(['checkout', 'acct_example', 'verify1'], 'sk_test_placeholder', async (url, options) => {
    if (url.endsWith('/accounts/acct_example')) {
      return Response.json({ country: 'SE', capabilities: { transfers: 'active' } });
    }
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(options.body.get('line_items[0][price_data][currency]'), 'sek');
    assert.equal(options.body.get('line_items[0][price_data][unit_amount]'), '10000');
    assert.equal(options.body.get('payment_intent_data[application_fee_amount]'), '1000');
    assert.equal(options.body.get('payment_intent_data[transfer_data][destination]'), 'acct_example');
    assert.equal(options.headers['Idempotency-Key'], 'skillsync-sek-v1:checkout:acct_example:verify1');
    return Response.json({ livemode: false, id: 'cs_test_example', url: 'https://checkout.stripe.com/example' });
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /cs_test_example/);
});

test('sandbox refund reverses the transfer and fee only for the paid SkillSync fixture', () => {
  const args = ['refund', 'cs_test_example'];
  const other = run(args, 'sk_test_placeholder', async (url) => {
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions/cs_test_example');
    return Response.json({ livemode: false, metadata: { fixture: 'another_test' } });
  });
  assert.equal(other.status, 1);
  assert.match(other.stderr, /not this SkillSync sandbox fixture/);

  const matching = run(args, 'sk_test_placeholder', async (url, options) => {
    if (url.endsWith('/checkout/sessions/cs_test_example')) {
      return Response.json({
        livemode: false, metadata: { fixture: 'skillsync-sek-v1' }, currency: 'sek', amount_total: 10000,
        payment_status: 'paid', payment_intent: 'pi_example',
      });
    }
    assert.equal(url, 'https://api.stripe.com/v1/refunds');
    assert.equal(options.body.get('payment_intent'), 'pi_example');
    assert.equal(options.body.get('reverse_transfer'), 'true');
    assert.equal(options.body.get('refund_application_fee'), 'true');
    assert.equal(options.headers['Idempotency-Key'], 'skillsync-sek-v1:refund:cs_test_example');
    return Response.json({ id: 're_example', status: 'succeeded', transfer_reversal: 'trr_example' });
  });
  assert.equal(matching.status, 0, matching.stderr);
  assert.match(matching.stdout, /succeeded/);
});

test('sandbox payout targets the Swedish connected account, not the platform balance', () => {
  const result = run(['payout', 'acct_example', 'payout1'], 'rk_test_placeholder', async (url, options) => {
    if (url.endsWith('/accounts/acct_example')) {
      return Response.json({ country: 'SE', payouts_enabled: true });
    }
    assert.equal(url, 'https://api.stripe.com/v1/payouts');
    assert.equal(options.headers['Stripe-Account'], 'acct_example');
    assert.equal(options.headers['Idempotency-Key'], 'skillsync-sek-v1:payout:acct_example:payout1');
    assert.equal(options.body.get('currency'), 'sek');
    assert.equal(options.body.get('amount'), '2500');
    return Response.json({ livemode: false, id: 'po_example', status: 'pending' });
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /po_example/);
});
