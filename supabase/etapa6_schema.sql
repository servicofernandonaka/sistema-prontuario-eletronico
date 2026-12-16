-- =====================================================================================
-- ETAPA 6: Pix no agendamento (Asaas), devolução pelo próprio sistema, teleconsulta e
-- lembrete por e-mail 48 horas antes. Rode DEPOIS do agenda_publica_schema.sql. Idempotente.
--
-- Regra do CFM (pareceres 8/2023 e 20/2020): cobrar no agendamento não é proibido, mas se a
-- consulta não acontecer o valor é devolvido ou a consulta é remarcada. Nada fica retido.
-- =====================================================================================

-- ---------- 1) pagamento e teleconsulta em cada consulta ----------
alter table public.pep_agenda add column if not exists modalidade        text not null default 'presencial';
alter table public.pep_agenda add column if not exists valor             numeric(10,2);   -- preço combinado (null = não cobrado pelo sistema)
alter table public.pep_agenda add column if not exists pagamento_status  text;            -- ver a lista abaixo
alter table public.pep_agenda add column if not exists asaas_cobranca_id text;
alter table public.pep_agenda add column if not exists asaas_cliente_id  text;
alter table public.pep_agenda add column if not exists pix_gerado_em     timestamptz;
alter table public.pep_agenda add column if not exists pix_tentativas    integer not null default 0;
alter table public.pep_agenda add column if not exists pago_em           timestamptz;
alter table public.pep_agenda add column if not exists valor_pago        numeric(10,2);
alter table public.pep_agenda add column if not exists valor_liquido     numeric(10,2);   -- o que sobrou depois da taxa do Asaas
alter table public.pep_agenda add column if not exists estorno_pedido_em timestamptz;
alter table public.pep_agenda add column if not exists estornado_em      timestamptz;
alter table public.pep_agenda add column if not exists valor_estornado   numeric(10,2);
alter table public.pep_agenda add column if not exists estorno_motivo    text;
alter table public.pep_agenda add column if not exists estorno_por       uuid references auth.users(id) on delete set null;
alter table public.pep_agenda add column if not exists link_video        text;            -- só vai ao paciente depois do pagamento
alter table public.pep_agenda add column if not exists remarcacoes       integer not null default 0;
alter table public.pep_agenda add column if not exists token_email_hash  text;            -- link do e-mail de lembrete (o link antigo continua valendo)
alter table public.pep_agenda add column if not exists lembrete_email_em timestamptz;
alter table public.pep_agenda add column if not exists lembrete_email_erro text;

alter table public.pep_agenda drop constraint if exists pep_agenda_modalidade_check;
alter table public.pep_agenda add constraint pep_agenda_modalidade_check check (modalidade in ('presencial', 'teleconsulta'));
-- aguardando: Pix obrigatório ainda não pago (teleconsulta) · opcional: pode pagar pelo Pix ou no dia
-- pago · pago_no_local · vencido · devolver (consulta não aconteceu e o valor ainda está com você)
-- estorno_em_andamento · estornado · estornado_parcial · estorno_negado
alter table public.pep_agenda drop constraint if exists pep_agenda_pagamento_check;
alter table public.pep_agenda add constraint pep_agenda_pagamento_check check (pagamento_status is null or pagamento_status in
  ('aguardando','opcional','pago','pago_no_local','vencido','devolver','estorno_em_andamento','estornado','estornado_parcial','estorno_negado'));
alter table public.pep_agenda drop constraint if exists pep_agenda_valor_check;
alter table public.pep_agenda add constraint pep_agenda_valor_check check (valor is null or (valor >= 0 and valor <= 100000));

create unique index if not exists pep_agenda_asaas_cobranca on public.pep_agenda (asaas_cobranca_id) where asaas_cobranca_id is not null;
create index if not exists pep_agenda_token_email on public.pep_agenda (token_email_hash) where token_email_hash is not null;
create index if not exists pep_agenda_lembrete_email on public.pep_agenda (data) where lembrete_email_em is null and status in ('marcada','confirmada');
create index if not exists pep_agenda_devolver on public.pep_agenda (pagamento_status) where pagamento_status in ('devolver','estorno_em_andamento','estorno_negado');

-- quando a consulta é cancelada ou marcada como falta depois de paga, o valor entra em "devolver"
-- (vale para o paciente, para a secretária e para o médico, por qualquer tela)
create or replace function public.pep_agenda_pagamento_guarda() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status in ('cancelada','faltou') and old.status is distinct from new.status
     and new.pagamento_status = 'pago' and new.asaas_cobranca_id is not null then
    new.pagamento_status := 'devolver';
  end if;
  -- consulta paga que tinha caído e voltou para a agenda (remarcada): o valor volta a valer para ela
  if new.status in ('marcada','confirmada','solicitada') and old.status in ('cancelada','faltou') and new.pagamento_status = 'devolver' then
    new.pagamento_status := 'pago';
  end if;
  -- paciente que não pagou a tempo e teve a consulta cancelada: a cobrança deixa de valer
  if new.status = 'cancelada' and old.status is distinct from new.status and new.pagamento_status in ('aguardando','opcional','vencido') then
    new.pagamento_status := null;
  end if;
  return new;
end $$;
revoke all on function public.pep_agenda_pagamento_guarda() from public, anon, authenticated;
drop trigger if exists pep_agenda_pagamento_guarda on public.pep_agenda;
create trigger pep_agenda_pagamento_guarda before update on public.pep_agenda
  for each row execute function public.pep_agenda_pagamento_guarda();

-- ---------- 2) registro dos avisos do Asaas (cada aviso é tratado uma vez só) ----------
create table if not exists public.pep_pagamento_eventos (
  id            text primary key,                 -- id do evento no Asaas
  evento        text not null,
  cobranca_id   text,
  agenda_id     uuid references public.pep_agenda(id) on delete set null,
  valor         numeric(10,2),
  recebido_em   timestamptz not null default now()
);
alter table public.pep_pagamento_eventos enable row level security;
revoke all on public.pep_pagamento_eventos from anon, authenticated;
create index if not exists pep_pagamento_eventos_agenda on public.pep_pagamento_eventos (agenda_id);

-- ---------- 3) configurações internas do sistema (só as funções do servidor leem) ----------
-- asaas_webhook_token: senha que o Asaas manda em cada aviso · cron_lembrete: senha do agendador
-- app_url: endereço do sistema usado nos links do e-mail (troque aqui quando mudar de domínio)
create table if not exists public.pep_sistema (
  chave         text primary key,
  valor         text not null,
  atualizado_em timestamptz not null default now()
);
alter table public.pep_sistema enable row level security;
revoke all on public.pep_sistema from anon, authenticated;
insert into public.pep_sistema (chave, valor) values
  ('asaas_webhook_token', encode(extensions.gen_random_bytes(32), 'hex')),
  ('cron_lembrete',       encode(extensions.gen_random_bytes(32), 'hex')),
  ('app_url',             'https://servicofernandonaka.github.io/sistema-prontuario-eletronico/')
on conflict (chave) do nothing;

-- ---------- 4) lembrete por e-mail: o banco chama a função de hora em hora ----------
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'pep-lembrete-email') then perform cron.unschedule('pep-lembrete-email'); end if;
end $$;
select cron.schedule('pep-lembrete-email', '7 * * * *', $cron$
  select net.http_post(
    url     := 'https://joygodczajayygjxerno.supabase.co/functions/v1/lembrete-email',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-pep-cron', (select valor from public.pep_sistema where chave = 'cron_lembrete')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000);
$cron$);

-- Conferir:
-- select jobname, schedule, active from cron.job;
-- select modalidade, valor, pagamento_status, count(*) from pep_agenda group by 1,2,3;
