-- Pré-consulta: exames que o paciente envia pelo portal.
-- Os arquivos ficam na tabela pep_anexos (mesma proteção dos anexos da equipe: só clínico, com MFA).
-- Nada de tabela, bucket ou policy nova: só duas colunas e um índice.
alter table public.pep_anexos add column if not exists origem text;   -- null = equipe; 'portal' = enviado pelo paciente
alter table public.pep_anexos add column if not exists agenda_id uuid references public.pep_agenda(id) on delete set null;
create index if not exists pep_anexos_portal on public.pep_anexos (paciente_id, criado_em desc) where origem = 'portal';
