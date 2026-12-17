-- 090: fila de cadastros públicos (pedido do Tonny, aprovado pelo dono).
--
-- Antes: o cadastro público (SelfSignup) criava a loja de teste no 1º login, pela start_self_trial.
-- Agora: o cadastro público entra numa fila. Só o administrador da plataforma libera.
--   * start_self_trial mantém TODAS as checagens da 015 (login, e-mail confirmado, nome, Turnstile, trava por conta,
--     uma loja por dono, 3 por IP em 24 h, 1 por e-mail) e grava um pedido 'pending' em vez de criar a loja.
--     Retorna NULL. Pedido já existente da mesma conta: devolve NULL sem consumir os limites (repetível).
--   * Sem loja, a pessoa não lê dado nenhum (RLS por store_members) e o App mostra só a tela de espera.
--   * admin_approve_signup: cria a loja pelo mesmo caminho da criação pelo admin (admin_create_store_with_owner,
--     plano, modo e prazo escolhidos na hora; limite de vendedores e módulos vêm do plano), marca 'approved'
--     e grava admin_audit_logs, tudo numa transação. O id do pedido é a chave de repetição.
--   * admin_refuse_signup: 'pending' -> 'refused' e grava admin_audit_logs. Nada é apagado.
-- Ajustes da revisão da Segurança:
--   * A aprovação confere no banco o e-mail confirmado e se a conta já é dona de outra loja (não confia na Edge).
--   * Conta que já é membro (ex.: vendedor) de outra loja só é aprovada com confirmação explícita (p_confirm_member).
--   * A fila mostra o e-mail ATUAL do login, não só o do pedido.
--   * user_id fica NULL se a conta for apagada e o pedido é anonimizado (e-mail 'conta-apagada', nome NULL);
--     ficam id, status, datas e nome da loja. O bloqueio por e-mail continua (hash em signup_rate_limit).
--     A cópia em admin_audit_logs segue a regra de retenção da auditoria (pendência B18, decisão do dono).
--   * Limite global de pedidos novos por 24 h (private.app_settings 'signup_queue_daily_cap', padrão 50;
--     valor inválido vale 50, nunca derruba o cadastro).
--   * Regra herdada da 015: o e-mail que já pediu (aprovado ou recusado) não pede de novo; recusado fica bloqueado
--     para sempre. Para reabrir, só o admin cria a loja pelo painel (Criar loja).
--   * A própria pessoa vê só status e nome da loja, nunca o motivo da recusa.
-- Contas criadas pelo admin ou pelo dono da loja (manage-users) não passam por aqui e seguem confirmadas na criação.
-- Depende de 015 (start_self_trial), 067/084 (admin_create_store_with_owner) e 009 (admin_audit_logs). Idempotente.

BEGIN;

CREATE TABLE IF NOT EXISTS public.signup_requests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email       text NOT NULL,
  full_name   text,
  store_name  text NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'refused')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz,
  decided_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Não se chama store_id de propósito: é só um ponteiro para a loja criada,
  -- não um dado da loja (a exclusão de loja 066 trata colunas store_id).
  created_store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
  plan        text,
  reason      text
);
CREATE INDEX IF NOT EXISTS signup_requests_status_created ON public.signup_requests (status, created_at);
CREATE INDEX IF NOT EXISTS signup_requests_decided_by ON public.signup_requests (decided_by);
CREATE INDEX IF NOT EXISTS signup_requests_created_store ON public.signup_requests (created_store_id);

INSERT INTO private.app_settings (key, value) VALUES ('signup_queue_daily_cap', '50') ON CONFLICT (key) DO NOTHING;

-- Conta apagada: o FK anula user_id e este gatilho tira e-mail e nome do pedido (LGPD).
CREATE OR REPLACE FUNCTION public._signup_request_anonymize()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
BEGIN
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS NULL THEN
    NEW.email := 'conta-apagada';
    NEW.full_name := NULL;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._signup_request_anonymize() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS signup_request_anonymize ON public.signup_requests;
CREATE TRIGGER signup_request_anonymize BEFORE UPDATE OF user_id ON public.signup_requests
  FOR EACH ROW EXECUTE FUNCTION public._signup_request_anonymize();

ALTER TABLE public.signup_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_requests FROM PUBLIC, anon, authenticated;

-- 1) Cadastro público: entra na fila (mesmas proteções da 015).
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

  -- Já pediu: nada muda (nem os limites são consumidos de novo).
  IF EXISTS (SELECT 1 FROM public.signup_requests r WHERE r.user_id = v_uid) THEN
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

  INSERT INTO public.signup_requests (user_id, email, full_name, store_name)
  VALUES (v_uid, lower(trim(v_email)), nullif(v_full_name, ''), v_name);

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.start_self_trial(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_self_trial(text, text) TO authenticated;

-- 2) A própria pessoa vê só o status do próprio pedido (tela de espera).
CREATE OR REPLACE FUNCTION public.my_signup_request()
RETURNS TABLE(status text, store_name text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.status, r.store_name, r.created_at FROM public.signup_requests r WHERE r.user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.my_signup_request() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_signup_request() TO authenticated;

-- 3) Fila do admin (só pendentes; mais antigos primeiro).
CREATE OR REPLACE FUNCTION public.admin_list_signup_requests()
RETURNS TABLE(id uuid, full_name text, email text, store_name text, created_at timestamptz, member_elsewhere boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public._require_platform_admin();
  RETURN QUERY
    SELECT r.id, r.full_name, coalesce(u.email, r.email)::text, r.store_name, r.created_at,
           EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = r.user_id)
    FROM public.signup_requests r LEFT JOIN auth.users u ON u.id = r.user_id
    WHERE r.status = 'pending'
    ORDER BY r.created_at, r.id;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_signup_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_signup_requests() TO authenticated;

-- Assinatura anterior (sem confirmação de membro), se existir de um teste anterior.
DROP FUNCTION IF EXISTS public.admin_approve_signup(uuid, text, text, integer);

-- 4) Aprovar: cria a loja pelo caminho do admin, marca o pedido e audita. Uma transação.
CREATE OR REPLACE FUNCTION public.admin_approve_signup(p_request uuid, p_plan text, p_mode text DEFAULT 'trial',
  p_days integer DEFAULT NULL, p_confirm_member boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.signup_requests%ROWTYPE;
  v_confirmed boolean;
  v_created jsonb;
  v_store uuid;
BEGIN
  PERFORM public._require_platform_admin();
  IF p_mode IS NULL OR p_mode NOT IN ('trial', 'paid') THEN RAISE EXCEPTION 'Modo inválido (use trial ou paid).'; END IF;

  SELECT * INTO r FROM public.signup_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDIDO_INEXISTENTE: cadastro não encontrado.' USING ERRCODE = 'P0001'; END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'PEDIDO_JA_DECIDIDO: este cadastro já foi %.', CASE r.status WHEN 'approved' THEN 'aprovado' ELSE 'recusado' END
      USING ERRCODE = 'P0001';
  END IF;

  IF r.user_id IS NULL THEN RAISE EXCEPTION 'CONTA_INEXISTENTE: o login deste cadastro não existe mais.' USING ERRCODE = 'P0001'; END IF;
  SELECT u.email_confirmed_at IS NOT NULL INTO v_confirmed FROM auth.users u WHERE u.id = r.user_id;
  IF v_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'CONTA_NAO_CONFIRMADA: o e-mail deste cadastro não está confirmado.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = r.user_id AND m.role = 'OWNER') THEN
    RAISE EXCEPTION 'UMA_LOJA_POR_DONO: esta conta já é dona de outra loja.' USING ERRCODE = 'P0001';
  END IF;

  IF NOT coalesce(p_confirm_member, false)
     AND EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = r.user_id) THEN
    RAISE EXCEPTION 'MEMBRO_DE_OUTRA_LOJA: esta conta já participa de outra loja. Confirme para aprovar mesmo assim.' USING ERRCODE = 'P0001';
  END IF;

  -- Mesmas regras da criação pelo admin (plano, Personalizado só pago, prazo, módulos e limite do plano).
  v_created := public.admin_create_store_with_owner(r.id, r.user_id, r.store_name, p_plan, p_mode, p_days);
  v_store := (v_created->>'store_id')::uuid;

  UPDATE public.signup_requests
     SET status = 'approved', decided_at = now(), decided_by = auth.uid(), created_store_id = v_store, plan = p_plan
   WHERE id = r.id;

  INSERT INTO public.admin_audit_logs (admin_id, store_id, action, details)
  VALUES (auth.uid(), v_store, 'signup_approved',
          jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'email', r.email,
                             'full_name', r.full_name, 'plan', p_plan, 'mode', p_mode, 'days', p_days,
                             'member_elsewhere_confirmed', coalesce(p_confirm_member, false)));

  RETURN jsonb_build_object('store_id', v_store);
END $$;
REVOKE ALL ON FUNCTION public.admin_approve_signup(uuid, text, text, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_signup(uuid, text, text, integer, boolean) TO authenticated;

-- 5) Recusar: sai da fila, a conta continua sem acesso, fica no log. Nada é apagado.
CREATE OR REPLACE FUNCTION public.admin_refuse_signup(p_request uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.signup_requests%ROWTYPE;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
BEGIN
  PERFORM public._require_platform_admin();
  SELECT * INTO r FROM public.signup_requests WHERE id = p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDIDO_INEXISTENTE: cadastro não encontrado.' USING ERRCODE = 'P0001'; END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'PEDIDO_JA_DECIDIDO: este cadastro já foi %.', CASE r.status WHEN 'approved' THEN 'aprovado' ELSE 'recusado' END
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.signup_requests
     SET status = 'refused', decided_at = now(), decided_by = auth.uid(), reason = v_reason
   WHERE id = r.id;

  INSERT INTO public.admin_audit_logs (admin_id, store_id, action, details)
  VALUES (auth.uid(), NULL, 'signup_refused',
          jsonb_build_object('request_id', r.id, 'user_id', r.user_id, 'email', r.email, 'full_name', r.full_name, 'reason', v_reason));
END $$;
REVOKE ALL ON FUNCTION public.admin_refuse_signup(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_refuse_signup(uuid, text) TO authenticated;

COMMIT;
