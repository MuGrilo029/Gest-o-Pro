-- 075: admin_set_custom_plan não reativa assinatura existente (revisão de Segurança, 2/12).
-- A 074 já aplicada no gestao-pro-teste fazia status = 'active' no UPDATE: um admin reativava
-- assinatura suspensa, em atraso ou cancelada sem resolver a cobrança. Aqui o status existente não muda
-- (igual a admin_request_plan_change). Só a inclusão nova nasce 'active'.
-- Corpo idêntico ao da 074, exceto o ON CONFLICT. CREATE OR REPLACE mantém os GRANT/REVOKE da 074.
-- Idempotente. Depende da 074 aplicada.

BEGIN;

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
  IF st.status = 'expired' THEN RAISE EXCEPTION 'Loja encerrada: não há troca de plano.'; END IF;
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
  IF ('boletos' = ANY(v_mods) AND NOT ('financial' = ANY(v_mods)))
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

  -- Status da assinatura existente não muda aqui: suspensa, em atraso ou cancelada continua assim
  -- até o admin resolver a cobrança. Só a inclusão nova nasce 'active'.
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

COMMIT;
