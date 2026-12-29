-- 094: fim dos planos fixos (Início, Crescimento, Avançado). Só o Personalizado fica para loja paga.
-- Pedido do dono (17/12/2026), via Tonny Stark:
--   * Lojas nos planos fixos viram Personalizado, mantendo módulos e limite de vendedores.
--   * Valor do Personalizado: o dono digita depois. Enquanto estiver em branco ("a definir"), nenhuma cobrança é gerada.
--     Não usa R$ 49 nem outro valor padrão.
--   * Loja em teste continua sem plano (stores.plan = 'trial', sem assinatura), como já é na admin_create_client (084).
--   * Os planos fixos ficam inativos na tabela plans (não são apagados) e não podem ser gravados de novo.
--   * Criação de loja: paga entra só no 'customizado'; teste não recebe plano.
-- PENDENTE: NÃO aplicar no banco real sem o SQL no resumo e o OK do dono (via Tonny). Snapshot antes.
-- Depende de: 074 (admin_set_custom_plan, grants em store_module_overrides), 084 (admin_create_client e a
-- admin_create_store_with_owner que esta 094 substitui), 090 (admin_approve_signup chama a função substituída).
-- Aborta (RAISE EXCEPTION) se uma loja convertida tiver mais vendedores que o limite do plano antigo, ou não tiver assinatura.

BEGIN;

-- 1) Marca "valor a definir" na assinatura. price_cents continua NOT NULL; 0 quando a flag estiver ligada.
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS price_pending boolean NOT NULL DEFAULT false;

-- 2) Converte as lojas nos planos fixos (antes dos gatilhos de bloqueio, para a conversão não ser recusada).
DO $$
DECLARE
  r record;
  v_limit integer;
  v_sellers integer;
BEGIN
  FOR r IN
    SELECT s.id AS store_id,
           COALESCE(CASE WHEN sb.plan_id IN ('inicio', 'crescimento', 'avancado') THEN sb.plan_id END, s.plan) AS old_plan
      FROM public.stores s
      LEFT JOIN public.subscriptions sb ON sb.store_id = s.id
     WHERE s.plan IN ('inicio', 'crescimento', 'avancado') OR sb.plan_id IN ('inicio', 'crescimento', 'avancado')
  LOOP
    SELECT pl.max_sellers INTO v_limit FROM public.plans pl WHERE pl.key = r.old_plan;
    IF v_limit IS NULL THEN
      RAISE EXCEPTION 'Plano % sem limite de vendedores na tabela plans (loja %).', r.old_plan, r.store_id;
    END IF;

    SELECT count(*)::integer INTO v_sellers FROM public.store_members m WHERE m.store_id = r.store_id AND m.role = 'SELLER';
    IF v_sellers > v_limit THEN
      RAISE EXCEPTION 'LIMITE_VENDEDORES: loja % tem % vendedor(es); o limite do plano % é %. Ajuste antes da 094.',
        r.store_id, v_sellers, r.old_plan, v_limit;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.subscriptions sb WHERE sb.store_id = r.store_id) THEN
      RAISE EXCEPTION 'Loja % está no plano % sem assinatura. Ajuste antes da 094.', r.store_id, r.old_plan;
    END IF;

    -- Limite e cobrança manual, como o Personalizado (074 exige contrato manual).
    UPDATE public.stores
       SET plan = 'customizado', custom_seller_limit = v_limit, billing_mode = 'manual_contract'
     WHERE id = r.store_id;

    -- Assinatura: valor em branco (0 + flag). Limpa qualquer troca de plano pendente para um código fixo.
    UPDATE public.subscriptions
       SET plan_id = 'customizado', price_cents = 0,
           pending_plan = NULL, pending_plan_at = NULL, pending_kind = NULL, pending_amount_cents = NULL,
           updated_at = now()
     WHERE store_id = r.store_id;
    UPDATE public.subscriptions SET price_pending = true WHERE store_id = r.store_id;

    -- Módulos do plano antigo (não core) viram liberações da loja, como no Personalizado (074).
    -- Só entra o que ainda não tem liberação ativa; revogações existentes continuam valendo.
    INSERT INTO public.store_module_overrides (store_id, module_key, action, reason, expires_at, created_by)
    SELECT r.store_id, pm.module_key, 'grant', NULL, NULL, NULL
      FROM public.plan_modules pm
     WHERE pm.plan_key = r.old_plan
       AND pm.enabled
       AND pm.module_key NOT IN (SELECT mc.key FROM public.module_catalog mc WHERE mc.core)
       AND NOT EXISTS (
         SELECT 1 FROM public.store_module_overrides o
          WHERE o.store_id = r.store_id AND o.module_key = pm.module_key AND o.revoked_at IS NULL);

    PERFORM public.apply_store_modules(r.store_id);
  END LOOP;
END $$;

-- 3) Planos fixos ficam inativos (não são apagados).
UPDATE public.plans SET active = false WHERE key IN ('inicio', 'crescimento', 'avancado');

-- 4) Gatilho: impede gravar plano fixo em assinatura e loja.
CREATE OR REPLACE FUNCTION public._bloqueia_plano_fixo()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE
  v_plan text;
  v_old  text;
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN
    v_plan := NEW.plan_id;
    v_old  := CASE WHEN TG_OP = 'UPDATE' THEN OLD.plan_id END;
  ELSE
    v_plan := NEW.plan;
    v_old  := CASE WHEN TG_OP = 'UPDATE' THEN OLD.plan END;
  END IF;
  IF v_plan IN ('inicio', 'crescimento', 'avancado') AND v_plan IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'PLANO_DESATIVADO: os planos Início, Crescimento e Avançado foram desativados. Use o Personalizado.'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS subscriptions_bloqueia_plano_fixo ON public.subscriptions;
CREATE TRIGGER subscriptions_bloqueia_plano_fixo
  BEFORE INSERT OR UPDATE OF plan_id ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public._bloqueia_plano_fixo();

DROP TRIGGER IF EXISTS stores_bloqueia_plano_fixo ON public.stores;
CREATE TRIGGER stores_bloqueia_plano_fixo
  BEFORE INSERT OR UPDATE OF plan ON public.stores
  FOR EACH ROW EXECUTE FUNCTION public._bloqueia_plano_fixo();

-- 5) Gatilho: digitar um valor (mudou price_cents) tira a flag "a definir".
CREATE OR REPLACE FUNCTION public._preco_a_definir_zera()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF NEW.price_cents IS DISTINCT FROM OLD.price_cents THEN
    NEW.price_pending := false;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS subscriptions_preco_a_definir ON public.subscriptions;
CREATE TRIGGER subscriptions_preco_a_definir
  BEFORE UPDATE OF price_cents ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public._preco_a_definir_zera();

-- 6) Verificação: nenhuma loja pode ficar em plano fixo.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.stores WHERE plan IN ('inicio', 'crescimento', 'avancado'))
     OR EXISTS (SELECT 1 FROM public.subscriptions WHERE plan_id IN ('inicio', 'crescimento', 'avancado')) THEN
    RAISE EXCEPTION 'Ainda há loja em plano fixo após a conversão.';
  END IF;
END $$;

-- 7) Criação de loja: paga entra só no Personalizado; teste não recebe plano. Redefine a função inteira (base: 084).
-- Admin-created accounts do not require email confirmation. Public signup keeps its
-- confirmation gate in admin_approve_signup and migrations 012/013/015.
CREATE OR REPLACE FUNCTION public.admin_create_client(p_email text, p_store_name text, p_modules text[] DEFAULT NULL::text[],
  p_mode text DEFAULT 'trial'::text, p_hours integer DEFAULT NULL::integer, p_days integer DEFAULT NULL::integer,
  p_plan text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
RETURNS TABLE(store_id uuid, account_exists boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
#variable_conflict use_column
DECLARE
  v_store uuid;
  v_user uuid;
  v_email text := lower(btrim(COALESCE(p_email, '')));
  v_name text := btrim(COALESCE(p_store_name, ''));
  v_end timestamptz;
  v_plan text := NULLIF(btrim(COALESCE(p_plan, '')), '');
  v_price integer;
BEGIN
  PERFORM public._require_platform_admin();
  IF v_email = '' OR v_email NOT LIKE '%_@_%._%' THEN RAISE EXCEPTION 'Informe um e-mail valido.'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Informe o nome da loja.'; END IF;
  IF p_mode NOT IN ('trial', 'paid') THEN RAISE EXCEPTION 'Modo invalido (use trial ou paid).'; END IF;
  IF v_plan IS NOT NULL AND v_plan <> 'customizado' AND public._plan_rank(v_plan) IS NULL THEN
    RAISE EXCEPTION 'Plano invalido: %. Use inicio, crescimento, avancado ou customizado.', v_plan;
  END IF;
  IF p_mode = 'paid' AND v_plan IS NULL THEN
    RAISE EXCEPTION 'Loja paga precisa do plano (inicio, crescimento, avancado ou customizado).';
  END IF;
  IF v_plan = 'customizado' AND p_mode <> 'paid' THEN
    RAISE EXCEPTION 'O plano Personalizado e so para loja paga (contrato manual). Crie a loja em modo pago.';
  END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtext('create_client:' || v_email));
  SELECT u.id INTO v_user FROM auth.users u WHERE lower(u.email) = v_email;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'CONTA_INEXISTENTE: este e-mail ainda nao tem login. Crie a loja pelo painel, que cria o login junto.' USING ERRCODE = 'P0001';
  END IF;
  -- Confirmation is intentionally skipped only for this authenticated Admin path.
  -- admin_approve_signup validates confirmation before calling the public flow.
  IF EXISTS (SELECT 1 FROM public.store_members m WHERE m.user_id = v_user AND m.role = 'OWNER') THEN
    RAISE EXCEPTION 'UMA_LOJA_POR_DONO: esta conta ja e dona de outra loja.' USING ERRCODE = 'P0001';
  END IF;
  IF p_mode = 'trial' THEN
    v_end := now() + CASE WHEN p_days IS NOT NULL THEN make_interval(days => p_days)
                          WHEN p_hours IS NOT NULL THEN make_interval(hours => p_hours)
                          ELSE interval '1 hour' END;
  ELSE
    v_end := now() + make_interval(days => COALESCE(p_days, 30));
  END IF;
  INSERT INTO public.stores (name, created_by, status, plan, is_trial, trial_ends_at, valid_until, contact_email, notes, billing_mode, custom_seller_limit)
  VALUES (v_name, auth.uid(), CASE WHEN p_mode = 'trial' THEN 'trial' ELSE 'active' END,
          COALESCE(v_plan, 'trial'), p_mode = 'trial', CASE WHEN p_mode = 'trial' THEN v_end END,
          CASE WHEN p_mode = 'paid' THEN v_end END, v_email, p_notes, 'manual_contract',
          CASE WHEN v_plan = 'customizado' THEN 1 END)
  RETURNING id INTO v_store;
  INSERT INTO public.company_settings (store_id, name) VALUES (v_store, v_name);
  IF v_plan IS NOT NULL AND v_plan <> 'customizado' THEN
    SELECT pl.price_cents INTO v_price FROM public.plans pl WHERE pl.key = v_plan;
    INSERT INTO public.subscriptions (store_id, plan_id, status, price_cents, billing_cycle, current_period_start, current_period_end)
    VALUES (v_store, v_plan, CASE WHEN p_mode = 'trial' THEN 'trialing' ELSE 'active' END, COALESCE(v_price, 0), 'monthly', now(), v_end);
  END IF;
  IF v_plan = 'customizado' THEN
    PERFORM public.apply_store_modules(v_store);
  ELSE
    PERFORM public.apply_plan_modules_internal(v_store, COALESCE(v_plan, 'trial'), auth.uid());
  END IF;
  INSERT INTO public.store_members (store_id, user_id, role) VALUES (v_store, v_user, 'OWNER')
    ON CONFLICT ON CONSTRAINT store_members_pkey DO UPDATE SET role = 'OWNER';
  UPDATE public.profiles SET active_store_id = v_store WHERE id = v_user AND active_store_id IS NULL;
  PERFORM public.admin_log_audit(v_store, 'create_store',
    jsonb_build_object('name', v_name, 'mode', p_mode, 'owner_email', v_email, 'owner_linked', true, 'plan', v_plan));
  RETURN QUERY SELECT v_store, true;
END $$;

REVOKE ALL ON FUNCTION public.admin_create_client(text, text, text[], text, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_client(text, text, text[], text, integer, integer, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_create_store_with_owner(p_request_id uuid, p_owner uuid, p_store_name text,
  p_plan text, p_mode text DEFAULT 'trial', p_days integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_email text;
  v_store uuid;
  s public.stores%ROWTYPE;
BEGIN
  PERFORM public._require_platform_admin();
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Informe o identificador da requisição.'; END IF;
  IF p_mode NOT IN ('trial', 'paid') THEN RAISE EXCEPTION 'Modo inválido (use trial ou paid).'; END IF;
  IF p_mode = 'paid' AND p_plan IS DISTINCT FROM 'customizado' THEN
    RAISE EXCEPTION 'Loja paga entra no plano Personalizado.';
  END IF;
  IF p_mode = 'trial' AND p_plan IS NOT NULL THEN
    RAISE EXCEPTION 'Loja em teste não tem plano.';
  END IF;
  IF p_days IS NOT NULL AND (p_days < 1 OR p_days > 3650) THEN RAISE EXCEPTION 'Prazo inválido (1 a 3650 dias).'; END IF;
  PERFORM pg_advisory_xact_lock(pg_catalog.hashtextextended('create_store_request:' || p_request_id::text, 0));
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = p_owner;
  IF v_email IS NULL THEN RAISE EXCEPTION 'CONTA_INEXISTENTE: o login do dono não existe.' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO s FROM public.stores WHERE creation_request_id = p_request_id;
  IF FOUND THEN
    IF to_jsonb(s)->>'deleted_at' IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.store_members m WHERE m.store_id = s.id AND m.user_id = p_owner AND m.role = 'OWNER') THEN
      RAISE EXCEPTION 'REQUISICAO_REUTILIZADA: este pedido já foi usado em outra criação. Abra o formulário de novo.' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('store_id', s.id, 'already_created', true);
  END IF;

  -- Perfil ausente deixaria o dono sem entrar (login criado fora do gatilho).
  INSERT INTO public.profiles (id, email, name, roles) VALUES (p_owner, v_email, v_email, '{}') ON CONFLICT (id) DO NOTHING;

  SELECT c.store_id INTO v_store FROM public.admin_create_client(v_email, p_store_name, NULL, p_mode, NULL,
    CASE WHEN p_mode = 'paid' THEN COALESCE(p_days, 30) ELSE p_days END, p_plan, NULL) c;
  UPDATE public.stores SET creation_request_id = p_request_id, is_active = true WHERE id = v_store;
  -- Loja ativa: se o dono não tem nenhuma utilizável, passa a ser a nova.
  UPDATE public.profiles p SET active_store_id = v_store
   WHERE p.id = p_owner
     AND (p.active_store_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.store_members m JOIN public.stores x ON x.id = m.store_id AND x.is_active
             WHERE m.user_id = p_owner AND m.store_id = p.active_store_id));
  RETURN jsonb_build_object('store_id', v_store, 'already_created', false);
END $$;

REVOKE ALL ON FUNCTION public.admin_create_store_with_owner(uuid, uuid, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_store_with_owner(uuid, uuid, text, text, text, integer) TO authenticated;

COMMIT;
