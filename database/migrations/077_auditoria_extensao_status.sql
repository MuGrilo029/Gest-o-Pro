-- 077: auditoria de lojas (2/12). Aditiva; só redefine duas RPCs do admin, sem tocar em dados.
-- 1) admin_extend_store: recusa estender loja suspensa ou com status cru 'expired' (antes dizia sucesso e a loja
--    continuava bloqueada; a reativação é pelo admin_set_status). Recusa prazo negativo (antes horas negativas
--    com dias positivos encurtavam o prazo em silêncio). Trial vencido com status cru 'trial' continua estendível.
-- 2) admin_set_status: recusa horas ou dias negativos (antes criava validade no passado).
-- Corpos iguais aos da 032 e da 022, exceto as checagens acima. Grants repetidos por clareza.
-- Idempotente. Depende da 032 e da 022.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_extend_store(p_store uuid, p_hours integer DEFAULT NULL, p_days integer DEFAULT NULL)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
DECLARE
  s public.stores%ROWTYPE;
  v_sub_end timestamptz;
  v_has_sub boolean;
  v_add interval;
  v_new timestamptz;
BEGIN
  PERFORM public._require_platform_admin();
  IF COALESCE(p_hours, 0) <= 0 AND COALESCE(p_days, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe horas ou dias maiores que zero.';
  END IF;
  IF COALESCE(p_hours, 0) < 0 OR COALESCE(p_days, 0) < 0 THEN
    RAISE EXCEPTION 'Prazo negativo: informe horas e dias zero ou positivos.';
  END IF;
  SELECT * INTO s FROM public.stores WHERE id = p_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;
  IF s.status IN ('suspended', 'expired') THEN
    RAISE EXCEPTION 'Loja % : não é possível estender. Reative antes pelo admin_set_status.',
      CASE s.status WHEN 'suspended' THEN 'suspensa' ELSE 'encerrada' END;
  END IF;
  v_add := make_interval(days => COALESCE(p_days, 0), hours => COALESCE(p_hours, 0));
  SELECT sb.current_period_end INTO v_sub_end FROM public.subscriptions sb WHERE sb.store_id = p_store;
  v_has_sub := FOUND;
  IF s.status = 'trial' THEN
    v_new := GREATEST(COALESCE(s.trial_ends_at, now()), now()) + v_add;
    UPDATE public.stores SET trial_ends_at = v_new WHERE id = p_store;
  ELSIF v_has_sub THEN
    v_new := GREATEST(COALESCE(v_sub_end, now()), now()) + v_add;
    UPDATE public.subscriptions SET current_period_end = v_new, updated_at = now() WHERE store_id = p_store;
    UPDATE public.stores SET valid_until = v_new WHERE id = p_store;
  ELSE
    v_new := GREATEST(COALESCE(s.valid_until, now()), now()) + v_add;
    UPDATE public.stores SET valid_until = v_new WHERE id = p_store;
  END IF;
  PERFORM public.admin_log_audit(p_store, 'extend_store',
    jsonb_build_object('hours', p_hours, 'days', p_days, 'new_end', v_new, 'status_before', s.status));
  RETURN v_new;
END
$f$;

CREATE OR REPLACE FUNCTION public.admin_set_status(p_store uuid, p_status text, p_hours integer DEFAULT NULL::integer, p_days integer DEFAULT NULL::integer, p_unlimited boolean DEFAULT false)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  s stores%ROWTYPE;
BEGIN
  PERFORM public._require_platform_admin();
  IF p_status NOT IN ('trial', 'active', 'suspended', 'expired') THEN
    RAISE EXCEPTION 'Status inválido.';
  END IF;
  IF COALESCE(p_hours, 0) < 0 OR COALESCE(p_days, 0) < 0 THEN
    RAISE EXCEPTION 'Prazo negativo: informe horas e dias zero ou positivos.';
  END IF;
  SELECT * INTO s FROM stores WHERE id = p_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'Loja não encontrada.'; END IF;

  IF p_status = 'trial' THEN
    UPDATE stores SET status = 'trial', valid_until = NULL,
      trial_ends_at = now() + CASE
        WHEN p_days IS NOT NULL THEN make_interval(days => p_days)
        ELSE make_interval(hours => COALESCE(p_hours, 1)) END
    WHERE id = p_store;
  ELSIF p_status = 'active' THEN
    IF p_unlimited THEN
      UPDATE stores SET status = 'active', valid_until = NULL WHERE id = p_store;
    ELSIF p_days IS NOT NULL OR p_hours IS NOT NULL THEN
      UPDATE stores SET status = 'active',
        valid_until = now() + make_interval(days => COALESCE(p_days, 0), hours => COALESCE(p_hours, 0))
      WHERE id = p_store;
    ELSIF s.valid_until IS NOT NULL AND s.valid_until > now() THEN
      UPDATE stores SET status = 'active' WHERE id = p_store;
    ELSIF s.valid_until IS NULL AND s.trial_ends_at IS NOT NULL AND s.trial_ends_at > now() THEN
      UPDATE stores SET status = 'trial' WHERE id = p_store;
    ELSIF s.valid_until IS NULL AND s.trial_ends_at IS NULL THEN
      UPDATE stores SET status = 'active' WHERE id = p_store;
    ELSE
      RAISE EXCEPTION 'Sem validade futura: informe dias/horas ou marque sem prazo.';
    END IF;
  ELSIF p_status = 'expired' THEN
    UPDATE stores SET status = 'expired' WHERE id = p_store;
  ELSE
    UPDATE stores SET status = 'suspended' WHERE id = p_store;
  END IF;

  -- Sem log, sem ação: se o log falhar, a função inteira é desfeita.
  PERFORM public.admin_log_audit(p_store, 'set_status',
    jsonb_build_object('status', p_status, 'hours', p_hours, 'days', p_days, 'unlimited', p_unlimited));
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_extend_store(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_extend_store(uuid, integer, integer) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_set_status(uuid, text, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_status(uuid, text, integer, integer, boolean) TO authenticated;

COMMIT;
