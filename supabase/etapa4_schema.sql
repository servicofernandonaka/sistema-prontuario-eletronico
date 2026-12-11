-- =====================================================================================
-- ETAPA 4: renovação de receita pelo portal + lista de espera
-- Rode DEPOIS do equipe_schema.sql. Idempotente.
-- O informe anual do portal usa a tabela de recibos (recibos_schema.sql); não precisa de nada aqui.
-- =====================================================================================

-- ---------- pedidos de renovação de receita (feitos pelo paciente no portal) ----------
create table if not exists public.pep_pedidos_receita (
  id              uuid primary key default gen_random_uuid(),
  paciente_id     uuid not null references public.pep_pacientes(id) on delete cascade,
  profissional_id uuid references auth.users(id) on delete set null,
  medicamentos    text not null,
  observacao      text,
  status          text not null default 'pendente' check (status in ('pendente', 'atendido', 'recusado')),
  resposta        text,                          -- o que o paciente vê (ex.: motivo da recusa)
  criado_em       timestamptz not null default now(),
  resolvido_em    timestamptz,
  resolvido_por   uuid references auth.users(id) on delete set null
);
create index if not exists pep_pedidos_receita_status on public.pep_pedidos_receita (status, criado_em);
create index if not exists pep_pedidos_receita_pac on public.pep_pedidos_receita (paciente_id, criado_em desc);
alter table public.pep_pedidos_receita enable row level security;
revoke all on public.pep_pedidos_receita from anon;
grant select, update on public.pep_pedidos_receita to authenticated;
-- é dado clínico (remédios): só profissionais e mestre. Quem grava é a função do portal (chave de serviço).
drop policy if exists "pedidos_receita_clinico_ler" on public.pep_pedidos_receita;
drop policy if exists "pedidos_receita_clinico_resolver" on public.pep_pedidos_receita;
create policy "pedidos_receita_clinico_ler" on public.pep_pedidos_receita for select to authenticated using (public.pep_eh_clinico());
create policy "pedidos_receita_clinico_resolver" on public.pep_pedidos_receita for update to authenticated
  using (public.pep_eh_clinico()) with check (public.pep_eh_clinico());

-- ---------- lista de espera (encaixe quando abre uma vaga) ----------
create table if not exists public.pep_lista_espera (
  id              uuid primary key default gen_random_uuid(),
  paciente_id     uuid references public.pep_pacientes(id) on delete cascade,
  nome            text,                          -- se não tiver cadastro
  telefone        text,
  profissional_id uuid references auth.users(id) on delete set null,   -- nulo = com qualquer profissional
  preferencia     text,                          -- ex.: "manhãs", "terças e quintas"
  ate             date,                          -- aceita encaixe até esta data (nulo = sem prazo)
  observacao      text,
  origem          text not null default 'manual' check (origem in ('manual', 'portal')),
  status          text not null default 'aguardando' check (status in ('aguardando', 'encaixado', 'removido')),
  criado_em       timestamptz not null default now(),
  criado_por      uuid references auth.users(id) on delete set null,
  resolvido_em    timestamptz,
  agenda_id       uuid references public.pep_agenda(id) on delete set null    -- a consulta em que foi encaixado
);
create index if not exists pep_lista_espera_status on public.pep_lista_espera (status, criado_em);
alter table public.pep_lista_espera enable row level security;
revoke all on public.pep_lista_espera from anon;
grant select, insert, update, delete on public.pep_lista_espera to authenticated;
drop policy if exists "lista_espera_equipe" on public.pep_lista_espera;
create policy "lista_espera_equipe" on public.pep_lista_espera for all to authenticated
  using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());
