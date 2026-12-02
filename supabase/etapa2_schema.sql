-- =====================================================================================
-- ETAPA 2 (parte 1): pré-consulta só para profissionais + portal do paciente da CLÍNICA
-- Rode DEPOIS do equipe_schema.sql. Idempotente. Não precisa republicar nenhuma função.
-- =====================================================================================

-- ---------- 1) pré-consulta numa tabela própria (a agenda é vista pela secretária; as respostas são clínicas) ----------
create table if not exists public.pep_preconsultas (
  agenda_id      uuid primary key references public.pep_agenda(id) on delete cascade,
  respostas      jsonb not null,
  respondido_em  timestamptz not null default now()
);
alter table public.pep_preconsultas enable row level security;
revoke all on public.pep_preconsultas from anon;
grant select, insert, update, delete on public.pep_preconsultas to authenticated;
drop policy if exists "preconsultas_clinico" on public.pep_preconsultas;
create policy "preconsultas_clinico" on public.pep_preconsultas for all to authenticated
  using (public.pep_eh_clinico()) with check (public.pep_eh_clinico());

-- move o que já existe e limpa a coluna da agenda (fica só a data em preconsulta_em, que não é clínica)
insert into public.pep_preconsultas (agenda_id, respostas, respondido_em)
  select id, preconsulta, coalesce(preconsulta_em, now()) from public.pep_agenda where preconsulta is not null
on conflict (agenda_id) do update set respostas = excluded.respostas, respondido_em = excluded.respondido_em;
update public.pep_agenda set preconsulta = null where preconsulta is not null;

-- daqui para frente: toda pré-consulta gravada na agenda (pelas funções do site) vai direto para a tabela nova
create or replace function public.pep_agenda_preconsulta_mover() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.preconsulta is not null then
    insert into public.pep_preconsultas (agenda_id, respostas, respondido_em)
      values (new.id, new.preconsulta, coalesce(new.preconsulta_em, now()))
    on conflict (agenda_id) do update set respostas = excluded.respostas, respondido_em = excluded.respondido_em;
    new.preconsulta := null;
  end if;
  return new;
end $$;
drop trigger if exists pep_agenda_preconsulta_mover on public.pep_agenda;
create trigger pep_agenda_preconsulta_mover before update of preconsulta on public.pep_agenda
  for each row execute function public.pep_agenda_preconsulta_mover();
-- consulta NOVA já com pré-consulta: depois de gravada (a tabela nova aponta para ela), move e limpa
create or replace function public.pep_agenda_preconsulta_mover_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.preconsulta is not null then update public.pep_agenda set preconsulta = preconsulta where id = new.id; end if;  -- dispara o trigger de update
  return null;
end $$;
drop trigger if exists pep_agenda_preconsulta_mover_novo on public.pep_agenda;
create trigger pep_agenda_preconsulta_mover_novo after insert on public.pep_agenda
  for each row execute function public.pep_agenda_preconsulta_mover_novo();

-- ---------- 2) portal do paciente da clínica (antes: só de quem enviou o convite) ----------
drop policy if exists "portal_convites_dono" on public.pep_portal_convites;
drop policy if exists "portal_convites_equipe" on public.pep_portal_convites;
create policy "portal_convites_equipe" on public.pep_portal_convites for all to authenticated using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());

drop policy if exists "portal_sessoes_ler" on public.pep_portal_sessoes;
drop policy if exists "portal_sessoes_revogar" on public.pep_portal_sessoes;
drop policy if exists "portal_sessoes_equipe_ler" on public.pep_portal_sessoes;
drop policy if exists "portal_sessoes_equipe_revogar" on public.pep_portal_sessoes;
create policy "portal_sessoes_equipe_ler" on public.pep_portal_sessoes for select to authenticated using (public.pep_eh_equipe());
create policy "portal_sessoes_equipe_revogar" on public.pep_portal_sessoes for update to authenticated using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());

drop policy if exists "portal_log_ler" on public.pep_portal_log;
drop policy if exists "portal_log_equipe_ler" on public.pep_portal_log;
create policy "portal_log_equipe_ler" on public.pep_portal_log for select to authenticated using (public.pep_eh_equipe());

-- documentos do portal são clínicos (receitas, exames): só profissionais
drop policy if exists "portal_docs_dono" on public.pep_portal_docs;
drop policy if exists "portal_docs_clinico" on public.pep_portal_docs;
create policy "portal_docs_clinico" on public.pep_portal_docs for all to authenticated using (public.pep_eh_clinico()) with check (public.pep_eh_clinico());

-- ---------- 3) agendamento online: a equipe enxerga os links de cada profissional (cada um continua editando só o seu) ----------
drop policy if exists "agenda_config_equipe_ler" on public.pep_agenda_config;
create policy "agenda_config_equipe_ler" on public.pep_agenda_config for select to authenticated using (public.pep_eh_equipe());
