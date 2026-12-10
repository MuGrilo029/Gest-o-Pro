-- 089: suporte de banco para fechamento das Edge Functions (E01 e E02).
--
-- 1) E01: tabela e RPC de rate limit global (entre instâncias Deno) usada só pelas Edge Functions (service_role).
--    Anon e authenticated não têm acesso à tabela nem à função.
-- 2) E02: _process_billing_event_core passa a aceitar p_plan = 'customizado' sem falhar em plan_modules
--    (Personalizado usa apply_store_modules, como na 082/085).
-- Idempotente.

BEGIN;

CREATE TABLE IF NOT EXISTS public.edge_rate_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL DEFAULT 1,
  window_start timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.edge_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.edge_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.edge_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_hits integer;
  v_now timestamptz := now();
BEGIN
  IF p_key IS NULL OR length(p_key) = 0 OR p_limit IS NULL OR p_limit < 1 OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RETURN false;
  END IF;

  INSERT INTO public.edge_rate_limits (key, hits, window_start)
  VALUES (p_key, 1, v_now)
  ON CONFLICT (key) DO UPDATE
    SET hits = CASE
                 WHEN edge_rate_limits.window_start + make_interval(secs => p_window_seconds) <= v_now THEN 1
                 ELSE edge_rate_limits.hits + 1
               END,
        window_start = CASE
                         WHEN edge_rate_limits.window_start + make_interval(secs => p_window_seconds) <= v_now THEN v_now
                         ELSE edge_rate_limits.window_start
                       END
  RETURNING hits INTO v_hits;

  RETURN v_hits <= p_limit;
END $$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- E02: no pagamento confirmado de loja 'customizado', recalcula módulos pela apply_store_modules
-- em vez de exigir linhas em plan_modules.
CREATE OR REPLACE FUNCTION public._process_billing_event_core(
  p_event_id text, p_type text, p_store uuid, p_plan text, p_period_end timestamptz,
  p_grace_days integer DEFAULT 5, p_gateway_subscription text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
DECLARE
  v_n integer;
  v_price integer;
BEGIN
  IF p_event_id IS NULL OR length(p_event_id) = 0 THEN
    RAISE EXCEPTION 'Evento sem id.';
  END IF;
  IF p_type NOT IN ('confirmed', 'late', 'canceled', 'refunded') THEN
    RAISE EXCEPTION 'Tipo de evento inválido.';
  END IF;

  INSERT INTO public.billing_events (event_id, event_type, store_id, gateway_subscription_id, outcome)
  VALUES (p_event_id, p_type, p_store, p_gateway_subscription, 'recebido')
  ON CONFLICT (event_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RETURN 'duplicado';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.stores st WHERE st.id = p_store) THEN
    UPDATE public.billing_events SET outcome = 'ignorado: loja inexistente' WHERE event_id = p_event_id;
    RETURN 'ignorado';
  END IF;

  IF p_plan <> 'customizado' THEN
    SELECT p.price_cents INTO v_price FROM public.plans p WHERE p.key = p_plan AND p.active;
  END IF;

  IF p_type = 'confirmed' THEN
    UPDATE public.subscriptions SET plan_id = p_plan, status = 'active', price_cents = COALESCE(v_price, price_cents),
           current_period_end = p_period_end, grace_until = NULL, last_event_id = p_event_id, updated_at = now()
     WHERE store_id = p_store;
    IF NOT FOUND THEN
      INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle,
                                        current_period_start, current_period_end, last_event_id)
      VALUES (p_store, p_plan, 'active', COALESCE(v_price, 0), 'monthly', now(), p_period_end, p_event_id);
    END IF;
    UPDATE public.stores SET status = 'active', valid_until = p_period_end WHERE id = p_store;
    IF p_plan = 'customizado' THEN
      PERFORM public.apply_store_modules(p_store);
    ELSE
      PERFORM public.apply_plan_modules_internal(p_store, p_plan, NULL);
    END IF;

  ELSIF p_type = 'late' THEN
    IF NOT EXISTS (SELECT 1 FROM public.subscriptions sb WHERE sb.store_id = p_store) THEN
      UPDATE public.billing_events SET outcome = 'ignorado: sem assinatura' WHERE event_id = p_event_id;
      RETURN 'ignorado';
    END IF;
    UPDATE public.subscriptions SET status = 'past_due', grace_until = now() + make_interval(days => p_grace_days),
           last_event_id = p_event_id, updated_at = now()
     WHERE store_id = p_store;

  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.subscriptions sb WHERE sb.store_id = p_store) THEN
      UPDATE public.billing_events SET outcome = 'ignorado: sem assinatura' WHERE event_id = p_event_id;
      RETURN 'ignorado';
    END IF;
    UPDATE public.subscriptions SET status = 'cancelled', grace_until = NULL, last_event_id = p_event_id, updated_at = now()
     WHERE store_id = p_store;
    UPDATE public.stores SET status = 'suspended' WHERE id = p_store;
    INSERT INTO public.admin_audit_logs (admin_id, store_id, action, details)
    VALUES (NULL, p_store, 'billing_' || p_type, jsonb_build_object('event_id', p_event_id));
  END IF;

  UPDATE public.billing_events SET outcome = 'aplicado' WHERE event_id = p_event_id;
  RETURN 'aplicado';
END
$f$;

REVOKE ALL ON FUNCTION public._process_billing_event_core(text, text, uuid, text, timestamptz, integer, text) FROM PUBLIC, anon, authenticated;

COMMIT;
