-- 074: plano Personalizado (código 'customizado'). Decisões do dono (2/12):
--   plano novo (não é o 'custom' "Com Stillo" de 044); valor mensal por loja, zero aceito, sem anual;
--   cobrança fora do Asaas (contrato manual); módulos e limite de vendedores (1 a 6) por loja;
--   Cor da marca entra na lista; módulo com dependência marca o pai (o servidor exige o pai);
--   trial não aceita; entrar e sair só pelas RPCs do admin (fluxo comum recusa);
--   ao sair, módulos e limite da loja são apagados.
-- Não altera planos padrão (inicio/crescimento/avancado), nem o legado 'custom', nem linhas de lojas existentes.
-- Idempotente. Depende da 073 aplicada. NÃO aplicar em supabase-dev sem aprovação do dono e snapshot.

BEGIN;

-- 0) A assinatura aceita o novo código (o CHECK da 046 lista os planos; a lista nova só acrescenta 'customizado').
ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_plan_id_check;
ALTER TABLE public.subscriptions ADD CONSTRAINT subscriptions_plan_id_check
  CHECK (plan_id IN ('starter', 'pro', 'enterprise', 'custom', 'inicio', 'crescimento', 'avancado', 'customizado'));

-- 1) Plano. Sem tabela de preço: o valor mensal é da assinatura de cada loja. max_sellers NULL: o limite é da loja.
INSERT INTO public.plans (key, name, price_cents, annual_price_cents, max_sellers, active)
VALUES ('customizado', 'Personalizado', 0, 0, NULL, true)
ON CONFLICT (key) DO NOTHING;

-- 2) Módulos do plano: só o core. Os demais entram por loja, como overrides 'grant'.
INSERT INTO public.plan_modules (plan_key, module_key, enabled)
SELECT 'customizado', mc.key, mc.core
  FROM public.module_catalog mc
 WHERE mc.active
ON CONFLICT (plan_key, module_key) DO NOTHING;

-- 3) Limite de vendedores por loja (só usado pelo Personalizado).
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS custom_seller_limit integer;

ALTER TABLE public.stores DROP CONSTRAINT IF EXISTS stores_custom_seller_limit_range;
ALTER TABLE public.stores ADD CONSTRAINT stores_custom_seller_limit_range
  CHECK (custom_seller_limit IS NULL OR custom_seller_limit BETWEEN 1 AND 6);

ALTER TABLE public.stores DROP CONSTRAINT IF EXISTS stores_customizado_tem_limite;
ALTER TABLE public.stores ADD CONSTRAINT stores_customizado_tem_limite
  CHECK (plan IS DISTINCT FROM 'customizado' OR custom_seller_limit IS NOT NULL);

-- 4) Limite efetivo: Personalizado lê a loja; os planos seguem como antes (plans.max_sellers).
CREATE OR REPLACE FUNCTION public.store_seller_limit(p_store uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT CASE WHEN public._store_plan_for_modules(p_store) = 'customizado'
              THEN (SELECT st.custom_seller_limit FROM public.stores st WHERE st.id = p_store)
              ELSE (SELECT pl.max_sellers FROM public.plans pl WHERE pl.key = public._store_plan_for_modules(p_store))
         END
$$;

-- 5) Troca pelo fluxo comum: recusa o Personalizado nos dois sentidos (entrar e sair).
--    Entrar já é recusado por _plan_rank (plano fora de inicio/crescimento/avancado); aqui só se recusa sair.
CREATE OR REPLACE FUNCTION public.admin_request_plan_change(p_store uuid, p_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  st public.stores%ROWTYPE;
  v_cur text;
  v_price integer;
  v_limit integer;
  v_sellers integer;
  v_kind text;
BEGIN
  PERFORM public._require_platform_admin();
  IF public._plan_rank(p_plan) IS NULL THEN RAISE EXCEPTION 'Plano inválido: %. Use inicio, crescimento ou avancado.', p_plan; END IF;
  SELECT * INTO st FROM public.stores WHERE id = p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF st.status = 'expired' THEN RAISE EXCEPTION 'Loja encerrada: não há troca de plano.'; END IF;

  SELECT sb.plan_id INTO v_cur FROM public.subscriptions sb WHERE sb.store_id = p_store;
  IF v_cur = 'customizado' THEN
    RAISE EXCEPTION 'PERSONALIZADO: a loja está no plano Personalizado. Saia dele pela opção própria (admin_clear_custom_plan).';
  END IF;
  IF v_cur = p_plan THEN RAISE EXCEPTION 'A loja já está no plano %.', p_plan; END IF;

  SELECT pl.max_sellers, pl.price_cents INTO v_limit, v_price FROM public.plans pl WHERE pl.key = p_plan;
  SELECT count(*)::integer INTO v_sellers FROM public.store_members m WHERE m.store_id = p_store AND m.role = 'SELLER';
  IF v_limit IS NOT NULL AND v_sellers > v_limit THEN
    RAISE EXCEPTION 'LIMITE_VENDEDORES: remova % vendedor(es) antes de mudar para o plano % (limite %, a loja tem %).',
      v_sellers - v_limit, p_plan, v_limit, v_sellers
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('limite', v_limit, 'atuais', v_sellers, 'excedentes', v_sellers - v_limit)::text;
  END IF;

  v_kind := CASE WHEN v_cur IS NULL OR public._plan_rank(v_cur) IS NULL THEN 'definicao'
                 WHEN public._plan_rank(p_plan) > public._plan_rank(v_cur) THEN 'upgrade' ELSE 'downgrade' END;

  INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
  VALUES (p_store, p_plan, CASE WHEN st.status = 'trial' THEN 'trialing' ELSE 'active' END, COALESCE(v_price, 0), 'monthly',
          now(), COALESCE(st.valid_until, st.trial_ends_at, now() + interval '30 days'))
  ON CONFLICT (store_id) DO UPDATE
     SET plan_id = EXCLUDED.plan_id, price_cents = EXCLUDED.price_cents,
         pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL, updated_at = now();

  UPDATE public.stores SET plan = p_plan WHERE id = p_store;
  PERFORM public.apply_store_modules(p_store);
  PERFORM public.admin_log_audit(p_store, 'plan_changed', jsonb_build_object('from', v_cur, 'to', p_plan, 'kind', v_kind));
  RETURN jsonb_build_object('kind', v_kind, 'status', 'aplicado', 'effective', now(), 'plan', p_plan);
END $$;

-- 6) Entrar ou ajustar o Personalizado (admin de plataforma). Grava valor, limite e módulos da loja numa transação.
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
  -- Status efetivo: trial vencido (status cru 'trial') também está encerrado; sem isso a loja ficaria presa.
  IF public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'expired' THEN RAISE EXCEPTION 'Loja encerrada: não há troca de plano.'; END IF;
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

  INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
  VALUES (p_store, 'customizado', 'active', p_monthly_cents, 'monthly', now(),
          COALESCE(st.valid_until, st.trial_ends_at, now() + interval '30 days'))
  ON CONFLICT (store_id) DO UPDATE
     SET plan_id = EXCLUDED.plan_id, price_cents = EXCLUDED.price_cents, status = 'active',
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

-- 7) Sair do Personalizado (admin de plataforma) para um plano padrão. Apaga módulos e limite da loja.
CREATE OR REPLACE FUNCTION public.admin_clear_custom_plan(p_store uuid, p_to_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  st public.stores%ROWTYPE;
  v_cur text;
  v_limit integer;
  v_price integer;
  v_sellers integer;
BEGIN
  PERFORM public._require_platform_admin();
  IF public._plan_rank(p_to_plan) IS NULL THEN RAISE EXCEPTION 'Plano inválido: %. Use inicio, crescimento ou avancado.', p_to_plan; END IF;
  SELECT * INTO st FROM public.stores WHERE id = p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'expired' THEN RAISE EXCEPTION 'Loja encerrada: não há troca de plano.'; END IF;

  SELECT sb.plan_id INTO v_cur FROM public.subscriptions sb WHERE sb.store_id = p_store;
  IF v_cur IS DISTINCT FROM 'customizado' THEN RAISE EXCEPTION 'A loja não está no plano Personalizado.'; END IF;

  SELECT pl.max_sellers, pl.price_cents INTO v_limit, v_price FROM public.plans pl WHERE pl.key = p_to_plan;
  SELECT count(*)::integer INTO v_sellers FROM public.store_members m WHERE m.store_id = p_store AND m.role = 'SELLER';
  IF v_sellers > v_limit THEN
    RAISE EXCEPTION 'LIMITE_VENDEDORES: remova % vendedor(es) antes de mudar para o plano % (limite %, a loja tem %).',
      v_sellers - v_limit, p_to_plan, v_limit, v_sellers
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('limite', v_limit, 'atuais', v_sellers, 'excedentes', v_sellers - v_limit)::text;
  END IF;

  UPDATE public.subscriptions
     SET plan_id = p_to_plan, price_cents = COALESCE(v_price, 0),
         pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL, updated_at = now()
   WHERE store_id = p_store;
  UPDATE public.stores SET plan = p_to_plan, custom_seller_limit = NULL WHERE id = p_store;
  UPDATE public.store_module_overrides SET revoked_at = now(), revoked_by = auth.uid()
   WHERE store_id = p_store AND revoked_at IS NULL;

  PERFORM public.apply_store_modules(p_store);
  PERFORM public.admin_log_audit(p_store, 'custom_plan_cleared', jsonb_build_object('to', p_to_plan));
  RETURN jsonb_build_object('kind', 'saida_personalizado', 'status', 'aplicado', 'plan', p_to_plan);
END $$;

REVOKE ALL ON FUNCTION public.admin_request_plan_change(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_request_plan_change(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_set_custom_plan(uuid, integer, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_custom_plan(uuid, integer, integer, text[]) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_clear_custom_plan(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_clear_custom_plan(uuid, text) TO authenticated;

COMMIT;
