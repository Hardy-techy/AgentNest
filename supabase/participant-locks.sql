alter table public.agentcourt_cases add column lease_owner uuid references auth.users(id);
create index agentcourt_cases_lease_owner on public.agentcourt_cases(lease_owner);
create or replace function public.agentcourt_guard_case() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.lease_until>now() and old.lease_owner is distinct from auth.uid() then raise exception 'Another participant is working on this case.'; end if;
  if new.snapshot is distinct from old.snapshot and (old.lease_owner is distinct from auth.uid() or old.lease_until is null or old.lease_until<=now()) then raise exception 'Acquire the case before changing progress.'; end if;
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

create or replace function public.agentcourt_claim_case(case_id uuid, lease uuid)
returns setof public.agentcourt_cases language sql security invoker set search_path='' as $$
update public.agentcourt_cases set lease_id=lease,lease_owner=(select auth.uid()),lease_until=now()+interval '5 minutes',revision=revision+1
where id=case_id and (lease_until is null or lease_until<now() or (lease_id=lease and lease_owner=(select auth.uid()))) returning *;
$$;
create or replace function public.agentcourt_release_case(case_id uuid,lease uuid)
returns void language sql security invoker set search_path='' as $$
update public.agentcourt_cases set lease_id=null,lease_owner=null,lease_until=null,revision=revision+1 where id=case_id and lease_id=lease and lease_owner=(select auth.uid());
$$;
