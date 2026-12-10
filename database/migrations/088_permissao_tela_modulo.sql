-- 088: permissão por tela e módulo nas policies de escrita (achados-codigo-front.md F02 e F03; achados-banco.md B20).
--
-- Antes: o vendedor gravava em qualquer tabela da loja pela API, mesmo sem a tela liberada no front; e qualquer
-- papel gravava em tabelas de módulo desligado no plano. Agora o banco aplica a mesma regra do front
-- (lib/modules.ts canAccessViewFor):
--   - dono e gerente: tudo (sem mudança);
--   - vendedor: só as telas de store_members.permissions; vazio = padrão DASHBOARD, SALES, SALES_HISTORY,
--     QUOTES, CUSTOMERS (SELLER_DEFAULT_VIEWS);
--   - entregador: só DELIVERIES (o resto já estava bloqueado pela 083);
--   - administrador da plataforma: sem restrição (impersonação, decisão do dono);
--   - módulo opcional desligado (plano ou override): ninguém grava.
--
-- Só INSERT e UPDATE (e DELETE em quote_items, que a edição de orçamento recria). Leitura e exclusão ficam como
-- estão, para não esconder histórico de módulo desligado.
--
-- Telas que gravam em cada tabela (store.tsx e telas que chamam):
--   customers          INSERT: Clientes, PDV, Orçamentos, Produção   UPDATE: Clientes            (core)
--   suppliers          SUPPLIERS                                                                 (suppliers)
--   orders             ORDERS                                                                    (orders)
--   production_orders  PRODUCTION                                                                (production)
--   deliveries         INSERT: Entregas, Encomendas (recebida)  UPDATE: Entregas, Produção sob medida  (deliveries)
--   quotes             INSERT: Orçamentos   UPDATE: Orçamentos, PDV (vínculo orçamento → venda)  (quotes)
--   quote_items        Orçamentos                                                                (quotes)
--
-- Fora do escopo por decisão do dono: products e stock_movements (B06 MANTER: vendedor edita produto e estoque).
-- create_sale, edit_sale_items e delete_sale são SECURITY DEFINER e já respeitam os módulos; não passam por aqui.
-- Idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public.pode_gravar(p_store uuid, p_views text[], p_module text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE
    WHEN public.is_platform_admin() THEN true
    WHEN p_module IS NOT NULL AND NOT public._store_module_on(p_store, p_module) THEN false
    ELSE COALESCE((
      SELECT CASE m.role
        WHEN 'OWNER' THEN true
        WHEN 'MANAGER' THEN true
        WHEN 'ENTREGADOR' THEN 'DELIVERIES' = ANY (p_views)
        WHEN 'SELLER' THEN
          (CASE WHEN cardinality(m.permissions) > 0 THEN m.permissions
                ELSE ARRAY['DASHBOARD', 'SALES', 'SALES_HISTORY', 'QUOTES', 'CUSTOMERS'] END) && p_views
        ELSE false
      END
      FROM public.store_members m
      WHERE m.store_id = p_store AND m.user_id = auth.uid()), false)
  END
$$;
REVOKE ALL ON FUNCTION public.pode_gravar(uuid, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_gravar(uuid, text[], text) TO authenticated, service_role;

-- Cria (ou recria) uma policy RESTRICTIVE por comando. Restritiva = soma com as policies de loja existentes.
CREATE OR REPLACE FUNCTION pg_temp._perm(p_table text, p_cmd text, p_views text[], p_module text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_name text := 'perm_tela_' || lower(p_cmd);
  v_expr text := format('public.pode_gravar(store_id, %L::text[], %L::text)', p_views, p_module);
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_name, p_table);
  IF p_cmd = 'INSERT' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)', v_name, p_table, v_expr);
  ELSIF p_cmd = 'UPDATE' THEN
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', v_name, p_table, v_expr, v_expr);
  ELSE
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)', v_name, p_table, v_expr);
  END IF;
END $$;

SELECT pg_temp._perm('customers',         'INSERT', ARRAY['CUSTOMERS', 'SALES', 'QUOTES', 'PRODUCTION'], NULL);
SELECT pg_temp._perm('customers',         'UPDATE', ARRAY['CUSTOMERS'], NULL);
SELECT pg_temp._perm('suppliers',         'INSERT', ARRAY['SUPPLIERS'], 'suppliers');
SELECT pg_temp._perm('suppliers',         'UPDATE', ARRAY['SUPPLIERS'], 'suppliers');
SELECT pg_temp._perm('orders',            'INSERT', ARRAY['ORDERS'], 'orders');
SELECT pg_temp._perm('orders',            'UPDATE', ARRAY['ORDERS'], 'orders');
SELECT pg_temp._perm('production_orders', 'INSERT', ARRAY['PRODUCTION'], 'production');
SELECT pg_temp._perm('production_orders', 'UPDATE', ARRAY['PRODUCTION'], 'production');
SELECT pg_temp._perm('deliveries',        'INSERT', ARRAY['DELIVERIES', 'ORDERS'], 'deliveries');
SELECT pg_temp._perm('deliveries',        'UPDATE', ARRAY['DELIVERIES', 'PRODUCTION'], 'deliveries');
SELECT pg_temp._perm('quotes',            'INSERT', ARRAY['QUOTES'], 'quotes');
SELECT pg_temp._perm('quotes',            'UPDATE', ARRAY['QUOTES', 'SALES'], 'quotes');
SELECT pg_temp._perm('quote_items',       'INSERT', ARRAY['QUOTES'], 'quotes');
SELECT pg_temp._perm('quote_items',       'UPDATE', ARRAY['QUOTES'], 'quotes');
SELECT pg_temp._perm('quote_items',       'DELETE', ARRAY['QUOTES'], 'quotes');

COMMIT;
