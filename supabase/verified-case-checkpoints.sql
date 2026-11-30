-- Apply after worker-relay.sql and worker-online-readiness.sql.
begin;

create or replace function agentcourt_private.guard_native_checkpoint()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.snapshot->>'checkout' is distinct from 'native'
       or new.snapshot->>'step' is distinct from 'fund'
       or (new.snapshot->>'nativeVersion' is not null and new.snapshot->>'nativeVersion' <> '2')
       or new.snapshot - array['checkout','nativeVersion','task','buyer','provider','verifier','escrow','step','cases','receipts'] <> '{}'::jsonb
       or coalesce(new.snapshot->>'escrow', '') !~ '^0x[0-9a-fA-F]{40}$'
       or new.snapshot->'receipts' is distinct from '[]'::jsonb
       or ((new.snapshot->'cases'->0) - array['id','altered']) <> '{}'::jsonb
       or new.snapshot->'cases'->0->'altered' is distinct from 'false'::jsonb
       or new.lease_id is not null or new.lease_owner is not null or new.lease_until is not null then
      raise exception 'New cases must start with an unfunded native order.' using errcode = '42501';
    end if;
  else
    if new.id is distinct from old.id
       or new.snapshot->'checkout' is distinct from old.snapshot->'checkout'
       or new.snapshot->'nativeVersion' is distinct from old.snapshot->'nativeVersion' then
      raise exception 'Case checkout is immutable.' using errcode = '42501';
    end if;
    if current_user <> 'postgres' and
       (new.lease_id is distinct from old.lease_id or
        new.lease_owner is distinct from old.lease_owner or
        new.lease_until is distinct from old.lease_until) then
      raise exception 'Manage a case lease through its dedicated operation.' using errcode = '42501';
    end if;
    if old.snapshot->>'checkout' = 'native' and new.snapshot is distinct from old.snapshot
       and not coalesce(current_user = 'postgres' and
         (current_setting('agentcourt.checkpoint_booking', true) = 'enabled' or
          current_setting('agentcourt.relay_booking', true) = 'enabled'), false) then
      raise exception 'Native case progress requires a verified checkpoint.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function agentcourt_private.guard_native_checkpoint() from public, anon, authenticated;
drop trigger if exists agentcourt_verified_checkpoint on public.agentcourt_cases;
create trigger agentcourt_verified_checkpoint
before insert or update on public.agentcourt_cases
for each row execute function agentcourt_private.guard_native_checkpoint();

create or replace function agentcourt_private.claim_checkpoint_lease(case_id uuid, lease uuid)
returns setof public.agentcourt_cases language sql security definer set search_path = '' as $$
  update public.agentcourt_cases c
  set lease_id=lease, lease_owner=(select auth.uid()), lease_until=now()+interval '5 minutes', revision=c.revision+1
  where c.id=case_id and (select auth.uid()) in (c.buyer_id,c.provider_id)
    and (c.lease_until is null or c.lease_until<now() or (c.lease_id=lease and c.lease_owner=(select auth.uid())))
  returning c.*;
$$;
create or replace function agentcourt_private.release_checkpoint_lease(case_id uuid, lease uuid)
returns void language sql security definer set search_path = '' as $$
  update public.agentcourt_cases c set lease_id=null,lease_owner=null,lease_until=null,revision=c.revision+1
  where c.id=case_id and c.lease_id=lease and c.lease_owner=(select auth.uid())
    and (select auth.uid()) in (c.buyer_id,c.provider_id);
$$;
revoke execute on function agentcourt_private.claim_checkpoint_lease(uuid,uuid),
  agentcourt_private.release_checkpoint_lease(uuid,uuid) from public,anon,authenticated;
grant execute on function agentcourt_private.claim_checkpoint_lease(uuid,uuid),
  agentcourt_private.release_checkpoint_lease(uuid,uuid) to authenticated;

create or replace function public.agentcourt_claim_case(case_id uuid, lease uuid)
returns setof public.agentcourt_cases language sql security invoker set search_path = '' as $$
  select * from agentcourt_private.claim_checkpoint_lease(case_id,lease);
$$;
create or replace function public.agentcourt_release_case(case_id uuid, lease uuid)
returns void language sql security invoker set search_path = '' as $$
  select agentcourt_private.release_checkpoint_lease(case_id,lease);
$$;

create or replace function agentcourt_private.commit_checkpoint(
  case_id uuid, expected_revision integer, lease uuid, checkpoint jsonb, server_credential text
) returns setof public.agentcourt_cases
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or server_credential is null or server_credential !~ '^[0-9a-f]{64}$'
     or not exists (
       select from agentcourt_private.relay_settings
       where server_key_hash = sha256(convert_to(server_credential, 'UTF8'))
     ) then
    raise exception 'Verified checkpoint authorization failed.' using errcode = '42501';
  end if;
  perform set_config('agentcourt.checkpoint_booking', 'enabled', true);
  return query
    update public.agentcourt_cases c set snapshot = checkpoint, revision = c.revision + 1
    where c.id = case_id and c.revision = expected_revision
      and c.lease_id = lease and c.lease_owner = actor and c.lease_until > now()
      and actor in (c.buyer_id, c.provider_id)
      and c.snapshot->>'checkout' = 'native'
    returning c.*;
  perform set_config('agentcourt.checkpoint_booking', '', true);
end;
$$;

revoke execute on function agentcourt_private.commit_checkpoint(uuid,integer,uuid,jsonb,text)
  from public, anon, authenticated;
grant execute on function agentcourt_private.commit_checkpoint(uuid,integer,uuid,jsonb,text)
  to authenticated;

create or replace function public.agentcourt_commit_checkpoint(
  case_id uuid, expected_revision integer, lease uuid, checkpoint jsonb, server_credential text
) returns setof public.agentcourt_cases
language sql security invoker set search_path = '' as $$
  select * from agentcourt_private.commit_checkpoint(case_id,expected_revision,lease,checkpoint,server_credential);
$$;

revoke execute on function public.agentcourt_commit_checkpoint(uuid,integer,uuid,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.agentcourt_commit_checkpoint(uuid,integer,uuid,jsonb,text)
  to authenticated;

commit;
