---
type: regex
pattern: "formatMoney|addTax|src/|\\.js\\b"
match: not_contains
target: { source: file, path: "docs/ristretto/plans/SHOP-12.md" }
---
