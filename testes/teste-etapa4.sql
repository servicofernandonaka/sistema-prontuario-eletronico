-- Teste do supabase/etapa4_schema.sql (em cima do banco de teste da equipe).
\i testes/teste-equipe.sql
reset role;
\set QUIET on
update pep_equipe set papel = 'secretaria', ativo = true where email = 'recepcao@x.com';
update pep_equipe set ativo = true where email = 'outro.medico@x.com';
alter table pep_agenda drop column id; alter table pep_agenda add column id uuid primary key default gen_random_uuid();
\i supabase/etapa4_schema.sql
\i supabase/etapa4_schema.sql
-- a função do portal (chave de serviço = postgres aqui) grava o pedido
insert into pep_pedidos_receita (paciente_id, profissional_id, medicamentos) values ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Losartana 50 mg');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
select t((select count(*) from pep_pedidos_receita) = 0, 'secretária NÃO vê pedidos de receita (remédios)') \g /dev/null
insert into pep_lista_espera (nome, telefone, preferencia) values ('Fulano', '11999990000', 'manhãs');
select t((select count(*) from pep_lista_espera) = 1, 'secretária inclui na lista de espera') \g /dev/null
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
select t((select count(*) from pep_pedidos_receita) = 1, 'profissional vê o pedido de receita') \g /dev/null
update pep_pedidos_receita set status = 'atendido', resolvido_em = now(), resolvido_por = auth.uid();
select t((select status from pep_pedidos_receita) = 'atendido', 'profissional marca como atendido') \g /dev/null
do $$ begin insert into pep_pedidos_receita (paciente_id, medicamentos) values ('aaaaaaaa-0000-0000-0000-000000000001', 'x'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS pedido de receita só entra pelo portal (função)'; end $$;
select t((select count(*) from pep_lista_espera) = 1, 'profissional vê a lista de espera') \g /dev/null
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) \g /dev/null
select t((select count(*) from pep_lista_espera) + (select count(*) from pep_pedidos_receita) = 0, 'conta fora da equipe não vê nada') \g /dev/null
reset role; set role anon;
do $$ begin perform 1 from pep_lista_espera; raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS anônimo não lê a lista de espera'; end $$;
