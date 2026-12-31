-- 096: gate do módulo custom_production na escrita de production_orders (pedidos sob medida).
-- Pedido sob medida = pedido com algum campo só da Produção sob medida preenchido:
--   prazo (deadline), valor total (total_value), sinal (down_payment <> 0) ou anexo (attachments).
-- Pedido de produção comum (vindo de venda) não tem esses campos e continua com o gate 'production' da 088.
-- Com custom_production desligado no plano ou por override, ninguém insere nem altera pedido sob medida.
-- pode_gravar (088) já recebe o módulo como parâmetro: usa-se como está, sem reescrever a função.
-- Restrictive = soma com as policies da 088 (que já exigem a tela PRODUCTION e o módulo production).
-- Idempotente.

BEGIN;

DROP POLICY IF EXISTS custom_producao_insert ON public.production_orders;
CREATE POLICY custom_producao_insert ON public.production_orders AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    NOT (total_value IS NOT NULL OR deadline IS NOT NULL OR down_payment <> 0 OR cardinality(attachments) > 0)
    OR public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  );

DROP POLICY IF EXISTS custom_producao_update ON public.production_orders;
CREATE POLICY custom_producao_update ON public.production_orders AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (
    NOT (total_value IS NOT NULL OR deadline IS NOT NULL OR down_payment <> 0 OR cardinality(attachments) > 0)
    OR public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  )
  WITH CHECK (
    NOT (total_value IS NOT NULL OR deadline IS NOT NULL OR down_payment <> 0 OR cardinality(attachments) > 0)
    OR public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  );

COMMIT;
