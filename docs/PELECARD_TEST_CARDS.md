# Pelecard official test cards

Source file: `test_2025_06f40bbeec.xlsx` (official test cards for the Pelecard demo terminal).

Use these only on the **sandbox / demo** terminal (`PELECARD_SANDBOX_*`). Do not use them on the live production terminal.

## Shared fields

| Field | Value |
| ----- | ----- |
| Expiry | `05/31` (Excel stored this as May-31) |
| ID / ת״ז | `890108558` |
| Credit limit / מסגרת | `100000` |

On the Pelecard checkout form:

- Card expiry: month `05`, year `2031`
- CVV: use **CVC** for Mastercard and Visa
- American Express: the sheet has both **CVC** (3 digits) and **CVV** (4 digits). Try **CVV** first on the hosted form; if the form asks for 3 digits, use **CVC**

## Cards

| Brand | Card number | CVC | CVV | PIN / קוד סודי | Notes |
| ----- | ----------- | --- | --- | -------------- | ----- |
| Mastercard | `5326107300020772` | `033` | — | `4193` | מועדון חבר |
| Mastercard | `5310840302789139` | `111` | — | `3516` | מועדון הוט |
| Mastercard | `5310840302789162` | `245` | — | `2026` | |
| Mastercard | `5310840302789154` | `749` | — | `4131` | |
| American Express | `375514391278378` | `631` | `7605` | `6325` | |
| American Express | `375511390112830` | `270` | `4230` | `4535` | |
| American Express | `375511390112822` | `871` | `8040` | `1741` | |
| American Express | `375514391278360` | `970` | `5261` | `4049` | |
| Visa | `4557440411874990` | `229` | — | `6016` | |
| Visa | `4557430402321333` | `098` | — | `3557` | |
| Visa | `4557430402821341` | `998` | — | `2385` | |
| Visa | `4557440411874982` | `467` | — | `2511` | |

## Suggested first card for CRM checkout

Use Mastercard `5326107300020772`, expiry `05/31`, CVC `033`, ID `890108558`.
