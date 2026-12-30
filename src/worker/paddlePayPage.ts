/**
 * The page Paddle's checkout opens on. Paddle.js must run on our own, approved
 * domain; the card details are typed inside Paddle's frame and never reach us.
 */
import { html, raw } from 'hono/html';

/** Safe inside a script element. */
const js = (v: unknown) => raw(JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`));

export const paddlePayPage = (p: { token: string; sandbox: boolean; txn: string; successUrl: string; backUrl: string }) => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Pay for your plan · ChekueIT</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f1f1a;background:#f6f8f7}
main{padding:24px;text-align:center;max-width:360px}
h1{font-size:18px;margin:0 0 8px}p{font-size:14px;line-height:22px;color:#4d5f58;margin:0 0 20px}
a{display:inline-block;padding:10px 20px;border-radius:999px;background:#0b5d47;color:#fff;font-size:14px;font-weight:600;text-decoration:none}
</style>
</head>
<body>
<main>
<h1 id="title">Opening the payment page…</h1>
<p id="text">Paddle handles this payment. Nothing is charged until you confirm it.</p>
<a href="${p.backUrl}">Back to billing</a>
</main>
<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
<script>
(function () {
  var back = ${js(p.backUrl)};
  var paid = false;
  function problem() {
    document.getElementById('title').textContent = 'The payment page did not open';
    document.getElementById('text').textContent = 'Nothing was charged. Turn off any ad blocker for this page and reload it, or go back and try again.';
  }
  if (!window.Paddle) return problem();
  if (${js(p.sandbox)}) Paddle.Environment.set('sandbox');
  Paddle.Initialize({
    token: ${js(p.token)},
    eventCallback: function (e) {
      if (e.name === 'checkout.completed') paid = true;
      if (e.name === 'checkout.error') problem();
      if (e.name === 'checkout.closed' && !paid) location.href = back;
    }
  });
  Paddle.Checkout.open({ transactionId: ${js(p.txn)}, settings: { successUrl: ${js(p.successUrl)}, showAddDiscounts: false } });
})();
</script>
</body>
</html>`;
