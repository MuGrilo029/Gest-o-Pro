-- 093: recusar um cadastro apaga a conta de login da pessoa quando ela não tem dados reais.
-- Sem loja (store_members) e sem loja criada (stores.created_by), e nunca o próprio admin que decide.
-- Se tiver loja, só recusa, como antes (a conta fica).
-- Prova do aceite dos termos: terms_acceptances deixa de apagar junto. Ao apagar a conta, o registro
-- fica com user_id nulo, mantendo só versão, data e loja (sem vínculo com a pessoa).
-- Auditoria (admin_audit_logs) segue como está: decisão do dono (a Segurança pediu anonimizar; não aplicado).
-- Depende de 090, 091 e 092. Idempotente.

BEGIN;

ALTER TABLE public.terms_acceptances ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.terms_acceptances DROP CONSTRAINT IF EXISTS terms_acceptances_user_id_fkey;
ALTER TABLE public.terms_acceptances
  ADD CONSTRAINT terms_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.admin_refuse_signup(p_request uuid, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r public.signup_requests%ROWTYPE;
  v_reason text := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  v_key bytea;
  v_mail_hash text;
  v_sem_dados boolean;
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

  -- Apaga a conta de login só sem dados reais e nunca a do próprio admin.
  -- O perfil não conta: o gatilho on_auth_user_created cria um a cada cadastro.
  IF r.user_id IS NOT NULL AND r.user_id IS DISTINCT FROM auth.uid() THEN
    v_sem_dados := NOT EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = r.user_id)
               AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.created_by = r.user_id);
    IF v_sem_dados THEN
      DELETE FROM auth.users WHERE id = r.user_id;
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.admin_refuse_signup(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_refuse_signup(uuid, text) TO authenticated;

COMMIT;
