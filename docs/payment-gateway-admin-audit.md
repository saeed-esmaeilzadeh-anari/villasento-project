# VillaSento Payment Gateway Audit — December 2026

## Implemented in this change

- The existing admin Settings page now includes a dedicated ZarinPal gateway panel.
- The panel selects Sandbox or Production, enables/disables new gateway requests, configures separate merchant IDs, callback base URL, optional endpoint overrides, timeout, and wallet top-up bounds.
- Gateway credentials are encrypted at rest with AES-256-GCM in the existing SQLite `SystemSetting` store. The admin API returns configured flags only; it never returns plaintext credentials.
- Existing wallet top-up and accommodation booking payment flows continue to use the single existing `FinancialPayment` lifecycle and ZarinPal provider.
- The environment used to create a payment is persisted through the existing gateway classification (`ZARINPAL_SANDBOX` / `ZARINPAL`). Callback verification uses that persisted environment rather than whichever environment the administrator has selected later.
- Disabling the gateway blocks new payment requests but does not prevent verification of an already-created transaction.
- Sandbox callback verification remains server-side and its existing `SANDBOX_SUCCESS` path has no wallet, booking, commission, payout, or revenue side effects.
- The live production hostname rejects Sandbox mode. Hosted Sandbox is permitted only on an explicitly isolated staging deployment with PAYMENT_RUNTIME_ENV=staging, PAYMENT_ALLOW_SANDBOX_IN_STAGING=true, and PAYMENT_STAGING_HOST exactly matching the callback hostname. Never set these flags on the live production deployment.

## Payment entry-point inventory

| Area | Repository status | Payment integration |
|---|---|---|
| Wallet top-up | Existing live application flow | ZarinPal provider, persisted transaction, server verification |
| Accommodation booking payment | Existing live application flow | ZarinPal provider, persisted transaction, server verification |
| Pay booking from wallet | Existing internal ledger flow | Wallet debit; not a gateway checkout |
| Booking refund | Existing internal refund flow | Refund to wallet; not a card refund |
| Property purchase / sale | No complete buyer checkout or seller settlement workflow found in the inspected web app payment service | Not represented as a full property-price payment |
| Owner / agent payout | Payout records exist, but no end-to-end bank transfer workflow is connected to ZarinPal | No automated payout is claimed |
| Paid listing promotion / subscription | No active purchasable package checkout found in the inspected web app payment service | Not activated or fabricated |

## Operational setup

Set a dedicated server-side `PAYMENT_CONFIG_ENCRYPTION_KEY` with at least 32 characters in each deployment before saving credentials from the admin panel. Keep it outside Git and never expose it with a `NEXT_PUBLIC_` prefix. `AUTH_SECRET` (at least 32 characters) is accepted as a fallback, but a dedicated key is recommended.

Local development can use Sandbox. Production hosting must use `ZARINPAL_MODE=production` and a real Production merchant ID; the production guard intentionally prevents switching the live runtime to Sandbox. Configure staging with its own database, callback domain, and Sandbox merchant ID.

The panel's “بررسی پیکربندی” action validates whether the selected mode is enabled and has a configured merchant ID. It deliberately does not create a payment request or claim that ZarinPal is reachable. A real Sandbox integration test still requires an actual Sandbox checkout and callback.

## Safety notes

- No production database was accessed or changed by this implementation.
- No production payment or refund was initiated.
- Existing Prisma models and financial records are retained; this change adds no database schema migration.
- This change does not add direct card refunds, property-sale settlement, owner bank transfers, or paid promotion checkout. Those require explicit product and accounting workflows before implementation.
