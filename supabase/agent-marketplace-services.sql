alter table public.agentcourt_services
  drop constraint agentcourt_services_kind_check,
  add constraint agentcourt_services_kind_check
    check (kind in ('catalog','liquidity','treasury','polymarket','polymarket-market','polymarket-redeemable','contract-security','aave'));

alter table public.agentcourt_cases drop constraint case_snapshot_shape,
  add constraint case_snapshot_shape check (coalesce(
    jsonb_typeof(snapshot)='object'
    and jsonb_typeof(snapshot->'cases')='array'
    and jsonb_array_length(snapshot->'cases')=1
    and jsonb_typeof(snapshot->'task')='object'
    and case coalesce(snapshot->'task'->>'kind','catalog')
      when 'catalog' then jsonb_typeof(snapshot->'task'->'recipe')='object' and jsonb_typeof(snapshot->'task'->'input')='string'
      when 'liquidity' then jsonb_typeof(snapshot->'task'->'block')='number' and jsonb_typeof(snapshot->'task'->'blockHash')='string' and jsonb_typeof(snapshot->'task'->'pool')='string'
      when 'treasury' then jsonb_typeof(snapshot->'task'->'expected')='string' and jsonb_typeof(snapshot->'task'->'actual')='string'
      when 'polymarket' then snapshot->'task'->>'address' ~ '^0x[0-9a-fA-F]{40}$'
        and jsonb_typeof(snapshot->'task'->'snapshot')='object'
        and snapshot->'task'->>'snapshotSignature' ~ '^0x[0-9a-fA-F]{130}$'
      when 'polymarket-market' then snapshot->'task'->>'eventSlug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        and jsonb_typeof(snapshot->'task'->'snapshot')='object'
        and snapshot->'task'->>'snapshotSignature' ~ '^0x[0-9a-fA-F]{130}$'
      when 'polymarket-redeemable' then snapshot->'task'->>'address' ~ '^0x[0-9a-fA-F]{40}$'
        and jsonb_typeof(snapshot->'task'->'snapshot')='object'
        and snapshot->'task'->>'snapshotSignature' ~ '^0x[0-9a-fA-F]{130}$'
      when 'contract-security' then snapshot->'task'->>'address' ~ '^0x[0-9a-fA-F]{40}$'
        and snapshot->'task'->>'network' in ('ethereum','base','arbitrum','bsc','polygon','qie-testnet')
        and jsonb_typeof(snapshot->'task'->'block')='number'
        and snapshot->'task'->>'blockHash' ~ '^0x[0-9a-fA-F]{64}$'
      when 'aave' then snapshot->'task'->>'address' ~ '^0x[0-9a-fA-F]{40}$'
        and snapshot->'task'->>'network' in ('ethereum','base')
        and jsonb_typeof(snapshot->'task'->'block')='number'
        and snapshot->'task'->>'blockHash' ~ '^0x[0-9a-fA-F]{64}$'
      else false
    end
    and jsonb_typeof(snapshot->'receipts')='array'
    and snapshot->>'buyer' ~ '^0x[0-9a-fA-F]{40}$'
    and snapshot->>'provider' ~ '^0x[0-9a-fA-F]{40}$'
    and snapshot->>'verifier' ~ '^0x[0-9a-fA-F]{40}$'
    and lower(snapshot->>'buyer')<>lower(snapshot->>'provider')
    and snapshot->'cases'->0->>'id' ~ '^0x[0-9a-fA-F]{64}$'
    and snapshot->>'step' in ('token','escrow','transfer','approve','fund','bond','quote','assign','generate','submit','settle','done','recover'),
    false));
