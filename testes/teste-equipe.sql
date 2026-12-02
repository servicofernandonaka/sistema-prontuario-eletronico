-- Teste do supabase/equipe_schema.sql num PostgreSQL local que imita o banco ATUAL (mesmas regras de 02/12/2026).
-- Uso (banco VAZIO de teste, nunca o real): psql -v ON_ERROR_STOP=1 -f testes/teste-equipe.sql
\set QUIET on
create schema auth; create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
grant usage on schema public, auth to authenticated, anon;
alter default privileges in schema public grant all on tables to authenticated, anon;   -- como no Supabase
alter default privileges in schema public grant execute on functions to anon, authenticated;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'Fernando.Nakajima@gmail.com'), ('00000000-0000-0000-0000-00000000000b', 'outro.medico@x.com'),
  ('00000000-0000-0000-0000-00000000000c', 'recepcao@x.com');
-- tabelas como no banco atual (colunas mínimas)
create table pep_pacientes (id uuid primary key default gen_random_uuid(), nome text);
create table pep_agenda (id serial primary key, paciente_id uuid, profissional_id uuid default auth.uid(), data date);
create table pep_alergias (id serial primary key, paciente_id uuid, substancia text);
create table pep_problemas (id serial primary key, paciente_id uuid, descricao text);
create table pep_anexos (id serial primary key, paciente_id uuid, conteudo text);
create table pep_escalas (id serial primary key, paciente_id uuid);
create table pep_vacinas (id serial primary key, paciente_id uuid);
create table pep_rastreamentos (id serial primary key, paciente_id uuid);
create table pep_verificacoes (id serial primary key, token text, assinado boolean);
create table pep_atendimentos (id uuid primary key default gen_random_uuid(), paciente_id uuid, profissional_id uuid default auth.uid(), texto text);
create table pep_atestados (id serial primary key, atendimento_id uuid); create table pep_documentos_assinados (id serial primary key, atendimento_id uuid);
create table pep_encaminhamentos (id serial primary key, atendimento_id uuid, status text); create table pep_relatorios (id serial primary key, atendimento_id uuid);
create table pep_atendimento_problemas (id serial primary key, atendimento_id uuid);
create table pep_prescricoes (id uuid primary key default gen_random_uuid(), atendimento_id uuid); create table pep_prescricao_itens (id serial primary key, prescricao_id uuid, item text);
create table pep_solicitacoes_exames (id uuid primary key default gen_random_uuid(), atendimento_id uuid); create table pep_solicitacao_itens (id serial primary key, solicitacao_id uuid);
create table pep_resultados (id serial primary key, paciente_id uuid, profissional_id uuid default auth.uid(), valor text);
create table pep_profissional (user_id uuid primary key default auth.uid(), nome text);
create table pep_acessos (id serial primary key, profissional_id uuid default auth.uid(), acao text);
do $$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' loop
  execute format('alter table public.%I enable row level security', t); execute format('grant all on public.%I to authenticated', t); end loop; end $$;
grant usage on all sequences in schema public to authenticated;
-- regras ATUAIS
create policy pep_pacientes_autenticados on pep_pacientes for all to authenticated using (true) with check (true);
create policy pep_agenda_acesso on pep_agenda for all to authenticated using (profissional_id = auth.uid() or profissional_id is null) with check (profissional_id = auth.uid() or profissional_id is null);
create policy pep_agenda_aut on pep_agenda for all to authenticated using (true) with check (true);
create policy pep_alergias_aut on pep_alergias for all to authenticated using (true) with check (true);
create policy pep_problemas_aut on pep_problemas for all to authenticated using (true) with check (true);
create policy pep_anexos_aut on pep_anexos for all to authenticated using (true) with check (true);
create policy pep_escalas_aut on pep_escalas for all to authenticated using (true) with check (true);
create policy pep_vacinas_aut on pep_vacinas for all to authenticated using (true) with check (true);
create policy pep_rastreamentos_aut on pep_rastreamentos for all to authenticated using (true) with check (true);
create policy pep_verificacoes_aut on pep_verificacoes for all to authenticated using (true) with check (true);
create policy atend_dono on pep_atendimentos for all to authenticated using (profissional_id = auth.uid()) with check (profissional_id = auth.uid());
create policy presc_dono on pep_prescricoes for all to authenticated using (exists (select 1 from pep_atendimentos a where a.id = atendimento_id and a.profissional_id = auth.uid()));
create policy presc_item_dono on pep_prescricao_itens for all to authenticated using (true);
create policy pep_result_dono on pep_resultados for all to authenticated using (profissional_id = auth.uid()) with check (profissional_id = auth.uid());
create policy pep_prof_dono on pep_profissional for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy pep_acessos_inserir on pep_acessos for insert to authenticated with check (profissional_id = auth.uid());
create policy pep_acessos_ler on pep_acessos for select to authenticated using (profissional_id = auth.uid());
-- dados
insert into pep_pacientes values ('aaaaaaaa-0000-0000-0000-000000000001', 'Maria');
insert into pep_alergias (paciente_id, substancia) values ('aaaaaaaa-0000-0000-0000-000000000001', 'dipirona');
insert into pep_atendimentos (id, paciente_id, profissional_id, texto) values ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'consulta do Fernando');
insert into pep_prescricoes values ('cccccccc-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001');
insert into pep_prescricao_itens (prescricao_id, item) values ('cccccccc-0000-0000-0000-000000000001', 'losartana');
insert into pep_profissional values ('00000000-0000-0000-0000-00000000000a', 'Dr. Fernando');
insert into pep_acessos (profissional_id, acao) values ('00000000-0000-0000-0000-00000000000b', 'abriu ficha');

-- aplica DUAS vezes (idempotente)
\i supabase/equipe_schema.sql
\i supabase/equipe_schema.sql

create function t(cond boolean, msg text) returns void language plpgsql as $$ begin if cond then raise notice 'PASS %', msg; else raise exception 'FAIL %', msg; end if; end $$;
grant execute on function t(boolean, text) to authenticated, anon;
select t((select string_agg(email || ':' || papel, ',' order by email) from pep_equipe) = 'fernando.nakajima@gmail.com:mestre,outro.medico@x.com:profissional,recepcao@x.com:profissional', 'transição: mestre + demais como profissional') \g /dev/null
insert into auth.users values ('00000000-0000-0000-0000-00000000000d', 'intruso@x.com');   -- conta criada depois, fora da equipe

set role authenticated;
-- ===== mestre =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) \g /dev/null
select public.pep_equipe_salvar('RECEPCAO@x.com', 'secretaria', 'Ana Recepção') \g /dev/null
select t((select papel from pep_equipe where email = 'recepcao@x.com') = 'secretaria', 'mestre define a secretária pelo e-mail') \g /dev/null
do $$ begin perform public.pep_equipe_salvar('naoexiste@x.com', 'profissional'); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS e-mail sem conta: %', sqlerrm; end $$;
do $$ begin update pep_equipe set papel = 'profissional' where email = 'fernando.nakajima@gmail.com'; raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS mestre não pode ficar sem mestre: %', sqlerrm; end $$;
select t((select count(*) from pep_acessos) = 1, 'mestre vê os acessos de todos') \g /dev/null

-- ===== outro profissional =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
do $$ begin perform public.pep_equipe_salvar('outro.medico@x.com', 'mestre'); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS profissional não altera a equipe'; end $$;
select t((select count(*) from pep_atendimentos) = 1, 'profissional LÊ o atendimento do colega') \g /dev/null
select t((select count(*) from pep_prescricao_itens) = 1 and (select count(*) from pep_alergias) = 1, 'profissional vê receita e alergias de todos') \g /dev/null
with u as (update pep_atendimentos set texto = 'alterado' where id = 'bbbbbbbb-0000-0000-0000-000000000001' returning 1) select t((select count(*) from u) = 0, 'profissional NÃO altera o atendimento do colega') \g /dev/null
do $$ begin insert into pep_prescricao_itens (prescricao_id, item) values ('cccccccc-0000-0000-0000-000000000001', 'x'); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS profissional não mexe na receita do colega'; end $$;
insert into pep_atendimentos (paciente_id, texto) values ('aaaaaaaa-0000-0000-0000-000000000001', 'meu atendimento');
select t((select count(*) from pep_atendimentos where texto = 'meu atendimento') = 1, 'profissional cria o próprio atendimento') \g /dev/null
with d as (delete from pep_pacientes returning 1) select t((select count(*) from d) = 0, 'profissional NÃO apaga cadastro') \g /dev/null
select t((select count(*) from pep_acessos) = 1, 'profissional vê só os próprios acessos') \g /dev/null

-- ===== secretária =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
select t((select count(*) from pep_pacientes) = 1, 'secretária vê o cadastro') \g /dev/null
insert into pep_pacientes (nome) values ('Novo pela recepção'); update pep_pacientes set nome = 'Maria Souza' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select t((select count(*) from pep_pacientes where nome in ('Novo pela recepção', 'Maria Souza')) = 2, 'secretária cadastra e edita') \g /dev/null
with d as (delete from pep_pacientes returning 1) select t((select count(*) from d) = 0, 'secretária NÃO apaga cadastro') \g /dev/null
select t((select count(*) from pep_alergias) + (select count(*) from pep_atendimentos) + (select count(*) from pep_prescricao_itens) + (select count(*) from pep_anexos) + (select count(*) from pep_resultados) = 0, 'secretária NÃO vê nada clínico') \g /dev/null
do $$ begin insert into pep_alergias (paciente_id, substancia) values ('aaaaaaaa-0000-0000-0000-000000000001', 'x'); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS secretária não grava dado clínico'; end $$;
insert into pep_agenda (paciente_id, data, profissional_id) values ('aaaaaaaa-0000-0000-0000-000000000001', '2026-12-10', '00000000-0000-0000-0000-00000000000a');
select t((select count(*) from pep_agenda) = 1, 'secretária marca na agenda de um profissional') \g /dev/null
select t((select nome from pep_profissional where user_id = '00000000-0000-0000-0000-00000000000a') = 'Dr. Fernando', 'secretária lê o nome do profissional (recibos/agenda)') \g /dev/null
insert into pep_verificacoes (token) values ('recibo-1'); select t(true, 'secretária registra verificação de recibo') \g /dev/null

-- ===== conta fora da equipe =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) \g /dev/null
select t((select count(*) from pep_pacientes) + (select count(*) from pep_agenda) + (select count(*) from pep_alergias) + (select count(*) from pep_atendimentos) = 0, 'conta fora da equipe não vê nada') \g /dev/null
do $$ begin insert into pep_pacientes (nome) values ('x'); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS conta fora da equipe não cadastra'; end $$;

-- ===== desativar =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) \g /dev/null
select public.pep_equipe_salvar('outro.medico@x.com', 'profissional', null, false) \g /dev/null
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
select t((select count(*) from pep_pacientes) = 0, 'profissional desativado perde o acesso na hora') \g /dev/null
-- ===== mestre apaga =====
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) \g /dev/null
with d as (delete from pep_pacientes where nome = 'Novo pela recepção' returning 1) select t((select count(*) from d) = 1, 'mestre apaga cadastro') \g /dev/null
-- ===== anônimo =====
reset role; set role anon;
do $$ begin perform public.pep_papel(); raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS anônimo não chama as funções de papel'; end $$;
