-- =====================================================================================
-- EQUIPE E PAPÉIS (etapa 1 da clínica com vários profissionais)
--   mestre       : tudo; gerencia a equipe; edita e apaga cadastros de pacientes; vê os acessos de todos
--   profissional : prontuário completo de TODOS os pacientes; escreve só nos PRÓPRIOS atendimentos
--   secretaria   : agenda, cadastro (dados pessoais), recibos; NÃO vê nada clínico
-- Conta logada que NÃO está na equipe (ou está desativada) não vê nada de pacientes.
--
-- Transição: todas as contas que já existem entram como "profissional" (ninguém perde acesso de repente)
-- e fernando.nakajima@gmail.com entra como "mestre". Depois, ajuste na tela Equipe do app.
-- Idempotente: pode rodar mais de uma vez. Não apaga dados; só troca as REGRAS de acesso.
-- Tabelas de referência (CID-10, SIGTAP, TUSS, medicamentos, analitos) ficam como estão.
-- =====================================================================================

-- ---------- 1) tabela da equipe ----------
create table if not exists public.pep_equipe (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  email          text not null,
  nome           text,
  papel          text not null check (papel in ('mestre', 'profissional', 'secretaria')),
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);

revoke all on public.pep_equipe from anon;
grant select, insert, update, delete on public.pep_equipe to authenticated;

-- ---------- 2) funções de papel (usadas pelas regras de todas as tabelas) ----------
-- security definer: leem a tabela da equipe sem depender das regras dela (evita laço de permissões)
create or replace function public.pep_papel() returns text
language sql stable security definer set search_path = public as $$
  select papel from public.pep_equipe where user_id = auth.uid() and ativo
$$;
create or replace function public.pep_eh_equipe()  returns boolean language sql stable security definer set search_path = public as $$ select public.pep_papel() is not null $$;
create or replace function public.pep_eh_clinico() returns boolean language sql stable security definer set search_path = public as $$ select coalesce(public.pep_papel() in ('mestre', 'profissional'), false) $$;
create or replace function public.pep_eh_mestre()  returns boolean language sql stable security definer set search_path = public as $$ select coalesce(public.pep_papel() = 'mestre', false) $$;
revoke all on function public.pep_papel(), public.pep_eh_equipe(), public.pep_eh_clinico(), public.pep_eh_mestre() from public, anon;
grant execute on function public.pep_papel(), public.pep_eh_equipe(), public.pep_eh_clinico(), public.pep_eh_mestre() to authenticated;

-- ---------- 3) transição: contas que já existem ----------
insert into public.pep_equipe (user_id, email, papel)
select u.id, lower(coalesce(u.email, '')), case when lower(u.email) = 'fernando.nakajima@gmail.com' then 'mestre' else 'profissional' end
  from auth.users u
on conflict (user_id) do nothing;
-- garante o mestre mesmo se a conta já estava na equipe com outro papel
update public.pep_equipe e set papel = 'mestre', ativo = true
  from auth.users u where u.id = e.user_id and lower(u.email) = 'fernando.nakajima@gmail.com' and e.papel <> 'mestre';

-- ---------- 4) regras da tabela da equipe ----------
alter table public.pep_equipe enable row level security;
drop policy if exists "equipe_ler" on public.pep_equipe;
create policy "equipe_ler" on public.pep_equipe for select to authenticated using (user_id = auth.uid() or public.pep_eh_equipe());
drop policy if exists "equipe_mestre" on public.pep_equipe;
create policy "equipe_mestre" on public.pep_equipe for all to authenticated using (public.pep_eh_mestre()) with check (public.pep_eh_mestre());

-- nunca ficar sem mestre ativo (impede o mestre de se rebaixar, desativar ou apagar sozinho)
create or replace function public.pep_equipe_guarda() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.papel = 'mestre' and old.ativo and not exists (select 1 from public.pep_equipe where papel = 'mestre' and ativo) then
    raise exception 'A equipe precisa ter pelo menos um mestre ativo.';
  end if;
  return null;
end $$;
drop trigger if exists pep_equipe_guarda on public.pep_equipe;
create constraint trigger pep_equipe_guarda after update or delete on public.pep_equipe
  for each row execute function public.pep_equipe_guarda();

-- adicionar/alterar alguém da equipe pelo e-mail (o mestre não lê auth.users diretamente)
create or replace function public.pep_equipe_salvar(p_email text, p_papel text, p_nome text default null, p_ativo boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.pep_eh_mestre() then raise exception 'Só o mestre pode alterar a equipe.'; end if;
  if p_papel not in ('mestre', 'profissional', 'secretaria') then raise exception 'Papel inválido.'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Não existe conta com o e-mail %. Crie antes em Supabase → Authentication → Add user.', trim(p_email);
  end if;
  insert into public.pep_equipe (user_id, email, nome, papel, ativo) values (uid, lower(trim(p_email)), nullif(trim(p_nome), ''), p_papel, p_ativo)
  on conflict (user_id) do update set papel = excluded.papel, ativo = excluded.ativo,
    nome = coalesce(excluded.nome, public.pep_equipe.nome), email = excluded.email, atualizado_em = now();
  return jsonb_build_object('user_id', uid, 'papel', p_papel, 'ativo', p_ativo);
end $$;
revoke all on function public.pep_equipe_salvar(text, text, text, boolean) from public, anon;
grant execute on function public.pep_equipe_salvar(text, text, text, boolean) to authenticated;

-- ---------- 5) pacientes: equipe cadastra e edita; só o mestre apaga ----------
drop policy if exists "pep_pacientes_autenticados" on public.pep_pacientes;
drop policy if exists "pacientes_equipe_ler" on public.pep_pacientes;
drop policy if exists "pacientes_equipe_incluir" on public.pep_pacientes;
drop policy if exists "pacientes_equipe_alterar" on public.pep_pacientes;
drop policy if exists "pacientes_mestre_apagar" on public.pep_pacientes;
create policy "pacientes_equipe_ler"     on public.pep_pacientes for select to authenticated using (public.pep_eh_equipe());
create policy "pacientes_equipe_incluir" on public.pep_pacientes for insert to authenticated with check (public.pep_eh_equipe());
create policy "pacientes_equipe_alterar" on public.pep_pacientes for update to authenticated using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());
create policy "pacientes_mestre_apagar"  on public.pep_pacientes for delete to authenticated using (public.pep_eh_mestre());

-- ---------- 6) agenda: toda a equipe (a separação por profissional vem na etapa 2) ----------
drop policy if exists "pep_agenda_acesso" on public.pep_agenda;
drop policy if exists "pep_agenda_aut" on public.pep_agenda;
drop policy if exists "agenda_equipe" on public.pep_agenda;
create policy "agenda_equipe" on public.pep_agenda for all to authenticated using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());

-- ---------- 7) dados clínicos do paciente: só profissionais (e mestre) ----------
do $$ declare t text; begin
  foreach t in array array['pep_alergias', 'pep_problemas', 'pep_anexos', 'pep_escalas', 'pep_vacinas', 'pep_rastreamentos'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_aut', t);
      execute format('drop policy if exists %I on public.%I', t || '_clinico', t);
      execute format('create policy %I on public.%I for all to authenticated using (public.pep_eh_clinico()) with check (public.pep_eh_clinico())', t || '_clinico', t);
    end if;
  end loop;
end $$;

-- verificação pública por QR (receita, atestado, recibo…): a equipe registra (a secretária emite recibos)
drop policy if exists "pep_verificacoes_aut" on public.pep_verificacoes;
drop policy if exists "verificacoes_equipe" on public.pep_verificacoes;
create policy "verificacoes_equipe" on public.pep_verificacoes for all to authenticated using (public.pep_eh_equipe()) with check (public.pep_eh_equipe());

-- ---------- 8) atendimentos: profissionais LEEM todos; cada um ESCREVE só nos próprios ----------
drop policy if exists "atend_dono" on public.pep_atendimentos;
drop policy if exists "atend_ler" on public.pep_atendimentos;
drop policy if exists "atend_escrever" on public.pep_atendimentos;
create policy "atend_ler"      on public.pep_atendimentos for select to authenticated using (public.pep_eh_clinico());
create policy "atend_escrever" on public.pep_atendimentos for all to authenticated
  using (profissional_id = auth.uid() and public.pep_eh_clinico()) with check (profissional_id = auth.uid() and public.pep_eh_clinico());

-- tabelas ligadas ao atendimento (atendimento_id): mesma regra
do $$ declare r record; begin
  for r in select * from (values
      ('pep_atestados', 'pep_atestados_dono'), ('pep_documentos_assinados', 'pep_documentos_assinados_dono'),
      ('pep_encaminhamentos', 'pep_encaminhamentos_dono'), ('pep_prescricoes', 'presc_dono'), ('pep_relatorios', 'pep_relatorios_dono'),
      ('pep_solicitacoes_exames', 'solic_dono'), ('pep_atendimento_problemas', 'problemas_dono')) as v(t, antiga) loop
    if to_regclass('public.' || r.t) is not null then
      execute format('drop policy if exists %I on public.%I', r.antiga, r.t);
      execute format('drop policy if exists %I on public.%I', r.t || '_ler', r.t);
      execute format('drop policy if exists %I on public.%I', r.t || '_escrever', r.t);
      execute format('create policy %I on public.%I for select to authenticated using (public.pep_eh_clinico())', r.t || '_ler', r.t);
      execute format('create policy %I on public.%I for all to authenticated using (public.pep_eh_clinico() and exists (select 1 from public.pep_atendimentos a where a.id = %I.atendimento_id and a.profissional_id = auth.uid())) with check (public.pep_eh_clinico() and exists (select 1 from public.pep_atendimentos a where a.id = %I.atendimento_id and a.profissional_id = auth.uid()))',
        r.t || '_escrever', r.t, r.t, r.t);
    end if;
  end loop;
end $$;

-- itens de receita e de pedido de exame (ligados ao atendimento por um nível a mais)
drop policy if exists "presc_item_dono" on public.pep_prescricao_itens;
drop policy if exists "presc_item_ler" on public.pep_prescricao_itens;
drop policy if exists "presc_item_escrever" on public.pep_prescricao_itens;
create policy "presc_item_ler" on public.pep_prescricao_itens for select to authenticated using (public.pep_eh_clinico());
create policy "presc_item_escrever" on public.pep_prescricao_itens for all to authenticated
  using (public.pep_eh_clinico() and exists (select 1 from public.pep_prescricoes p join public.pep_atendimentos a on a.id = p.atendimento_id where p.id = pep_prescricao_itens.prescricao_id and a.profissional_id = auth.uid()))
  with check (public.pep_eh_clinico() and exists (select 1 from public.pep_prescricoes p join public.pep_atendimentos a on a.id = p.atendimento_id where p.id = pep_prescricao_itens.prescricao_id and a.profissional_id = auth.uid()));
drop policy if exists "solic_item_dono" on public.pep_solicitacao_itens;
drop policy if exists "solic_item_ler" on public.pep_solicitacao_itens;
drop policy if exists "solic_item_escrever" on public.pep_solicitacao_itens;
create policy "solic_item_ler" on public.pep_solicitacao_itens for select to authenticated using (public.pep_eh_clinico());
create policy "solic_item_escrever" on public.pep_solicitacao_itens for all to authenticated
  using (public.pep_eh_clinico() and exists (select 1 from public.pep_solicitacoes_exames s join public.pep_atendimentos a on a.id = s.atendimento_id where s.id = pep_solicitacao_itens.solicitacao_id and a.profissional_id = auth.uid()))
  with check (public.pep_eh_clinico() and exists (select 1 from public.pep_solicitacoes_exames s join public.pep_atendimentos a on a.id = s.atendimento_id where s.id = pep_solicitacao_itens.solicitacao_id and a.profissional_id = auth.uid()));

-- resultados de exames: profissionais leem todos; cada um altera os que lançou
drop policy if exists "pep_result_dono" on public.pep_resultados;
drop policy if exists "result_ler" on public.pep_resultados;
drop policy if exists "result_escrever" on public.pep_resultados;
create policy "result_ler"      on public.pep_resultados for select to authenticated using (public.pep_eh_clinico());
create policy "result_escrever" on public.pep_resultados for all to authenticated
  using (profissional_id = auth.uid() and public.pep_eh_clinico()) with check (profissional_id = auth.uid() and public.pep_eh_clinico());

-- ---------- 9) dados do profissional: cada um edita os seus; a equipe lê (nomes na agenda e nos recibos) ----------
drop policy if exists "prof_equipe_ler" on public.pep_profissional;
create policy "prof_equipe_ler" on public.pep_profissional for select to authenticated using (public.pep_eh_equipe());

-- ---------- 10) registro de acessos: cada um vê os seus; o mestre vê todos ----------
drop policy if exists "pep_acessos_ler" on public.pep_acessos;
create policy "pep_acessos_ler" on public.pep_acessos for select to authenticated using (profissional_id = auth.uid() or public.pep_eh_mestre());

-- ---------- aviso se a conta mestre ainda não existe ----------
do $$ begin
  if not exists (select 1 from public.pep_equipe where papel = 'mestre' and ativo) then
    raise warning 'ATENÇÃO: não achei a conta fernando.nakajima@gmail.com. Crie em Authentication → Add user e rode este arquivo de novo. Até lá, todas as contas seguem como profissional.';
  end if;
end $$;

-- ---------- conferência (só leitura) ----------
-- select e.email, e.papel, e.ativo from public.pep_equipe e order by e.papel, e.email;
