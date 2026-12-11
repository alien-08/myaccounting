# MyAccounting

Online accounting and expense system: React, TypeScript, Vite, Tailwind, Supabase, Cloudflare Pages.
Live site: https://myaccounting.pages.dev

## A. Update an existing installation (your case)
1. Extract this ZIP into `C:\Users\user\Desktop\myaccounting` and choose Replace. `.env.local` and the Git history are not in the ZIP, so they stay.
2. Supabase SQL Editor: run only the files in `supabase/migrations` that you have NOT run before, in number order.
3. In Command Prompt, one line at a time (stop if the build fails):

       cd C:\Users\user\Desktop\myaccounting
       npm ci
       npm run build
       git add .
       git commit -m "Complete version"
       git push

## B. Fresh installation (new PC or new Supabase project)
1. Install Node.js LTS and Git.
2. Create a free Supabase project. Run all migrations 001 to 010, once each, in order.
3. Copy `.env.example` to `.env.local`; add the Project URL and the publishable key. Never use the secret key.
4. `npm ci`, then `npm run dev`, and open http://localhost:5173
5. Supabase > Authentication > URL Configuration: add your localhost and live addresses.
6. Cloudflare Pages: build command `npm run build`, output `dist`, variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `NODE_VERSION=22`.

## Before using real figures
- Settings: company name, TIN, financial year, tax rates (confirmed by your accountant).
- Chart of accounts, then Cash and bank: add accounts and opening balances.
- Supabase: set up custom SMTP (Gmail: smtp.gmail.com, port 465, App password) and turn off public sign-ups.
- Void or reverse test records.

## Daily use
- Paid immediately: use Income or Expenses (save draft, then Approve).
- Billed first: use Receivables or Payables, and record payments there. Never enter the same sale or cost in both places.
- Move money between your accounts: Cash and bank > Transfer.

## Routine
- Weekly: Settings > Download backup; keep a copy off the PC.
- Monthly: reconcile bank accounts; review Balance Sheet and Trial Balance.
- Yearly: after your accountant's adjustments, Settings > Year-end closing.

## Not built
Restore from backup, bank statement import, multiple categories per invoice or bill, journal drafts,
bills in department budgets, overdrawn opening balances, bank account number field.
Printed invoices are billing statements, not BIR-registered invoices.
