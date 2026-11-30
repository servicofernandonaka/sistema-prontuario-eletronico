-- Dados que o paciente informa ao pedir um horário pela página pública (data de nascimento, CPF, e-mail).
-- Servem para criar o cadastro dele automaticamente quando o médico APROVA o pedido.
-- Se o pedido é recusado, o app apaga estes dados.
-- Rode ANTES de atualizar a função agenda-publica. Idempotente.
alter table public.pep_agenda add column if not exists dados_paciente jsonb;
