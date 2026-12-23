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
