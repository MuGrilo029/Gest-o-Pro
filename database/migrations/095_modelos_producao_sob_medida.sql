-- 095: modelos de Produção sob medida no banco (antes: localStorage por loja, sem sincronia entre aparelhos).
-- Uma linha por modelo. O conteúdo (descrição, blocos, categorias, subcategorias, campos e checklists) vai em jsonb.
--   Leitura: quem vê a tela PRODUCTION, SALES ou QUOTES (PDV e Orçamentos precisam dos modelos publicados)
--            e tem o módulo custom_production ligado (pode_gravar, mesma regra da 088).
--   Escrita (inserir, alterar, apagar): só dono e gerente da loja, com custom_production ligado.
--   Administrador da plataforma: segue a regra da loja ativa (current_store_id), como as outras tabelas.
-- Padrão de RLS igual ao da 053 e da 088. Não altera tabelas existentes.
-- Idempotente.

BEGIN;

CREATE TABLE IF NOT EXISTS public.custom_production_models (
  id          text        NOT NULL,
  store_id    uuid        NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  name        text        NOT NULL DEFAULT '',
  status      text        NOT NULL DEFAULT 'RASCUNHO' CHECK (status IN ('RASCUNHO', 'PUBLICADO')),
  version     integer     NOT NULL DEFAULT 1 CHECK (version >= 1),
  content     jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(content) = 'object'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store_id, id)
);

CREATE INDEX IF NOT EXISTS idx_custom_production_models_store ON public.custom_production_models (store_id, status);

ALTER TABLE public.custom_production_models ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.custom_production_models FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_production_models TO authenticated;

DROP POLICY IF EXISTS cpm_select ON public.custom_production_models;
CREATE POLICY cpm_select ON public.custom_production_models FOR SELECT TO authenticated
  USING (
    store_id = (SELECT public.current_store_id())
    AND public.pode_gravar(store_id, ARRAY['PRODUCTION', 'SALES', 'QUOTES'], 'custom_production')
  );

DROP POLICY IF EXISTS cpm_insert ON public.custom_production_models;
CREATE POLICY cpm_insert ON public.custom_production_models FOR INSERT TO authenticated
  WITH CHECK (
    store_id = (SELECT public.current_store_id())
    AND public.is_store_manager(store_id)
    AND public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  );

DROP POLICY IF EXISTS cpm_update ON public.custom_production_models;
CREATE POLICY cpm_update ON public.custom_production_models FOR UPDATE TO authenticated
  USING (
    store_id = (SELECT public.current_store_id())
    AND public.is_store_manager(store_id)
    AND public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  )
  WITH CHECK (
    store_id = (SELECT public.current_store_id())
    AND public.is_store_manager(store_id)
    AND public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  );

DROP POLICY IF EXISTS cpm_delete ON public.custom_production_models;
CREATE POLICY cpm_delete ON public.custom_production_models FOR DELETE TO authenticated
  USING (
    store_id = (SELECT public.current_store_id())
    AND public.is_store_manager(store_id)
    AND public.pode_gravar(store_id, ARRAY['PRODUCTION'], 'custom_production')
  );

-- Exclusão de loja (066): toda tabela com store_id precisa estar na lista de apagar ou na de reter,
-- senão a exclusão é recusada (TABELA_SEM_TRATAMENTO). Modelos são dados da loja: saem junto com ela.
-- Lista da 066 + custom_production_models. Os demais itens não mudam.
CREATE OR REPLACE FUNCTION public._store_delete_tables()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY['sale_items', 'quote_items', 'transaction_payments', 'transactions', 'deliveries', 'production_orders',
               'orders', 'stock_movements', 'stock_balances', 'warehouses', 'sales', 'quotes', 'products', 'customers',
               'suppliers', 'categories', 'category_groups', 'card_fees', 'simulations', 'company_settings',
               'store_modules', 'store_module_overrides', 'subscriptions', 'store_members', 'terms_acceptances',
               'custom_production_models']
$$;

COMMIT;
