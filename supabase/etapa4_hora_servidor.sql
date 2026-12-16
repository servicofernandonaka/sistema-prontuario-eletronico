-- =====================================================================================
-- ETAPA 4 (ajuste): a hora em que um pedido de receita ou um item da lista de espera é
-- resolvido passa a vir do relógio do servidor, e não do computador de quem clicou.
-- Motivo: com o relógio do computador atrasado, o pedido aparecia "atendido" antes de ter sido
-- criado. Rode DEPOIS do etapa4_schema.sql. Idempotente.
-- =====================================================================================
create or replace function public.pep_resolvido_em_servidor()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.resolvido_em is not null
     and (tg_op = 'INSERT' or old.resolvido_em is null or new.resolvido_em is distinct from old.resolvido_em) then
    new.resolvido_em := now();
  end if;
  return new;
end;
$$;
revoke all on function public.pep_resolvido_em_servidor() from public, anon, authenticated;

drop trigger if exists pep_pedidos_receita_hora on public.pep_pedidos_receita;
create trigger pep_pedidos_receita_hora before insert or update on public.pep_pedidos_receita
  for each row execute function public.pep_resolvido_em_servidor();

drop trigger if exists pep_lista_espera_hora on public.pep_lista_espera;
create trigger pep_lista_espera_hora before insert or update on public.pep_lista_espera
  for each row execute function public.pep_resolvido_em_servidor();
