# Stage 2 two-party journey: live evidence, 2026-12-16

Synthetic test app only, build `f208997`. Each account was signed in by the founder. Signing and approval codes were entered by the founder. No provider is connected and no money moved. Times are EAT.

| Step | Account | Result |
| --- | --- | --- |
| Lease IBMT-LSE-2026-000002, landlord signature | Landlord | Signed 12 Nov 2026, 14:46 (earlier build). No control to sign for the tenant |
| Tenant opens the lease and the signing box | Tenant, no tenant role on the profile | Reached without a role change |
| Tenant signs before a payout account exists | Tenant | Refused, `PAYOUT_ACCOUNT_REQUIRED`. Lease still "not signed yet" after reload |
| Owner list verified for SIM-007 | Admin | Saved, one owner |
| Payout account nominated, with consent, and approved by code | Landlord | Synthetic bank account, name matched, approvals 1 of 1, effective |
| Tenant signs again | Tenant | Signed 16 Dec 2026, 14:47. Lease "Signed" |
| Tenancy active | Admin | Confirmed: payment `initiate` refuses any tenancy that is not active, and it was accepted. Unit shows occupied |
| Payment IBMT-SIM-2026-000008 started | Admin | TZS 120,000 = council 3,600 + partner 2,400 + landlord 114,000. No ledger lines yet |
| Mock partner reports success | Admin | 6 ledger lines. Register total went from 6,000,000 to 6,240,000 on each side. `payout_state: settled` |
| Same success message sent twice in parallel, after the first had completed | Admin | `credits_written: 0` both times, still 42 entries |

## Defects found

1. A repeated success message rewrites `succeeded_at` on the payment (11:54:27 UTC became 11:54:48 UTC). No money effect, but the settled time no longer matches the state history.
2. `activateTenancy` (leaseSignature) returns `true` when no tenancy is found, and its failure is not shown on the lease.
3. The payout screen says "Payment consent: given" before any consent is recorded. "Never withdrawn" is treated as "given".
4. The payment consent line does not say what is shared, with whom, or that it can be withdrawn.
5. Agent commission follows a tick box that is on by default, not the unit's agent. This unit has none.
6. A split refusal (shortfall) reaches the screen only as "Something went wrong".
7. The admin types raw user IDs to verify owners and a raw tenancy ID to start a payment.

## Not covered here

- Registration and verification were not repeated in this run; the unit was already verified.
- Phone width for this journey, and a complete run in each language (screens were mixed EN and SW).
- Two first-time success messages arriving at the same moment.
- Council bill, invoice and three-way reconciliation for this payment.
- Release of the held payouts on SIM-002.
