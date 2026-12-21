-- APPLIED 21 Dec 2026 (live project). Prepaid accounts: Meta's funding text (e.g. "Available balance (₹1,234.00)").
alter table public.api_ad_accounts
  add column if not exists is_prepay boolean,
  add column if not exists funding_text text;
