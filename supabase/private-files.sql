-- Small private order attachments. Byte limits intentionally keep storage bounded.
create table agentcourt_private.order_files (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id),
 service_id uuid not null references public.agentcourt_services(id),
 case_id uuid references public.agentcourt_cases(id),
 purpose text not null check (purpose in ('input','output')),
 name text not null check (length(name) between 1 and 120 and name !~ '[[:cntrl:]/]' and position(chr(92) in name)=0),
 media_type text not null,
 data bytea not null check (octet_length(data) between 1 and 1000000),
 canonical_csv bytea check (octet_length(canonical_csv) <= 2000000),
 sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
 rows integer not null check (rows between 0 and 10000),
 columns integer not null check (columns between 0 and 40),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '7 days',
 unique(case_id,name)
);
alter table agentcourt_private.order_files enable row level security;
revoke all on agentcourt_private.order_files from public,anon,authenticated;
create index order_files_owner on agentcourt_private.order_files(owner_id,expires_at);

create function agentcourt_private.file_ref(f agentcourt_private.order_files) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('fileId',f.id,'name',f.name,'sha256',f.sha256,'size',octet_length(f.data),'mediaType',f.media_type,'rows',f.rows,'columns',f.columns);
$$;
revoke all on function agentcourt_private.file_ref(agentcourt_private.order_files) from public,anon,authenticated;

create function agentcourt_private.agentnest_files(action text,file_id uuid default null,payload jsonb default null,server_credential text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f agentcourt_private.order_files; bytes bytea; csv bytea; uid uuid := auth.uid(); sid uuid;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if action='upload' then
  if server_credential is null or not exists(select from agentcourt_private.relay_settings s where s.server_key_hash=sha256(convert_to(server_credential,'UTF8'))) then raise exception 'Server required' using errcode='42501'; end if;
  sid := (payload->>'serviceId')::uuid;
  if not exists(select from public.agentcourt_services s where s.id=sid and s.active and exists(select from jsonb_array_elements(s.custom_definition->'inputFields') x where x->>'type'='file')) then raise exception 'Service does not accept files'; end if;
  if length(payload->>'contentBase64')>1400000 or length(payload->>'csvBase64')>2800000 then raise exception 'File too large'; end if;
  bytes:=decode(payload->>'contentBase64','base64'); csv:=decode(payload->>'csvBase64','base64');
  if octet_length(bytes) not between 1 and 1000000 or octet_length(csv) not between 1 and 2000000 or payload->>'mediaType' not in ('text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then raise exception 'Unsupported file'; end if;
  perform pg_advisory_xact_lock(hashtextextended('agentnest.files:'||uid::text,0));
  delete from agentcourt_private.order_files where owner_id=uid and expires_at<=now();
  if (select count(*) from agentcourt_private.order_files where owner_id=uid and purpose='input')>=10 or (select coalesce(sum(octet_length(data)+coalesce(octet_length(canonical_csv),0)),0) from agentcourt_private.order_files where owner_id=uid)+octet_length(bytes)+octet_length(csv)>20000000 then raise exception 'Upload allowance reached. Remove an unused upload.'; end if;
  insert into agentcourt_private.order_files(owner_id,service_id,purpose,name,media_type,data,canonical_csv,sha256,rows,columns)
   values(uid,sid,'input',payload->>'name',payload->>'mediaType',bytes,csv,encode(sha256(bytes),'hex'),(payload->>'rows')::int,(payload->>'columns')::int) returning * into f;
  return agentcourt_private.file_ref(f);
 elsif action='read' then
  select * into f from agentcourt_private.order_files o where o.id=file_id and o.expires_at>now() and
   (o.owner_id=uid or exists(select from public.agentcourt_cases c where c.provider_id=uid and c.service_id=o.service_id and c.buyer_id=o.owner_id and c.snapshot->>'step' not in ('fund','token','escrow','transfer','approve') and (o.case_id=c.id or exists(select from jsonb_each(c.snapshot->'task'->'input') x where x.value->>'fileId'=o.id::text))));
  if not found then raise exception 'File unavailable' using errcode='42501'; end if;
  return jsonb_build_object('file',agentcourt_private.file_ref(f),'contentBase64',encode(f.data,'base64'),'serviceId',f.service_id,'ownerId',f.owner_id,'expiresAt',f.expires_at);
 elsif action='remove' then
  delete from agentcourt_private.order_files o where o.id=file_id and o.owner_id=uid and o.purpose='input' and not exists(select from public.agentcourt_cases c where c.buyer_id=uid and exists(select from jsonb_each(c.snapshot->'task'->'input') x where x.value->>'fileId'=o.id::text));
  return '{}'::jsonb;
 end if;
 raise exception 'Unknown file operation';
end $$;
revoke all on function agentcourt_private.agentnest_files(text,uuid,jsonb,text) from public,anon;
grant execute on function agentcourt_private.agentnest_files(text,uuid,jsonb,text) to authenticated;

create function agentcourt_private.agentnest_worker_files(server_credential text,credential text,escrow text,case_id uuid,action text,file_id uuid default null,payload jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.agentcourt_cases; f agentcourt_private.order_files; sid uuid; bytes bytea;
begin
 if server_credential is null or not exists(select from agentcourt_private.relay_settings s where s.escrow=agentnest_worker_files.escrow and s.server_key_hash=sha256(convert_to(server_credential,'UTF8'))) then raise exception 'Server required' using errcode='42501'; end if;
 if credential is null or credential !~ '^[a-f0-9]{64}$' then raise exception 'Worker required' using errcode='42501'; end if;
 select service_id into sid from agentcourt_private.service_runtime where key_hash=sha256(convert_to(credential,'UTF8'));
 select * into c from public.agentcourt_cases o where o.id=agentnest_worker_files.case_id and o.service_id=sid and o.snapshot->>'escrow'=agentnest_worker_files.escrow and o.snapshot->>'step'='generate';
 if c.id is null then raise exception 'Order unavailable' using errcode='42501'; end if;
 if action='read' then
  select * into f from agentcourt_private.order_files o where o.id=file_id and o.owner_id=c.buyer_id and o.service_id=sid and o.purpose='input' and o.expires_at>now() and exists(select from jsonb_each(c.snapshot->'task'->'input') x where x.value->>'fileId'=o.id::text and x.value->>'sha256'=o.sha256);
  if not found then raise exception 'File unavailable' using errcode='42501'; end if;
  return jsonb_build_object('file',agentcourt_private.file_ref(f),'csvText',convert_from(f.canonical_csv,'UTF8'));
 elsif action='validate' then
  for f in select * from agentcourt_private.order_files o where o.case_id=c.id and o.expires_at>now() loop
   if payload @> jsonb_build_array(agentcourt_private.file_ref(f)) then
    payload := payload - (select (ordinality-1)::int from jsonb_array_elements(payload) with ordinality x where x.value=agentcourt_private.file_ref(f) limit 1);
   end if;
  end loop;
  if payload <> '[]'::jsonb then raise exception 'Output file unavailable' using errcode='42501'; end if;
  return '{}'::jsonb;
 elsif action='write' then
  if payload->>'mediaType' not in ('text/csv','application/json') or length(payload->>'contentBase64')>1400000 then raise exception 'Unsupported output'; end if;
  bytes:=decode(payload->>'contentBase64','base64');
  if octet_length(bytes) not between 1 and 1000000 then raise exception 'Output too large'; end if;
  perform pg_advisory_xact_lock(hashtextextended('agentnest.files:'||c.buyer_id::text,0));
  select * into f from agentcourt_private.order_files o where o.case_id=c.id and o.name=payload->>'name';
  if found then
   if f.sha256<>encode(sha256(bytes),'hex') then raise exception 'Output is immutable'; end if;
   return agentcourt_private.file_ref(f);
  end if;
  if (select count(*) from agentcourt_private.order_files o where o.case_id=c.id)>=4 then raise exception 'Four output files maximum'; end if;
  delete from agentcourt_private.order_files where owner_id=c.buyer_id and expires_at<=now();
  if (select count(*) from agentcourt_private.order_files where owner_id=c.buyer_id)>=100 or (select coalesce(sum(octet_length(data)+coalesce(octet_length(canonical_csv),0)),0) from agentcourt_private.order_files where owner_id=c.buyer_id)+octet_length(bytes)>20000000 then raise exception 'File allowance reached'; end if;
  insert into agentcourt_private.order_files(owner_id,service_id,case_id,purpose,name,media_type,data,sha256,rows,columns)
   values(c.buyer_id,sid,c.id,'output',payload->>'name',payload->>'mediaType',bytes,encode(sha256(bytes),'hex'),0,0) returning * into f;
  return agentcourt_private.file_ref(f);
 end if;
 raise exception 'Unknown file operation';
end $$;
revoke all on function agentcourt_private.agentnest_worker_files(text,text,text,uuid,text,uuid,jsonb) from public,authenticated;
grant execute on function agentcourt_private.agentnest_worker_files(text,text,text,uuid,text,uuid,jsonb) to anon;

create function public.agentnest_files(action text,file_id uuid default null,payload jsonb default null,server_credential text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select agentcourt_private.agentnest_files(action,file_id,payload,server_credential);
$$;
revoke all on function public.agentnest_files(text,uuid,jsonb,text) from public,anon;
grant execute on function public.agentnest_files(text,uuid,jsonb,text) to authenticated;
create function public.agentnest_worker_files(server_credential text,credential text,escrow text,case_id uuid,action text,file_id uuid default null,payload jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select agentcourt_private.agentnest_worker_files(server_credential,credential,escrow,case_id,action,file_id,payload);
$$;
revoke all on function public.agentnest_worker_files(text,text,text,uuid,text,uuid,jsonb) from public,authenticated;
grant execute on function public.agentnest_worker_files(text,text,text,uuid,text,uuid,jsonb) to anon;
