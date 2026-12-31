-- 099: contas fixas por regra (pedido do dono, 31/12/2026). Desenho v3.4; contrato em docs/contratos/099-contas-fixas.md.
--
-- PENDENTE: NÃO aplicar sem aprovação do dono e backup antes. Só arquivo: nenhum banco recebeu esta migração.
-- Banco de teste lido em 31/12/2026: PostgreSQL 17.12; categories sem unicidade em name (o gatilho de renomear conta com isso).
-- Antes de aplicar, conferir ainda: colunas e tipos de transactions e o usuário que executa o pg_cron.
-- O ADD CONSTRAINT em transactions trava a tabela enquanto cria o índice.
--
-- recurring_bills        a regra. Escrita só pelas funções abaixo.
-- recurring_bill_months  qual conta pertence a qual mês. A chave (regra, mês) impede duplicar. transaction_id nulo significa
--                        só "excluída pelo lojista": a linha fica e a conta não volta (deleted_transaction_id guarda qual era).
-- recurring_bill_runs    registro das execuções do job. Sem acesso de usuários.
--
-- Não cria nem altera nenhum lançamento existente e NÃO agenda o job (ver database/manual/099b_agendar_contas_fixas.sql.desligado).
-- Não há opção de teste: o "hoje" vem sempre de _recurring_today(), que os testes substituem no banco de teste.
-- Requer 066, 081, 089 e 095. Idempotente.
--
-- Reversão normal: desligar o job (SELECT cron.unschedule('contas-fixas-diario')) e voltar o front. Tabelas, gatilhos e
-- contas geradas ficam. Não remova só o gatilho transactions_recurring_unlink: sem ele, a FK impede excluir contas geradas.
-- Reversão completa, abaixo: apaga as regras e o vínculo dos meses. As contas geradas continuam em transactions.
-- >>> REVERTER
-- BEGIN;
-- DROP TRIGGER IF EXISTS transactions_recurring_unlink ON public.transactions;
-- DROP TRIGGER IF EXISTS transactions_recurring_audit_delete ON public.transactions;
-- DROP TRIGGER IF EXISTS categories_recurring_rename ON public.categories;
-- DROP PROCEDURE IF EXISTS public.generate_due_recurring_bills();
-- DROP FUNCTION IF EXISTS public._generate_store_recurring_bills(uuid);
-- DROP FUNCTION IF EXISTS public.create_recurring_bill_month(uuid, date);
-- DROP FUNCTION IF EXISTS public.generate_my_recurring_bills();
-- DROP FUNCTION IF EXISTS public.end_recurring_bill(uuid, uuid, integer, date);
-- DROP FUNCTION IF EXISTS public.update_recurring_bill(uuid, uuid, integer, date, text, text, numeric, integer, boolean, uuid);
-- DROP FUNCTION IF EXISTS public.preview_recurring_bill_change(uuid, text, date, uuid);
-- DROP FUNCTION IF EXISTS public.create_recurring_bill(uuid, text, text, numeric, integer, boolean, date, date);
-- DROP FUNCTION IF EXISTS public._generate_recurring_bill(uuid);
-- DROP FUNCTION IF EXISTS public._recurring_create_months(uuid, date[]);
-- DROP FUNCTION IF EXISTS public._recurring_bill_plan(uuid, text, date, uuid);
-- DROP FUNCTION IF EXISTS public._recurring_missing_months(uuid, date, date, integer);
-- DROP FUNCTION IF EXISTS public._recurring_lock_bill(uuid, uuid);
-- DROP FUNCTION IF EXISTS public._recurring_update_start(public.recurring_bills, date, uuid);
-- DROP FUNCTION IF EXISTS public._recurring_check_fields(text, text, numeric, integer, boolean);
-- DROP FUNCTION IF EXISTS public._recurring_check_month(date);
-- DROP FUNCTION IF EXISTS public._recurring_check_end(public.recurring_bills, date);
-- DROP FUNCTION IF EXISTS public._recurring_is_active(date, date);
-- DROP FUNCTION IF EXISTS public._recurring_bill_json(public.recurring_bills);
-- DROP FUNCTION IF EXISTS public._recurring_require(text, boolean);
-- DROP FUNCTION IF EXISTS public._recurring_internal_only();
-- DROP FUNCTION IF EXISTS public._recurring_store_ok(uuid);
-- DROP FUNCTION IF EXISTS public._recurring_due_date(date, integer);
-- DROP FUNCTION IF EXISTS public._recurring_today();
-- DROP TABLE IF EXISTS public.recurring_bill_months;
-- DROP TABLE IF EXISTS public.recurring_bills;
-- DROP TABLE IF EXISTS public.recurring_bill_runs;
-- DROP FUNCTION IF EXISTS public.tg_recurring_unlink();
-- DROP FUNCTION IF EXISTS public.tg_recurring_category_rename();
-- DROP FUNCTION IF EXISTS public.tg_recurring_audit_delete();
-- DROP FUNCTION IF EXISTS public._recurring_audit(uuid, text, integer, jsonb);  -- o que já foi gravado em admin_audit_logs fica
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_store_id_id_key;
-- CREATE OR REPLACE FUNCTION public._store_delete_tables()
-- RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
--   SELECT ARRAY['sale_items', 'quote_items', 'transaction_payments', 'transactions', 'deliveries', 'production_orders',
--                'orders', 'stock_movements', 'stock_balances', 'warehouses', 'sales', 'quotes', 'products', 'customers',
--                'suppliers', 'categories', 'category_groups', 'card_fees', 'simulations', 'company_settings',
--                'store_modules', 'store_module_overrides', 'subscriptions', 'store_members', 'terms_acceptances',
--                'custom_production_models']
-- $$;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
-- <<< REVERTER

BEGIN;

-- 1) Tabelas ---------------------------------------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                  WHERE conname = 'transactions_store_id_id_key' AND conrelid = 'public.transactions'::regclass) THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_store_id_id_key UNIQUE (store_id, id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.recurring_bills (
  id              uuid          PRIMARY KEY,  -- criado no navegador: repetir o cadastro não duplica
  store_id        uuid          NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  description     text          NOT NULL,
  category        text          NOT NULL,     -- texto, como em transactions; sem CHECK para não travar o renomear categoria
  amount          numeric(12,2) NOT NULL CHECK (amount > 0 AND amount <= 9999999.99),
  due_day         integer       NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  has_boleto      boolean       NOT NULL DEFAULT false,
  start_month     date          NOT NULL CHECK (EXTRACT(day FROM start_month) = 1),
  end_month       date          CHECK (EXTRACT(day FROM end_month) = 1),
  version         integer       NOT NULL DEFAULT 1,
  last_request_id uuid,                       -- última edição ou encerramento: reconhece a repetição
  created_by      uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by      uuid          REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT recurring_bills_store_id_id_key UNIQUE (store_id, id),
  -- Fim no mês anterior ao início = regra cancelada.
  CONSTRAINT recurring_bills_period_check CHECK (end_month IS NULL OR end_month >= (start_month - interval '1 month')::date)
);

CREATE TABLE IF NOT EXISTS public.recurring_bill_months (
  recurring_bill_id     uuid        NOT NULL,
  month                 date        NOT NULL CHECK (EXTRACT(day FROM month) = 1),
  store_id              uuid        NOT NULL,
  transaction_id        uuid,
  deleted_transaction_id uuid,                -- conta excluída direto em transactions: usado na auditoria
  generated_amount      numeric(12,2) NOT NULL,
  generated_due_date    date        NOT NULL,
  generated_description text        NOT NULL,
  generated_category    text        NOT NULL,
  generated_has_boleto  boolean     NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recurring_bill_id, month),
  CONSTRAINT recurring_bill_months_bill_fkey FOREIGN KEY (store_id, recurring_bill_id)
    REFERENCES public.recurring_bills (store_id, id) ON DELETE CASCADE,
  CONSTRAINT recurring_bill_months_transaction_fkey FOREIGN KEY (store_id, transaction_id)
    REFERENCES public.transactions (store_id, id) ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE INDEX IF NOT EXISTS idx_recurring_bill_months_transaction ON public.recurring_bill_months (store_id, transaction_id);
CREATE INDEX IF NOT EXISTS idx_recurring_bill_months_deleted ON public.recurring_bill_months (store_id, deleted_transaction_id)
  WHERE deleted_transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recurring_bill_months_bill ON public.recurring_bill_months (store_id, recurring_bill_id);

CREATE TABLE IF NOT EXISTS public.recurring_bill_runs (
  id            bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at   timestamptz,                          -- nulo = em andamento ou interrompida
  run_date      date        NOT NULL,                 -- "hoje" de Brasília na execução
  stores        integer     NOT NULL DEFAULT 0,       -- lojas em que faltava algum mês
  bills_created integer     NOT NULL DEFAULT 0,
  failed        integer     NOT NULL DEFAULT 0,
  failures      jsonb       NOT NULL DEFAULT '[]'::jsonb  -- só ids e código do erro
);

ALTER TABLE public.recurring_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_bill_months ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_bill_runs ENABLE ROW LEVEL SECURITY;
-- service_role também não: nenhuma função do servidor usa essas tabelas (tudo passa pelas funções abaixo).
REVOKE ALL ON public.recurring_bills, public.recurring_bill_months FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON public.recurring_bill_runs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.recurring_bills, public.recurring_bill_months TO authenticated;

DROP POLICY IF EXISTS recurring_bills_select ON public.recurring_bills;
CREATE POLICY recurring_bills_select ON public.recurring_bills FOR SELECT TO authenticated
  USING (store_id = (SELECT public.current_store_id()) AND (SELECT public.is_store_manager(public.current_store_id())));
DROP POLICY IF EXISTS recurring_bill_months_select ON public.recurring_bill_months;
CREATE POLICY recurring_bill_months_select ON public.recurring_bill_months FOR SELECT TO authenticated
  USING (store_id = (SELECT public.current_store_id()) AND (SELECT public.is_store_manager(public.current_store_id())));

-- 2) Datas -----------------------------------------------------------------------------------------------------------
-- Único ponto que lê o relógio.
CREATE OR REPLACE FUNCTION public._recurring_today()
RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date
$$;

-- Sempre a partir do dia da regra: 31/01, 28 ou 29/02, 31/03.
CREATE OR REPLACE FUNCTION public._recurring_due_date(p_month date, p_day integer)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT LEAST(p_month + (p_day - 1), (p_month + interval '1 month')::date - 1)
$$;

-- Meses da regra sem linha no ano pedido. No ano atual, só do mês atual em diante.
CREATE OR REPLACE FUNCTION public._recurring_missing_months(p_bill uuid, p_start date, p_end date, p_year integer)
RETURNS SETOF date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT g::date
    FROM generate_series(
           GREATEST(p_start, make_date(p_year, 1, 1), date_trunc('month', public._recurring_today()::timestamp)::date)::timestamp,
           LEAST(COALESCE(p_end, make_date(p_year, 12, 1)), make_date(p_year, 12, 1))::timestamp,
           interval '1 month') g
   WHERE NOT EXISTS (SELECT 1 FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_bill AND m.month = g::date)
   ORDER BY 1
$$;

-- Ativa: sem fim, ou com fim no mês atual ou depois e não antes do início (cancelada nunca é ativa).
CREATE OR REPLACE FUNCTION public._recurring_is_active(p_start date, p_end date)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_end IS NULL
      OR (p_end >= p_start AND p_end >= date_trunc('month', public._recurring_today()::timestamp)::date)
$$;

-- 3) Acesso ----------------------------------------------------------------------------------------------------------
-- Loja com acesso: regra da 081 (com a tolerância), sem o atalho do admin de store_access_ok, mais o módulo Financeiro.
CREATE OR REPLACE FUNCTION public._recurring_store_ok(p_store uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT s.is_active AND s.deleted_at IS NULL
       AND (public.store_effective_status(s.status, s.trial_ends_at, s.valid_until) IN ('trial', 'active')
            OR (s.status = 'active' AND public._store_grace_ok(s.billing_mode, s.valid_until)))
      FROM public.stores s WHERE s.id = p_store), false)
$$;

-- Funções internas rodam como quem chama: postgres quando vêm de uma função SECURITY DEFINER desta migração.
CREATE OR REPLACE FUNCTION public._recurring_internal_only()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'SEM_PERMISSAO: função interna.' USING ERRCODE = '42501';
  END IF;
END $$;

-- Ponto único de papel e acesso das funções de usuário. Para tirar a permissão do gerente, troque só is_store_manager aqui
-- (e nas duas policies de SELECT, se ele também não puder ver).
CREATE OR REPLACE FUNCTION public._recurring_require(p_function text, p_module boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_store uuid := public.current_store_id();
  v_limit integer := CASE p_function WHEN 'preview' THEN NULL WHEN 'generate' THEN 30 ELSE 60 END;
BEGIN
  PERFORM public._recurring_internal_only();
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'SEM_PERMISSAO: entre na sua conta.' USING ERRCODE = '42501';
  END IF;
  IF v_store IS NULL OR NOT public._recurring_store_ok(v_store) THEN
    RAISE EXCEPTION 'LOJA_SEM_ACESSO: a loja não está ativa.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_store_manager(v_store) THEN
    RAISE EXCEPTION 'SEM_PERMISSAO: só o dono ou o gerente pode mexer nas contas fixas.' USING ERRCODE = '42501';
  END IF;
  IF p_module AND NOT public._store_module_on(v_store, 'financial') THEN
    RAISE EXCEPTION 'MODULO_DESLIGADO: o Financeiro não está ligado nesta loja.' USING ERRCODE = '42501';
  END IF;
  IF v_limit IS NOT NULL
     AND NOT public.check_rate_limit(format('recurring:%s:%s:%s', v_store, v_user, p_function), v_limit, 60) THEN
    RAISE EXCEPTION 'MUITAS_CHAMADAS: espere um minuto e tente de novo.' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_store;
END $$;

-- 4) Conferências ----------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._recurring_check_fields(p_description text, p_category text, p_amount numeric, p_due_day integer, p_has_boleto boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF length(btrim(COALESCE(p_description, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: informe a descrição (até 200 caracteres).' USING ERRCODE = 'P0001';
  END IF;
  IF btrim(COALESCE(p_category, '')) = '' OR length(p_category) > 120 THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: informe a categoria.' USING ERRCODE = 'P0001';
  END IF;
  -- NaN é maior que qualquer número: cai no limite de cima.
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 9999999.99 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: o valor deve ser maior que zero, até 9.999.999,99, com duas casas.' USING ERRCODE = 'P0001';
  END IF;
  IF p_due_day IS NULL OR p_due_day NOT BETWEEN 1 AND 31 THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: o dia do vencimento vai de 1 a 31.' USING ERRCODE = 'P0001';
  END IF;
  IF p_has_boleto IS NULL THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: informe se a conta tem boleto.' USING ERRCODE = 'P0001';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public._recurring_check_month(p_month date)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_month IS NULL OR p_month < '2000-01-01' OR p_month >= '2100-01-01' OR EXTRACT(day FROM p_month) <> 1 THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: mês inválido.' USING ERRCODE = 'P0001';
  END IF;
END $$;

-- Encerrar, adiar e cancelar: regra ativa e fim a partir do mês anterior ao início (cancelar).
CREATE OR REPLACE FUNCTION public._recurring_check_end(p_bill public.recurring_bills, p_end date)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT public._recurring_is_active(p_bill.start_month, p_bill.end_month) THEN
    RAISE EXCEPTION 'REGRA_ENCERRADA: esta conta fixa já foi encerrada.' USING ERRCODE = 'P0001';
  END IF;
  IF p_end IS NOT NULL THEN
    PERFORM public._recurring_check_month(p_end);
    IF p_end < (p_bill.start_month - interval '1 month')::date THEN
      RAISE EXCEPTION 'FIM_ANTES_DO_INICIO: o último mês não pode ser antes do início.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  -- Adiar pode criar contas, então exige o módulo; antecipar e cancelar, não.
  IF p_bill.end_month IS NOT NULL AND (p_end IS NULL OR p_end > p_bill.end_month)
     AND NOT public._store_module_on(p_bill.store_id, 'financial') THEN
    RAISE EXCEPTION 'MODULO_DESLIGADO: o Financeiro não está ligado nesta loja.' USING ERRCODE = '42501';
  END IF;
END $$;

-- Trava a loja e depois a regra, nessa ordem em todas as funções. NO KEY UPDATE não segura as vendas da loja.
CREATE OR REPLACE FUNCTION public._recurring_lock_bill(p_store uuid, p_bill uuid)
RETURNS public.recurring_bills LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  r public.recurring_bills;
BEGIN
  PERFORM 1 FROM public.stores s WHERE s.id = p_store FOR NO KEY UPDATE;
  SELECT * INTO r FROM public.recurring_bills b WHERE b.id = p_bill AND b.store_id = p_store FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REGRA_NAO_ENCONTRADA: conta fixa não encontrada.' USING ERRCODE = 'P0001';
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public._recurring_bill_json(p_bill public.recurring_bills)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT to_jsonb(p_bill) - 'store_id' - 'created_by' - 'updated_by'
$$;

-- O que acontece com cada conta já criada. kept_reason nulo = muda (UPDATE, do mês p_month em diante) ou sai (END, depois dele).
-- Intacta: em aberto, igual ao que foi gerado, sem anexo e sem pagamento registrado.
CREATE OR REPLACE FUNCTION public._recurring_bill_plan(p_bill uuid, p_action text, p_month date, p_open uuid)
RETURNS TABLE (month date, transaction_id uuid, due_date date, kept_reason text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT m.month, t.id, t.due_date,
         CASE
           WHEN upper(COALESCE(t.status, 'PENDING')) NOT IN ('PENDING', 'LATE') THEN 'PAGA'
           WHEN t.amount IS DISTINCT FROM m.generated_amount
             OR t.due_date IS DISTINCT FROM m.generated_due_date
             OR t.description IS DISTINCT FROM m.generated_description
             OR t.category IS DISTINCT FROM m.generated_category
             OR COALESCE(t.has_boleto, false) <> m.generated_has_boleto
             OR COALESCE(t.attachment_url, '') <> ''
             OR EXISTS (SELECT 1 FROM public.transaction_payments p WHERE p.transaction_id = t.id) THEN 'ALTERADA'
           WHEN t.due_date < d.today AND (p_action = 'END' OR t.id IS DISTINCT FROM p_open) THEN 'VENCIDA'
           WHEN t.due_date = d.today AND p_action = 'END' THEN 'VENCE_HOJE'
         END
    FROM public.recurring_bill_months m
    JOIN public.recurring_bills b ON b.id = m.recurring_bill_id
    JOIN public.transactions t ON t.store_id = m.store_id AND t.id = m.transaction_id
   CROSS JOIN (SELECT public._recurring_today() AS today) d
   WHERE m.recurring_bill_id = p_bill
     AND CASE p_action
           WHEN 'UPDATE' THEN m.month >= p_month AND (b.end_month IS NULL OR m.month <= b.end_month)
           WHEN 'END' THEN m.month > p_month
           ELSE false
         END
   ORDER BY m.month
$$;

-- Primeiro mês que a edição alcança. Conta aberta na tela já paga ou ajustada: começa no mês seguinte.
CREATE OR REPLACE FUNCTION public._recurring_update_start(p_bill public.recurring_bills, p_from date, p_open uuid)
RETURNS date LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_next_year date := make_date(EXTRACT(year FROM public._recurring_today())::integer + 1, 1, 1);
  v_reason text;
BEGIN
  IF NOT public._recurring_is_active(p_bill.start_month, p_bill.end_month) THEN
    RAISE EXCEPTION 'REGRA_ENCERRADA: esta conta fixa já foi encerrada.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._recurring_check_month(p_from);
  -- A regra guarda um só valor: um mês além de janeiro deixaria os anteriores nascerem já com o valor novo.
  IF p_from < p_bill.start_month OR p_from > p_bill.end_month OR p_from > GREATEST(v_next_year, p_bill.start_month) THEN
    RAISE EXCEPTION 'MES_INVALIDO: a mudança não pode começar neste mês.' USING ERRCODE = 'P0001';
  END IF;
  IF p_open IS NULL THEN RETURN p_from; END IF;
  SELECT p.kept_reason INTO v_reason FROM public._recurring_bill_plan(p_bill.id, 'UPDATE', p_from, p_open) p
   WHERE p.month = p_from AND p.transaction_id = p_open;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONTA_NAO_ENCONTRADA: esta conta não é mais deste mês da conta fixa.' USING ERRCODE = 'P0001';
  END IF;
  IF v_reason IS NOT NULL THEN RETURN (p_from + interval '1 month')::date; END IF;
  RETURN p_from;
END $$;

-- Auditoria, na mesma transação da ação (sem log, sem ação). admin_id = quem fez, mesmo sem ser admin da plataforma.
CREATE OR REPLACE FUNCTION public._recurring_audit(p_store uuid, p_action text, p_count integer, p_ids jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public._recurring_internal_only();
  INSERT INTO public.admin_audit_logs (admin_id, store_id, action, details)
  VALUES (auth.uid(), p_store, p_action, jsonb_build_object('count', p_count) || p_ids);
END $$;

-- 5) Criação das contas ----------------------------------------------------------------------------------------------
-- Um só comando: a conta só nasce para o mês realmente inserido. Quem chama já travou a loja e a regra.
CREATE OR REPLACE FUNCTION public._recurring_create_months(p_bill uuid, p_months date[])
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_n integer;
BEGIN
  PERFORM public._recurring_internal_only();
  WITH m AS (
    INSERT INTO public.recurring_bill_months (recurring_bill_id, month, store_id, transaction_id, generated_amount,
        generated_due_date, generated_description, generated_category, generated_has_boleto)
    SELECT b.id, x.month, b.store_id, gen_random_uuid(), b.amount,
           public._recurring_due_date(x.month, b.due_day), b.description, b.category, b.has_boleto
      FROM public.recurring_bills b CROSS JOIN unnest(p_months) AS x(month)
     WHERE b.id = p_bill
    ON CONFLICT (recurring_bill_id, month) DO NOTHING
    RETURNING *
  )
  INSERT INTO public.transactions (id, store_id, description, amount, type, category, date, due_date, status, has_boleto, account_type)
  SELECT m.transaction_id, m.store_id, m.generated_description, m.generated_amount, 'EXPENSE', m.generated_category,
         public._recurring_today(), m.generated_due_date, 'PENDING', m.generated_has_boleto, 'FIXED'
    FROM m;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- Gera o que falta de uma regra, do mês atual a dezembro. Usada ao salvar, pela tela e pelo job.
CREATE OR REPLACE FUNCTION public._generate_recurring_bill(p_bill uuid)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_store uuid;
  r public.recurring_bills;
BEGIN
  PERFORM public._recurring_internal_only();
  SELECT b.store_id INTO v_store FROM public.recurring_bills b WHERE b.id = p_bill;
  IF NOT FOUND THEN RETURN 0; END IF;
  r := public._recurring_lock_bill(v_store, p_bill);
  -- Relê depois da trava: a loja pode ter sido suspensa ou excluída enquanto esperava.
  IF NOT public._recurring_store_ok(v_store) OR NOT public._store_module_on(v_store, 'financial') THEN RETURN 0; END IF;
  RETURN public._recurring_create_months(p_bill, ARRAY(
    SELECT x FROM public._recurring_missing_months(p_bill, r.start_month, r.end_month,
                                                   EXTRACT(year FROM public._recurring_today())::integer) x));
END $$;

-- 6) Funções de usuário ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_recurring_bill(
  p_id uuid, p_description text, p_category text, p_amount numeric, p_due_day integer, p_has_boleto boolean,
  p_start_month date, p_end_month date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('create', true);
  v_month date := date_trunc('month', public._recurring_today()::timestamp)::date;
  v_replayed boolean := false;
  r public.recurring_bills;
BEGIN
  IF p_id IS NULL THEN RAISE EXCEPTION 'DADOS_INVALIDOS: falta o id do cadastro.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public._recurring_check_fields(p_description, p_category, p_amount, p_due_day, p_has_boleto);
  PERFORM public._recurring_check_month(p_start_month);
  IF p_end_month IS NOT NULL THEN PERFORM public._recurring_check_month(p_end_month); END IF;

  PERFORM 1 FROM public.stores s WHERE s.id = v_store FOR NO KEY UPDATE;
  SELECT * INTO r FROM public.recurring_bills b WHERE b.id = p_id;
  IF FOUND THEN
    -- Repetição: reconhecida antes das conferências de data, para não falhar se o mês virar entre as tentativas.
    -- Regra de outra loja recebe o mesmo erro de conteúdo diferente.
    v_replayed := true;
    IF r.store_id <> v_store
       OR (r.description, r.category, r.amount, r.due_day, r.has_boleto, r.start_month)
          IS DISTINCT FROM (btrim(p_description), p_category, p_amount, p_due_day, p_has_boleto, p_start_month)
       OR r.end_month IS DISTINCT FROM p_end_month THEN
      RAISE EXCEPTION 'ID_EM_USO: não foi possível salvar. Abra o cadastro de novo.' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF p_start_month < v_month THEN
      RAISE EXCEPTION 'MES_PASSADO: o início não pode ser antes do mês atual.' USING ERRCODE = 'P0001';
    END IF;
    IF p_start_month > (v_month + interval '12 months')::date THEN
      RAISE EXCEPTION 'MES_DISTANTE: o início pode ser até 12 meses à frente.' USING ERRCODE = 'P0001';
    END IF;
    IF p_end_month < p_start_month THEN
      RAISE EXCEPTION 'FIM_ANTES_DO_INICIO: o último mês não pode ser antes do início.' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) FROM public.recurring_bills b
         WHERE b.store_id = v_store AND public._recurring_is_active(b.start_month, b.end_month)) >= 100 THEN
      RAISE EXCEPTION 'LIMITE_REGRAS: a loja já tem 100 contas fixas ativas.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.recurring_bills (id, store_id, description, category, amount, due_day, has_boleto, start_month, end_month, created_by, updated_by)
    VALUES (p_id, v_store, btrim(p_description), p_category, p_amount, p_due_day, p_has_boleto, p_start_month, p_end_month, auth.uid(), auth.uid())
    ON CONFLICT (id) DO NOTHING
    RETURNING * INTO r;
    IF NOT FOUND THEN  -- outra loja gravou o mesmo id neste instante
      RAISE EXCEPTION 'ID_EM_USO: não foi possível salvar. Abra o cadastro de novo.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM public._generate_recurring_bill(p_id);
    IF public.is_platform_admin() THEN
      PERFORM public._recurring_audit(v_store, 'recurring_bill_create', count(*)::integer,
                jsonb_build_object('bill_ids', jsonb_build_array(p_id), 'transaction_ids', COALESCE(jsonb_agg(m.transaction_id), '[]'::jsonb)))
         FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id;
    END IF;
  END IF;
  RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', v_replayed, 'created',
    (SELECT count(*) FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id AND m.transaction_id IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION public.preview_recurring_bill_change(p_id uuid, p_action text, p_month date, p_open_transaction_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('preview', p_action IS DISTINCT FROM 'END');
  v_year integer := EXTRACT(year FROM public._recurring_today())::integer;
  v_start date;
  v_end date;
  v_change integer := 0;
  v_kept jsonb := '[]'::jsonb;
  r public.recurring_bills;
BEGIN
  SELECT * INTO r FROM public.recurring_bills b WHERE b.id = p_id AND b.store_id = v_store;
  IF NOT FOUND THEN RAISE EXCEPTION 'REGRA_NAO_ENCONTRADA: conta fixa não encontrada.' USING ERRCODE = 'P0001'; END IF;
  IF p_action = 'UPDATE' THEN
    v_start := public._recurring_update_start(r, p_month, p_open_transaction_id);
    v_end := r.end_month;
  ELSIF p_action = 'END' THEN
    PERFORM public._recurring_check_end(r, p_month);
    v_start := p_month;
    v_end := p_month;
  ELSE
    RAISE EXCEPTION 'DADOS_INVALIDOS: ação desconhecida.' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) FILTER (WHERE p.kept_reason IS NULL),
         COALESCE(jsonb_agg(jsonb_build_object('month', p.month, 'transaction_id', p.transaction_id, 'due_date', p.due_date, 'reason', p.kept_reason)
                            ORDER BY p.month) FILTER (WHERE p.kept_reason IS NOT NULL), '[]'::jsonb)
    INTO v_change, v_kept
    FROM public._recurring_bill_plan(p_id, p_action, v_start, p_open_transaction_id) p;
  RETURN jsonb_build_object(
    'version', r.version,
    'effective_month', CASE WHEN p_action = 'UPDATE' THEN v_start END,
    'shifted', p_action = 'UPDATE' AND v_start <> p_month,
    'updated', CASE WHEN p_action = 'UPDATE' THEN v_change ELSE 0 END,
    'removed', CASE WHEN p_action = 'END' THEN v_change ELSE 0 END,
    -- Encerrar com o módulo desligado não gera nada.
    'created', CASE WHEN public._store_module_on(v_store, 'financial')
                    THEN (SELECT count(*) FROM public._recurring_missing_months(p_id, r.start_month, v_end, v_year)) ELSE 0 END,
    'next_year', (SELECT count(*) FROM public._recurring_missing_months(p_id, r.start_month, v_end, v_year + 1)),
    'kept', v_kept);
END $$;

CREATE OR REPLACE FUNCTION public.update_recurring_bill(
  p_id uuid, p_request_id uuid, p_version integer, p_from_month date, p_description text, p_category text, p_amount numeric,
  p_due_day integer, p_has_boleto boolean, p_open_transaction_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('update', true);
  v_today date := public._recurring_today();
  v_year integer := EXTRACT(year FROM v_today)::integer;
  v_start date;
  v_created integer;
  v_updated integer;
  v_kept jsonb;
  v_ids uuid[];
  r public.recurring_bills;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'DADOS_INVALIDOS: falta o id da operação.' USING ERRCODE = 'P0001'; END IF;
  r := public._recurring_lock_bill(v_store, p_id);
  IF r.last_request_id = p_request_id THEN
    RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', true);
  END IF;
  IF p_version IS DISTINCT FROM r.version THEN
    RAISE EXCEPTION 'VERSAO_DIFERENTE: esta conta fixa mudou em outro aparelho.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._recurring_check_fields(p_description, p_category, p_amount, p_due_day, p_has_boleto);

  -- Trava as contas antes de conferir: a leitura seguinte já vê um pagamento que estava em andamento.
  PERFORM 1 FROM public.transactions t
   WHERE t.store_id = v_store
     AND t.id IN (SELECT m.transaction_id FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id)
   ORDER BY t.id FOR UPDATE;
  v_start := public._recurring_update_start(r, p_from_month, p_open_transaction_id);

  -- Meses que faltam antes da mudança nascem com o valor antigo; os demais, com o novo, no fim.
  v_created := public._recurring_create_months(p_id, ARRAY(
    SELECT x FROM public._recurring_missing_months(p_id, r.start_month, r.end_month, v_year) x WHERE x < v_start));

  SELECT array_agg(p.transaction_id) FILTER (WHERE p.kept_reason IS NULL),
         COALESCE(jsonb_agg(jsonb_build_object('month', p.month, 'transaction_id', p.transaction_id, 'due_date', p.due_date, 'reason', p.kept_reason)
                            ORDER BY p.month) FILTER (WHERE p.kept_reason IS NOT NULL), '[]'::jsonb)
    INTO v_ids, v_kept
    FROM public._recurring_bill_plan(p_id, 'UPDATE', v_start, p_open_transaction_id) p;

  UPDATE public.recurring_bills b
     SET description = btrim(p_description), category = p_category, amount = p_amount, due_day = p_due_day,
         has_boleto = p_has_boleto, version = b.version + 1, last_request_id = p_request_id, updated_by = auth.uid(), updated_at = now()
   WHERE b.id = p_id AND b.store_id = v_store
  RETURNING * INTO r;

  -- Conta e valores gerados juntos: sem isso, a próxima edição não reconheceria a conta como intacta.
  -- Se o novo dia já passou, a conta mantém a data.
  UPDATE public.recurring_bill_months m
     SET generated_amount = r.amount, generated_description = r.description, generated_category = r.category,
         generated_has_boleto = r.has_boleto,
         generated_due_date = CASE WHEN public._recurring_due_date(m.month, r.due_day) < v_today THEN m.generated_due_date
                                   ELSE public._recurring_due_date(m.month, r.due_day) END
   WHERE m.recurring_bill_id = p_id AND m.transaction_id = ANY (v_ids);
  UPDATE public.transactions t
     SET amount = m.generated_amount, description = m.generated_description, category = m.generated_category,
         has_boleto = m.generated_has_boleto, due_date = m.generated_due_date,
         status = CASE WHEN m.generated_due_date >= v_today THEN 'PENDING' ELSE t.status END
    FROM public.recurring_bill_months m
   WHERE m.recurring_bill_id = p_id AND m.transaction_id = ANY (v_ids) AND t.store_id = m.store_id AND t.id = m.transaction_id;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  v_created := v_created + public._generate_recurring_bill(p_id);
  IF public.is_platform_admin() THEN
    -- created_at = now(): só os meses criados nesta chamada.
    PERFORM public._recurring_audit(v_store, 'recurring_bill_update', v_updated + v_created,
      jsonb_build_object('bill_ids', jsonb_build_array(p_id), 'transaction_ids', COALESCE(to_jsonb(v_ids), '[]'::jsonb),
        'created_transaction_ids', (SELECT COALESCE(jsonb_agg(m.transaction_id), '[]'::jsonb) FROM public.recurring_bill_months m
                                     WHERE m.recurring_bill_id = p_id AND m.created_at = now())));
  END IF;
  RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', false, 'effective_month', v_start,
    'shifted', v_start <> p_from_month, 'updated', v_updated, 'created', v_created,
    'next_year', (SELECT count(*) FROM public._recurring_missing_months(p_id, r.start_month, r.end_month, v_year + 1)),
    'kept', v_kept);
END $$;

CREATE OR REPLACE FUNCTION public.end_recurring_bill(p_id uuid, p_request_id uuid, p_version integer, p_end_month date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('end', false);
  v_ids uuid[];
  v_removed integer;
  v_created integer;
  v_kept jsonb;
  r public.recurring_bills;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'DADOS_INVALIDOS: falta o id da operação.' USING ERRCODE = 'P0001'; END IF;
  r := public._recurring_lock_bill(v_store, p_id);
  IF r.last_request_id = p_request_id THEN
    RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', true);
  END IF;
  IF p_version IS DISTINCT FROM r.version THEN
    RAISE EXCEPTION 'VERSAO_DIFERENTE: esta conta fixa mudou em outro aparelho.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM public._recurring_check_end(r, p_end_month);

  UPDATE public.recurring_bills b
     SET end_month = p_end_month, version = b.version + 1, last_request_id = p_request_id, updated_by = auth.uid(), updated_at = now()
   WHERE b.id = p_id AND b.store_id = v_store
  RETURNING * INTO r;

  -- Comandos separados: em um só CTE, o gatilho de transactions mexeria na mesma linha (erro 27000).
  PERFORM 1 FROM public.transactions t
   WHERE t.store_id = v_store
     AND t.id IN (SELECT m.transaction_id FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id AND m.month > p_end_month)
   ORDER BY t.id FOR UPDATE;
  SELECT array_agg(p.transaction_id) FILTER (WHERE p.kept_reason IS NULL),
         COALESCE(jsonb_agg(jsonb_build_object('month', p.month, 'transaction_id', p.transaction_id, 'due_date', p.due_date, 'reason', p.kept_reason)
                            ORDER BY p.month) FILTER (WHERE p.kept_reason IS NOT NULL), '[]'::jsonb)
    INTO v_ids, v_kept
    FROM public._recurring_bill_plan(p_id, 'END', p_end_month, NULL) p;
  DELETE FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id AND m.transaction_id = ANY (v_ids);
  DELETE FROM public.transactions t WHERE t.store_id = v_store AND t.id = ANY (v_ids);
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  v_created := public._generate_recurring_bill(p_id);
  PERFORM public._recurring_audit(v_store, 'recurring_bill_end', v_removed,
    jsonb_build_object('bill_ids', jsonb_build_array(p_id), 'transaction_ids', COALESCE(to_jsonb(v_ids), '[]'::jsonb),
      'created_transaction_ids', (SELECT COALESCE(jsonb_agg(m.transaction_id), '[]'::jsonb) FROM public.recurring_bill_months m
                                   WHERE m.recurring_bill_id = p_id AND m.created_at = now())));

  RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', false, 'removed', v_removed,
    'created', v_created,
    'next_year', (SELECT count(*) FROM public._recurring_missing_months(p_id, r.start_month, r.end_month,
                                                                       EXTRACT(year FROM public._recurring_today())::integer + 1)),
    'kept', v_kept);
END $$;

-- Teto de 25 regras por chamada. more = true: falta continuar. Regra com erro é contada e não impede as outras.
CREATE OR REPLACE FUNCTION public.generate_my_recurring_bills()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('generate', true);
  v_year integer := EXTRACT(year FROM public._recurring_today())::integer;
  v_ids uuid[];
  v_id uuid;
  v_created integer := 0;
  v_failed integer := 0;
  v_n integer;
  v_done uuid[] := '{}';
BEGIN
  v_ids := ARRAY(
    SELECT b.id FROM public.recurring_bills b
     WHERE b.store_id = v_store
       AND EXISTS (SELECT 1 FROM public._recurring_missing_months(b.id, b.start_month, b.end_month, v_year))
     ORDER BY b.created_at, b.id LIMIT 26);
  FOREACH v_id IN ARRAY v_ids[1:25] LOOP
    BEGIN
      v_n := public._generate_recurring_bill(v_id);
      v_created := v_created + v_n;
      IF v_n > 0 THEN v_done := v_done || v_id; END IF;
    EXCEPTION WHEN others THEN
      v_failed := v_failed + 1;
      RAISE WARNING 'contas fixas: regra % falhou (%)', v_id, SQLSTATE;
    END;
  END LOOP;
  IF v_created > 0 AND public.is_platform_admin() THEN
    PERFORM public._recurring_audit(v_store, 'recurring_bill_generate', v_created,
      jsonb_build_object('bill_ids', to_jsonb(v_done), 'transaction_ids',
        (SELECT COALESCE(jsonb_agg(m.transaction_id), '[]'::jsonb) FROM public.recurring_bill_months m
          WHERE m.recurring_bill_id = ANY (v_done) AND m.created_at = now())));
  END IF;
  RETURN jsonb_build_object('created', v_created, 'processed', LEAST(cardinality(v_ids), 25), 'failed', v_failed,
    -- Sem avanço, não pede outra chamada: evita repetir para sempre quando todas falham.
    'more', cardinality(v_ids) > 25 AND v_created > 0);
END $$;

CREATE OR REPLACE FUNCTION public.create_recurring_bill_month(p_id uuid, p_month date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('month', true);
  v_created integer;
  r public.recurring_bills;
BEGIN
  PERFORM public._recurring_check_month(p_month);
  r := public._recurring_lock_bill(v_store, p_id);
  IF p_month < r.start_month OR p_month > r.end_month OR p_month > public._recurring_today() THEN
    RAISE EXCEPTION 'MES_FORA_DO_PERIODO: a conta deste mês não pode ser criada.' USING ERRCODE = 'P0001';
  END IF;
  v_created := public._recurring_create_months(p_id, ARRAY[p_month]);
  IF v_created > 0 AND public.is_platform_admin() THEN
    PERFORM public._recurring_audit(v_store, 'recurring_bill_month_create', v_created,
      jsonb_build_object('bill_ids', jsonb_build_array(p_id), 'transaction_ids',
        (SELECT jsonb_build_array(m.transaction_id) FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id AND m.month = p_month)));
  END IF;
  RETURN (SELECT jsonb_build_object('status', CASE WHEN v_created = 1 THEN 'created' ELSE 'already_handled' END,
                                    'month', m.month, 'transaction_id', m.transaction_id)
            FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id AND m.month = p_month);
END $$;

-- 7) Job -------------------------------------------------------------------------------------------------------------
-- Uma loja. O tratamento de erro fica aqui porque a procedure não pode ter COMMIT dentro de bloco com EXCEPTION.
CREATE OR REPLACE FUNCTION public._generate_store_recurring_bills(p_store uuid)
RETURNS TABLE (created integer, failures jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_year integer := EXTRACT(year FROM public._recurring_today())::integer;
  v_id uuid;
BEGIN
  IF session_user <> 'postgres' THEN
    RAISE EXCEPTION 'SEM_PERMISSAO: só o agendador gera as contas de todas as lojas.' USING ERRCODE = '42501';
  END IF;
  created := 0;
  failures := '[]'::jsonb;
  BEGIN
    -- Loja travada por outra operação não segura as demais: conta como falha e volta no dia seguinte.
    PERFORM set_config('lock_timeout', '5s', true);
    FOR v_id IN
      SELECT b.id FROM public.recurring_bills b
       WHERE b.store_id = p_store
         AND EXISTS (SELECT 1 FROM public._recurring_missing_months(b.id, b.start_month, b.end_month, v_year))
       ORDER BY b.created_at, b.id
    LOOP
      BEGIN
        created := created + public._generate_recurring_bill(v_id);
      EXCEPTION
      WHEN lock_not_available THEN  -- a loja está travada: esperar de novo a cada regra só atrasaria as outras lojas
        failures := failures || jsonb_build_object('bill', v_id, 'code', SQLSTATE);
        EXIT;
      WHEN others THEN
        failures := failures || jsonb_build_object('bill', v_id, 'code', SQLSTATE);
        RAISE WARNING 'contas fixas: loja %, regra % falhou (%)', p_store, v_id, SQLSTATE;
      END;
    END LOOP;
  EXCEPTION WHEN others THEN
    created := 0;
    failures := jsonb_build_array(jsonb_build_object('store', p_store, 'code', SQLSTATE));
    RAISE WARNING 'contas fixas: loja % falhou (%)', p_store, SQLSTATE;
  END;
  RETURN NEXT;
END $$;

-- Todas as lojas, com COMMIT por loja. Sem SECURITY DEFINER e sem SET: o Postgres não aceita COMMIT com eles.
-- Por isso, todo nome aqui é qualificado. A trava de sessão atravessa os COMMITs: uma segunda execução sai sem fazer nada.
-- Se a execução quebrar, a trava cai quando a conexão fecha (a do pg_cron fecha ao fim do job).
CREATE OR REPLACE PROCEDURE public.generate_due_recurring_bills()
LANGUAGE plpgsql AS $$
DECLARE
  v_run bigint;
  v_store uuid;
  v_created integer;
  v_failures jsonb;
BEGIN
  IF session_user <> 'postgres' THEN
    RAISE EXCEPTION 'SEM_PERMISSAO: só o agendador gera as contas de todas as lojas.' USING ERRCODE = '42501';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended('generate_due_recurring_bills', 0)) THEN
    RAISE NOTICE 'contas fixas: outra execução em andamento';
    RETURN;
  END IF;
  INSERT INTO public.recurring_bill_runs (run_date) VALUES (public._recurring_today()) RETURNING id INTO v_run;
  COMMIT;
  FOR v_store IN
    SELECT s.id FROM public.stores s
     WHERE public._recurring_store_ok(s.id) AND public._store_module_on(s.id, 'financial')
       AND EXISTS (SELECT 1 FROM public.recurring_bills b
                     CROSS JOIN LATERAL public._recurring_missing_months(b.id, b.start_month, b.end_month,
                       pg_catalog.date_part('year', public._recurring_today())::integer) x
                    WHERE b.store_id = s.id)
     ORDER BY s.id
  LOOP
    SELECT g.created, g.failures INTO v_created, v_failures FROM public._generate_store_recurring_bills(v_store) g;
    UPDATE public.recurring_bill_runs r
       SET stores = r.stores + 1, bills_created = r.bills_created + v_created,
           failed = r.failed + pg_catalog.jsonb_array_length(v_failures), failures = r.failures || v_failures
     WHERE r.id = v_run;
    COMMIT;
  END LOOP;
  UPDATE public.recurring_bill_runs r SET finished_at = pg_catalog.clock_timestamp() WHERE r.id = v_run;
  COMMIT;
  PERFORM pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended('generate_due_recurring_bills', 0));
END $$;

-- 8) Gatilhos --------------------------------------------------------------------------------------------------------
-- Conta excluída: a linha do mês fica, sem a conta, para ela não voltar.
CREATE OR REPLACE FUNCTION public.tg_recurring_unlink()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.recurring_bill_months m SET transaction_id = NULL, deleted_transaction_id = OLD.id
   WHERE m.store_id = OLD.store_id AND m.transaction_id = OLD.id;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS transactions_recurring_unlink ON public.transactions;
CREATE TRIGGER transactions_recurring_unlink BEFORE DELETE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.tg_recurring_unlink();

-- Registra a exclusão em lote (2 ou mais contas fixas no mesmo comando) e qualquer exclusão feita por admin da plataforma.
-- Encerrar e excluir loja apagam antes as linhas dos meses: não passam por aqui (cada um tem o próprio registro).
CREATE OR REPLACE FUNCTION public.tg_recurring_audit_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public._recurring_audit(m.store_id, 'recurring_bill_accounts_delete', count(*)::integer,
            jsonb_build_object('bill_ids', jsonb_agg(DISTINCT m.recurring_bill_id), 'transaction_ids', jsonb_agg(o.id)))
     FROM old_rows o
     JOIN public.recurring_bill_months m ON m.store_id = o.store_id AND m.deleted_transaction_id = o.id
    GROUP BY m.store_id
   HAVING count(*) > 1 OR public.is_platform_admin();
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS transactions_recurring_audit_delete ON public.transactions;
CREATE TRIGGER transactions_recurring_audit_delete AFTER DELETE ON public.transactions
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.tg_recurring_audit_delete();

-- Categoria renomeada. A tela troca o nome em todos os lançamentos da loja que usam o texto antigo, sem filtrar o tipo:
-- a regra e os valores gerados sempre acompanham, mesmo que outra categoria da loja mantenha o nome antigo (nomes podem
-- se repetir: sem unicidade no banco).
CREATE OR REPLACE FUNCTION public.tg_recurring_category_rename()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_bills uuid[];
BEGIN
  WITH u AS (
    UPDATE public.recurring_bills b SET category = NEW.name, version = b.version + 1, updated_at = now()
     WHERE b.store_id = OLD.store_id AND b.category = OLD.name
    RETURNING b.id
  )
  SELECT array_agg(u.id) INTO v_bills FROM u;
  UPDATE public.recurring_bill_months m SET generated_category = NEW.name
   WHERE m.store_id = OLD.store_id AND m.generated_category = OLD.name;
  IF v_bills IS NOT NULL AND public.is_platform_admin() THEN
    PERFORM public._recurring_audit(OLD.store_id, 'recurring_bill_category_rename', cardinality(v_bills),
      jsonb_build_object('bill_ids', to_jsonb(v_bills)));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS categories_recurring_rename ON public.categories;
CREATE TRIGGER categories_recurring_rename AFTER UPDATE OF name ON public.categories
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION public.tg_recurring_category_rename();

-- 9) Exclusão de loja ------------------------------------------------------------------------------------------------
-- Lista da 095 + as duas tabelas, antes de transactions (a FK aponta para ela).
CREATE OR REPLACE FUNCTION public._store_delete_tables()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT ARRAY['sale_items', 'quote_items', 'transaction_payments', 'recurring_bill_months', 'recurring_bills', 'transactions',
               'deliveries', 'production_orders', 'orders', 'stock_movements', 'stock_balances', 'warehouses', 'sales', 'quotes',
               'products', 'customers', 'suppliers', 'categories', 'category_groups', 'card_fees', 'simulations',
               'company_settings', 'store_modules', 'store_module_overrides', 'subscriptions', 'store_members',
               'terms_acceptances', 'custom_production_models']
$$;

-- Laço da 066 sobre a lista completa: cobre as tabelas novas e custom_production_models, que estava sem o gatilho.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY public._store_delete_tables() LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_deleted_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF store_id ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_deleted_store_guard()',
                   t || '_deleted_guard', t);
  END LOOP;
END $$;

-- 10) Permissões -----------------------------------------------------------------------------------------------------
-- O padrão do Supabase dá EXECUTE a anon, authenticated e service_role em função nova: tira de todas e devolve só as da tela.
REVOKE ALL ON FUNCTION
  public._recurring_today(), public._recurring_due_date(date, integer),
  public._recurring_missing_months(uuid, date, date, integer), public._recurring_is_active(date, date),
  public._recurring_store_ok(uuid), public._recurring_internal_only(), public._recurring_require(text, boolean),
  public._recurring_check_fields(text, text, numeric, integer, boolean), public._recurring_check_month(date),
  public._recurring_check_end(public.recurring_bills, date), public._recurring_lock_bill(uuid, uuid),
  public._recurring_bill_json(public.recurring_bills), public._recurring_bill_plan(uuid, text, date, uuid),
  public._recurring_update_start(public.recurring_bills, date, uuid), public._recurring_create_months(uuid, date[]),
  public._generate_recurring_bill(uuid), public._generate_store_recurring_bills(uuid),
  public.tg_recurring_unlink(), public.tg_recurring_category_rename(), public.tg_recurring_audit_delete(),
  public._recurring_audit(uuid, text, integer, jsonb),
  public.create_recurring_bill(uuid, text, text, numeric, integer, boolean, date, date),
  public.preview_recurring_bill_change(uuid, text, date, uuid),
  public.update_recurring_bill(uuid, uuid, integer, date, text, text, numeric, integer, boolean, uuid),
  public.end_recurring_bill(uuid, uuid, integer, date),
  public.generate_my_recurring_bills(), public.create_recurring_bill_month(uuid, date)
FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON PROCEDURE public.generate_due_recurring_bills() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.create_recurring_bill(uuid, text, text, numeric, integer, boolean, date, date),
  public.preview_recurring_bill_change(uuid, text, date, uuid),
  public.update_recurring_bill(uuid, uuid, integer, date, text, text, numeric, integer, boolean, uuid),
  public.end_recurring_bill(uuid, uuid, integer, date),
  public.generate_my_recurring_bills(), public.create_recurring_bill_month(uuid, date)
TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
