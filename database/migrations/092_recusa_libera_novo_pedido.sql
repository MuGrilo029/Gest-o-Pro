-- 092: recusa apaga os dados pessoais do pedido e libera um novo pedido.
-- Recusar: pedido fica 'refused' sem e-mail, nome, nome da loja nem motivo (o registro mínimo é status,
-- data e quem decidiu). A recusa também libera o e-mail do limite "uma vez por e-mail", porque o teste
-- grátis não foi usado. A conta recusada continua vinculada ao pedido, para a tela "não aprovado".
-- Novo pedido: se o último pedido da conta foi recusado, ele se desvincula (fica anônimo) e o novo entra
-- como pendente. Pedido pendente ou aprovado continua bloqueando um segundo pedido.
-- Depende de 090 e 091. Idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public.start_self_trial(p_name text, p_captcha_token text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_uid       uuid;
  v_email     text;
  v_full_name text;
  v_confirmed timestamptz;
  v_name      text := trim(coalesce(p_name, ''));
  v_enforced  text;
  v_xff       text;
  v_ip        text;
  v_key       bytea;
  v_ip_hash   text;
  v_mail_hash text;
  v_count     int;
  v_cap       int;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Faça login para enviar o cadastro.' USING ERRCODE = '42501';
  END IF;

  SELECT u.email, u.email_confirmed_at, left(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), 120)
    INTO v_email, v_confirmed, v_full_name
  FROM auth.users u WHERE u.id = v_uid;

  IF v_confirmed IS NULL THEN
    RAISE EXCEPTION 'Confirme seu e-mail antes de enviar o cadastro.' USING ERRCODE = '42501';
  END IF;

  -- Serializa cadastros da mesma conta (duplo clique não cria dois pedidos).
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtext(v_uid::text));

  -- Já tem pedido pendente ou aprovado: nada muda (nem os limites são consumidos de novo).
  IF EXISTS (SELECT 1 FROM public.signup_requests r WHERE r.user_id = v_uid AND r.status IN ('pending', 'approved')) THEN
    RETURN NULL;
  END IF;

  IF length(v_name) < 2 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'Informe o nome da loja (de 2 a 100 caracteres).';
  END IF;

  SELECT s.value INTO v_enforced FROM private.app_settings s WHERE s.key = 'turnstile_enforced';
  IF coalesce(v_enforced, 'false') = 'true' AND nullif(trim(coalesce(p_captcha_token, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Confirme que você não é um robô para enviar o cadastro.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = v_uid AND m.role = 'OWNER') THEN
    RAISE EXCEPTION 'Esta conta já possui uma loja. Entre nela ou fale com a gente no WhatsApp.';
  END IF;

  SELECT k.hmac_key INTO v_key FROM private.signup_keys k WHERE k.id = 1;

  v_xff := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json->>'x-forwarded-for';
  v_ip := coalesce(nullif(trim(regexp_replace(coalesce(v_xff, ''), '^.*,\s*', '')), ''), 'desconhecido');
  v_ip_hash := encode(extensions.hmac(convert_to(v_ip, 'UTF8'), v_key, 'sha256'), 'hex');

  SELECT count(*) INTO v_count FROM public.signup_rate_limit r
  WHERE r.scope = 'ip' AND r.ip_hash = v_ip_hash AND r.created_at > now() - interval '24 hours';
  IF v_count >= 3 THEN
    RAISE EXCEPTION 'Muitos cadastros deste endereço nas últimas 24 horas. Fale com a gente no WhatsApp.';
  END IF;

  v_mail_hash := encode(
    extensions.hmac(convert_to(lower(trim(coalesce(v_email, ''))), 'UTF8'), v_key, 'sha256'), 'hex');
  SELECT count(*) INTO v_count FROM public.signup_rate_limit r
  WHERE r.scope = 'email' AND r.ip_hash = v_mail_hash;
  IF v_count >= 1 THEN
    RAISE EXCEPTION 'Este e-mail já usou o teste grátis. Fale com a gente no WhatsApp para assinar.';
  END IF;

  -- Limite global da fila: sem Turnstile, 3 por IP não basta contra inundação.
  SELECT CASE WHEN s.value ~ '^\s*[0-9]{1,6}\s*$' THEN trim(s.value)::int END INTO v_cap
    FROM private.app_settings s WHERE s.key = 'signup_queue_daily_cap';
  SELECT count(*) INTO v_count FROM public.signup_requests r WHERE r.created_at > now() - interval '24 hours';
  IF v_count >= coalesce(v_cap, 50) THEN
    RAISE EXCEPTION 'Recebemos muitos cadastros hoje. Tente amanhã ou fale com a gente no WhatsApp.';
  END IF;

  INSERT INTO public.signup_rate_limit (ip_hash, scope) VALUES (v_ip_hash, 'ip');
  INSERT INTO public.signup_rate_limit (ip_hash, scope) VALUES (v_mail_hash, 'email');

  -- Pedido recusado anterior da mesma conta sai do vínculo (o gatilho apaga o e-mail e o nome dele).
  UPDATE public.signup_requests SET user_id = NULL WHERE user_id = v_uid AND status = 'refused';

  INSERT INTO public.signup_requests (user_id, email, full_name, store_name)
  VALUES (v_uid, lower(trim(v_email)), nullif(v_full_name, ''), v_name);

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_self_trial(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_self_trial(text, text) TO authenticated;

-- Recusar: some da fila, apaga os dados pessoais do pedido, libera o e-mail para um novo pedido e audita.
CREATE OR REPLACE FUNCTION public.admin_refuse_signup(p_request uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.signup_requests%ROWTYPE;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_key bytea;
  v_mail_hash text;
BEGIN
  PERFORM public._require_platform_admin();
  SELECT * INTO r FROM public.signup_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDIDO_INEXISTENTE: cadastro não encontrado.' USING ERRCODE = 'P0001'; END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'PEDIDO_JA_DECIDIDO: este cadastro já foi %.', CASE r.status WHEN 'approved' THEN 'aprovado' ELSE 'recusado' END
      USING ERRCODE = 'P0001';
  END IF;

  SELECT k.hmac_key INTO v_key FROM private.signup_keys k WHERE k.id = 1;
  v_mail_hash := encode(extensions.hmac(convert_to(lower(trim(coalesce(r.email, ''))), 'UTF8'), v_key, 'sha256'), 'hex');
  DELETE FROM public.signup_rate_limit WHERE scope = 'email' AND ip_hash = v_mail_hash;

  UPDATE public.signup_requests
     SET status = 'refused', decided_at = now(), decided_by = auth.uid(), reason = NULL,
         email = 'recusado', full_name = NULL, store_name = ''
   WHERE id = r.id;

  INSERT INTO public.admin_audit_logs (admin_id, store_id, action, details)
  VALUES (auth.uid(), NULL, 'signup_refused',
          jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'email', r.email, 'full_name', r.full_name,
                             'store_name', r.store_name, 'reason', v_reason));
END $$;
REVOKE ALL ON FUNCTION public.admin_refuse_signup(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_refuse_signup(uuid, text) TO authenticated;

COMMIT;
