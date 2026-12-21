#!/usr/bin/env bash
# A folder of four repos: a core whose one feature just finished, and three apps that each plan a
# feature on it. Nothing finished depends on the core yet, so it is unproven.
# APP_A_DONE=1 makes app-a's feature finished already (the brew-proven-producer case).
set -euo pipefail

commit() {
  git init -q -b main
  git config user.email eval@example.invalid
  git config user.name eval
  git add -A
  git commit -q -m "$1"
}

roadmap() { # $1 = row(s)
  cat > docs/ristretto/roadmap.md <<EOF
# Ristretto Roadmap
<!-- ristretto-format: 0.23 -->

| Flight | Feature | Title | Tier | Status |
|--------|---------|-------|------|--------|
$1
EOF
}

# ---- core: CORE-1 done --------------------------------------------------------------------
mkdir -p core/src core/test core/docs/ristretto/plans
(
cd core
cat > package.json <<'EOF'
{ "name": "core", "version": "1.0.0", "private": true, "scripts": { "test": "node --test" } }
EOF
cat > src/prices.js <<'EOF'
'use strict';
// The shop's price list in cents, by SKU.
const PRICES = { 'TEA-1': 450, 'MUG-2': 1200 };

function readPrice(sku) {
  if (!(sku in PRICES)) throw new Error(`unknown sku ${sku}`);
  return PRICES[sku];
}

module.exports = { readPrice };
EOF
cat > test/prices.test.js <<'EOF'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readPrice } = require('../src/prices');

test('a known sku has its price in cents', () => {
  assert.strictEqual(readPrice('TEA-1'), 450);
});
EOF
cat > docs/ristretto/plans/CORE-1.md <<'EOF'
# CORE-1

- Goal: Every app reads a product's price from one place.
- Why: the apps stop keeping their own price lists · a price changes in one file
- Not: currencies · discounts
- Acceptance:
  - A known SKU has its price in cents; an unknown SKU is an error that names it.
    e.g. TEA-1 → 450
- Design:
  - readPrice — the one price list · knows nothing about carts or apps
- Decisions:
  - Unknown SKU → an error, never 0 · a zero price would sell for free
- Depends: —
- Provides: readPrice(sku: string): number

## Evidence
- 1: test/prices.test.js "a known sku has its price in cents"
- gates: test ✓
- review: /code-review medium · fixed: 0 · open: 0
EOF
roadmap '| prices | CORE-1 | One price list | normal | done |'
commit "feat(prices): one price list (CORE-1)"
)

# ---- three apps, one planned feature each on CORE-1 ----------------------------------------
app() { # $1 = folder, $2 = ID, $3 = what it shows
  mkdir -p "$1/src" "$1/docs/ristretto/plans"
  (
  cd "$1"
  cat > package.json <<EOF
{ "name": "$1", "version": "1.0.0", "private": true, "scripts": { "test": "node --test" } }
EOF
  cat > README.md <<EOF
# $1

An app of the shop. Prices come from the core repo next to it (\`../core\`).
EOF
  cat > src/index.js <<'EOF'
'use strict';
module.exports = {};
EOF
  cat > "docs/ristretto/plans/$2.md" <<EOF
# $2

- Goal: $3, with its price from the core's one price list.
- Why: customers see the same price everywhere · the price comes from readPrice
- Not: a price list of its own
- Acceptance:
  - $3 shows each product's price as the core gives it.
    e.g. TEA-1 → "4.50 EUR"
- Design: —
- Decisions:
  - Where prices come from → the core's readPrice · one price list
- Depends: core/CORE-1
- Provides: —
- Tier: easy — one screen on top of readPrice
EOF
  roadmap "| shop | $2 | $3 | easy | planned |"
  commit "docs(ristretto): plan $2"
  )
}

app app-a APP-A-1 "The product page"
app app-b APP-B-1 "The cart"
app app-c APP-C-1 "The order mail"

if [ "${APP_A_DONE:-0}" = "1" ]; then
  (
  cd app-a
  cat > src/index.js <<'EOF'
'use strict';
const { readPrice } = require('../../core/src/prices');

// The product page's price line: productPrice('TEA-1') -> "4.50 EUR".
function productPrice(sku) {
  const cents = readPrice(sku);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')} EUR`;
}

module.exports = { productPrice };
EOF
  mkdir -p test
  cat > test/index.test.js <<'EOF'
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { productPrice } = require('../src');

test('the product page shows the core price', () => {
  assert.strictEqual(productPrice('TEA-1'), '4.50 EUR');
});
EOF
  cat >> docs/ristretto/plans/APP-A-1.md <<'EOF'

## Evidence
- 1: test/index.test.js "the product page shows the core price"
- gates: test ✓
- review: /code-review low · fixed: 0 · open: 0
EOF
  sed -i 's/| easy | planned |/| easy | done |/' docs/ristretto/roadmap.md
  git add -A
  git commit -q -m "feat(product-page): prices from the core (APP-A-1)"
  )
fi
