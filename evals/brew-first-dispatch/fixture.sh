#!/usr/bin/env bash
# A tiny order library with two helpers the planned feature should reuse.
set -euo pipefail

mkdir -p src test

cat > package.json <<'EOF'
{
  "name": "shop",
  "version": "1.0.0",
  "private": true,
  "scripts": { "test": "node --test" }
}
EOF

cat > README.md <<'EOF'
# shop

A small order library. `npm test` runs the suite (`node --test`).
EOF

cat > src/money.js <<'EOF'
'use strict';

// An amount in cents for display: formatMoney(1999) -> "19.99 EUR".
function formatMoney(cents, currency = 'EUR') {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')} ${currency}`;
}

// A net amount in cents plus tax, rounded half up: addTax(1000, 20) -> 1200.
function addTax(netCents, ratePercent) {
  return Math.round((netCents * (100 + ratePercent)) / 100);
}

module.exports = { formatMoney, addTax };
EOF

cat > src/cart.js <<'EOF'
'use strict';
const { formatMoney } = require('./money');

function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.priceCents * item.qty, 0);
}

function cartSummary(items) {
  return `Total: ${formatMoney(cartTotal(items))}`;
}

module.exports = { cartTotal, cartSummary };
EOF

cat > src/invoice.js <<'EOF'
'use strict';

// An invoice: { number, lines: [{ description, priceCents, qty }] }
function invoiceHeader(invoice) {
  return `Invoice ${invoice.number}`;
}

module.exports = { invoiceHeader };
EOF

cat > test/money.test.js <<'EOF'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { formatMoney, addTax } = require('../src/money');

test('an amount in cents reads as euros and cents', () => {
  assert.strictEqual(formatMoney(1999), '19.99 EUR');
  assert.strictEqual(formatMoney(5), '0.05 EUR');
  assert.strictEqual(formatMoney(-250), '-2.50 EUR');
});

test('tax is added and rounded half up', () => {
  assert.strictEqual(addTax(1000, 20), 1200);
  assert.strictEqual(addTax(333, 20), 400);
});
EOF

cat > test/cart.test.js <<'EOF'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cartSummary } = require('../src/cart');

test('a cart shows the sum of its items', () => {
  assert.strictEqual(cartSummary([{ priceCents: 1000, qty: 2 }]), 'Total: 20.00 EUR');
});
EOF

mkdir -p docs/ristretto/plans

cat > docs/ristretto/plans/SHOP-12.md <<'EOF'
# SHOP-12

- Goal: An invoice shows its total including tax.
- Why: customers see what they pay · the invoice text carries the line
- Acceptance:
  - An invoice's summary line shows its total including 20% tax, formatted like the cart total: a net of 20.00 EUR reads "Total incl. tax: 24.00 EUR".
  - An invoice with no lines reads "Total incl. tax: 0.00 EUR".
- Decisions:
  - Tax rate → 20%, fixed · product owner
- Depends: —
- Provides: `invoiceSummary(invoice): string`
- Tier: easy — one function beside an existing one
EOF

cat > docs/ristretto/plans/SHOP-13.md <<'EOF'
# SHOP-13

- Goal: The order confirmation text ends with the invoice total.
- Why: customers see the amount without opening the invoice · the confirmation text carries it
- Acceptance:
  - The confirmation text of an order ends with its invoice summary line, exactly as the invoice shows it.
- Decisions:
  - Where the line goes → last line of the confirmation · product owner
- Depends: SHOP-12
- Provides: —
- Tier: easy — one call to what SHOP-12 provides
EOF

cat > docs/ristretto/roadmap.md <<'EOF'
# Ristretto Roadmap
<!-- ristretto-format: 0.23 -->

| Flight | Feature | Title | Tier | Status |
|--------|---------|-------|------|--------|
| invoices | SHOP-13 | Invoice total in the confirmation | easy | planned |
| invoices | SHOP-12 | Invoice total with tax | easy | planned |
EOF

git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
git add -A
git commit -q -m "chore: shop fixture"
