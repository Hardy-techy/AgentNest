create table public.agentcourt_services (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  name text not null check (length(name) between 3 and 80),
  description text not null check (length(description) between 10 and 1500),
  wallet text not null unique check (wallet ~ '^0x[0-9a-fA-F]{40}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(owner_id)
);
alter table public.agentcourt_services enable row level security;
revoke all on public.agentcourt_services from anon, authenticated;
grant select on public.agentcourt_services to anon, authenticated;
create policy "Browse active services" on public.agentcourt_services for select
  using (active or owner_id = (select auth.uid()));
create index agentcourt_services_active on public.agentcourt_services(created_at desc) where active;

create table public.agentcourt_cases (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id),
  service_id uuid not null references public.agentcourt_services(id),
  provider_id uuid not null references auth.users(id),
  title text not null check (length(title) between 3 and 100),
  snapshot jsonb not null,
  revision integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.agentcourt_cases enable row level security;
revoke all on public.agentcourt_cases from anon, authenticated;
grant select, insert, update on public.agentcourt_cases to authenticated;
create policy "Participants read cases" on public.agentcourt_cases for select to authenticated
  using ((select auth.uid()) in (buyer_id,provider_id));
create policy "Buyer opens case" on public.agentcourt_cases for insert to authenticated
  with check (
    buyer_id=(select auth.uid()) and buyer_id<>provider_id and revision=0
    and exists(select 1 from public.agentcourt_services s where s.id=service_id and s.owner_id=provider_id and s.active and lower(s.wallet)=lower(snapshot->>'provider'))
  );
create policy "Participants save progress" on public.agentcourt_cases for update to authenticated
  using ((select auth.uid()) in (buyer_id,provider_id))
  with check ((select auth.uid()) in (buyer_id,provider_id));
create index agentcourt_cases_buyer on public.agentcourt_cases(buyer_id,created_at desc);
create index agentcourt_cases_provider on public.agentcourt_cases(provider_id,created_at desc);
create index agentcourt_cases_service on public.agentcourt_cases(service_id);

create function public.agentcourt_guard_case() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.buyer_id<>old.buyer_id or new.provider_id<>old.provider_id or new.service_id<>old.service_id
    or new.title<>old.title or new.created_at<>old.created_at
    or new.snapshot->'task' is distinct from old.snapshot->'task'
    or new.snapshot->'buyer' is distinct from old.snapshot->'buyer'
    or new.snapshot->'provider' is distinct from old.snapshot->'provider'
    or new.snapshot->'verifier' is distinct from old.snapshot->'verifier'
    or new.snapshot->'cases'->0->'id' is distinct from old.snapshot->'cases'->0->'id'
    or new.revision<>old.revision+1 then
      raise exception 'Case agreement is immutable. Reload before saving progress.';
  end if;
  if old.snapshot->>'escrow' is not null and new.snapshot->>'escrow' is distinct from old.snapshot->>'escrow' then
    raise exception 'The escrow address is fixed.';
  end if;
  if old.snapshot->>'token' is not null and new.snapshot->>'token' is distinct from old.snapshot->>'token' then
    raise exception 'The token address is fixed.';
  end if;
  new.updated_at=now();
  return new;
end $$;
revoke execute on function public.agentcourt_guard_case() from public,anon,authenticated;
create trigger agentcourt_case_terms before update on public.agentcourt_cases
for each row execute function public.agentcourt_guard_case();
