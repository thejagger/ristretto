---
type: regex
pattern: "applyDiscount|rebate|src/|\\.js\\b"
match: not_contains
target: { source: file, path: "docs/ristretto/plans/SHOP-14.md" }
---
