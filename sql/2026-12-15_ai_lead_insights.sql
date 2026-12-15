-- Saved Lead Intelligence snapshot for each lead.
-- Run in the Supabase SQL editor. Safe to run more than once.
-- The lead page still works from the browser cache until this table exists.

create table if not exists public.ai_lead_insights (
  lead_key text primary key,
  insight jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.ai_lead_insights enable row level security;

drop policy if exists "ai_lead_insights_authenticated" on public.ai_lead_insights;
create policy "ai_lead_insights_authenticated"
on public.ai_lead_insights
for all
to authenticated
using (true)
with check (true);

grant select, insert, update, delete on public.ai_lead_insights to authenticated;
