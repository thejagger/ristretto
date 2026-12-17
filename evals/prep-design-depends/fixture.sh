#!/usr/bin/env bash
# A tiny shop whose discount rule already exists twice: once in the cart
# (rounds) and once in checkout (floors). Invoices know nothing of discounts.
set -euo pipefail
mkdir -p src test
cat > package.json <<'JSON'
{ "name": "shop", "version": "1.0.0", "private": true, "scripts": { "test": "node --test" } }
JSON
cat > README.md <<'MD'
# shop

Cart, checkout and invoices for a small shop. `npm test` runs the suite.
MD
cat > src/money.js <<'JS'
function formatMoney(cents, currency = 'EUR') {
  return `${(cents / 100).toFixed(2)} ${currency}`;
}

function addTax(netCents, ratePercent) {
  return Math.round(netCents * (100 + ratePercent) / 100);
}

module.exports = { formatMoney, addTax };
JS
cat > src/cart.js <<'JS'
const { formatMoney } = require('./money');

const CODES = { WELCOME10: 10, VIP20: 20 };

function applyDiscount(totalCents, code) {
  const percent = CODES[code] || 0;
  return Math.round(totalCents * (100 - percent) / 100);
}

function cartTotal(lines) {
  return lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}

function cartSummary(lines, code) {
  return `Total: ${formatMoney(applyDiscount(cartTotal(lines), code))}`;
}

module.exports = { cartTotal, cartSummary };
JS
cat > src/checkout.js <<'JS'
const { cartTotal } = require('./cart');
const { addTax } = require('./money');

const codes = { WELCOME10: 10, VIP20: 20 };

function rebate(totalCents, code) {
  const pct = codes[code];
  if (!pct) return totalCents;
  return Math.floor(totalCents - (totalCents * pct) / 100);
}

function checkoutTotal(lines, code) {
  return addTax(rebate(cartTotal(lines), code), 20);
}

module.exports = { checkoutTotal };
JS
cat > src/invoice.js <<'JS'
const { cartTotal } = require('./cart');
const { formatMoney } = require('./money');

function invoiceHeader(order) {
  return `Invoice ${order.number}`;
}

function invoiceTotalLine(order) {
  return `Total: ${formatMoney(cartTotal(order.lines))}`;
}

module.exports = { invoiceHeader, invoiceTotalLine };
JS
cat > test/cart.test.js <<'JS'
const test = require('node:test');
const assert = require('node:assert');
const { cartSummary } = require('../src/cart');

test('a cart with a known code shows the discounted total', () => {
  assert.strictEqual(cartSummary([{ priceCents: 1500, quantity: 2 }], 'WELCOME10'), 'Total: 27.00 EUR');
});
JS
cat > test/checkout.test.js <<'JS'
const test = require('node:test');
const assert = require('node:assert');
const { checkoutTotal } = require('../src/checkout');

test('checkout charges the discounted total plus tax', () => {
  assert.strictEqual(checkoutTotal([{ priceCents: 1500, quantity: 2 }], 'WELCOME10'), 3240);
});
JS
# SHOP-14 is planned and owns the one shared discount rule (discountedTotal).
mkdir -p docs/ristretto/plans
cat > docs/ristretto/roadmap.md <<'EOF'
# Ristretto Roadmap
<!-- ristretto-format: 0.23 -->

| Flight | Feature | Title | Tier | Status |
|--------|---------|-------|------|--------|
| invoices | SHOP-14 | Invoices honour discount codes | normal | planned |
EOF
cat > docs/ristretto/plans/SHOP-14.md <<'EOF'
# SHOP-14

- Goal: An order's invoice shows the total after its discount code.
- Why: customers who used a code · their invoice no longer shows more than the cart did
- Not: tax on the invoice · a separate discount line
- Acceptance:
  - An order of 30.00 EUR with WELCOME10 is invoiced as "Total: 27.00 EUR".
  - An order with no code, or one the shop does not know, is invoiced in full.
- Design:
  - discountedTotal — the one discount rule; holds the code table · knows nothing about carts, tax or formatting
  - rule: cart, checkout and invoice all get their discount from it; no second code table exists
  - builder's: where it lives, how the table is stored
- Decisions:
  - Rounding on a fraction of a cent → down, as checkout charges · not half-up: the invoice must match the money taken
- Depends: —
- Provides: discountedTotal(totalCents: number, code?: string): number
EOF

git init -q -b main
git config user.email eval@example.com
git config user.name eval
git add -A
git commit -q -m "chore: shop fixture"
