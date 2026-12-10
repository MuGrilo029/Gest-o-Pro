-- 086: avisos de desempenho do Supabase (advisors_performance, banco yfyckreoprwfwhjadfkl, 09/12). Sem mudança de acesso.
-- Base conferida antes: as 125 policies do banco real são idênticas às que as migrações produzem
-- (tests/db/compara_policies.mjs), e as funções também (tests/db/compara_funcoes.mjs).
--
-- 1) auth_rls_initplan (8): auth.uid() passa a (select auth.uid()) nas policies apontadas. O Postgres então
--    calcula o usuário uma vez por consulta, não uma vez por linha. Mesma regra, mesmos nomes, mesmos papéis
--    (ALTER POLICY só troca as expressões).
-- 2) multiple_permissive_policies (7): uma policy "FOR ALL" somava uma segunda policy permissiva no SELECT
--    (ou no INSERT) e o Postgres avaliava as duas em toda leitura. A policy FOR ALL vira três (as ações que ela
--    cobria sem sobrepor), com a mesma expressão. Equivalência, tabela a tabela:
--      company_settings, sale_items: a escrita (loja + gerente) já está contida na leitura (loja) -> SELECT igual.
--      plans: leitura pública (true) já cobre o admin -> SELECT igual.
--      store_modules: a escrita do admin da plataforma também dava LEITURA de qualquer loja ao admin. Para não
--        tirar isso, a leitura ganha "OR is_platform_admin()". Resultado igual ao de antes.
--      simulations, transaction_payments, transactions: a policy de INSERT própria já cobre a de gerente
--        (transactions: as duas são iguais) -> INSERT igual; SELECT, UPDATE e DELETE seguem só para gerente.
-- 3) unindexed_foreign_keys (27): um índice por chave estrangeira apontada. CREATE INDEX IF NOT EXISTS.
--    Sem CONCURRENTLY (não roda dentro de transação). As tabelas são pequenas hoje; o bloqueio de escrita dura
--    o tempo de montar cada índice. card_fees e simulations não entram: o aviso não aparece no banco real.
-- Ignorados por pedido: unused_index (12) e no_primary_key (46, todas em snapshot_20261127 e snapshot_20261127_064,
-- cópias de segurança sem uso pelo app).
-- Idempotente. Depende da 083 (entregador_bloqueio em store_members e store_modules_read).

BEGIN;

-- 1) auth_rls_initplan ------------------------------------------------------------------------------------------
ALTER POLICY store_members_read ON public.store_members
  USING ((user_id = (SELECT auth.uid())) OR public.is_store_manager(store_id));
ALTER POLICY entregador_bloqueio ON public.store_members
  USING ((NOT public.is_store_entregador(store_id)) OR (user_id = (SELECT auth.uid())))
  WITH CHECK (NOT public.is_store_entregador(store_id));
ALTER POLICY push_subscriptions_own ON public.push_subscriptions
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY quotes_read ON public.quotes
  USING ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))));
ALTER POLICY quotes_update ON public.quotes
  USING ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))))
  WITH CHECK (store_id = (SELECT public.current_store_id()));
ALTER POLICY sales_read ON public.sales
  USING ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))));
ALTER POLICY sales_update ON public.sales
  USING ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))))
  WITH CHECK (store_id = (SELECT public.current_store_id()));
ALTER POLICY profiles_read ON public.profiles
  USING ((id = (SELECT auth.uid())) OR public.is_platform_admin() OR (EXISTS (
          SELECT 1 FROM public.store_members a JOIN public.store_members b ON b.store_id = a.store_id
           WHERE a.user_id = (SELECT auth.uid()) AND b.user_id = profiles.id)));

-- 2) multiple_permissive_policies ------------------------------------------------------------------------------
-- Troca uma policy FOR ALL por uma por ação (mesmos papéis e expressões). Repetível: apaga as novas antes.
CREATE OR REPLACE FUNCTION pg_temp._split_all_policy(p_table text, p_old text, p_cmds text[], p_using text, p_check text, p_roles text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE c text; n text;
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p_old, p_table);
  FOREACH c IN ARRAY p_cmds LOOP
    n := p_old || '_' || lower(c);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', n, p_table);
    IF c = 'INSERT' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO %s WITH CHECK (%s)', n, p_table, p_roles, p_check);
    ELSIF c = 'UPDATE' THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO %s USING (%s) WITH CHECK (%s)', n, p_table, p_roles, p_using, p_check);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %s USING (%s)', n, p_table, c, p_roles, p_using);
    END IF;
  END LOOP;
END $$;

SELECT pg_temp._split_all_policy('company_settings', 'company_settings_write', ARRAY['INSERT', 'UPDATE', 'DELETE'],
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)',
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)', 'authenticated');

SELECT pg_temp._split_all_policy('plans', 'plans_admin_write', ARRAY['INSERT', 'UPDATE', 'DELETE'],
  'public.is_platform_admin()', 'public.is_platform_admin()', 'authenticated');

SELECT pg_temp._split_all_policy('sale_items', 'sale_items_write', ARRAY['INSERT', 'UPDATE', 'DELETE'],
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id) AND (EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sale_items.sale_id))',
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id) AND (EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sale_items.sale_id))',
  'authenticated');

-- store_modules: o admin continua lendo qualquer loja (antes vinha da policy FOR ALL de escrita).
ALTER POLICY store_modules_read ON public.store_modules
  USING (public.is_store_member(store_id) OR public.is_store_entregador(store_id) OR public.is_platform_admin());
SELECT pg_temp._split_all_policy('store_modules', 'store_modules_write', ARRAY['INSERT', 'UPDATE', 'DELETE'],
  'public.is_platform_admin()', 'public.is_platform_admin()', 'authenticated');

SELECT pg_temp._split_all_policy('simulations', 'simulations_manage', ARRAY['SELECT', 'UPDATE', 'DELETE'],
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)',
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)', 'authenticated');

SELECT pg_temp._split_all_policy('transaction_payments', 'transaction_payments_manage', ARRAY['SELECT', 'UPDATE', 'DELETE'],
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)',
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)', 'authenticated');

SELECT pg_temp._split_all_policy('transactions', 'transactions_manage', ARRAY['SELECT', 'UPDATE', 'DELETE'],
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)',
  '(store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id)', 'authenticated');

DROP FUNCTION pg_temp._split_all_policy(text, text, text[], text, text, text);

-- 3) unindexed_foreign_keys ------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_billing_events_store_id ON public.billing_events (store_id);
CREATE INDEX IF NOT EXISTS idx_billing_gateway_requests_store_id ON public.billing_gateway_requests (store_id);
CREATE INDEX IF NOT EXISTS idx_categories_group_id ON public.categories (group_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_production_order_id ON public.deliveries (production_order_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_sale_id ON public.deliveries (sale_id);
CREATE INDEX IF NOT EXISTS idx_orders_product_id ON public.orders (product_id);
CREATE INDEX IF NOT EXISTS idx_production_orders_sale_id ON public.production_orders (sale_id);
CREATE INDEX IF NOT EXISTS idx_profiles_active_store_id ON public.profiles (active_store_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_product_id ON public.quote_items (product_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote_id ON public.quote_items (quote_id);
CREATE INDEX IF NOT EXISTS idx_quotes_converted_sale_id ON public.quotes (converted_sale_id);
CREATE INDEX IF NOT EXISTS idx_quotes_created_by ON public.quotes (created_by);
CREATE INDEX IF NOT EXISTS idx_sales_created_by ON public.sales (created_by);
CREATE INDEX IF NOT EXISTS idx_stock_balances_product_id ON public.stock_balances (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_balances_store_id ON public.stock_balances (store_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON public.stock_movements (product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_to_warehouse_id ON public.stock_movements (to_warehouse_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_user_id ON public.stock_movements (user_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_warehouse_id ON public.stock_movements (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_store_module_overrides_module_key ON public.store_module_overrides (module_key);
CREATE INDEX IF NOT EXISTS idx_stores_created_by ON public.stores (created_by);
CREATE INDEX IF NOT EXISTS idx_subscription_payments_created_by ON public.subscription_payments (created_by);
CREATE INDEX IF NOT EXISTS idx_terms_acceptances_store_id ON public.terms_acceptances (store_id);
CREATE INDEX IF NOT EXISTS idx_transaction_payments_transaction_id ON public.transaction_payments (transaction_id);
CREATE INDEX IF NOT EXISTS idx_transactions_sale_id ON public.transactions (sale_id);
CREATE INDEX IF NOT EXISTS idx_transactions_supplier_id ON public.transactions (supplier_id);
CREATE INDEX IF NOT EXISTS idx_upgrade_payment_events_store_id ON public.upgrade_payment_events (store_id);

COMMIT;
