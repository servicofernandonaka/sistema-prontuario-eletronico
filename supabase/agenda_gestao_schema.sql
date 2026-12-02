-- Agendamento online: o MESTRE e a SECRETÁRIA podem ajustar a agenda de qualquer profissional da equipe
-- (dias, horários, bloqueios). Cada profissional continua ajustando a própria. Fica registrado quem alterou.
-- Rode DEPOIS do equipe_schema.sql e do etapa2_schema.sql. Idempotente.
alter table public.pep_agenda_config add column if not exists atualizado_por uuid references auth.users(id) on delete set null;

drop policy if exists "agenda_config_gestao_incluir" on public.pep_agenda_config;
drop policy if exists "agenda_config_gestao_alterar" on public.pep_agenda_config;
create policy "agenda_config_gestao_incluir" on public.pep_agenda_config for insert to authenticated
  with check (public.pep_papel() in ('mestre', 'secretaria')
    and exists (select 1 from public.pep_equipe e where e.user_id = owner_id and e.papel in ('mestre', 'profissional') and e.ativo));
create policy "agenda_config_gestao_alterar" on public.pep_agenda_config for update to authenticated
  using (public.pep_papel() in ('mestre', 'secretaria'))
  with check (public.pep_papel() in ('mestre', 'secretaria')
    and exists (select 1 from public.pep_equipe e where e.user_id = owner_id and e.papel in ('mestre', 'profissional') and e.ativo));
