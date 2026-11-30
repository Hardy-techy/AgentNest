create table public.agentcourt_order_ratings (
  case_id uuid primary key references public.agentcourt_cases(id) on delete cascade,
  service_id uuid not null references public.agentcourt_services(id),
  escrow text not null check (escrow ~ '^0x[0-9a-f]{40}$'),
  job_id text not null check (job_id ~ '^0x[0-9a-f]{64}$'),
  score smallint not null check (score between 1 and 10),
  unique (escrow, job_id)
);
create index agentcourt_ratings_by_service on public.agentcourt_order_ratings(service_id);
alter table public.agentcourt_order_ratings enable row level security;
revoke all on public.agentcourt_order_ratings from public, anon, authenticated;
grant select (case_id, score) on public.agentcourt_order_ratings to authenticated;
grant select, insert on public.agentcourt_order_ratings to service_role;
create policy "Buyers read their ratings" on public.agentcourt_order_ratings
  for select to authenticated
  using (exists (
    select 1 from public.agentcourt_cases c
    where c.id = case_id and c.buyer_id = (select auth.uid())
  ));

create function public.agentcourt_rating_summary(service_ids uuid[])
returns table(service_id uuid, average numeric, count integer)
language sql stable security definer set search_path = '' as $$
  select r.service_id, round(avg(r.score), 1), count(*)::integer
  from public.agentcourt_order_ratings r
  join public.agentcourt_services s on s.id = r.service_id and s.active
  where r.service_id = any(service_ids) and cardinality(service_ids) <= 100
  group by r.service_id;
$$;
revoke execute on function public.agentcourt_rating_summary(uuid[]) from public;
grant execute on function public.agentcourt_rating_summary(uuid[]) to anon, authenticated;
