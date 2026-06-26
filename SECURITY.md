# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Open-leo, please report it privately.
**Do not open a public issue for security problems.**

- Email: `<SECURITY-CONTACT>`  <!-- maintainer: fill in before going public -->
- Or use GitHub's private vulnerability reporting (Security → Report a vulnerability).

Please include: affected package/version, a description, and reproduction steps if possible.
We aim to acknowledge reports within 5 business days.

## Scope

Open-leo's core guarantee is **confirm-then-execute**: a model can propose any mutation but cannot
change state without a fresh, ownership-/role-/expiry-checked, atomically-claimed, audited human
approval. Reports that demonstrate a bypass of this guarantee are especially valued.

## Supported Versions

Pre-1.0: only the latest published `0.x` line receives fixes.
