-- 083: papel ENTREGADOR (decisão 71, dono 04/12 via Tonny).
-- O entregador só enxerga e atualiza entregas da própria loja, e só o campo status (IN_ROUTE ou DELIVERED).
-- Não lê vendas, financeiro, produção, clientes, produtos, orçamentos, etc. Não cria nem apaga entrega.
-- Mecanismo:
--   1) store_members aceita o papel 'ENTREGADOR'.
--   2) is_store_entregador(loja): o usuário logado é entregador da loja.
--   3) is_store_member deixa de valer para entregador: as RPCs que checam is_store_member (escrita) recusam.
--      As políticas de RLS por loja usam current_store_id(), não is_store_member: não mudam.
--   4) Política RESTRICTIVE em toda tabela com store_id (exceto deliveries, store_modules, company_settings
--      e a própria linha do membro em store_members): entregador não lê nem escreve.
--   5) deliveries: entregador não insere nem apaga; no UPDATE, trigger confere que só status mudou e
--      que o novo status é IN_ROUTE ou DELIVERED.
-- Só arquivo de migração: não aplicada em nenhum banco. Idempotente.

BEGIN;

-- 1) Papel novo
ALTER TABLE public.store_members DROP CONSTRAINT IF EXISTS store_members_role_check;
ALTER TABLE public.store_members ADD CONSTRAINT store_members_role_check
  CHECK (role IN ('OWNER', 'MANAGER', 'SELLER', 'ENTREGADOR'));

-- 2) Helper: o usuário logado é entregador desta loja
CREATE OR REPLACE FUNCTION public.is_store_entregador(p_store UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM store_members
    WHERE store_id = p_store AND user_id = auth.uid() AND role = 'ENTREGADOR'
  );
$$;

REVOKE ALL ON FUNCTION public.is_store_entregador(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_store_entregador(UUID) TO authenticated;

-- 3) is_store_member (006) não vale para entregador: RPCs de escrita que checam membro recusam o papel
CREATE OR REPLACE FUNCTION public.is_store_member(p_store UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_platform_admin()
      OR (
        public.store_access_ok(p_store)
        AND EXISTS (
          SELECT 1 FROM store_members
          WHERE store_id = p_store AND user_id = auth.uid() AND role <> 'ENTREGADOR'
        )
      );
$$;

-- store_modules_read (003) usa is_store_member; sem isto o entregador perderia a leitura dos módulos,
-- que a casca do app precisa. Leitura só; escrita continua por is_store_manager.
DROP POLICY IF EXISTS store_modules_read ON public.store_modules;
CREATE POLICY store_modules_read ON public.store_modules FOR SELECT TO authenticated
  USING (public.is_store_member(store_id) OR public.is_store_entregador(store_id));

-- 4) Bloqueio por papel: toda tabela com store_id, exceto as que o entregador usa
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'store_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname NOT IN ('deliveries', 'store_modules', 'company_settings', 'store_members')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS entregador_bloqueio ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY entregador_bloqueio ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT public.is_store_entregador(store_id)) WITH CHECK (NOT public.is_store_entregador(store_id))', t);
  END LOOP;
END $$;

-- store_members: entregador só vê a própria linha (o app lê o papel dele); não vê a equipe
DROP POLICY IF EXISTS entregador_bloqueio ON public.store_members;
CREATE POLICY entregador_bloqueio ON public.store_members AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_store_entregador(store_id) OR user_id = auth.uid())
  WITH CHECK (NOT public.is_store_entregador(store_id));

-- 5) deliveries: entregador não cria nem apaga
DROP POLICY IF EXISTS entregador_bloqueio_insert ON public.deliveries;
CREATE POLICY entregador_bloqueio_insert ON public.deliveries AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.is_store_entregador(store_id));

DROP POLICY IF EXISTS entregador_bloqueio_delete ON public.deliveries;
CREATE POLICY entregador_bloqueio_delete ON public.deliveries AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT public.is_store_entregador(store_id));

-- deliveries UPDATE: a política de loja continua; o trigger abaixo limita a mudança a status
CREATE OR REPLACE FUNCTION public.deliveries_entregador_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.is_store_entregador(NEW.store_id) THEN
    IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
      RAISE EXCEPTION 'Entregador só pode alterar o status da entrega.' USING ERRCODE = '42501';
    END IF;
    IF NEW.status NOT IN ('IN_ROUTE', 'DELIVERED') THEN
      RAISE EXCEPTION 'Entregador só pode marcar a entrega como em rota ou entregue.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.deliveries_entregador_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deliveries_entregador_guard ON public.deliveries;
CREATE TRIGGER deliveries_entregador_guard
  BEFORE UPDATE ON public.deliveries
  FOR EACH ROW EXECUTE FUNCTION public.deliveries_entregador_guard();

COMMIT;
