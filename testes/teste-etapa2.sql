-- Teste do supabase/etapa2_schema.sql (usa o mesmo banco de teste do teste-equipe.sql).
-- Uso (banco VAZIO de teste): psql -v ON_ERROR_STOP=1 -f testes/teste-etapa2.sql
\i testes/teste-equipe.sql
reset role;
\set QUIET on
-- colunas e tabelas que a etapa 2 usa
alter table pep_agenda drop column id; alter table pep_agenda add column id uuid primary key default gen_random_uuid();
alter table pep_agenda add column preconsulta jsonb, add column preconsulta_em timestamptz;
create table pep_agenda_config (owner_id uuid primary key default auth.uid(), slug text, config jsonb);
create table pep_portal_convites (id serial primary key, owner_id uuid default auth.uid(), paciente_id uuid, token_hash text);
create table pep_portal_sessoes (id serial primary key, owner_id uuid, paciente_id uuid, revogada boolean default false);
create table pep_portal_log (id serial primary key, owner_id uuid, paciente_id uuid, acao text);
create table pep_portal_docs (id serial primary key, owner_id uuid default auth.uid(), paciente_id uuid, titulo text);
do $$ declare t text; begin foreach t in array array['pep_agenda_config','pep_portal_convites','pep_portal_sessoes','pep_portal_log','pep_portal_docs'] loop
  execute format('alter table public.%I enable row level security', t); end loop; end $$;
grant usage on all sequences in schema public to authenticated;
create policy pep_agenda_config_dono on pep_agenda_config for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy portal_convites_dono on pep_portal_convites for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy portal_sessoes_ler on pep_portal_sessoes for select to authenticated using (owner_id = auth.uid());
create policy portal_log_ler on pep_portal_log for select to authenticated using (owner_id = auth.uid());
create policy portal_docs_dono on pep_portal_docs for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
-- dados antigos: pré-consulta na coluna da agenda
insert into pep_agenda (id, paciente_id, profissional_id, data, preconsulta, preconsulta_em) values
  ('dddddddd-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '2026-12-10', '{"motivo":"dor antiga"}', now());
insert into pep_agenda_config values ('00000000-0000-0000-0000-00000000000a', 'slugFernando', '{"ativo":true}');
insert into pep_portal_docs (owner_id, paciente_id, titulo) values ('00000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001', 'Receita');
insert into pep_portal_sessoes (owner_id, paciente_id) values ('00000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000001');

\i supabase/etapa2_schema.sql
\i supabase/etapa2_schema.sql

select t((select respostas->>'motivo' from pep_preconsultas where agenda_id = 'dddddddd-0000-0000-0000-000000000001') = 'dor antiga'
  and (select preconsulta from pep_agenda where id = 'dddddddd-0000-0000-0000-000000000001') is null
  and (select preconsulta_em from pep_agenda where id = 'dddddddd-0000-0000-0000-000000000001') is not null, 'pré-consulta antiga movida; a agenda guarda só a data') \g /dev/null
-- as funções do site (chave de serviço) continuam gravando na agenda: o banco move sozinho
update pep_agenda set preconsulta = '{"motivo":"tontura"}', preconsulta_em = now() where id = 'dddddddd-0000-0000-0000-000000000001';
select t((select respostas->>'motivo' from pep_preconsultas where agenda_id = 'dddddddd-0000-0000-0000-000000000001') = 'tontura'
  and (select preconsulta from pep_agenda where id = 'dddddddd-0000-0000-0000-000000000001') is null, 'nova resposta pela função vai para a tabela nova') \g /dev/null
insert into pep_agenda (id, data, preconsulta, preconsulta_em) values ('dddddddd-0000-0000-0000-000000000002', '2026-12-11', '{"motivo":"novo"}', now());
select t((select respostas->>'motivo' from pep_preconsultas where agenda_id = 'dddddddd-0000-0000-0000-000000000002') = 'novo'
  and (select preconsulta from pep_agenda where id = 'dddddddd-0000-0000-0000-000000000002') is null, 'consulta nova com pré-consulta também é movida') \g /dev/null

set role authenticated;
-- secretária (recepcao@x.com virou secretária no teste-equipe; foi reativada? garante)
reset role; update pep_equipe set papel = 'secretaria', ativo = true where email = 'recepcao@x.com';
update pep_equipe set ativo = true where email = 'outro.medico@x.com'; set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
select t((select count(*) from pep_preconsultas) = 0, 'secretária NÃO lê a pré-consulta') \g /dev/null
select t((select count(*) from pep_agenda where preconsulta is not null) = 0, 'na agenda não sobra conteúdo clínico') \g /dev/null
select t((select count(*) from pep_portal_sessoes) = 1, 'secretária vê os aparelhos do portal (enviados por outro)') \g /dev/null
insert into pep_portal_convites (paciente_id, token_hash) values ('aaaaaaaa-0000-0000-0000-000000000001', 'h1');
select t(true, 'secretária envia convite do portal') \g /dev/null
select t((select count(*) from pep_portal_docs) = 0, 'secretária NÃO vê documentos clínicos do portal') \g /dev/null
select t((select count(*) from pep_agenda_config) = 1, 'secretária vê o link de agendamento do profissional') \g /dev/null
do $$ begin update pep_agenda_config set slug = 'x'; if (select slug from pep_agenda_config limit 1) = 'x' then raise exception 'FAIL'; end if; raise notice 'PASS secretária não altera o agendamento do profissional'; end $$;
-- outro profissional
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
select t((select count(*) from pep_preconsultas) = 2, 'profissional lê as pré-consultas') \g /dev/null
select t((select count(*) from pep_portal_convites) = 1 and (select count(*) from pep_portal_docs) = 1, 'profissional vê convite feito pela secretária e documentos de outro profissional') \g /dev/null

-- ===== gestão da agenda online por mestre e secretária =====
reset role;
\i supabase/agenda_gestao_schema.sql
\i supabase/agenda_gestao_schema.sql
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
update pep_agenda_config set config = '{"ativo":true,"bloqueios":[{"de":"2026-12-24","ate":"2026-12-31"}]}', atualizado_por = auth.uid() where owner_id = '00000000-0000-0000-0000-00000000000a';
select t((select config->'bloqueios'->0->>'de' from pep_agenda_config where owner_id = '00000000-0000-0000-0000-00000000000a') = '2026-12-24', 'secretária ajusta a agenda do profissional') \g /dev/null
insert into pep_agenda_config (owner_id, slug, config) values ('00000000-0000-0000-0000-00000000000b', 'slugOutro', '{"ativo":false}');
select t((select count(*) from pep_agenda_config where owner_id = '00000000-0000-0000-0000-00000000000b') = 1, 'secretária cria a agenda de um profissional que ainda não tinha') \g /dev/null
do $$ begin insert into pep_agenda_config (owner_id, slug, config) values ('00000000-0000-0000-0000-00000000000d', 'slugIntruso', '{}'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS não cria agenda para quem não é profissional da equipe'; end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
with u as (update pep_agenda_config set slug = 'mexi' where owner_id = '00000000-0000-0000-0000-00000000000a' returning 1) select t((select count(*) from u) = 0, 'profissional NÃO altera a agenda do colega') \g /dev/null
update pep_agenda_config set config = '{"ativo":true}' where owner_id = '00000000-0000-0000-0000-00000000000b';
select t((select config->>'ativo' from pep_agenda_config where owner_id = '00000000-0000-0000-0000-00000000000b') = 'true', 'profissional altera a própria') \g /dev/null
