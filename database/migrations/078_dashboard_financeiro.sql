-- 078: dashboard financeiro do painel admin (plano em Shared/gestao-pro-analise/plano-dashboard-financeiro.md).
-- Aditiva. Sem escrita de cobrança. Decisões do dono já valem:
--   sem carência no pagamento manual; anual fora do MRR (só billing_cycle 'monthly');
--   trial fora do MRR (só contagem); lojas de teste (is_test) fora dos números.
-- 1) stores.is_test: marcação manual de loja de teste (default false; nenhuma loja muda de número sozinha).
-- 2) admin_request_plan_change: quando a troca acontece com a loja em trial, grava também o evento
--    'trial_converted' (status_before, from, plan) na mesma transação. 'plan_changed' continua igual.
-- 3) admin_financeiro_dashboard(de, ate): RPC só de leitura, admin de plataforma. Valores em centavos.
--    Datas no fuso de São Paulo. Cada indicador traz valor, sem_dado e motivo; nada é inventado.
-- Idempotente. Depende da 076 (admin_request_plan_change) e da 077 (já presente).

BEGIN;

ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

-- 2) Troca de plano (corpo da 076) + evento trial_converted quando a loja estava em trial.
CREATE OR REPLACE FUNCTION public.admin_request_plan_change(p_store uuid, p_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  st public.stores%ROWTYPE;
  v_cur text;
  v_price integer;
  v_limit integer;
  v_sellers integer;
  v_kind text;
  v_was_trial boolean;
BEGIN
  PERFORM public._require_platform_admin();
  IF public._plan_rank(p_plan) IS NULL THEN RAISE EXCEPTION 'Plano inválido: %. Use inicio, crescimento ou avancado.', p_plan; END IF;
  SELECT * INTO st FROM public.stores WHERE id = p_store FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'expired' THEN
    RAISE EXCEPTION 'Loja encerrada: não há troca de plano.';
  END IF;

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
  v_was_trial := public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) = 'trial';

  INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
  VALUES (p_store, p_plan, CASE WHEN st.status = 'trial' THEN 'trialing' ELSE 'active' END, COALESCE(v_price, 0), 'monthly',
          now(), COALESCE(st.valid_until, st.trial_ends_at, now() + interval '30 days'))
  ON CONFLICT (store_id) DO UPDATE
     SET plan_id = EXCLUDED.plan_id, price_cents = EXCLUDED.price_cents,
         pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL, updated_at = now();

  UPDATE public.stores SET plan = p_plan WHERE id = p_store;
  PERFORM public.apply_store_modules(p_store);
  PERFORM public.admin_log_audit(p_store, 'plan_changed', jsonb_build_object('from', v_cur, 'to', p_plan, 'kind', v_kind));
  IF v_was_trial THEN
    PERFORM public.admin_log_audit(p_store, 'trial_converted',
      jsonb_build_object('status_before', 'trial', 'from', v_cur, 'plan', p_plan));
  END IF;
  RETURN jsonb_build_object('kind', v_kind, 'status', 'aplicado', 'effective', now(), 'plan', p_plan);
END $$;

-- 3a) Lojas com os campos que o dashboard usa. Interno: só a RPC abaixo chama.
CREATE OR REPLACE FUNCTION public._dash_lojas()
RETURNS TABLE (
  store_id uuid, is_test boolean, raw_status text, eff_status text, plan_id text,
  sub_status text, billing_cycle text, price_cents integer, valid_until timestamptz, trial_ends_at timestamptz,
  ever_paid boolean, sellers integer, seller_limit integer, pagante boolean, atrasada boolean, categoria text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH base AS (
    SELECT st.id, st.is_test, st.status AS raw_status,
           public.store_effective_status(st.status, st.trial_ends_at, st.valid_until) AS eff_status,
           sb.plan_id, sb.status AS sub_status, sb.billing_cycle, sb.price_cents,
           st.valid_until, st.trial_ends_at,
           (EXISTS (SELECT 1 FROM public.subscription_payments p WHERE p.store_id = st.id)
            OR EXISTS (SELECT 1 FROM public.admin_audit_logs l
                        WHERE l.store_id = st.id AND l.action IN ('trial_converted', 'custom_plan_set'))
            OR COALESCE(sb.status, 'trialing') <> 'trialing') AS ever_paid,
           (SELECT count(*)::int FROM public.store_members m WHERE m.store_id = st.id AND m.role = 'SELLER') AS sellers,
           public.store_seller_limit(st.id) AS seller_limit
      FROM public.stores st
      LEFT JOIN public.subscriptions sb ON sb.store_id = st.id
  ), c AS (
    SELECT b.*, COALESCE(b.plan_id IN ('inicio', 'crescimento', 'avancado', 'customizado'), false) AS is_paid
      FROM base b
  )
  SELECT c.id, c.is_test, c.raw_status, c.eff_status, c.plan_id, c.sub_status, c.billing_cycle, c.price_cents::integer,
         c.valid_until, c.trial_ends_at, c.ever_paid, c.sellers, c.seller_limit,
         (c.is_paid AND c.eff_status = 'active') AS pagante,
         (c.is_paid AND c.raw_status = 'active' AND c.eff_status = 'expired') AS atrasada,
         CASE
           WHEN c.raw_status = 'suspended' THEN 'suspensa'
           WHEN c.raw_status = 'expired' THEN 'encerrada'
           WHEN c.eff_status = 'trial' THEN 'teste_ativo'
           WHEN c.eff_status = 'expired' AND c.raw_status = 'trial' THEN 'teste_vencido'
           WHEN c.is_paid AND c.raw_status = 'active' AND c.eff_status = 'expired' THEN 'atrasada'
           WHEN c.is_paid AND c.eff_status = 'active' THEN 'pagante'
           ELSE 'outra'
         END
    FROM c
$$;

-- 3b) RPC do dashboard. p_de/p_ate: padrão últimos 12 meses até hoje (fuso de São Paulo).
CREATE OR REPLACE FUNCTION public.admin_financeiro_dashboard(p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
DECLARE
  v_de date := COALESCE(p_de, (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') - interval '11 months')::date);
  v_ate date := COALESCE(p_ate, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_ini timestamptz;
  v_fim timestamptz;
  v_prox timestamp;
  v_out jsonb;
BEGIN
  PERFORM public._require_platform_admin();
  IF v_ate < v_de THEN RAISE EXCEPTION 'Período inválido: a data final é anterior à inicial.'; END IF;
  IF v_ate - v_de > 732 THEN RAISE EXCEPTION 'Período máximo: 2 anos.'; END IF;
  v_ini := v_de::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_fim := (v_ate + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
  v_prox := date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') + interval '1 month';

  WITH l AS (SELECT * FROM public._dash_lojas()),
       n AS (SELECT * FROM l WHERE NOT l.is_test),
       pag AS (SELECT * FROM n WHERE n.pagante),
       atr AS (SELECT * FROM n WHERE n.atrasada)
  SELECT jsonb_build_object(
    'gerado_em', now(),
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate),
    'lojas_de_teste_excluidas', (SELECT count(*) FROM l WHERE l.is_test),

    'pagantes', jsonb_build_object(
      'quantidade', jsonb_build_object(
        'valor', (SELECT count(*) FROM pag),
        'sem_dado', (SELECT count(*) FROM pag) = 0,
        'motivo', CASE WHEN (SELECT count(*) FROM pag) = 0 THEN 'Nenhuma loja paga agora.' END),
      'por_plano', (SELECT jsonb_agg(jsonb_build_object(
                      'plano', k.key, 'rotulo', COALESCE(pl.name, k.key),
                      'quantidade', COALESCE(g.q, 0), 'mrr_centavos', COALESCE(g.m, 0),
                      'sem_dado', COALESCE(g.q, 0) = 0,
                      'motivo', CASE WHEN COALESCE(g.q, 0) = 0 THEN 'Nenhuma loja paga neste plano.' END)
                    ORDER BY k.ord)
                    FROM (VALUES ('inicio', 1), ('crescimento', 2), ('avancado', 3), ('customizado', 4)) AS k(key, ord)
                    LEFT JOIN public.plans pl ON pl.key = k.key
                    LEFT JOIN (SELECT p.plan_id, count(*)::int AS q,
                                      COALESCE(sum(p.price_cents) FILTER (WHERE p.billing_cycle = 'monthly'), 0)::bigint AS m
                                 FROM pag p GROUP BY p.plan_id) g ON g.plan_id = k.key),
      'planos_legados_fora_dos_numeros',
        (SELECT count(*) FROM n WHERE n.plan_id IN ('starter', 'pro', 'enterprise', 'custom') AND n.eff_status = 'active')
    ),

    'mrr_centavos', jsonb_build_object(
      'valor', (SELECT COALESCE(sum(p.price_cents) FILTER (WHERE p.billing_cycle = 'monthly'), 0)::bigint FROM pag p),
      'sem_dado', false, 'motivo', NULL,
      'nota', 'Assinatura mensal. Anual fora do cálculo por enquanto. Trial fora.'),

    'ticket_medio_centavos', jsonb_build_object(
      'valor', CASE WHEN (SELECT count(*) FROM pag) > 0
                    THEN round((SELECT COALESCE(sum(p.price_cents) FILTER (WHERE p.billing_cycle = 'monthly'), 0) FROM pag p)::numeric
                               / (SELECT count(*) FROM pag))
               END,
      'sem_dado', (SELECT count(*) FROM pag) = 0,
      'motivo', CASE WHEN (SELECT count(*) FROM pag) = 0 THEN 'Sem lojas pagantes para calcular a média.' END),

    'recebido', jsonb_build_object(
      'origem', 'registrado_manualmente',
      'total_centavos', jsonb_build_object(
        'valor', (SELECT COALESCE(sum(round(p.amount * 100)), 0)::bigint FROM public.subscription_payments p
                   JOIN n ON n.store_id = p.store_id WHERE p.paid_at >= v_ini AND p.paid_at < v_fim),
        'sem_dado', NOT EXISTS (SELECT 1 FROM public.subscription_payments p JOIN n ON n.store_id = p.store_id
                                 WHERE p.paid_at >= v_ini AND p.paid_at < v_fim),
        'motivo', CASE WHEN NOT EXISTS (SELECT 1 FROM public.subscription_payments p JOIN n ON n.store_id = p.store_id
                                         WHERE p.paid_at >= v_ini AND p.paid_at < v_fim)
                       THEN 'Nenhum pagamento registrado neste período. Os pagamentos entram aqui quando você os registra.' END),
      'por_mes', (SELECT jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'centavos', COALESCE(s.c, 0)) ORDER BY m.mes)
                    FROM generate_series(date_trunc('month', v_de::timestamp), date_trunc('month', v_ate::timestamp), interval '1 month') AS m(mes)
                    LEFT JOIN (SELECT date_trunc('month', p.paid_at AT TIME ZONE 'America/Sao_Paulo') AS mes,
                                      (sum(round(p.amount * 100)))::bigint AS c
                                 FROM public.subscription_payments p JOIN n ON n.store_id = p.store_id
                                WHERE p.paid_at >= v_ini AND p.paid_at < v_fim
                                GROUP BY 1) s ON s.mes = m.mes)),

    'atrasados', jsonb_build_object(
      'quantidade', jsonb_build_object(
        'valor', (SELECT count(*) FROM atr),
        'sem_dado', (SELECT count(*) FROM atr) = 0,
        'motivo', CASE WHEN (SELECT count(*) FROM atr) = 0 THEN 'Nenhuma loja atrasada.' END),
      'mrr_centavos', (SELECT COALESCE(sum(a.price_cents) FILTER (WHERE a.billing_cycle = 'monthly'), 0)::bigint FROM atr a),
      'faixas', jsonb_build_array(
        jsonb_build_object('faixa', '1-7', 'quantidade',
          (SELECT count(*) FROM atr a WHERE ceil(extract(epoch FROM (now() - a.valid_until)) / 86400.0) BETWEEN 1 AND 7)),
        jsonb_build_object('faixa', '8-30', 'quantidade',
          (SELECT count(*) FROM atr a WHERE ceil(extract(epoch FROM (now() - a.valid_until)) / 86400.0) BETWEEN 8 AND 30)),
        jsonb_build_object('faixa', 'mais de 30', 'quantidade',
          (SELECT count(*) FROM atr a WHERE ceil(extract(epoch FROM (now() - a.valid_until)) / 86400.0) > 30))),
      'inadimplencia_pct', jsonb_build_object(
        'valor', CASE WHEN (SELECT count(*) FROM pag) + (SELECT count(*) FROM atr) > 0
                      THEN round((SELECT count(*) FROM atr) * 100.0 / ((SELECT count(*) FROM pag) + (SELECT count(*) FROM atr)), 1)
                 END,
        'sem_dado', (SELECT count(*) FROM pag) + (SELECT count(*) FROM atr) = 0,
        'motivo', CASE WHEN (SELECT count(*) FROM pag) + (SELECT count(*) FROM atr) = 0 THEN 'Sem lojas pagantes.' END,
        'nota', 'Atrasados ÷ (pagantes + atrasados).')),

    'suspensos', jsonb_build_object(
      'suspensas_pelo_admin', (SELECT count(*) FROM n WHERE n.raw_status = 'suspended' AND n.ever_paid),
      'encerradas_ou_vencidas', (SELECT count(*) FROM n WHERE n.raw_status = 'expired' AND n.ever_paid)),

    'trials', jsonb_build_object(
      'ativos', (SELECT count(*) FROM n WHERE n.eff_status = 'trial'),
      'vencem_em_7_dias', (SELECT count(*) FROM n WHERE n.eff_status = 'trial' AND n.trial_ends_at <= now() + interval '7 days')),

    'conversao_trial_para_pago', jsonb_build_object(
      'lojas_convertidas', jsonb_build_object(
        'valor', (SELECT count(DISTINCT a.store_id) FROM public.admin_audit_logs a JOIN n ON n.store_id = a.store_id
                   WHERE a.action = 'trial_converted' AND a.created_at >= v_ini AND a.created_at < v_fim),
        'sem_dado', false, 'motivo', NULL),
      'taxa_pct', jsonb_build_object(
        'valor', NULL, 'sem_dado', true,
        'motivo', 'Não há registro de quantas lojas estavam em teste no início do período.')),

    'churn', jsonb_build_object(
      'encerradas_no_periodo', jsonb_build_object(
        'valor', (SELECT count(DISTINCT a.store_id) FROM public.admin_audit_logs a JOIN n ON n.store_id = a.store_id
                   WHERE a.action = 'close_store' AND a.created_at >= v_ini AND a.created_at < v_fim),
        'sem_dado', false, 'motivo', NULL),
      'taxa_pct', jsonb_build_object(
        'valor', NULL, 'sem_dado', true,
        'motivo', 'Não há foto dos pagantes no início do período. Vencimento sem renovação não é registrado no log.')),

    'novos_pagantes', jsonb_build_object(
      'valor', (SELECT count(DISTINCT x.store_id) FROM (
                  SELECT a.store_id FROM public.admin_audit_logs a JOIN n ON n.store_id = a.store_id
                   WHERE a.created_at >= v_ini AND a.created_at < v_fim
                     AND (a.action = 'trial_converted'
                          OR (a.action = 'create_store' AND COALESCE(a.details->>'mode', '') <> 'trial'
                              AND COALESCE(a.details->>'plan', '') IN ('inicio', 'crescimento', 'avancado', 'customizado')))) x),
      'sem_dado', false, 'motivo', NULL),

    'renovacoes_proximos_30_dias', jsonb_build_object(
      'quantidade', (SELECT count(*) FROM pag p WHERE p.valid_until >= now() AND p.valid_until < now() + interval '30 days'),
      'mrr_centavos', (SELECT COALESCE(sum(p.price_cents) FILTER (WHERE p.billing_cycle = 'monthly'), 0)::bigint FROM pag p
                        WHERE p.valid_until >= now() AND p.valid_until < now() + interval '30 days')),

    'previsao_proximo_mes', jsonb_build_object(
      'mes', to_char(v_prox, 'YYYY-MM'),
      'quantidade', (SELECT count(*) FROM pag p WHERE p.valid_until AT TIME ZONE 'America/Sao_Paulo' >= v_prox
                                                   AND p.valid_until AT TIME ZONE 'America/Sao_Paulo' < v_prox + interval '1 month'),
      'mrr_centavos', (SELECT COALESCE(sum(p.price_cents) FILTER (WHERE p.billing_cycle = 'monthly'), 0)::bigint FROM pag p
                        WHERE p.valid_until AT TIME ZONE 'America/Sao_Paulo' >= v_prox
                          AND p.valid_until AT TIME ZONE 'America/Sao_Paulo' < v_prox + interval '1 month'),
      'nota', 'Previsão: vale se as lojas renovarem. Não é recebimento.'),

    'no_limite_de_vendedores', jsonb_build_object(
      'quantidade', (SELECT count(*) FROM pag p WHERE p.seller_limit IS NOT NULL AND p.sellers >= p.seller_limit)),

    'base_por_situacao', jsonb_build_object(
      'total', (SELECT count(*) FROM n),
      'itens', (SELECT jsonb_agg(jsonb_build_object('situacao', c.cat, 'quantidade',
                                  (SELECT count(*) FROM n WHERE n.categoria = c.cat)) ORDER BY c.ord)
                  FROM (VALUES ('pagante', 1), ('atrasada', 2), ('teste_ativo', 3), ('teste_vencido', 4),
                               ('suspensa', 5), ('encerrada', 6), ('outra', 7)) AS c(cat, ord)))
  ) INTO v_out
  FROM (SELECT 1) AS _one;

  RETURN v_out;
END
$f$;

-- Interno: não expor.
REVOKE ALL ON FUNCTION public._dash_lojas() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.admin_financeiro_dashboard(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_financeiro_dashboard(date, date) TO authenticated;

COMMIT;
