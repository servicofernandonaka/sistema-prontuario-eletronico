-- Prazos dos exames de controle de crônicos (tela "Prazos dos exames" da Busca ativa).
-- Uma linha por profissional; só o próprio lê e altera. Guarda apenas os ajustes de prazo (nenhum dado de paciente).
create table if not exists public.pep_prazos_cronicos (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);
alter table public.pep_prazos_cronicos enable row level security;
revoke all on public.pep_prazos_cronicos from anon;
grant select, insert, update, delete on public.pep_prazos_cronicos to authenticated;
create policy pep_prazos_cronicos_dono on public.pep_prazos_cronicos for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy pep_mfa_exigido on public.pep_prazos_cronicos as restrictive for all to authenticated
  using ((select pep_mfa_ok())) with check ((select pep_mfa_ok()));
