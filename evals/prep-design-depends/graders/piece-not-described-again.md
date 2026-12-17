---
type: regex
pattern: "\\n\\s+- (call: )?`?discountedTotal`?(\\([^\\n]*\\))? —"
match: not_contains
target: { source: file, path: "docs/ristretto/plans/SHOP-15.md" }
---
