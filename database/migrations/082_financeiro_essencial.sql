-- 082: Financeiro vira módulo essencial (decisão do dono, via Tonny).
-- Como Dashboard, Vendas/PDV, Clientes, Estoque e Configurações: marcado e travado em todos os planos e no
-- Personalizado. Não se desliga por override, nem pelo admin, nem por troca de plano.
-- Boletos continua dependendo de Financeiro (can_access_boletos exige financial E boletos).
--
-- O que esta migração faz:
--   1) module_catalog.core = true para 'financial'. Pela regra que já existe (036/046/054), módulo core:
--      _store_module_on e store_module_enabled retornam true; apply_store_modules grava enabled = true;
--      admin_store_modules mostra override NULL. Ou seja, qualquer override de financial é ignorado.
--   2) Overrides 'revoke' de financial que já existem no banco: NÃO são apagados (histórico e auditoria).
--      Passam a ser ignorados no cálculo (a regra de core vem antes do override). Nada é gravado neles.
--   3) plan_modules: financial enabled = true em todos os planos (inclusive customizado, que na 074 entrou
--      com enabled = core de então, false).
--   4) Cache store_modules recalculado para todas as lojas não excluídas (lojas excluídas não recebem linhas).
--   5) Personalizado (corpo da 076): a dependência "boletos exige financeiro" passa a valer também quando
--      financeiro é essencial (a lista do Personalizado não aceita módulo essencial, então sem isso boletos
--      nunca ficaria liberado).
--   Travas já existentes (048) e mantidas: plan_modules não desliga core; store_module_overrides não aceita
--   override em core (grant nem revoke); admin_set_module_override recusa core.
--
-- Idempotente. Depende da 081 (e da 036, 046, 048, 054 para a regra de core).

BEGIN;

-- 1) Módulo essencial.
UPDATE public.module_catalog SET core = true WHERE key = 'financial';

-- 3) Financeiro ligado em todos os planos.
INSERT INTO public.plan_modules (plan_key, module_key, enabled)
SELECT p.key, 'financial', true FROM public.plans p
ON CONFLICT (plan_key, module_key) DO UPDATE SET enabled = true;

-- 4) Cache das lojas não excluídas (lojas excluídas não recebem linhas de módulo).
DO $r$
DECLARE
  rec record;
BEGIN
  FOR rec IN SELECT st.id FROM public.stores st WHERE st.deleted_at IS NULL LOOP
    PERFORM public.apply_store_modules(rec.id);
  END LOOP;
END
$r$;

-- Travas que já existem (048) e continuam valendo, sem mudança aqui:
--   _plan_modules_core_guard: recusa desligar módulo core em plan_modules (MODULO_CORE);
--   _override_core_guard: recusa qualquer override (grant ou revoke) em módulo core (MODULO_CORE).
-- Não recriar esses gatilhos: o mesmo nome (store_module_overrides_core_guard) seria trocado por uma versão mais fraca.

-- 5) Personalizado: boletos exige Financeiro. Com Financeiro essencial, a lista não aceita 'financial' (core),
--    então a dependência passa a valer também quando o módulo é essencial. Corpo da 076, com essa checagem trocada.
CREATE OR REPLACE FUNCTION public.admin_set_custom_plan(p_store uuid, p_monthly_cents integer, p_seller_limit integer, p_modules text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  st public.stores%ROWTYPE;
  v_cur text;
  v_sellers integer;
  v_mods text[];
BEGIN
  PERFORM public._require_platform_admin();
  SELECT * INTO st FROM public.stores WHERE id = p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'expired' THEN
    RAISE EXCEPTION 'Loja encerrada: não há troca de plano.';
  END IF;
  IF public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'trial' THEN
    RAISE EXCEPTION 'TESTE: o teste não aceita o plano Personalizado. Escolha um plano pago antes.';
  END IF;

  IF p_monthly_cents IS NULL OR p_monthly_cents < 0 OR p_monthly_cents > 100000000 THEN
    RAISE EXCEPTION 'Valor mensal inválido: informe centavos entre 0 e 100000000.';
  END IF;
  IF p_seller_limit IS NULL OR p_seller_limit < 1 OR p_seller_limit > 6 THEN
    RAISE EXCEPTION 'Limite de vendedores inválido: use de 1 a 6.';
  END IF;
  IF st.billing_mode IS DISTINCT FROM 'manual_contract' THEN
    RAISE EXCEPTION 'O plano Personalizado é cobrado fora do Asaas: a loja precisa estar em contrato manual.';
  END IF;

  v_mods := ARRAY(SELECT DISTINCT k FROM unnest(COALESCE(p_modules, ARRAY[]::text[])) AS k);
  IF EXISTS (
    SELECT 1 FROM unnest(v_mods) AS k
      LEFT JOIN public.module_catalog mc ON mc.key = k
     WHERE mc.key IS NULL OR NOT mc.active OR mc.core
  ) THEN
    RAISE EXCEPTION 'Módulo inválido ou essencial na lista do Personalizado.';
  END IF;
  -- Mudança de 082: Financeiro essencial conta como incluído (não precisa estar na lista).
  IF ('boletos' = ANY(v_mods) AND NOT EXISTS (
        SELECT 1 FROM public.module_catalog mc
         WHERE mc.key = 'financial' AND mc.active AND (mc.core OR mc.key = ANY(v_mods))))
     OR ('custom_production' = ANY(v_mods) AND NOT ('production' = ANY(v_mods))) THEN
    RAISE EXCEPTION 'DEPENDENCIA: Boletos exige Financeiro e Produção personalizada exige Produção.';
  END IF;

  SELECT count(*)::integer INTO v_sellers FROM public.store_members m WHERE m.store_id = p_store AND m.role = 'SELLER';
  IF v_sellers > p_seller_limit THEN
    RAISE EXCEPTION 'LIMITE_VENDEDORES: remova % vendedor(es) antes de fixar o limite em % (a loja tem %).',
      v_sellers - p_seller_limit, p_seller_limit, v_sellers
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('limite', p_seller_limit, 'atuais', v_sellers, 'excedentes', v_sellers - p_seller_limit)::text;
  END IF;

  SELECT sb.plan_id INTO v_cur FROM public.subscriptions sb WHERE sb.store_id = p_store;

  -- Status da assinatura existente não muda aqui (ver 075).
  INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
  VALUES (p_store, 'customizado', 'active', p_monthly_cents, 'monthly', now(),
          COALESCE(st.valid_until, st.trial_ends_at, now() + interval '30 days'))
  ON CONFLICT (store_id) DO UPDATE
     SET plan_id = EXCLUDED.plan_id, price_cents = EXCLUDED.price_cents,
         pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL, updated_at = now();

  UPDATE public.stores SET plan = 'customizado', custom_seller_limit = p_seller_limit WHERE id = p_store;

  -- Ajustes anteriores da loja saem; os módulos escolhidos entram como liberação sobre o plano (que só tem o core).
  UPDATE public.store_module_overrides SET revoked_at = now(), revoked_by = auth.uid()
   WHERE store_id = p_store AND revoked_at IS NULL;
  INSERT INTO public.store_module_overrides (store_id, module_key, action, reason, expires_at, created_by)
  SELECT p_store, k, 'grant', NULL, NULL, auth.uid() FROM unnest(v_mods) AS k;

  PERFORM public.apply_store_modules(p_store);
  PERFORM public.admin_log_audit(p_store, 'custom_plan_set',
    jsonb_build_object('from', v_cur, 'monthly_cents', p_monthly_cents, 'seller_limit', p_seller_limit, 'modules', v_mods));
  RETURN jsonb_build_object('plan', 'customizado', 'monthly_cents', p_monthly_cents,
                            'seller_limit', p_seller_limit, 'modules', to_jsonb(v_mods));
END $$;

REVOKE ALL ON FUNCTION public.admin_set_custom_plan(uuid, integer, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_custom_plan(uuid, integer, integer, text[]) TO authenticated;

COMMIT;
