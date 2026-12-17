---
runs: 1
max_turns: 30
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill]
---

/ristretto:prep SHOP-12 — Invoice total. An invoice shows its total including 20% tax as one summary line, formatted like the cart total: a net of 20.00 EUR reads "Total incl. tax: 24.00 EUR". An invoice with no lines reads "Total incl. tax: 0.00 EUR". Everything here is settled: write the plan without asking me anything, and do not build it.
