alter table public.agentcourt_cases add column lease_id uuid;
alter table public.agentcourt_cases add column lease_until timestamptz;
create function public.agentcourt_claim_case(case_id uuid, lease uuid)
returns setof public.agentcourt_cases language sql security invoker set search_path='' as $$
  update public.agentcourt_cases
    set lease_id=lease, lease_until=now()+interval '5 minutes', revision=revision+1
    where id=case_id and (lease_until is null or lease_until<now() or lease_id=lease)
    returning *;
$$;
revoke execute on function public.agentcourt_claim_case(uuid,uuid) from public,anon;
grant execute on function public.agentcourt_claim_case(uuid,uuid) to authenticated;
create function public.agentcourt_release_case(case_id uuid, lease uuid)
returns void language sql security invoker set search_path='' as $$
  update public.agentcourt_cases set lease_id=null,lease_until=null, revision=revision+1
  where id=case_id and lease_id=lease;
$$;
revoke execute on function public.agentcourt_release_case(uuid,uuid) from public,anon;
grant execute on function public.agentcourt_release_case(uuid,uuid) to authenticated;
alter table public.agentcourt_cases add constraint case_snapshot_size check (octet_length(snapshot::text)<1500000);
