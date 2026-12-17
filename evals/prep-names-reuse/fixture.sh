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

git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
git add -A
git commit -q -m "chore: shop fixture"
