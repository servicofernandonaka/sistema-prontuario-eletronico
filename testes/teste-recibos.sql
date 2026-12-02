-- Teste do supabase/recibos_schema.sql (em cima do banco de teste da equipe).
\i testes/teste-equipe.sql
reset role;
\set QUIET on
update pep_equipe set papel = 'secretaria', ativo = true where email = 'recepcao@x.com';
update pep_equipe set ativo = true where email = 'outro.medico@x.com';
\i supabase/recibos_schema.sql
\i supabase/recibos_schema.sql
grant usage on all sequences in schema public to authenticated;
set role authenticated;
-- secretária emite para o Fernando (a) e para o outro médico (b)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false) \g /dev/null
insert into pep_recibos (profissional_id, numero, data, valor, referente, paciente_nome, prof_nome, prof_cpf) values
  ('00000000-0000-0000-0000-00000000000a', 999, '2026-12-01', 400, 'consulta', 'Maria', 'Dr. Fernando', '11144477735'),
  ('00000000-0000-0000-0000-00000000000a', 0,   '2026-12-02', 400, 'consulta', 'José',  'Dr. Fernando', '11144477735'),
  ('00000000-0000-0000-0000-00000000000b', 0,   '2026-12-02', 300, 'consulta', 'Ana',   'Dr. Outro',    '52998224725');
select t((select string_agg(numero::text, ',' order by data, paciente_nome) from pep_recibos) = '1,1,2', 'numeração automática por profissional (ignora o número enviado)') \g /dev/null
select t((select count(*) from pep_recibos where emitido_por = '00000000-0000-0000-0000-00000000000c') = 3, 'registra quem emitiu') \g /dev/null
select t((select count(*) from pep_recibos) = 3, 'secretária vê todos os recibos') \g /dev/null
do $$ begin insert into pep_recibos (profissional_id, numero, data, valor, referente, paciente_nome, prof_nome, prof_cpf) values ('00000000-0000-0000-0000-00000000000d', 0, '2026-12-01', 1, 'x', 'x', 'x', 'x'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS não emite em nome de quem não é profissional da equipe'; end $$;
do $$ begin update pep_recibos set valor = 1 where paciente_nome = 'Maria'; raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS recibo emitido não pode ser alterado: %', sqlerrm; end $$;
do $$ begin update pep_recibos set cancelado = true where paciente_nome = 'Maria'; raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS cancelar exige motivo'; end $$;
update pep_recibos set cancelado = true, motivo_cancelamento = 'valor errado' where paciente_nome = 'Maria';
select t((select cancelado and cancelado_por = '00000000-0000-0000-0000-00000000000c' and cancelado_em is not null from pep_recibos where paciente_nome = 'Maria'), 'cancela com motivo e registra quem cancelou') \g /dev/null
do $$ begin update pep_recibos set cancelado = true, motivo_cancelamento = 'de novo' where paciente_nome = 'Maria'; raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS recibo cancelado não muda mais'; end $$;
with d as (delete from pep_recibos returning 1) select t((select count(*) from d) = 0, 'ninguém apaga recibo') \g /dev/null
-- outro médico vê só os dele e não emite em nome do Fernando
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) \g /dev/null
select t((select count(*) from pep_recibos) = 1 and (select paciente_nome from pep_recibos) = 'Ana', 'profissional vê só os próprios recibos') \g /dev/null
do $$ begin insert into pep_recibos (profissional_id, numero, data, valor, referente, paciente_nome, prof_nome, prof_cpf) values ('00000000-0000-0000-0000-00000000000a', 0, '2026-12-01', 1, 'x', 'x', 'x', 'x'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS profissional não emite em nome do colega'; end $$;
insert into pep_recibos (profissional_id, numero, data, valor, referente, paciente_nome, prof_nome, prof_cpf) values ('00000000-0000-0000-0000-00000000000b', 0, '2026-12-03', 300, 'consulta', 'Bia', 'Dr. Outro', '52998224725');
select t((select max(numero) from pep_recibos) = 2, 'profissional emite os próprios (nº 2)') \g /dev/null
-- conta fora da equipe
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', false) \g /dev/null
select t((select count(*) from pep_recibos) = 0, 'conta fora da equipe não vê recibos') \g /dev/null
reset role; set role anon;
do $$ begin perform 1 from pep_recibos; raise exception 'FAIL'; exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS anônimo não lê recibos'; end $$;
