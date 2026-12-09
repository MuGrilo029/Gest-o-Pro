-- 087: fechamento de segurança, acessos (achados-banco.md da Segurança, 09/12; banco yfyckreoprwfwhjadfkl).
-- Cada item cita o achado. Nada aqui muda o que dono e gerente fazem hoje.
--   B01  anexos de produção (bucket producao-anexos): ler, enviar e trocar só dono e gerente (decisão 72).
--   B02/F04 bucket products: até 5 MB, só JPEG, PNG e WebP. Continua público (46b, bloqueado pelo dono).
--   B03  entregador fora do bucket products (decisões 71/74: entregador só usa entregas).
--   B04  cancelar entrega (status CANCELED): só dono e gerente (decisão 74). Gatilho; vale para qualquer coluna mudada junto.
--   B05  transaction_payments: vendedor não insere mais pagamento; o INSERT passa a ser só de dono e gerente.
--   B08  category_groups: criar e editar só dono e gerente (igual a categories, 053).
--   B09  quotes_update: o WITH CHECK repete a regra do USING (vendedor não passa o orçamento para outra pessoa).
--   B10  remove_store_member: dono e gerente também removem ENTREGADOR (antes só SELLER).
--   B11  admin_audit_logs: sem INSERT direto pela API; a trilha só é gravada pelas funções do servidor.
--   B12  anon sem nenhum privilégio em tabelas do public; authenticated sem
--        TRUNCATE/TRIGGER/REFERENCES; funções auxiliares sem EXECUTE para anon. Defesa em profundidade.
--   B13  plans: leitura só para authenticated (C5: sem campo interno; nenhum código do app lê plans com a chave anon,
--        os preços vêm de lib/plans.ts e a escolha é pela RPC choose_plan).
-- Fora desta migração: B06/B07 e F02/F03 (088), B14 (search_path='' exige reescrever ~18 funções com nomes
-- qualificados; não entra aqui), B15–B18 (painel ou dono, decisões 31/53/B18).
-- Idempotente.

BEGIN;

-- B01 -----------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS producao_anexos_select ON storage.objects;
CREATE POLICY producao_anexos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'producao-anexos'
         AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND (SELECT public.is_store_manager(public.current_store_id())));
DROP POLICY IF EXISTS producao_anexos_insert ON storage.objects;
CREATE POLICY producao_anexos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'producao-anexos'
              AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
              AND (SELECT public.is_store_manager(public.current_store_id())));
DROP POLICY IF EXISTS producao_anexos_update ON storage.objects;
CREATE POLICY producao_anexos_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'producao-anexos'
         AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND (SELECT public.is_store_manager(public.current_store_id())))
  WITH CHECK (bucket_id = 'producao-anexos'
              AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
              AND (SELECT public.is_store_manager(public.current_store_id())));
DROP POLICY IF EXISTS producao_anexos_delete ON storage.objects;
CREATE POLICY producao_anexos_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'producao-anexos'
         AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND (SELECT public.is_store_manager(public.current_store_id())));

-- B02 / F04 -----------------------------------------------------------------------------------------------------
-- Só limite e tipos; "public" não é tocado (no banco real já é true; aqui só entra se o bucket não existir).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('products', 'products', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- B03 -----------------------------------------------------------------------------------------------------------
-- Mesma pasta da loja ({store_id}/...) da 051, sem o entregador.
DROP POLICY IF EXISTS products_select_loja ON storage.objects;
CREATE POLICY products_select_loja ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'products' AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND NOT (SELECT public.is_store_entregador(public.current_store_id())));
DROP POLICY IF EXISTS products_insert_loja ON storage.objects;
CREATE POLICY products_insert_loja ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'products' AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
              AND NOT (SELECT public.is_store_entregador(public.current_store_id())));
DROP POLICY IF EXISTS products_update_loja ON storage.objects;
CREATE POLICY products_update_loja ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'products' AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND NOT (SELECT public.is_store_entregador(public.current_store_id())))
  WITH CHECK (bucket_id = 'products' AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
              AND NOT (SELECT public.is_store_entregador(public.current_store_id())));
DROP POLICY IF EXISTS products_delete_loja ON storage.objects;
CREATE POLICY products_delete_loja ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'products' AND (storage.foldername(name))[1] = (SELECT public.current_store_id())::text
         AND NOT (SELECT public.is_store_entregador(public.current_store_id())));

-- B04 -----------------------------------------------------------------------------------------------------------
-- Só quem chama pela API (auth.uid() presente). Servidor, cron e funções de manutenção sem usuário passam.
CREATE OR REPLACE FUNCTION public.deliveries_cancel_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'CANCELED' AND OLD.status IS DISTINCT FROM 'CANCELED'
     AND auth.uid() IS NOT NULL AND NOT public.is_store_manager(NEW.store_id) THEN
    RAISE EXCEPTION 'Só o dono ou o gerente cancelam uma entrega.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.deliveries_cancel_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS deliveries_so_gerente_cancela ON public.deliveries;  -- nome depois de deliveries_entregador_guard (ordem alfabética)
CREATE TRIGGER deliveries_so_gerente_cancela BEFORE UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.deliveries_cancel_guard();

-- B05 -----------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS transaction_payments_insert ON public.transaction_payments;
DROP POLICY IF EXISTS transaction_payments_manage_insert ON public.transaction_payments;
CREATE POLICY transaction_payments_manage_insert ON public.transaction_payments FOR INSERT TO authenticated
  WITH CHECK ((store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id));

-- B08 -----------------------------------------------------------------------------------------------------------
ALTER POLICY category_groups_insert ON public.category_groups
  WITH CHECK ((store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id));
ALTER POLICY category_groups_update ON public.category_groups
  USING ((store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id))
  WITH CHECK ((store_id = (SELECT public.current_store_id())) AND public.is_store_manager(store_id));

-- B09 -----------------------------------------------------------------------------------------------------------
ALTER POLICY quotes_update ON public.quotes
  USING ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))))
  WITH CHECK ((store_id = (SELECT public.current_store_id())) AND ((public.store_role(store_id) <> 'SELLER') OR (created_by = (SELECT auth.uid()))));

-- B10 -----------------------------------------------------------------------------------------------------------
-- Mesmo corpo da 005, com ENTREGADOR aceito e search_path vazio.
CREATE OR REPLACE FUNCTION public.remove_store_member(p_store uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_current text;
BEGIN
  SELECT role INTO v_current FROM public.store_members WHERE store_id = p_store AND user_id = p_user;
  IF v_current IS NULL THEN
    RETURN;
  END IF;

  IF NOT public.is_platform_admin() THEN
    IF NOT public.is_store_manager(p_store) OR v_current NOT IN ('SELLER', 'ENTREGADOR') THEN
      RAISE EXCEPTION 'Dono e gerente só removem vendedores e entregadores.';
    END IF;
  END IF;

  DELETE FROM public.store_members WHERE store_id = p_store AND user_id = p_user;
  UPDATE public.profiles SET active_store_id = NULL WHERE id = p_user AND active_store_id = p_store;
END $$;
REVOKE ALL ON FUNCTION public.remove_store_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_store_member(uuid, uuid) TO authenticated;

-- B11 -----------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS admin_audit_logs_admin_insert ON public.admin_audit_logs;

-- B12 -----------------------------------------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;
-- As 6 funções que anon ainda executava (todas SECURITY INVOKER, sem dado): auxiliares e um gatilho.
REVOKE EXECUTE ON FUNCTION public._is_card_method(text), public._is_debit_method(text), public._is_finite(numeric),
  public._plan_rank(text), public.store_effective_status(text, timestamptz, timestamptz),
  public.update_push_subscriptions_updated_at() FROM PUBLIC, anon;
-- authenticated mantém as auxiliares (CHECK e consultas do app chamam como o usuário); gatilho não precisa.
GRANT EXECUTE ON FUNCTION public._is_card_method(text), public._is_debit_method(text), public._is_finite(numeric),
  public._plan_rank(text), public.store_effective_status(text, timestamptz, timestamptz) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.update_push_subscriptions_updated_at() FROM authenticated;

-- B13 -----------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS plans_public_read ON public.plans;
DROP POLICY IF EXISTS plans_read ON public.plans;
CREATE POLICY plans_read ON public.plans FOR SELECT TO authenticated USING (true);

COMMIT;
