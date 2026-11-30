-- Juntar dois cadastros do MESMO paciente (duplicados).
-- Move TUDO o que está ligado ao cadastro "remover" (toda tabela com a coluna paciente_id:
-- atendimentos, agenda, problemas, alergias, exames, vacinas, anexos, portal...) para o cadastro "manter",
-- completa os campos vazios do "manter" com os dados do "remover" e apaga o "remover".
-- É TUDO OU NADA: se qualquer passo falhar, nada muda.
-- security invoker: roda com as permissões de quem chamou (as regras de segurança de cada tabela continuam valendo).
-- Idempotente: pode rodar mais de uma vez.
create or replace function public.pep_mesclar_pacientes(p_manter uuid, p_remover uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record; n int; movidos jsonb := '{}'::jsonb; campos text[] := '{}';
  ja jsonb; jb jsonb; k text;
begin
  if p_manter is null or p_remover is null or p_manter = p_remover then
    raise exception 'Escolha dois cadastros diferentes.';
  end if;
  select to_jsonb(p) into ja from public.pep_pacientes p where p.id = p_manter;
  select to_jsonb(p) into jb from public.pep_pacientes p where p.id = p_remover;
  if ja is null or jb is null then raise exception 'Cadastro não encontrado (ou sem permissão).'; end if;

  -- 1) move os registros de todas as tabelas que apontam para o paciente
  for r in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'paciente_id'
       and t.table_type = 'BASE TABLE' and c.table_name <> 'pep_pacientes'
     order by c.table_name
  loop
    begin
      execute format('update public.%I set paciente_id = $1 where paciente_id = $2', r.table_name) using p_manter, p_remover;
    exception when unique_violation then
      raise exception 'Os dois cadastros têm registros iguais em "%" que não podem ficar duplicados. Apague um deles antes de juntar.', r.table_name;
    end;
    get diagnostics n = row_count;
    if n > 0 then movidos := movidos || jsonb_build_object(r.table_name, n); end if;
  end loop;

  -- 2) completa os campos VAZIOS do cadastro que fica (nunca sobrescreve o que já tem)
  for k in select jsonb_object_keys(jb) loop
    if k not in ('id', 'owner_id', 'user_id', 'profissional_id', 'created_at', 'criado_em', 'updated_at', 'atualizado_em')
       and (ja -> k is null or ja ->> k = '' or jsonb_typeof(ja -> k) = 'null')
       and jb -> k is not null and jsonb_typeof(jb -> k) <> 'null' and jb ->> k <> '' then
      execute format('update public.pep_pacientes set %1$I = (jsonb_populate_record(null::public.pep_pacientes, $1)).%1$I where id = $2', k)
        using jb, p_manter;
      campos := campos || k;
    end if;
  end loop;

  -- 3) apaga o cadastro duplicado
  delete from public.pep_pacientes where id = p_remover;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Sem permissão para apagar o cadastro duplicado.'; end if;

  return jsonb_build_object('movidos', movidos, 'campos_completados', to_jsonb(campos));
end
$$;

revoke all on function public.pep_mesclar_pacientes(uuid, uuid) from public, anon;
grant execute on function public.pep_mesclar_pacientes(uuid, uuid) to authenticated;
