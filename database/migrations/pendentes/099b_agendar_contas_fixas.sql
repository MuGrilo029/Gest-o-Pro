-- 099b: liga o job diário das contas fixas (099). DESLIGADO: este arquivo não faz parte da 099.
--
-- NÃO executar antes de tudo isto:
--   1. aprovação do dono e 099 aplicada e conferida na loja de teste, com o front publicado;
--   2. alerta de falha funcionando fora do job (docs/contas-fixas-alerta-job.md), com destinatário definido pelo dono;
--   3. usuário do pg_cron confirmado como postgres (a procedure recusa qualquer outro).
--
-- 03:15 UTC = 00:15 em Brasília. O CALL precisa ser o único comando: a procedure faz COMMIT por loja.
-- Desligar: SELECT cron.unschedule('contas-fixas-diario');
SELECT cron.schedule('contas-fixas-diario', '15 3 * * *', 'CALL public.generate_due_recurring_bills()');
