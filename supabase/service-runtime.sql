create schema if not exists agentcourt_private;
revoke all on schema agentcourt_private from public, anon, authenticated;
grant usage on schema agentcourt_private to anon, authenticated;

create table agentcourt_private.service_runtime (
  service_id uuid primary key references public.agentcourt_services(id) on delete cascade,
  key_hash bytea not null,
  seen_at timestamptz,
  verified_definition jsonb,
  test_id uuid,
  sample jsonb,
  test_definition jsonb,
  test_message text
);
alter table agentcourt_private.service_runtime enable row level security;
revoke all on agentcourt_private.service_runtime from public, anon, authenticated;

create function agentcourt_private.runtime(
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
        seen_at = null, verified_definition = null, test_id = null,
        sample = null, test_definition = null, test_message = null;
    return jsonb_build_object('key', secret);
  end if;

  if action = 'disconnect' then
    delete from agentcourt_private.service_runtime where service_id = service;
    return jsonb_build_object('ready', false);
  end if;

  if action = 'queue' then
    if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text) > 60000 then
      raise exception 'Enter a JSON object under 60 KB';
    end if;
    update agentcourt_private.service_runtime set test_id = gen_random_uuid(),
      sample = payload, test_definition = listing.custom_definition,
      test_message = null, verified_definition = null where service_id = service;
    if not found then raise exception 'Create a worker key first'; end if;
  elsif action in ('pulse', 'complete') then
    if credential is null or credential !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid worker key' using errcode = '42501';
    end if;
    update agentcourt_private.service_runtime set seen_at = clock_timestamp()
      where service_id = service and key_hash = sha256(convert_to(credential, 'UTF8'))
      returning * into worker;
    if not found then raise exception 'Invalid worker key' using errcode = '42501'; end if;
    if action = 'pulse' then
      return jsonb_build_object('testId', worker.test_id, 'task',
        case when worker.test_id is not null then jsonb_build_object(
          'kind', 'custom', 'serviceId', service, 'title', listing.name,
          'definition', worker.test_definition, 'input', worker.sample) end);
    end if;
    update agentcourt_private.service_runtime set
      verified_definition = case when payload->'passed' = 'true'::jsonb
        and test_definition = listing.custom_definition then test_definition end,
      test_message = case when test_definition <> listing.custom_definition
        then 'The service changed. Run another sample.'
        else left(payload->>'message', 500) end,
      test_id = null, sample = null, test_definition = null
      where service_id = service and test_id::text = payload->>'testId';
  elsif action <> 'status' then
    raise exception 'Unknown runtime action';
  end if;

  select * into worker from agentcourt_private.service_runtime where service_id = service;
  online := coalesce(worker.seen_at > statement_timestamp() - interval '90 seconds', false);
  return jsonb_build_object('ready', coalesce(online and
    worker.verified_definition = listing.custom_definition and
    (action <> 'status' or payload is null or payload = listing.custom_definition), false))
    || case when owner then jsonb_build_object(
      'paired', worker.service_id is not null, 'online', online,
      'pending', worker.test_id is not null, 'message', worker.test_message) else '{}'::jsonb end;
end;
$$;

revoke all on function agentcourt_private.runtime(uuid,text,text,jsonb) from public;
grant execute on function agentcourt_private.runtime(uuid,text,text,jsonb) to anon, authenticated;

create function public.agentcourt_runtime(
  service uuid, action text default 'status', credential text default null, payload jsonb default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select agentcourt_private.runtime(service, action, credential, payload);
$$;
revoke all on function public.agentcourt_runtime(uuid,text,text,jsonb) from public;
grant execute on function public.agentcourt_runtime(uuid,text,text,jsonb) to anon, authenticated;

create policy "Custom orders require a ready worker" on public.agentcourt_cases
  as restrictive for insert to authenticated with check (
    snapshot->'task'->>'kind' is distinct from 'custom'
    or public.agentcourt_runtime(service_id)->'ready' = 'true'::jsonb
  );
