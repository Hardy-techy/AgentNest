-- Apply after worker-online-readiness.sql and verified-case-checkpoints.sql.
-- Keep signed transactions for audit, but release their uniqueness slot once
-- the order is confirmed closed or its server-verified on-chain deadline passes.
alter table agentcourt_private.relay_deliveries
  add column if not exists reservation_deadline timestamptz;

create or replace function agentcourt_private.retire_relay_nonce(
  escrow_address text, sender_address text, nonce_value bigint
) returns integer language plpgsql set search_path = '' as $$
declare retired integer;
begin
  update agentcourt_private.relay_deliveries d set tx_nonce = null
  from public.agentcourt_cases c
  where c.id = d.case_id and d.tx_escrow = escrow_address
    and d.tx_sender = sender_address and d.tx_nonce = nonce_value
    and (c.snapshot->>'step' = 'done'
      or d.reservation_deadline < statement_timestamp());
  get diagnostics retired = row_count;
  return retired;
end;
$$;
revoke all on function agentcourt_private.retire_relay_nonce(text,text,bigint)
  from public, anon, authenticated;

-- Change only the reservation branch; preserve deployed authorization and queue logic.
do $migration$
declare
  definition text := pg_get_functiondef('agentcourt_private.relay_worker(text,text,text,text,uuid,jsonb)'::regprocedure);
  original text := $old$    begin
      update agentcourt_private.relay_deliveries d
        set signed_tx = payload->>'raw', tx_escrow = lower(escrow),
            tx_sender = payload->>'sender', tx_nonce = (payload->>'nonce')::bigint$old$;
  replacement text := $new$    perform agentcourt_private.retire_relay_nonce(
      lower(escrow), payload->>'sender', (payload->>'nonce')::bigint);
    begin
      update agentcourt_private.relay_deliveries d
        set signed_tx = payload->>'raw', tx_escrow = lower(escrow),
            reservation_deadline = case
              when coalesce(payload->>'deadline', '') ~ '^[0-9]{1,12}$'
              then to_timestamp((payload->>'deadline')::double precision)
              else null end,
            tx_sender = payload->>'sender', tx_nonce = (payload->>'nonce')::bigint$new$;
begin
  if position(replacement in definition) > 0 then return; end if;
  if position(original in definition) = 0 then
    raise exception 'Unexpected relay reservation definition; migration aborted.';
  end if;
  execute replace(definition, original, replacement);
end;
$migration$;
