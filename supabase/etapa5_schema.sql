-- =====================================================================================
-- ETAPA 5: login em duas etapas, Receita Saúde, exames sem resultado, IVCF-20 e fragilidade,
-- telemonitoramento e conciliação de remédios pelo portal. Idempotente.
-- =====================================================================================

-- ---------- 1) login em duas etapas: quem cadastrou o celular só acessa os dados com o código (aal2) ----------
create or replace function public.pep_mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((auth.jwt() ->> 'aal') = 'aal2', false)
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;
revoke all on function public.pep_mfa_ok() from public, anon;
grant execute on function public.pep_mfa_ok() to authenticated;

-- política RESTRITIVA (soma-se às que já existem): sem o código, nenhuma tabela do prontuário responde
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
             and (c.relname like 'pep\_%' or c.relname = 'pacientes')
  loop
    execute format('drop policy if exists pep_mfa_exigido on public.%I', t);
    execute format('create policy pep_mfa_exigido on public.%I as restrictive for all to authenticated using ((select public.pep_mfa_ok())) with check ((select public.pep_mfa_ok()))', t);
  end loop;
end $$;

-- ---------- 2) Receita Saúde: marcar o recibo como lançado no aplicativo da Receita Federal ----------
alter table public.pep_recibos add column if not exists receita_saude_em timestamptz;
alter table public.pep_recibos add column if not exists receita_saude_por uuid references auth.users(id);

create or replace function public.pep_recibo_imutavel() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  livres text[] := array['cancelado', 'cancelado_em', 'cancelado_por', 'motivo_cancelamento', 'receita_saude_em', 'receita_saude_por'];
begin
  if old.cancelado then raise exception 'Este recibo já está cancelado.'; end if;
  if (to_jsonb(new) - livres) is distinct from (to_jsonb(old) - livres) then
    raise exception 'Recibo emitido não pode ser alterado. Cancele e emita outro.';
  end if;
  -- marca/desmarca "lançado no Receita Saúde" (hora e autor gravados pelo servidor)
  if new.receita_saude_em is distinct from old.receita_saude_em then
    if new.receita_saude_em is null then new.receita_saude_por := null;
    else new.receita_saude_em := now(); new.receita_saude_por := auth.uid(); end if;
  else
    new.receita_saude_por := old.receita_saude_por;
  end if;
  if new.cancelado then
    if coalesce(trim(new.motivo_cancelamento), '') = '' then raise exception 'Informe o motivo do cancelamento.'; end if;
    new.cancelado_em := now(); new.cancelado_por := auth.uid();
    return new;
  end if;
  if new.receita_saude_em is distinct from old.receita_saude_em then
    new.cancelado_em := old.cancelado_em; new.cancelado_por := old.cancelado_por; new.motivo_cancelamento := old.motivo_cancelamento;
    return new;
  end if;
  raise exception 'A única alteração permitida é cancelar o recibo.';
end $$;

-- ---------- 3) exames sem resultado: situação de cada exame pedido ----------
create table if not exists public.pep_exame_status (
  item_id        uuid primary key references public.pep_solicitacao_itens(id) on delete cascade,
  status         text not null check (status in ('chegou', 'revisado', 'dispensado')),
  observacao     text,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid() references auth.users(id)
);
alter table public.pep_exame_status enable row level security;
revoke all on public.pep_exame_status from anon;
grant select, insert, update, delete on public.pep_exame_status to authenticated;
drop policy if exists exame_status_clinico on public.pep_exame_status;
create policy exame_status_clinico on public.pep_exame_status for all to authenticated
  using ((select public.pep_eh_clinico())) with check ((select public.pep_eh_clinico()));
create or replace function public.pep_exame_status_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.atualizado_em := now(); new.atualizado_por := auth.uid(); return new; end $$;
drop trigger if exists pep_exame_status_autor on public.pep_exame_status;
create trigger pep_exame_status_autor before insert or update on public.pep_exame_status for each row execute function public.pep_exame_status_autor();
drop policy if exists pep_mfa_exigido on public.pep_exame_status;
create policy pep_mfa_exigido on public.pep_exame_status as restrictive for all to authenticated
  using ((select public.pep_mfa_ok())) with check ((select public.pep_mfa_ok()));

-- ---------- 4) novas escalas: IVCF-20 e Escala Clínica de Fragilidade ----------
alter table public.pep_escalas drop constraint if exists pep_escalas_tipo_check;
alter table public.pep_escalas add constraint pep_escalas_tipo_check
  check (tipo = any (array['meem', 'gds15', 'katz', 'lawton', 'tug', 'marcha', 'ivcf20', 'cfs']));

-- ---------- 5) telemonitoramento: medidas que o paciente registra no portal ----------
create table if not exists public.pep_medidas_paciente (
  id          uuid primary key default gen_random_uuid(),
  paciente_id uuid not null references public.pep_pacientes(id) on delete cascade,
  tipo        text not null check (tipo in ('pa', 'glicemia', 'peso')),
  sistolica   integer check (sistolica between 50 and 300),
  diastolica  integer check (diastolica between 20 and 200),
  fc          integer check (fc between 20 and 250),
  glicemia    integer check (glicemia between 10 and 800),
  momento     text check (momento in ('jejum', 'antes_refeicao', 'apos_refeicao', 'ao_deitar', 'outro')),
  peso_kg     numeric(5,1) check (peso_kg between 1 and 400),
  medido_em   timestamptz not null,
  observacao  text,
  alerta      text,
  criado_em   timestamptz not null default now(),
  visto_em    timestamptz,
  visto_por   uuid references auth.users(id)
);
create index if not exists pep_medidas_pac on public.pep_medidas_paciente (paciente_id, medido_em desc);
create index if not exists pep_medidas_alerta on public.pep_medidas_paciente (criado_em desc) where alerta is not null and visto_em is null;
alter table public.pep_medidas_paciente enable row level security;
revoke all on public.pep_medidas_paciente from anon, authenticated;
grant select on public.pep_medidas_paciente to authenticated;
grant update (visto_em, visto_por) on public.pep_medidas_paciente to authenticated;   -- a equipe só marca "visto"; quem grava é o portal
drop policy if exists medidas_clinico_ler on public.pep_medidas_paciente;
drop policy if exists medidas_clinico_ver on public.pep_medidas_paciente;
create policy medidas_clinico_ler on public.pep_medidas_paciente for select to authenticated using ((select public.pep_eh_clinico()));
create policy medidas_clinico_ver on public.pep_medidas_paciente for update to authenticated
  using ((select public.pep_eh_clinico())) with check ((select public.pep_eh_clinico()));
create or replace function public.pep_medida_visto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visto_em is not null then new.visto_em := now(); new.visto_por := auth.uid(); else new.visto_por := null; end if;
  return new; end $$;
drop trigger if exists pep_medida_visto on public.pep_medidas_paciente;
create trigger pep_medida_visto before update on public.pep_medidas_paciente for each row execute function public.pep_medida_visto();
drop policy if exists pep_mfa_exigido on public.pep_medidas_paciente;
create policy pep_mfa_exigido on public.pep_medidas_paciente as restrictive for all to authenticated
  using ((select public.pep_mfa_ok())) with check ((select public.pep_mfa_ok()));

-- ---------- 6) conciliação de remédios antes da consulta ----------
create table if not exists public.pep_conciliacoes (
  id           uuid primary key default gen_random_uuid(),
  paciente_id  uuid not null references public.pep_pacientes(id) on delete cascade,
  agenda_id    uuid references public.pep_agenda(id) on delete set null,
  itens        jsonb not null default '[]'::jsonb,
  outros       text,
  observacao   text,
  criado_em    timestamptz not null default now(),
  revisado_em  timestamptz,
  revisado_por uuid references auth.users(id)
);
create index if not exists pep_conciliacoes_pac on public.pep_conciliacoes (paciente_id, criado_em desc);
alter table public.pep_conciliacoes enable row level security;
revoke all on public.pep_conciliacoes from anon, authenticated;
grant select on public.pep_conciliacoes to authenticated;
grant update (revisado_em, revisado_por) on public.pep_conciliacoes to authenticated;
drop policy if exists conciliacoes_clinico_ler on public.pep_conciliacoes;
drop policy if exists conciliacoes_clinico_revisar on public.pep_conciliacoes;
create policy conciliacoes_clinico_ler on public.pep_conciliacoes for select to authenticated using ((select public.pep_eh_clinico()));
create policy conciliacoes_clinico_revisar on public.pep_conciliacoes for update to authenticated
  using ((select public.pep_eh_clinico())) with check ((select public.pep_eh_clinico()));
create or replace function public.pep_conciliacao_revisada() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.revisado_em is not null then new.revisado_em := now(); new.revisado_por := auth.uid(); else new.revisado_por := null; end if;
  return new; end $$;
drop trigger if exists pep_conciliacao_revisada on public.pep_conciliacoes;
create trigger pep_conciliacao_revisada before update on public.pep_conciliacoes for each row execute function public.pep_conciliacao_revisada();
drop policy if exists pep_mfa_exigido on public.pep_conciliacoes;
create policy pep_mfa_exigido on public.pep_conciliacoes as restrictive for all to authenticated
  using ((select public.pep_mfa_ok())) with check ((select public.pep_mfa_ok()));
