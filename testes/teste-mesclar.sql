-- Teste da função pep_mesclar_pacientes num PostgreSQL local que imita o Supabase.
-- Uso: psql -v ON_ERROR_STOP=1 -f testes/teste-mesclar.sql   (num banco VAZIO de teste; nunca no banco real)
\set QUIET on
create schema if not exists auth;
create table auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role anon; exception when duplicate_object then null; end $$;
grant usage on schema public, auth to authenticated; grant select on auth.users to authenticated;
insert into auth.users values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');

create table public.pep_pacientes (id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid(), nome text, cpf text, email text,
  telefone text, data_nascimento date, criado_em timestamptz default now());
create table public.pep_atendimentos (id serial primary key, paciente_id uuid references public.pep_pacientes(id) on delete cascade, texto text, user_id uuid default auth.uid());
create table public.pep_agenda (id serial primary key, paciente_id uuid references public.pep_pacientes(id) on delete set null, data date, profissional_id uuid default auth.uid());
create table public.pep_rastreamentos (id serial primary key, paciente_id uuid references public.pep_pacientes(id) on delete cascade, tipo text, user_id uuid default auth.uid(), unique (paciente_id, tipo));
create view public.vw_teste as select paciente_id from public.pep_atendimentos;   -- view com paciente_id: deve ser ignorada
do $$ declare t text; begin foreach t in array array['pep_pacientes','pep_atendimentos','pep_agenda','pep_rastreamentos'] loop
  execute format('alter table public.%I enable row level security', t);
  execute format('grant select, insert, update, delete on public.%I to authenticated', t); end loop; end $$;
grant usage on all sequences in schema public to authenticated;
create policy dono on public.pep_pacientes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy dono on public.pep_atendimentos for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy dono on public.pep_agenda for all to authenticated using (profissional_id = auth.uid()) with check (profissional_id = auth.uid());
create policy dono on public.pep_rastreamentos for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

\i supabase/mesclar_pacientes_schema.sql
\i supabase/mesclar_pacientes_schema.sql

-- dados do médico 1
set role authenticated; select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false) \g /dev/null
insert into public.pep_pacientes (id, nome, cpf, telefone, data_nascimento) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Maria Aparecida Souza', null, '11988887777', '1960-05-01'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Maria A Souza', '12345678909', '', null),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Conflito', null, null, null),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'Conflito 2', null, null, null);
update public.pep_pacientes set email = 'maria@ex.com' where id = 'aaaaaaaa-0000-0000-0000-000000000002';
insert into public.pep_atendimentos (paciente_id, texto) values ('aaaaaaaa-0000-0000-0000-000000000001', 'a1'), ('aaaaaaaa-0000-0000-0000-000000000002', 'b1'), ('aaaaaaaa-0000-0000-0000-000000000002', 'b2');
insert into public.pep_agenda (paciente_id, data) values ('aaaaaaaa-0000-0000-0000-000000000002', '2026-12-01');
insert into public.pep_rastreamentos (paciente_id, tipo) values ('aaaaaaaa-0000-0000-0000-000000000002', 'diabetes'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'diabetes'), ('aaaaaaaa-0000-0000-0000-000000000004', 'diabetes');

-- 1) médico 2 não consegue juntar cadastros do médico 1
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false) \g /dev/null
do $$ begin perform public.pep_mesclar_pacientes('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002');
  raise exception 'FAIL: outro médico conseguiu juntar';
exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS outro médico é barrado: %', sqlerrm; end $$;

-- 2) junção normal
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false) \g /dev/null
select 'resultado: ' || public.pep_mesclar_pacientes('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002')::text;
do $$ declare p record; begin
  select * into p from public.pep_pacientes where id = 'aaaaaaaa-0000-0000-0000-000000000001';
  if p.cpf = '12345678909' and p.email = 'maria@ex.com' and p.telefone = '11988887777' and p.nome = 'Maria Aparecida Souza' and p.data_nascimento = '1960-05-01'
  then raise notice 'PASS campos vazios completados, os preenchidos mantidos'; else raise exception 'FAIL campos: %', row_to_json(p); end if;
  if (select count(*) from public.pep_atendimentos where paciente_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 3
     and (select count(*) from public.pep_agenda where paciente_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1
     and (select count(*) from public.pep_rastreamentos where paciente_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 1
  then raise notice 'PASS atendimentos, agenda e rastreamentos movidos'; else raise exception 'FAIL movidos'; end if;
  if not exists (select 1 from public.pep_pacientes where id = 'aaaaaaaa-0000-0000-0000-000000000002') then raise notice 'PASS cadastro duplicado apagado'; else raise exception 'FAIL não apagou'; end if;
end $$;

-- 3) conflito de registro único: nada muda (tudo ou nada)
do $$ begin perform public.pep_mesclar_pacientes('aaaaaaaa-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000004');
  raise exception 'FAIL: juntou com conflito';
exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS conflito avisado: %', sqlerrm; end $$;
do $$ begin
  if exists (select 1 from public.pep_pacientes where id = 'aaaaaaaa-0000-0000-0000-000000000004')
     and (select count(*) from public.pep_rastreamentos where paciente_id = 'aaaaaaaa-0000-0000-0000-000000000004') = 1
  then raise notice 'PASS com conflito nada foi alterado'; else raise exception 'FAIL rollback'; end if; end $$;

-- 4) mesmo cadastro dos dois lados
do $$ begin perform public.pep_mesclar_pacientes('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS mesmo cadastro recusado'; end $$;
-- 5) anônimo não executa
reset role; set role anon;
do $$ begin perform public.pep_mesclar_pacientes('aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000003'); raise exception 'FAIL';
exception when others then if sqlerrm = 'FAIL' then raise; end if; raise notice 'PASS anônimo não pode chamar: %', sqlerrm; end $$;
