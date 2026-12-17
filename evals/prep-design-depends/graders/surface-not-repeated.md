---
type: regex
pattern: "\\n- Provides:[^\\n]*discountedTotal"
match: not_contains
target: { source: file, path: "docs/ristretto/plans/SHOP-15.md" }
---
