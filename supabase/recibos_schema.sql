-- =====================================================================================
-- RECIBOS (etapa 3): guardados, numerados por profissional, emitidos também pela secretária
-- Rode DEPOIS do equipe_schema.sql. Idempotente.
-- O recibo não pode ser alterado nem apagado: só CANCELADO (fica registrado, com motivo).
-- Os dados do profissional e do paciente ficam copiados no recibo: a reimpressão sai sempre igual.
-- =====================================================================================

-- CPF do profissional (obrigatório no recibo para dedução no Imposto de Renda)
alter table public.pep_profissional add column if not exists cpf text;

create table if not exists public.pep_recibos (
  id                  uuid primary key default gen_random_uuid(),
  profissional_id     uuid not null references auth.users(id),
  numero              integer not null,
  data                date not null,
  valor               numeric(12,2) not null check (valor > 0),
  referente           text not null,
  forma_pagamento     text,
  paciente_id         uuid references public.pep_pacientes(id) on delete set null,
  paciente_nome       text not null,
  paciente_cpf        text,
  pagador_nome        text,          -- se não for o próprio paciente
  pagador_cpf         text,
  prof_nome           text not null,
  prof_cpf            text not null,
  prof_crm            text,
  prof_uf_crm         text,
  prof_especialidade  text,
  emitido_por         uuid not null default auth.uid() references auth.users(id),
  emitido_em          timestamptz not null default now(),
  cancelado           boolean not null default false,
  cancelado_em        timestamptz,
  cancelado_por       uuid references auth.users(id),
  motivo_cancelamento text,
  unique (profissional_id, numero)
);
create index if not exists pep_recibos_prof_data on public.pep_recibos (profissional_id, data);
create index if not exists pep_recibos_paciente on public.pep_recibos (paciente_id, data);

-- número em sequência por profissional (sem repetir, mesmo com duas pessoas emitindo ao mesmo tempo)
create or replace function public.pep_recibo_numerar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('pep_recibo:' || new.profissional_id::text));
  select coalesce(max(numero), 0) + 1 into new.numero from public.pep_recibos where profissional_id = new.profissional_id;
  new.emitido_por := coalesce(auth.uid(), new.emitido_por);
  new.emitido_em := now(); new.cancelado := false; new.cancelado_em := null; new.cancelado_por := null; new.motivo_cancelamento := null;
  return new;
end $$;
drop trigger if exists pep_recibo_numerar on public.pep_recibos;
create trigger pep_recibo_numerar before insert on public.pep_recibos for each row execute function public.pep_recibo_numerar();

-- depois de emitido, só dá para CANCELAR (uma vez); o resto não muda
create or replace function public.pep_recibo_imutavel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.cancelado then raise exception 'Este recibo já está cancelado.'; end if;
  if (to_jsonb(new) - array['cancelado', 'cancelado_em', 'cancelado_por', 'motivo_cancelamento'])
     is distinct from (to_jsonb(old) - array['cancelado', 'cancelado_em', 'cancelado_por', 'motivo_cancelamento']) then
    raise exception 'Recibo emitido não pode ser alterado. Cancele e emita outro.';
  end if;
  if not new.cancelado then raise exception 'A única alteração permitida é cancelar o recibo.'; end if;
  if coalesce(trim(new.motivo_cancelamento), '') = '' then raise exception 'Informe o motivo do cancelamento.'; end if;
  new.cancelado_em := now(); new.cancelado_por := auth.uid();
  return new;
end $$;
drop trigger if exists pep_recibo_imutavel on public.pep_recibos;
create trigger pep_recibo_imutavel before update on public.pep_recibos for each row execute function public.pep_recibo_imutavel();

-- quem vê e quem emite: cada profissional os seus; mestre e secretária os de todos
alter table public.pep_recibos enable row level security;
revoke all on public.pep_recibos from anon;
grant select, insert, update on public.pep_recibos to authenticated;
drop policy if exists "recibos_ler" on public.pep_recibos;
drop policy if exists "recibos_emitir" on public.pep_recibos;
drop policy if exists "recibos_cancelar" on public.pep_recibos;
create policy "recibos_ler" on public.pep_recibos for select to authenticated
  using (public.pep_papel() in ('mestre', 'secretaria') or (public.pep_papel() = 'profissional' and profissional_id = auth.uid()));
create policy "recibos_emitir" on public.pep_recibos for insert to authenticated
  with check ((public.pep_papel() in ('mestre', 'secretaria') or (public.pep_papel() = 'profissional' and profissional_id = auth.uid()))
    and exists (select 1 from public.pep_equipe e where e.user_id = profissional_id and e.papel in ('mestre', 'profissional') and e.ativo));
create policy "recibos_cancelar" on public.pep_recibos for update to authenticated
  using (public.pep_papel() in ('mestre', 'secretaria') or (public.pep_papel() = 'profissional' and profissional_id = auth.uid()))
  with check (public.pep_papel() in ('mestre', 'secretaria') or (public.pep_papel() = 'profissional' and profissional_id = auth.uid()));
-- sem política de DELETE: ninguém apaga recibo
