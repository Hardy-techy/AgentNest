alter table public.agentcourt_services
  add column kind text not null default 'catalog' check (kind in ('catalog','liquidity','treasury')),
  add unique (owner_id, kind),
  add unique (wallet, kind),
  drop constraint agentcourt_services_owner_id_key,
  drop constraint agentcourt_services_wallet_key;

alter table public.agentcourt_cases drop constraint case_snapshot_shape,
  add constraint case_snapshot_shape check (coalesce(
    jsonb_typeof(snapshot)='object'
    and jsonb_typeof(snapshot->'cases')='array'
    and jsonb_array_length(snapshot->'cases')=1
    and jsonb_typeof(snapshot->'task')='object'
    and case coalesce(snapshot->'task'->>'kind','catalog')
      when 'catalog' then jsonb_typeof(snapshot->'task'->'recipe')='object' and jsonb_typeof(snapshot->'task'->'input')='string'
      when 'liquidity' then jsonb_typeof(snapshot->'task'->'block')='number' and jsonb_typeof(snapshot->'task'->'blockHash')='string' and jsonb_typeof(snapshot->'task'->'pool')='string'
      when 'treasury' then jsonb_typeof(snapshot->'task'->'expected')='string' and jsonb_typeof(snapshot->'task'->'actual')='string'
      else false
    end
    and jsonb_typeof(snapshot->'receipts')='array'
    and snapshot->>'buyer' ~ '^0x[0-9a-fA-F]{40}$'
    and snapshot->>'provider' ~ '^0x[0-9a-fA-F]{40}$'
    and snapshot->>'verifier' ~ '^0x[0-9a-fA-F]{40}$'
    and lower(snapshot->>'buyer')<>lower(snapshot->>'provider')
    and snapshot->'cases'->0->>'id' ~ '^0x[0-9a-fA-F]{64}$'
    and snapshot->>'step' in ('token','escrow','transfer','approve','fund','bond','quote','assign','generate','submit','settle','done','recover'),
    false));

alter policy "Buyer opens case" on public.agentcourt_cases with check (
  buyer_id=(select auth.uid()) and buyer_id<>provider_id and revision=0
  and exists(select 1 from public.agentcourt_services s where s.id=service_id
    and s.owner_id=provider_id and s.active and lower(s.wallet)=lower(snapshot->>'provider')
    and s.kind=coalesce(snapshot->'task'->>'kind','catalog'))
);
