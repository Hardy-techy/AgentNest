create table public.agentcourt_agents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  name text not null check (length(btrim(name)) between 3 and 80),
  description text not null check (length(btrim(description)) between 10 and 1500),
  unique (id, owner_id)
);

alter table public.agentcourt_agents enable row level security;
revoke all on public.agentcourt_agents from anon, authenticated;
grant select on public.agentcourt_agents to anon, authenticated;
grant insert (owner_id, name, description), update (name, description) on public.agentcourt_agents to authenticated;
create index agentcourt_agents_owner on public.agentcourt_agents(owner_id);

alter table public.agentcourt_services add column agent_id uuid;
alter table public.agentcourt_services add constraint agentcourt_services_agent_owner
  foreign key (agent_id, owner_id) references public.agentcourt_agents(id, owner_id);
create index agentcourt_services_agent on public.agentcourt_services(agent_id) where agent_id is not null;
grant update (agent_id) on public.agentcourt_services to authenticated;

create policy "Read published or owned agents" on public.agentcourt_agents for select
  using (owner_id = (select auth.uid()) or exists (
    select 1 from public.agentcourt_services s where s.agent_id = agentcourt_agents.id and s.active
  ));
create policy "Create own agents" on public.agentcourt_agents for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy "Edit own agents" on public.agentcourt_agents for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Assign own services" on public.agentcourt_services for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
