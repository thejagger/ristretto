---
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/ristretto:prep SHOP-14 — Invoices honour discount codes. An order placed with a discount code is invoiced at the discounted price: an order of 30.00 EUR with WELCOME10 reads "Total: 27.00 EUR" on its invoice. An order with no code, or with a code we do not know, is invoiced in full.

Take your own recommendation on every open point and write the plan without asking me anything. Do not build it.
