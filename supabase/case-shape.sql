alter table public.agentcourt_cases add constraint case_snapshot_shape check (coalesce(
  jsonb_typeof(snapshot)='object'
  and jsonb_typeof(snapshot->'cases')='array'
  and jsonb_array_length(snapshot->'cases')=1
  and jsonb_typeof(snapshot->'task')='object'
  and jsonb_typeof(snapshot->'task'->'recipe')='object'
  and jsonb_typeof(snapshot->'task'->'input')='string'
  and jsonb_typeof(snapshot->'receipts')='array'
  and snapshot->>'buyer' ~ '^0x[0-9a-fA-F]{40}$'
  and snapshot->>'provider' ~ '^0x[0-9a-fA-F]{40}$'
  and snapshot->>'verifier' ~ '^0x[0-9a-fA-F]{40}$'
  and snapshot->>'buyer'<>snapshot->>'provider'
  and snapshot->'cases'->0->>'id' ~ '^0x[0-9a-fA-F]{64}$'
  and snapshot->>'step' in ('token','escrow','transfer','approve','fund','bond','quote','assign','generate','submit','settle','done','recover'),
  false));
