-- Gate checkout on a recent authenticated heartbeat. Verify deliveries per order.

create or replace function agentcourt_private.runtime(
  service uuid, action text, credential text, payload jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  listing public.agentcourt_services%rowtype;
  worker agentcourt_private.service_runtime%rowtype;
  owner boolean;
  online boolean;
  secret text;
begin
  select * into listing from public.agentcourt_services where id = service;
  owner := coalesce(listing.owner_id = auth.uid(), false);
  if listing.kind is distinct from 'custom:' || service::text
    or (not listing.active and not owner) then
    return jsonb_build_object('ready', false);
  end if;
  if action <> 'status' and not owner then
    raise exception 'Service owner required' using errcode = '42501';
  end if;

  if action = 'rotate' then
    secret := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into agentcourt_private.service_runtime(service_id, key_hash)
      values (service, sha256(convert_to(secret, 'UTF8')))
      on conflict (service_id) do update set key_hash = excluded.key_hash,
        seen_at = null, relay_seen_at = null, relay_key_hash = null;
    return jsonb_build_object('key', secret);
  end if;

  if action = 'disconnect' then
    delete from agentcourt_private.service_runtime where service_id = service;
    return jsonb_build_object('ready', false);
  end if;

  if action = 'pulse' then
    if credential is null or credential !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid worker key' using errcode = '42501';
    end if;
    update agentcourt_private.service_runtime set seen_at = clock_timestamp()
      where service_id = service and key_hash = sha256(convert_to(credential, 'UTF8'));
    if not found then raise exception 'Invalid worker key' using errcode = '42501'; end if;
    -- Preserve the heartbeat response expected by older worker processes.
    return jsonb_build_object('testId', null, 'task', null);
  elsif action <> 'status' then
    raise exception 'Unknown runtime action';
  end if;

  select * into worker from agentcourt_private.service_runtime where service_id = service;
  online := coalesce(worker.seen_at > statement_timestamp() - interval '90 seconds', false);
  return jsonb_build_object('ready', coalesce(online and
    (action <> 'status' or payload is null or payload = listing.custom_definition), false))
    || case when owner then jsonb_build_object(
      'paired', worker.service_id is not null, 'online', online,
      'relayOnline', coalesce(worker.relay_key_hash = worker.key_hash and
        worker.relay_seen_at > statement_timestamp() - interval '90 seconds', false)) else '{}'::jsonb end;
end;
$$;

create or replace function agentcourt_private.relay_worker(
  server_credential text, credential text, action text, escrow text, case_id uuid, payload jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  worker agentcourt_private.service_runtime%rowtype;
  listing public.agentcourt_services%rowtype;
  order_row public.agentcourt_cases%rowtype;
  staged jsonb;
  broadcast text;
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
    return jsonb_build_object('serviceId', listing.id);
  elsif action = 'queue' then
    return coalesce((
      with eligible as (
        select c.id, c.snapshot, d.proof, d.signed_tx, d.last_attempt_at, c.updated_at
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
      select jsonb_agg(jsonb_build_object('id', id, 'snapshot', snapshot, 'proof', proof, 'signed_tx', signed_tx)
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
  elsif action = 'reserve' then
    if lower(escrow) <> '0x12d1057a355717bfd86804fe95fd6af6fd060bb6'
       or coalesce(payload->>'sender', '') !~ '^0x[0-9a-f]{40}$'
       or coalesce(payload->>'nonce', '') !~ '^(0|[1-9][0-9]{0,15})$'
       or length(coalesce(payload->>'raw', '')) not between 102 and 12002
       or coalesce(payload->>'raw', '') !~ '^0x[0-9a-f]+$' then
      raise exception 'Invalid relay transaction reservation.' using errcode = '42501';
    end if;
    begin
      update agentcourt_private.relay_deliveries d
        set signed_tx = payload->>'raw', tx_escrow = lower(escrow),
            tx_sender = payload->>'sender', tx_nonce = (payload->>'nonce')::bigint
        where d.case_id = order_row.id and d.signed_tx is null;
    exception when unique_violation then
      return null;
    end;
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
  select d.proof, d.signed_tx into staged, broadcast from agentcourt_private.relay_deliveries d
    where d.case_id = order_row.id;
  return jsonb_build_object('id', order_row.id, 'snapshot', order_row.snapshot, 'proof', staged, 'signed_tx', broadcast);
end;
$$;

create or replace function agentcourt_private.relay_ready(service uuid, definition jsonb)
returns boolean language sql security definer stable set search_path = '' as $$
  select exists (
    select from public.agentcourt_services s
    join agentcourt_private.service_runtime r on r.service_id = s.id
    where s.id = service and s.active and s.kind = 'custom:' || s.id::text
      and r.relay_key_hash = r.key_hash and r.relay_seen_at > now() - interval '90 seconds'
      and (definition is null or s.custom_definition = definition)
  );
$$;
