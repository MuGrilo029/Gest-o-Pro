-- 080: churn do dashboard financeiro (decisão do dono) — conta pagante que saiu, por encerramento ou exclusão.
-- Aditiva e repetível: cria a função interna _dash_plano_em e recria admin_financeiro_dashboard
-- (mesma assinatura). Não altera _dash_lojas, a 078 nem a 079. Depende da 079.
--
-- Regras:
--  * Saiu no período: primeira saída da loja (close_store ou delete_store, a mais antiga) cai em [de, ate],
--    com status anterior 'active' (dados do próprio log: details.status_before).
--  * Era pagante no início do período: plano de inicio/crescimento/avancado/customizado em v_ini.
--    O plano vem do log: create_store (modo não trial), plan_changed.to, trial_converted.plan,
--    custom_plan_set (customizado), custom_plan_cleared.to. Último evento antes de v_ini.
--    Sem nenhum evento de plano na loja: usa a assinatura atual (plano nunca mudou por caminho auditado).
--    Evento de plano só depois de v_ini: sem dado, não conta (conservador).
--  * Uma vez por loja: loja encerrada e depois excluída conta uma vez (pela primeira saída).
--  * Loja de teste (is_test) não entra no churn nem no contador de excluídas.
--  * excluidas_de_pagantes (novo, inteiro, fora da base): lojas do churn com delete_store no período.
--  * Taxa de churn continua sem dado (não há foto dos pagantes no início).

BEGIN;

-- Plano de uma loja em um instante, pelo log de auditoria. Interno.
CREATE OR REPLACE FUNCTION public._dash_plano_em(p_store uuid, p_ts timestamptz)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v text;
BEGIN
  SELECT CASE a.action
           WHEN 'custom_plan_set' THEN 'customizado'
           WHEN 'plan_changed' THEN a.details->>'to'
           WHEN 'custom_plan_cleared' THEN a.details->>'to'
           ELSE a.details->>'plan'
         END
    INTO v
    FROM public.admin_audit_logs a
   WHERE a.store_id = p_store
     AND a.created_at < p_ts
     AND a.action IN ('create_store', 'plan_changed', 'trial_converted', 'custom_plan_set', 'custom_plan_cleared')
     AND NOT (a.action = 'create_store' AND COALESCE(a.details->>'mode', '') = 'trial')
   ORDER BY a.created_at DESC, a.id DESC
   LIMIT 1;
  IF FOUND THEN RETURN v; END IF;

  -- Há eventos de plano depois de p_ts e nenhum antes: não dá para afirmar o plano naquele instante.
  IF EXISTS (SELECT 1 FROM public.admin_audit_logs a
              WHERE a.store_id = p_store
                AND a.action IN ('create_store', 'plan_changed', 'trial_converted', 'custom_plan_set', 'custom_plan_cleared')) THEN
    RETURN NULL;
  END IF;

  -- Nenhum evento de plano na loja: a assinatura atual é o plano (some quando a loja é excluída).
  RETURN (SELECT sb.plan_id FROM public.subscriptions sb WHERE sb.store_id = p_store);
END
$$;

REVOKE ALL ON FUNCTION public._dash_plano_em(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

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

  WITH l AS (SELECT d.*, (st.deleted_at IS NOT NULL) AS excluida
               FROM public._dash_lojas() d
               JOIN public.stores st ON st.id = d.store_id),
       n AS (SELECT * FROM l WHERE NOT l.is_test AND NOT l.excluida),
       pag AS (SELECT * FROM n WHERE n.pagante),
       atr AS (SELECT * FROM n WHERE n.atrasada),
       -- Primeira saída de cada loja (encerramento ou exclusão). Uma linha por loja.
       saidas AS (
         SELECT f.store_id, f.created_at
           FROM (SELECT x.store_id, x.created_at, x.details->>'status_before' AS status_before,
                        row_number() OVER (PARTITION BY x.store_id ORDER BY x.created_at, x.id) AS rn
                   FROM public.admin_audit_logs x
                  WHERE x.action IN ('close_store', 'delete_store') AND x.store_id IS NOT NULL) f
           JOIN l ON l.store_id = f.store_id
          WHERE f.rn = 1
            AND NOT l.is_test
            AND f.created_at >= v_ini AND f.created_at < v_fim
            AND f.status_before = 'active'
            AND public._dash_plano_em(f.store_id, v_ini) IN ('inicio', 'crescimento', 'avancado', 'customizado')),
       excl_pag AS (
         SELECT s.store_id FROM saidas s
          WHERE EXISTS (SELECT 1 FROM public.admin_audit_logs d
                         WHERE d.store_id = s.store_id AND d.action = 'delete_store'
                           AND d.created_at >= v_ini AND d.created_at < v_fim))
  SELECT jsonb_build_object(
    'gerado_em', now(),
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate),
    'lojas_excluidas', (SELECT count(*) FROM l WHERE l.excluida),
    'lojas_de_teste_excluidas', (SELECT count(*) FROM l WHERE l.is_test AND NOT l.excluida),
    'excluidas_de_pagantes', (SELECT count(*) FROM excl_pag),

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
        'valor', (SELECT count(*) FROM saidas),
        'sem_dado', false, 'motivo', NULL,
        'nota', 'Pagantes no início do período que saíram no período, por encerramento ou exclusão. Uma vez por loja.'),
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

REVOKE ALL ON FUNCTION public.admin_financeiro_dashboard(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_financeiro_dashboard(date, date) TO authenticated;

COMMIT;
