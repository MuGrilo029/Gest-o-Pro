-- 085: encerrar o teste e contratar (pedido do dono via SeniorDev, 09/12).
-- Só o admin da plataforma (painel Assinaturas). O lojista não vê nada.
-- Os dias de teste restantes somem: a assinatura paga começa no momento do encerramento (now()).
--
-- admin_end_trial(p_store, p_plan, p_cycle, p_custom_monthly_cents, p_custom_seller_limit, p_custom_modules) -> jsonb
--   {store_id, plan, cycle, price_cents, period_start, period_end}
--
-- Regras:
--   * Só loja com status gravado 'trial' (teste vigente ou vencido) e sem deleted_at. Paga, suspensa, encerrada
--     ou excluída: recusada. A segunda chamada na mesma loja é recusada (ela já é paga).
--     is_trial não é usado como critério: lojas de teste criadas pelo admin antes da 084 têm is_trial = false.
--   * p_cycle usa o vocabulário de subscriptions.billing_cycle (CHECK da 009): 'monthly' ou 'yearly'.
--     Mensal: preço plans.price_cents, período de 1 mês. Anual: plans.annual_price_cents (10 x mensal, 048),
--     período de 12 meses.
--   * Personalizado: só mensal (decisão do dono na 074: sem anual). Valor, limite e módulos obrigatórios;
--     as validações e a gravação são as da admin_set_custom_plan (082, corpo atual), chamada na mesma transação, depois
--     que a loja deixa de ser teste.
--   * Loja resultante: status 'active', is_trial false, trial_ends_at = now() (marca quando o teste acabou;
--     store_effective_status ignora trial_ends_at em loja ativa e a limpeza de trials só olha status 'trial'),
--     valid_until = fim do período, billing_mode 'manual_contract'. Assinatura 'active' (atualiza a existente,
--     em geral 'trialing', ou insere), mesmo estado da criação em modo pago (067/084).
--   * Limite de vendedores: mesma contagem da 049 (membros SELLER). Acima do limite do plano: recusada.
--   * Auditoria: 'end_trial' {plan, cycle, price_cents, trial_ends_at_anterior, period_end} e também
--     'trial_converted' {status_before, from, plan}, o evento que o dashboard (078-081) já lê para conversões,
--     novos pagantes e plano no tempo. Assim o dashboard não precisa mudar: a loja passa a ser pagante
--     (plano pago + status efetivo 'active') pela _dash_lojas sem ajuste.
-- Não altera nenhuma função existente. Idempotente (CREATE OR REPLACE). Depende da 078, 082 e 084.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_end_trial(
  p_store uuid,
  p_plan text,
  p_cycle text,
  p_custom_monthly_cents integer DEFAULT NULL,
  p_custom_seller_limit integer DEFAULT NULL,
  p_custom_modules text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  st public.stores%ROWTYPE;
  v_now timestamptz := now();
  v_end timestamptz;
  v_price integer;
  v_limit integer;
  v_sellers integer;
  v_cur text;
BEGIN
  PERFORM public._require_platform_admin();

  IF p_plan IS NULL OR p_plan NOT IN ('inicio', 'crescimento', 'avancado', 'customizado') THEN
    RAISE EXCEPTION 'Plano inválido: %. Use inicio, crescimento, avancado ou customizado.', p_plan;
  END IF;
  IF p_cycle IS NULL OR p_cycle NOT IN ('monthly', 'yearly') THEN
    RAISE EXCEPTION 'Ciclo inválido: %. Use monthly (mensal) ou yearly (anual).', p_cycle;
  END IF;
  IF p_plan = 'customizado' THEN
    IF p_cycle <> 'monthly' THEN
      RAISE EXCEPTION 'O plano Personalizado é só mensal.';
    END IF;
    IF p_custom_monthly_cents IS NULL OR p_custom_seller_limit IS NULL OR p_custom_modules IS NULL THEN
      RAISE EXCEPTION 'Personalizado: informe valor mensal, limite de vendedores e módulos.';
    END IF;
  ELSIF p_custom_monthly_cents IS NOT NULL OR p_custom_seller_limit IS NOT NULL OR p_custom_modules IS NOT NULL THEN
    RAISE EXCEPTION 'Valor, limite e módulos próprios só valem para o plano Personalizado.';
  END IF;

  SELECT * INTO st FROM public.stores WHERE id = p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF st.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Loja excluída: não há teste para encerrar.';
  END IF;
  IF st.status IS DISTINCT FROM 'trial' THEN
    RAISE EXCEPTION 'A loja não está em teste (situação: %). Só loja em teste pode encerrar o teste e contratar.',
      CASE st.status WHEN 'active' THEN 'paga' WHEN 'suspended' THEN 'suspensa' WHEN 'expired' THEN 'encerrada'
                     ELSE COALESCE(st.status, 'sem situação') END;
  END IF;

  SELECT sb.plan_id INTO v_cur FROM public.subscriptions sb WHERE sb.store_id = p_store;
  v_end := v_now + CASE WHEN p_cycle = 'yearly' THEN interval '12 months' ELSE interval '1 month' END;

  IF p_plan = 'customizado' THEN
    v_price := p_custom_monthly_cents;
  ELSE
    SELECT CASE WHEN p_cycle = 'yearly' THEN pl.annual_price_cents ELSE pl.price_cents END, pl.max_sellers
      INTO v_price, v_limit
      FROM public.plans pl WHERE pl.key = p_plan;
    IF v_price IS NULL THEN
      RAISE EXCEPTION 'Preço do plano % no ciclo % não configurado.', p_plan, p_cycle;
    END IF;
    SELECT count(*)::integer INTO v_sellers FROM public.store_members m WHERE m.store_id = p_store AND m.role = 'SELLER';
    IF v_limit IS NOT NULL AND v_sellers > v_limit THEN
      RAISE EXCEPTION 'LIMITE_VENDEDORES: remova % vendedor(es) antes de contratar o plano % (limite %, a loja tem %).',
        v_sellers - v_limit, p_plan, v_limit, v_sellers
        USING ERRCODE = 'P0001',
              DETAIL = jsonb_build_object('limite', v_limit, 'atuais', v_sellers, 'excedentes', v_sellers - v_limit)::text;
    END IF;
  END IF;

  -- A loja deixa de ser teste. O plano do Personalizado (e o limite exigido pela CHECK da 074) é gravado pela
  -- admin_set_custom_plan logo abaixo; nos planos padrão, aqui mesmo.
  UPDATE public.stores
     SET status = 'active', is_trial = false, trial_ends_at = v_now, valid_until = v_end,
         billing_mode = 'manual_contract',
         plan = CASE WHEN p_plan = 'customizado' THEN plan ELSE p_plan END,
         custom_seller_limit = CASE WHEN p_plan = 'customizado' THEN custom_seller_limit END
   WHERE id = p_store;

  IF p_plan = 'customizado' THEN
    -- Mesmas validações (valor, limite 1-6, módulos, dependências, vendedores) e gravação de módulos da 082.
    PERFORM public.admin_set_custom_plan(p_store, p_custom_monthly_cents, p_custom_seller_limit, p_custom_modules);
  END IF;

  INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
  VALUES (p_store, p_plan, 'active', v_price, p_cycle, v_now, v_end)
  ON CONFLICT (store_id) DO UPDATE
     SET plan_id = EXCLUDED.plan_id, status = 'active', price_cents = EXCLUDED.price_cents,
         billing_cycle = EXCLUDED.billing_cycle,
         current_period_start = EXCLUDED.current_period_start, current_period_end = EXCLUDED.current_period_end,
         pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL, updated_at = now();

  IF p_plan <> 'customizado' THEN
    -- Como a criação em modo pago (067/084); em seguida o cache respeita ajustes por loja ainda válidos (046).
    PERFORM public.apply_plan_modules_internal(p_store, p_plan, auth.uid());
    PERFORM public.apply_store_modules(p_store);
  END IF;

  PERFORM public.admin_log_audit(p_store, 'end_trial', jsonb_build_object(
    'plan', p_plan, 'cycle', p_cycle, 'price_cents', v_price,
    'trial_ends_at_anterior', st.trial_ends_at, 'period_end', v_end));
  PERFORM public.admin_log_audit(p_store, 'trial_converted',
    jsonb_build_object('status_before', 'trial', 'from', v_cur, 'plan', p_plan));

  RETURN jsonb_build_object('store_id', p_store, 'plan', p_plan, 'cycle', p_cycle, 'price_cents', v_price,
                            'period_start', v_now, 'period_end', v_end);
END $$;

REVOKE ALL ON FUNCTION public.admin_end_trial(uuid, text, text, integer, integer, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_end_trial(uuid, text, text, integer, integer, text[]) TO authenticated;

COMMIT;
