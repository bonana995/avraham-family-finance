-- זוגי-פיננס: סכמת מסד נתונים זוגית ב-Supabase (PostgreSQL + RLS)

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'משק הבית שלנו',
  invite_code text unique not null default encode(gen_random_bytes(4), 'hex'),
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check (role in ('אני', 'אשתי')),
  created_at timestamptz not null default now(),
  unique (user_id)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  tx_date date not null,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  tx_type text not null check (tx_type in ('income', 'expense')),
  category text not null default 'לא מסווג',
  account text not null check (account in ('מזרחי טפחות', 'כאל', 'מקס')),
  owner_role text not null check (owner_role in ('משותף', 'אני', 'אשתי')),
  needs_review boolean not null default false,
  is_internal boolean not null default false,
  installment_current int,
  installment_total int,
  external_hash text not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (household_id, external_hash)
);

create table if not exists public.category_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  keyword text not null,
  category text not null,
  unique (household_id, keyword)
);

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  category text not null,
  monthly_limit numeric(12,2) not null default 0,
  unique (household_id, category)
);

create table if not exists public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  target_amount numeric(12,2) not null,
  current_amount numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.transactions enable row level security;
alter table public.category_rules enable row level security;
alter table public.budgets enable row level security;
alter table public.savings_goals enable row level security;

create or replace function public.my_household_id()
returns uuid
language sql
security definer
stable
as $$
  select household_id from public.household_members where user_id = auth.uid() limit 1;
$$;

create policy "Members view own household" on public.households
  for select using (id = public.my_household_id());

create policy "Members view household members" on public.household_members
  for all using (household_id = public.my_household_id());

create policy "Members manage household transactions" on public.transactions
  for all using (household_id = public.my_household_id())
  with check (household_id = public.my_household_id());

create policy "Members manage household rules" on public.category_rules
  for all using (household_id = public.my_household_id())
  with check (household_id = public.my_household_id());

create policy "Members manage household budgets" on public.budgets
  for all using (household_id = public.my_household_id())
  with check (household_id = public.my_household_id());

create policy "Members manage household goals" on public.savings_goals
  for all using (household_id = public.my_household_id())
  with check (household_id = public.my_household_id());
