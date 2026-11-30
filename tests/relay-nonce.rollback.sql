-- Run against the private database as its migration owner. All writes roll back.
begin;
do $$
declare
  active_id uuid;
  closed_id uuid;
  escrow_address text := '0x12d1057a355717bfd86804fe95fd6af6fd060bb6';
  sender_address text := '0x0000000000000000000000000000000000000001';
  nonce_value bigint := 9223372036854770000;
  saved text;
begin
  select c.id into active_id from public.agentcourt_cases c
    join agentcourt_private.relay_deliveries d on d.case_id=c.id
    where c.snapshot->>'step'='generate' limit 1;
  select c.id into closed_id from public.agentcourt_cases c
    join agentcourt_private.relay_deliveries d on d.case_id=c.id
    where c.snapshot->>'step'='done' and d.signed_tx is not null limit 1;
  if active_id is null or closed_id is null then raise exception 'Test fixtures unavailable'; end if;
  update agentcourt_private.relay_deliveries set tx_escrow=escrow_address,
    tx_sender=sender_address, tx_nonce=nonce_value,
    reservation_deadline=now()+interval '5 minutes' where case_id=active_id;
  if agentcourt_private.retire_relay_nonce(escrow_address,sender_address,nonce_value) <> 0 then
    raise exception 'Active order reservation was released'; end if;
  update agentcourt_private.relay_deliveries set reservation_deadline=now()-interval '1 minute'
    where case_id=active_id;
  if agentcourt_private.retire_relay_nonce(escrow_address,'0x0000000000000000000000000000000000000002',nonce_value) <> 0 then
    raise exception 'Another sender reservation was released'; end if;
  if agentcourt_private.retire_relay_nonce(escrow_address,sender_address,nonce_value) <> 1 then
    raise exception 'Expired order reservation remained blocked'; end if;
  select signed_tx into saved from agentcourt_private.relay_deliveries where case_id=closed_id;
  update agentcourt_private.relay_deliveries set tx_escrow=escrow_address,
    tx_sender=sender_address, tx_nonce=nonce_value, reservation_deadline=null where case_id=closed_id;
  if agentcourt_private.retire_relay_nonce(escrow_address,sender_address,nonce_value) <> 1 then
    raise exception 'Legacy closed order reservation remained blocked'; end if;
  if (select signed_tx is distinct from saved from agentcourt_private.relay_deliveries where case_id=closed_id) then
    raise exception 'Signed audit transaction changed'; end if;
  if has_function_privilege('anon','agentcourt_private.retire_relay_nonce(text,text,bigint)','execute')
    or has_function_privilege('authenticated','agentcourt_private.retire_relay_nonce(text,text,bigint)','execute') then
    raise exception 'Public nonce retirement access'; end if;
end;
$$;
rollback;
