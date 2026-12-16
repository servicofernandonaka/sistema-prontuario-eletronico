-- Etapa 7: teleconsulta por vídeo (aplicada no Supabase em 16/12/2026 como migração etapa7_teleconsulta)
-- O vídeo vai direto entre os aparelhos (WebRTC). O banco só guarda o registro da teleconsulta e a troca de sinais da conexão.
create table if not exists public.pep_teleconsultas (
  agenda_id uuid primary key references public.pep_agenda(id) on delete cascade,
  profissional_id uuid not null,
  token_paciente_hash text unique,
  consentimento_em timestamptz,
  consentimento_versao text,
  medico_entrou_em timestamptz,
  paciente_entrou_em timestamptz,
  conectado_em timestamptz,
  encerrado_em timestamptz,
  duracao_seg integer,
  criado_em timestamptz not null default now()
);
create table if not exists public.pep_tele_sinais (
  id bigint generated always as identity primary key,
  agenda_id uuid not null references public.pep_agenda(id) on delete cascade,
  de text not null check (de in ('medico','paciente')),
  tipo text not null check (tipo in ('oi','presente','oferta','resposta','ice','tchau')),
  dado jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists pep_tele_sinais_sala on public.pep_tele_sinais (agenda_id, id);
alter table public.pep_teleconsultas enable row level security;
alter table public.pep_tele_sinais enable row level security;
create policy pep_teleconsultas_equipe_le on public.pep_teleconsultas for select to authenticated using (public.pep_eh_equipe());
revoke all on public.pep_tele_sinais from anon, authenticated;
revoke insert, update, delete on public.pep_teleconsultas from anon, authenticated;
