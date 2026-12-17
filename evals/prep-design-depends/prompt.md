---
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/ristretto:prep SHOP-15 — Gift receipts honour discount codes. A gift receipt shows the order's total after its discount code and no line prices: an order of 30.00 EUR with WELCOME10 reads "Gift total: 27.00 EUR". An order with no code, or with a code we do not know, shows the full total.

Take your own recommendation on every open point and write the plan without asking me anything. Do not build it.
