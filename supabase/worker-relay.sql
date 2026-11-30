alter table agentcourt_private.service_runtime
  add column relay_seen_at timestamptz,
  add column relay_key_hash bytea;

create unique index agentcourt_runtime_key_lookup
  on agentcourt_private.service_runtime(key_hash);

create table agentcourt_private.relay_settings (
  escrow text primary key check (escrow ~ '^0x[0-9a-fA-F]{40}$'),
  server_key_hash bytea not null check (octet_length(server_key_hash) = 32)
);
alter table agentcourt_private.relay_settings enable row level security;
revoke all on agentcourt_private.relay_settings from public, anon, authenticated;

create table agentcourt_private.relay_deliveries (
  case_id uuid primary key references public.agentcourt_cases(id) on delete cascade,
  proof jsonb not null,
  last_attempt_at timestamptz,
  signed_tx text,
  tx_escrow text,
  tx_sender text,
  tx_nonce bigint,
  unique(tx_escrow, tx_sender, tx_nonce)
);
alter table agentcourt_private.relay_deliveries enable row level security;
revoke all on agentcourt_private.relay_deliveries from public, anon, authenticated;

-- The usual participant guard keeps its lease and immutability checks. This
-- one server operation books a confirmed receipt while no participant holds a lease.
create or replace function public.agentcourt_guard_case() returns trigger
language plpgsql set search_path='' as $$
declare
  relay_booking boolean := coalesce(
    current_user = 'postgres'
    and current_setting('agentcourt.relay_booking', true) = 'enabled'
    and old.snapshot->'task'->>'kind' = 'custom'
    and old.snapshot->>'step' = 'generate'
    and (new.snapshot->>'step' = 'done'
      or (new.snapshot->>'step' = 'settle'
        and lower(old.snapshot->>'escrow') = '0x12d1057a355717bfd86804fe95fd6af6fd060bb6'))
    and old.lease_owner is not distinct from new.lease_owner
    and old.lease_id is not distinct from new.lease_id
    and old.lease_until is not distinct from new.lease_until
    and (old.lease_until is null or old.lease_until <= now()), false);
begin
  if old.lease_until>now() and old.lease_owner is distinct from auth.uid() then raise exception 'Another participant is working on this case.'; end if;
  if not relay_booking and new.snapshot is distinct from old.snapshot and (old.lease_owner is distinct from auth.uid() or old.lease_until is null or old.lease_until<=now()) then raise exception 'Acquire the case before changing progress.'; end if;
  if (new.snapshot->'escrow' is distinct from old.snapshot->'escrow' or new.snapshot->'token' is distinct from old.snapshot->'token') and auth.uid()<>old.buyer_id then raise exception 'Only the buyer can deploy this case.'; end if;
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

create function agentcourt_private.relay_worker(
  server_credential text, credential text, action text, escrow text, case_id uuid, payload jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  worker agentcourt_private.service_runtime%rowtype;
  listing public.agentcourt_services%rowtype;
  order_row public.agentcourt_cases%rowtype;
  staged jsonb;
begin
  if server_credential is null or server_credential !~ '^[0-9a-f]{64}$'
    or not exists (
      select from agentcourt_private.relay_settings settings
      where settings.escrow = relay_worker.escrow
      and settings.server_key_hash = sha256(convert_to(server_credential, 'UTF8'))
    ) then
    raise exception 'Relay is not registered' using errcode = '55000';
  end if;
  if credential is null or credential !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid worker credential' using errcode = '42501';
  end if;

  select * into worker from agentcourt_private.service_runtime
    where key_hash = sha256(convert_to(credential, 'UTF8')) for update;
  if not found then raise exception 'Invalid worker credential' using errcode = '42501'; end if;
  select * into listing from public.agentcourt_services
    where id = worker.service_id and kind = 'custom:' || id::text;
  if not found then raise exception 'Service unavailable' using errcode = '42501'; end if;

  if action = 'check' then
    return '{}'::jsonb;
  elsif action = 'pulse' then
    update agentcourt_private.service_runtime
      set relay_seen_at = clock_timestamp(), relay_key_hash = worker.key_hash,
        seen_at = clock_timestamp()
      where service_id = worker.service_id;
    return jsonb_build_object('serviceId', listing.id, 'testId', worker.test_id, 'task',
      case when worker.test_id is not null then jsonb_build_object(
        'kind', 'custom', 'serviceId', listing.id, 'title', listing.name,
        'definition', worker.test_definition, 'input', worker.sample) end);
  elsif action = 'sample' then
    update agentcourt_private.service_runtime set
      verified_definition = case when payload->'passed' = 'true'::jsonb
        and test_definition = listing.custom_definition then test_definition end,
      test_message = case when test_definition <> listing.custom_definition
        then 'The service changed. Run another sample.'
        else left(payload->>'message', 500) end,
      test_id = null, sample = null, test_definition = null
      where service_id = worker.service_id and test_id::text = payload->>'testId';
    return '{}'::jsonb;
  elsif action = 'queue' then
    return coalesce((
      with eligible as (
        select c.id, c.snapshot, d.proof, d.last_attempt_at, c.updated_at
        from public.agentcourt_cases c
        left join agentcourt_private.relay_deliveries d on d.case_id = c.id
        where c.service_id = worker.service_id and c.provider_id = listing.owner_id
          and c.snapshot->>'step' = 'generate' and c.snapshot->>'escrow' = escrow
      ), selected as (
        (select * from eligible where proof is not null
          order by last_attempt_at nulls first, updated_at, id limit 1)
        union all
        (select * from eligible where proof is null order by updated_at, id limit 24)
      )
      select jsonb_agg(jsonb_build_object('id', id, 'snapshot', snapshot, 'proof', proof)
        order by (proof is null), updated_at, id) from selected
    ), '[]'::jsonb);
  end if;

  select * into order_row from public.agentcourt_cases c
    where c.id = relay_worker.case_id and c.service_id = worker.service_id
      and c.provider_id = listing.owner_id and c.snapshot->>'escrow' = escrow
      and c.snapshot->>'step' = 'generate' for update;
  if not found then return null; end if;

  if action = 'stage' then
    insert into agentcourt_private.relay_deliveries(case_id, proof)
      values (order_row.id, payload) on conflict on constraint relay_deliveries_pkey do nothing;
  elsif action = 'attempt' then
    update agentcourt_private.relay_deliveries set last_attempt_at = now()
      where relay_deliveries.case_id = order_row.id;
  elsif action = 'finish' then
    if order_row.lease_until > now() then return null; end if;
    perform set_config('agentcourt.relay_booking', 'enabled', true);
    update public.agentcourt_cases
      set snapshot = payload, revision = revision + 1 where id = order_row.id;
    perform set_config('agentcourt.relay_booking', '', true);
    return '{}'::jsonb;
  elsif action <> 'find' then
    raise exception 'Unknown relay operation';
  end if;
  select d.proof into staged from agentcourt_private.relay_deliveries d
    where d.case_id = order_row.id;
  return jsonb_build_object('id', order_row.id, 'snapshot', order_row.snapshot, 'proof', staged);
end;
$$;

revoke all on function agentcourt_private.relay_worker(text,text,text,text,uuid,jsonb) from public;
grant execute on function agentcourt_private.relay_worker(text,text,text,text,uuid,jsonb) to anon;

create function public.agentcourt_relay_worker(
  server_credential text, credential text, action text, escrow text, case_id uuid default null, payload jsonb default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select agentcourt_private.relay_worker(server_credential, credential, action, escrow, case_id, payload);
$$;
revoke all on function public.agentcourt_relay_worker(text,text,text,text,uuid,jsonb) from public, authenticated;
grant execute on function public.agentcourt_relay_worker(text,text,text,text,uuid,jsonb) to anon;

create function agentcourt_private.relay_ready(service uuid, definition jsonb)
returns boolean language sql security definer stable set search_path = '' as $$
  select exists (
    select from public.agentcourt_services s
    join agentcourt_private.service_runtime r on r.service_id = s.id
    where s.id = service and s.active and s.kind = 'custom:' || s.id::text
      and r.relay_key_hash = r.key_hash and r.relay_seen_at > now() - interval '90 seconds'
      and r.verified_definition = s.custom_definition
      and (definition is null or s.custom_definition = definition)
  );
$$;
revoke all on function agentcourt_private.relay_ready(uuid,jsonb) from public;
grant execute on function agentcourt_private.relay_ready(uuid,jsonb) to anon, authenticated;

create function public.agentcourt_relay_ready(service uuid, definition jsonb default null)
returns boolean language sql security invoker stable set search_path = '' as $$
  select agentcourt_private.relay_ready(service, definition);
$$;
revoke all on function public.agentcourt_relay_ready(uuid,jsonb) from public;
grant execute on function public.agentcourt_relay_ready(uuid,jsonb) to anon, authenticated;
