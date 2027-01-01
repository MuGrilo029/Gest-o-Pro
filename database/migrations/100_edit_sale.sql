-- 100: editar venda sem cancelar (pedido do dono, 01/01/2027). RPC edit_sale, numa transação só.
-- Antes: store.tsx e edit_sale_items (058) recusavam venda com variação; o financeiro não mudava na edição e o
-- cabeçalho era gravado numa segunda chamada.
-- Travas: venda, lançamentos e produtos (por id, como delete_sale). create_sale (064) trava os produtos na ordem do
-- carrinho: em concorrência rara o Postgres detecta o deadlock e desfaz uma das duas operações inteira; basta repetir.
-- Regras aprovadas pelo dono:
--   * estoque: só a diferença por (produto, variação); encomenda e serviço não mexem;
--   * financeiro: receita PAGA não muda. Só a diferença (total novo - anterior) vai para a última parcela em aberto
--     (PENDING ou LATE; redução maior que ela segue para a anterior; parcela zerada é apagada). Sem parcela em
--     aberto, cria uma pendente. Não consolida. Outros status não são tocados;
--   * itens e valor só mudam se o Financeiro confere com a venda: lançamentos PENDING/LATE/PAID somam o total e o
--     cabeçalho não indica mais pago do que eles. Senão (venda sem lançamento, lançamento apagado, criado à mão,
--     outro status), LOCKED: só nome e dados do cliente mudam;
--   * novo total abaixo do já pago: recusado;
--   * taxa de cartão já lançada fica como está;
--   * item entregue (ou em rota) e OS concluída ou em produção não são removidos nem reduzidos; encomenda já pedida
--     ou recebida também não. Registros pendentes (OS, entrega, encomenda) acompanham a diferença;
--   * só dono ou gerente, na loja ativa.
-- Aditiva: só cria a função. Não muda tabela, policy nem dado; edit_sale_items continua como está.
-- p_dry_run = true executa tudo e desfaz, devolvendo o mesmo resultado (prévia); não exige p_expected. A chamada
-- real envia p_expected = {total: total gravado, paid: 'paid' devolvido pela prévia}.
-- Erros de regra (P0001) trazem HINT: SALE_CHANGED, TOTAL_BELOW_PAID, NO_STOCK, LOCKED. Permissão: 42501.
-- Idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public.edit_sale(
  p_sale uuid, p_sale_data jsonb, p_items jsonb, p_expected jsonb, p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_data jsonb := COALESCE(p_sale_data, '{}'::jsonb);
  s public.sales%ROWTYPE;
  n public.sales%ROWTYPE;
  v_short text;
  m_orders boolean; m_production boolean; m_deliveries boolean;
  v_old jsonb; v_new jsonb := '[]'::jsonb;
  it jsonb; v_pid uuid; v_vid uuid; v_service boolean; v_by_order boolean; v_qty numeric; v_price numeric; v_key text;
  v_prod record;
  v_subtotal numeric := 0; v_total numeric; v_discount numeric;
  v_has_tx boolean; v_paid numeric; v_paid_ref numeric; v_open numeric; v_diff numeric; v_cut numeric;
  r record; d record; v_po uuid; v_left int; v_cut_qty int; v_delivery uuid;
  v_delivered boolean; v_ready text; v_ready_changed boolean; v_delivery_switched_on boolean;
  v_names text;
  v_used int[] := '{}'; v_ord int; v_flag boolean; v_old_flag boolean; v_new_key boolean;
  v_header_paid numeric; v_covered numeric; v_fin_ok boolean; v_changed boolean;
  v_due date;
  v_stock jsonb := '[]'::jsonb;
  v_warn text[] := '{}';
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Faça login para editar a venda.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO s FROM public.sales WHERE id = p_sale FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Venda não encontrada.' USING ERRCODE = 'P0002'; END IF;
  IF NOT COALESCE(public.is_store_manager(s.store_id), false) THEN
    RAISE EXCEPTION 'Apenas dono ou gerente pode editar a venda.' USING ERRCODE = '42501';
  END IF;
  IF public.current_store_id() IS DISTINCT FROM s.store_id THEN
    RAISE EXCEPTION 'Esta venda pertence a outra loja.' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Informe ao menos um item.';
  END IF;
  IF NOT COALESCE(p_dry_run, false) AND ((p_expected->>'total') IS NULL OR (p_expected->>'paid') IS NULL) THEN
    RAISE EXCEPTION 'Recarregue a venda antes de editar.' USING HINT = 'SALE_CHANGED';
  END IF;

  v_short := left(p_sale::text, 4);
  m_orders := public._store_module_on(s.store_id, 'orders');
  m_production := public._store_module_on(s.store_id, 'production');
  m_deliveries := public._store_module_on(s.store_id, 'deliveries');

  -- Itens atuais, no mesmo formato dos novos. k identifica o item; svc = não mexe em estoque e gera OS.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'product_id', si.product_id, 'variant_id', si.variant_id, 'variant_name', si.variant_name,
           'product_name', si.product_name, 'quantity', si.quantity, 'by_order', COALESCE(si.by_order, false),
           'specs', COALESCE(si.service_specs, ''), 'unit_price', si.unit_price, 'svc', x.svc,
           'k', COALESCE(si.product_id::text || '/' || COALESCE(si.variant_id::text, ''), 'n:' || si.product_name))), '[]'::jsonb)
    INTO v_old
    FROM public.sale_items si
   CROSS JOIN LATERAL (SELECT COALESCE(si.category, '') = 'Serviços' OR COALESCE(si.service_type, '') = 'INTERNAL' AS svc) x
   WHERE si.sale_id = p_sale;

  -- Itens novos: valida e normaliza.
  FOR it IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (it->>'quantity')::numeric;
    v_price := COALESCE((it->>'unit_price')::numeric, 0);
    IF v_qty IS NULL OR NOT public._is_finite(v_qty) OR v_qty <= 0 OR v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'A quantidade de cada item deve ser um inteiro maior que zero.';
    END IF;
    IF NOT public._is_finite(v_price) OR v_price < 0 THEN RAISE EXCEPTION 'Valores dos itens inválidos.'; END IF;
    v_subtotal := v_subtotal + v_qty * v_price;

    v_service := COALESCE(it->>'category', '') = 'Serviços' OR COALESCE(it->>'service_type', '') = 'INTERNAL';
    v_pid := NULLIF(it->>'product_id', '')::uuid;
    -- Serviço guarda o produto de origem, se for desta loja; nunca mexe em estoque.
    IF v_service AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = v_pid AND p.store_id = s.store_id) THEN v_pid := NULL; END IF;
    v_vid := NULLIF(it->>'variant_id', '')::uuid;
    v_key := COALESCE(v_pid::text || '/' || COALESCE(v_vid::text, ''), 'n:' || COALESCE(NULLIF(it->>'product_name', ''), 'Item sem nome'));
    -- Variação que ainda não estava neste item tem de ser do produto desta loja (serviço também, com ou sem estoque).
    IF v_vid IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_old) o WHERE o->>'k' = v_key AND o->>'variant_id' = v_vid::text)
       AND NOT EXISTS (
         SELECT 1 FROM public.products p
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.variants) = 'array' THEN p.variants ELSE '[]'::jsonb END) v
          WHERE p.id = v_pid AND p.store_id = s.store_id AND v->>'id' = v_vid::text) THEN
      RAISE EXCEPTION 'A variação escolhida não pertence ao produto.';
    END IF;
    IF v_pid IS NULL THEN v_vid := NULL; END IF;

    v_by_order := false;
    IF v_pid IS NOT NULL AND NOT v_service THEN
      SELECT p.quantity INTO v_prod FROM public.products p WHERE p.id = v_pid AND p.store_id = s.store_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Produto não pertence a esta loja.' USING ERRCODE = '42501'; END IF;
      v_new_key := NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_old) o WHERE o->>'k' = v_key);
      IF v_new_key THEN
        -- Inclusão: encomenda só com o módulo e sem saldo; o pedido do cliente não vale.
        v_by_order := m_orders AND COALESCE(v_prod.quantity, 0) <= 0;
      ELSE
        -- Cada linha herda de uma linha gravada do mesmo item; true só se o item já era encomenda.
        v_flag := (it->>'by_order')::boolean;
        SELECT o.ord, (o.v->>'by_order')::boolean INTO v_ord, v_old_flag
          FROM jsonb_array_elements(v_old) WITH ORDINALITY AS o(v, ord)
         WHERE o.v->>'k' = v_key AND o.ord <> ALL (v_used)
         ORDER BY (v_flag IS NULL OR (o.v->>'by_order')::boolean = v_flag) DESC, ((o.v->>'quantity')::int = v_qty) DESC, o.ord
         LIMIT 1;
        IF FOUND THEN v_used := v_used || v_ord; ELSE v_old_flag := false; END IF;
        v_by_order := COALESCE(v_flag, v_old_flag)
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_old) o WHERE o->>'k' = v_key AND (o->>'by_order')::boolean);
      END IF;
    END IF;

    v_new := v_new || jsonb_build_object(
      'product_id', v_pid, 'variant_id', v_vid, 'variant_name', NULLIF(it->>'variant_name', ''),
      'product_name', COALESCE(NULLIF(it->>'product_name', ''), 'Item sem nome'), 'quantity', v_qty::int,
      'by_order', v_by_order, 'specs', COALESCE(it->>'service_specs', ''), 'svc', v_service, 'k', v_key,
      'description', it->>'description', 'unit_price', v_price, 'category', COALESCE(NULLIF(it->>'category', ''), 'Geral'),
      'service_type', it->>'service_type', 'service_specs', it->>'service_specs', 'color', it->>'color');
  END LOOP;

  -- Item com linhas de estoque e de encomenda: não dá para passar unidades de uma para a outra forjando a flag.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT x.k,
             sum(x.quantity) FILTER (WHERE NOT x.by_order AND x.side = 0) AS old_s, sum(x.quantity) FILTER (WHERE NOT x.by_order AND x.side = 1) AS new_s,
             sum(x.quantity) FILTER (WHERE x.by_order AND x.side = 0) AS old_o, sum(x.quantity) FILTER (WHERE x.by_order AND x.side = 1) AS new_o
        FROM (SELECT 0 AS side, o.* FROM jsonb_to_recordset(v_old) AS o(k text, quantity int, by_order boolean)
              UNION ALL SELECT 1, e.* FROM jsonb_to_recordset(v_new) AS e(k text, quantity int, by_order boolean)) x
       GROUP BY x.k) g
     WHERE COALESCE(g.new_s, 0) < COALESCE(g.old_s, 0) AND COALESCE(g.new_o, 0) > COALESCE(g.old_o, 0) AND COALESCE(g.old_o, 0) > 0) THEN
    RAISE EXCEPTION 'Não é possível transformar unidades de estoque em encomenda.';
  END IF;

  -- Cabeçalho: campo ausente em p_sale_data mantém o valor gravado.
  n := s;
  IF v_data ? 'customer_name' THEN n.customer_name := COALESCE(NULLIF(btrim(v_data->>'customer_name'), ''), 'Cliente Final'); END IF;
  IF v_data ? 'customer_phone' THEN n.customer_phone := v_data->>'customer_phone'; END IF;
  IF v_data ? 'customer_address' THEN n.customer_address := v_data->>'customer_address'; END IF;
  IF v_data ? 'delivery_type' THEN n.delivery_type := COALESCE(v_data->>'delivery_type', 'PICKUP'); END IF;
  IF v_data ? 'delivery_date' THEN n.delivery_date := NULLIF(v_data->>'delivery_date', '')::date; END IF;
  IF v_data ? 'observations' THEN n.observations := v_data->>'observations'; END IF;
  IF v_data ? 'payment_method' THEN n.payment_method := v_data->>'payment_method'; END IF;
  IF v_data ? 'remaining_payment_method' THEN n.remaining_payment_method := v_data->>'remaining_payment_method'; END IF;
  IF NOT m_deliveries AND n.delivery_type IS DISTINCT FROM s.delivery_type THEN n.delivery_type := 'PICKUP'; END IF;

  v_discount := COALESCE((v_data->>'discount')::numeric, s.discount, 0);
  IF NOT public._is_finite(v_discount) OR v_discount < 0 OR v_discount > v_subtotal + 0.005 THEN
    RAISE EXCEPTION 'O desconto deve ficar entre 0 e o subtotal (%).', round(v_subtotal, 2);
  END IF;
  v_total := round(v_subtotal - v_discount, 2);
  IF v_data ? 'total' AND NOT COALESCE(abs((v_data->>'total')::numeric - v_total) <= 0.01, false) THEN
    RAISE EXCEPTION 'O total da venda não confere com os itens (calculado: %).', v_total;
  END IF;

  -- Financeiro: trava as receitas da venda (baixa simultânea espera a edição terminar).
  PERFORM 1 FROM public.transactions t WHERE t.sale_id = p_sale AND t.store_id = s.store_id FOR UPDATE;
  SELECT count(*) > 0,
         COALESCE(sum(t.amount) FILTER (WHERE upper(COALESCE(t.status, '')) = 'PAID'), 0),
         COALESCE(sum(t.amount) FILTER (WHERE upper(COALESCE(t.status, '')) IN ('PENDING', 'LATE', 'PAID')), 0)
    INTO v_has_tx, v_paid, v_covered
    FROM public.transactions t WHERE t.sale_id = p_sale AND t.store_id = s.store_id AND t.type = 'INCOME';

  -- Pago de referência: o maior entre os lançamentos pagos e o que o cabeçalho indica (recusa a mais, nunca a menos).
  v_header_paid := CASE
    WHEN s.payment_type = 'PARTIAL' THEN COALESCE(s.down_payment, 0)
         + CASE WHEN s.remaining_status = 'PAID' THEN COALESCE(s.remaining_amount, 0) ELSE 0 END
    ELSE CASE WHEN s.remaining_status = 'PENDING' THEN 0 ELSE s.total END
  END;
  v_paid_ref := GREATEST(v_paid, v_header_paid);
  v_fin_ok := v_has_tx AND abs(v_covered - s.total) <= 0.01 AND v_header_paid <= v_paid + 0.01;

  IF NOT COALESCE(p_dry_run, false) AND (
       NOT COALESCE(abs((p_expected->>'total')::numeric - s.total) <= 0.01, false)
       OR NOT COALESCE(abs((p_expected->>'paid')::numeric - v_paid_ref) <= 0.01, false)) THEN
    RAISE EXCEPTION 'A venda ou os pagamentos mudaram. Recarregue e edite de novo.' USING HINT = 'SALE_CHANGED';
  END IF;

  -- Itens ou desconto mudaram? Sem mudança, o valor gravado fica como está.
  v_changed := abs(v_discount - COALESCE(s.discount, 0)) > 0.005 OR
    (SELECT jsonb_agg(x ORDER BY x) FROM (SELECT jsonb_build_array(o->>'k', o->'quantity', o->'unit_price', o->>'specs', o->'by_order') AS x
                                            FROM jsonb_array_elements(v_old) o) a)
    IS DISTINCT FROM
    (SELECT jsonb_agg(x ORDER BY x) FROM (SELECT jsonb_build_array(e->>'k', e->'quantity', e->'unit_price', e->>'specs', e->'by_order') AS x
                                            FROM jsonb_array_elements(v_new) e) b);
  IF NOT v_changed THEN
    v_total := s.total;
    v_discount := COALESCE(s.discount, 0);
  ELSIF NOT v_fin_ok THEN
    RAISE EXCEPTION '%: só nome e dados do cliente podem ser editados.',
      CASE WHEN v_has_tx THEN 'O Financeiro desta venda não confere com ela' ELSE 'Esta venda não tem lançamento no Financeiro' END
      USING HINT = 'LOCKED';
  END IF;
  IF NOT v_fin_ok THEN v_warn := v_warn || 'Nesta venda só nome e dados do cliente podem ser editados.'::text; END IF;

  IF v_changed AND v_total < v_paid_ref - 0.005 THEN
    RAISE EXCEPTION 'O novo total (%) fica abaixo do que já foi pago (%).', v_total, round(v_paid_ref, 2)
      USING HINT = 'TOTAL_BELOW_PAID';
  END IF;
  v_open := round(v_total - v_paid_ref, 2);

  -- Estoque: só a diferença, por (produto, variação). delta > 0 sai; delta < 0 volta.
  FOR r IN
    WITH m AS (
      SELECT x.product_id, x.variant_id, x.variant_name, x.product_name, x.sign * x.quantity AS q
        FROM (SELECT o.*, -1 AS sign FROM jsonb_to_recordset(v_old)
                AS o(product_id uuid, variant_id uuid, variant_name text, product_name text, quantity int, by_order boolean, svc boolean)
              UNION ALL
              SELECT e.*, 1 FROM jsonb_to_recordset(v_new)
                AS e(product_id uuid, variant_id uuid, variant_name text, product_name text, quantity int, by_order boolean, svc boolean)) x
       WHERE x.product_id IS NOT NULL AND NOT x.by_order AND NOT x.svc
    )
    SELECT m.product_id, m.variant_id, max(m.variant_name) AS variant_name, max(m.product_name) AS product_name, sum(m.q)::int AS delta
      FROM m GROUP BY m.product_id, m.variant_id HAVING sum(m.q) <> 0
     -- Devoluções antes das saídas: trocar de variação no mesmo produto não acusa falta de estoque.
     ORDER BY m.product_id, sum(m.q), m.variant_id
  LOOP
    SELECT p.id, p.name, p.quantity, p.variants INTO v_prod FROM public.products p
     WHERE p.id = r.product_id AND p.store_id = s.store_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'O produto % não foi encontrado nesta loja: o estoque não pode ser ajustado.', r.product_name USING HINT = 'NO_STOCK';
    END IF;
    IF r.variant_id IS NULL AND r.delta > 0
       AND jsonb_array_length(CASE WHEN jsonb_typeof(v_prod.variants) = 'array' THEN v_prod.variants ELSE '[]'::jsonb END) > 0 THEN
      RAISE EXCEPTION 'Escolha a variação de %.', v_prod.name;
    END IF;

    IF r.delta > 0 AND COALESCE(v_prod.quantity, 0) < r.delta THEN
      RAISE EXCEPTION 'Estoque insuficiente para %: disponível %, necessário %.', v_prod.name, COALESCE(v_prod.quantity, 0), r.delta
        USING HINT = 'NO_STOCK';
    END IF;
    IF r.variant_id IS NOT NULL THEN
      SELECT COALESCE((v->>'quantity')::int, 0) AS q INTO d
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_prod.variants) = 'array' THEN v_prod.variants ELSE '[]'::jsonb END) v
       WHERE v->>'id' = r.variant_id::text;
      IF NOT FOUND THEN
        IF r.delta > 0 THEN
          RAISE EXCEPTION 'A variação % de % não existe mais.', COALESCE(r.variant_name, ''), v_prod.name USING HINT = 'NO_STOCK';
        END IF;
        v_warn := v_warn || ('Variação ' || COALESCE(r.variant_name, '') || ' não existe mais: devolvido só ao total de ' || v_prod.name || '.');
      ELSIF r.delta > 0 AND d.q < r.delta THEN
        RAISE EXCEPTION 'Estoque insuficiente para % (%): disponível %, necessário %.', v_prod.name, COALESCE(r.variant_name, ''), d.q, r.delta
          USING HINT = 'NO_STOCK';
      END IF;
    END IF;

    UPDATE public.products p
       SET quantity = COALESCE(p.quantity, 0) - r.delta,
           variants = CASE WHEN r.variant_id IS NULL OR jsonb_typeof(p.variants) IS DISTINCT FROM 'array' THEN p.variants
                           ELSE (SELECT COALESCE(jsonb_agg(CASE WHEN v->>'id' = r.variant_id::text
                                                       THEN jsonb_set(v, '{quantity}', to_jsonb(COALESCE((v->>'quantity')::int, 0) - r.delta))
                                                       ELSE v END ORDER BY ord), '[]'::jsonb)
                                   FROM jsonb_array_elements(p.variants) WITH ORDINALITY AS x(v, ord)) END
     WHERE p.id = r.product_id;
    INSERT INTO public.stock_movements (store_id, product_id, product_name, quantity, type, date, observations, user_id, variant_id, variant_name)
    VALUES (s.store_id, r.product_id, v_prod.name || COALESCE(' (' || NULLIF(r.variant_name, '') || ')', ''),
            -r.delta, CASE WHEN r.delta > 0 THEN 'SALE' ELSE 'RETURN' END, now(), 'Edição da venda #' || v_short,
            v_uid, r.variant_id, NULLIF(r.variant_name, ''));
    v_stock := v_stock || jsonb_build_object('product_id', r.product_id, 'variant_id', r.variant_id,
      'name', v_prod.name || COALESCE(' (' || NULLIF(r.variant_name, '') || ')', ''), 'delta', r.delta);
  END LOOP;

  v_delivery_switched_on := n.delivery_type = 'DELIVERY' AND s.delivery_type IS DISTINCT FROM 'DELIVERY';
  v_delivered := EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.sale_id = p_sale
                          AND dl.production_order_id IS NULL AND dl.status IN ('IN_ROUTE', 'DELIVERED'));

  IF s.delivery_type = 'DELIVERY' AND n.delivery_type IS DISTINCT FROM 'DELIVERY' THEN
    -- Itens das entregas que já saíram: o da OS, ou os itens prontos da venda.
    SELECT string_agg(DISTINCT x.name, ', ') INTO v_names
      FROM public.deliveries dl
      LEFT JOIN public.production_orders po ON po.id = dl.production_order_id
     CROSS JOIN LATERAL (
       SELECT po.item_name AS name WHERE dl.production_order_id IS NOT NULL
       UNION ALL
       SELECT o.product_name FROM jsonb_to_recordset(v_old) AS o(product_name text, by_order boolean, svc boolean)
        WHERE dl.production_order_id IS NULL AND NOT o.svc AND NOT o.by_order) x
     WHERE dl.sale_id = p_sale AND dl.status IN ('IN_ROUTE', 'DELIVERED');
    IF EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.sale_id = p_sale AND dl.status IN ('IN_ROUTE', 'DELIVERED')) THEN
      RAISE EXCEPTION 'Há entrega em rota ou concluída (%): não dá para mudar para retirada.', COALESCE(v_names, 'itens da venda')
        USING HINT = 'LOCKED';
    END IF;
    DELETE FROM public.deliveries dl WHERE dl.sale_id = p_sale AND dl.status = 'PENDING';
  END IF;

  -- Item que já saiu para entrega não diminui nem troca.
  IF v_delivered THEN
    SELECT string_agg(a.name, ', ' ORDER BY a.name) INTO v_names
      FROM (SELECT o.k, max(o.product_name) AS name, sum(o.quantity) AS q
              FROM jsonb_to_recordset(v_old) AS o(k text, product_name text, quantity int, svc boolean)
             WHERE NOT o.svc GROUP BY o.k) a
      LEFT JOIN (SELECT e.k, sum(e.quantity) AS q FROM jsonb_to_recordset(v_new) AS e(k text, quantity int, svc boolean)
                  WHERE NOT e.svc GROUP BY e.k) b ON b.k = a.k
     WHERE COALESCE(b.q, 0) < a.q;
    IF v_names IS NOT NULL THEN
      RAISE EXCEPTION 'Já entregue: %. Não é possível remover nem reduzir.', v_names USING HINT = 'LOCKED';
    END IF;
  END IF;

  -- Encomendas: acompanha a diferença dos itens por encomenda.
  FOR r IN
    WITH m AS (
      SELECT o.product_id, o.product_name, -o.quantity AS q FROM jsonb_to_recordset(v_old)
        AS o(product_id uuid, product_name text, quantity int, by_order boolean, svc boolean) WHERE o.by_order AND NOT o.svc
      UNION ALL
      SELECT e.product_id, e.product_name, e.quantity FROM jsonb_to_recordset(v_new)
        AS e(product_id uuid, product_name text, quantity int, by_order boolean, svc boolean) WHERE e.by_order AND NOT e.svc
    )
    SELECT m.product_id, max(m.product_name) AS product_name, sum(m.q)::int AS delta
      FROM m GROUP BY m.product_id HAVING sum(m.q) <> 0
  LOOP
    IF r.delta > 0 THEN
      SELECT o.id INTO v_po FROM public.orders o
       WHERE o.sale_id = p_sale AND o.product_id IS NOT DISTINCT FROM r.product_id AND o.status = 'PENDING'
       ORDER BY o.created_at DESC, o.id LIMIT 1 FOR UPDATE;
      IF FOUND THEN
        UPDATE public.orders SET quantity = quantity + r.delta WHERE id = v_po;
      ELSIF NOT m_orders THEN
        v_warn := v_warn || ('Módulo de Encomendas desligado: a encomenda de ' || r.product_name || ' não foi registrada.');
      ELSE
        INSERT INTO public.orders (store_id, sale_id, product_id, customer_name, product_name, quantity, date, status, notes)
        VALUES (s.store_id, p_sale, r.product_id, n.customer_name, r.product_name, r.delta, now(), 'PENDING', 'Encomenda de Venda #' || v_short);
      END IF;
    ELSE
      v_left := -r.delta;
      FOR d IN SELECT o.id, o.quantity FROM public.orders o
                WHERE o.sale_id = p_sale AND o.product_id IS NOT DISTINCT FROM r.product_id AND o.status = 'PENDING'
                ORDER BY o.created_at DESC, o.id FOR UPDATE
      LOOP
        EXIT WHEN v_left = 0;
        v_cut_qty := LEAST(v_left, d.quantity);
        IF v_cut_qty = d.quantity THEN DELETE FROM public.orders WHERE id = d.id;
        ELSE UPDATE public.orders SET quantity = quantity - v_cut_qty WHERE id = d.id; END IF;
        v_left := v_left - v_cut_qty;
      END LOOP;
      IF v_left > 0 AND EXISTS (SELECT 1 FROM public.orders o WHERE o.sale_id = p_sale
                                 AND o.product_id IS NOT DISTINCT FROM r.product_id AND o.status IN ('ORDERED', 'RECEIVED')) THEN
        RAISE EXCEPTION 'A encomenda de % já foi pedida ou recebida: não é possível reduzir.', r.product_name USING HINT = 'LOCKED';
      END IF;
    END IF;
  END LOOP;

  -- OS: acompanha a diferença dos serviços por (nome, especificação). Reduções antes dos aumentos.
  -- Só a especificação mudou (uma sai, uma entra, mesmo nome): atualiza a OS pendente e mantém anexos e prazo.
  FOR r IN
    WITH m AS (
      SELECT o.product_name, o.specs, -o.quantity AS q FROM jsonb_to_recordset(v_old)
        AS o(product_name text, specs text, quantity int, svc boolean) WHERE o.svc
      UNION ALL
      SELECT e.product_name, e.specs, e.quantity FROM jsonb_to_recordset(v_new)
        AS e(product_name text, specs text, quantity int, svc boolean) WHERE e.svc
    ), g AS (
      SELECT m.product_name, m.specs, sum(m.q)::int AS delta FROM m GROUP BY m.product_name, m.specs HAVING sum(m.q) <> 0
    )
    SELECT g.product_name, min(g.specs) FILTER (WHERE g.delta < 0) AS old_specs, min(g.specs) FILTER (WHERE g.delta > 0) AS new_specs
      FROM g GROUP BY g.product_name
    HAVING count(*) = 2 AND sum(g.delta) = 0
  LOOP
    UPDATE public.production_orders po SET specs = r.new_specs
     WHERE po.sale_id = p_sale AND po.item_name = r.product_name AND COALESCE(po.specs, '') = r.old_specs AND po.status = 'PENDING';
    IF FOUND THEN
      SELECT COALESCE(jsonb_agg(CASE WHEN (o->>'svc')::boolean AND o->>'product_name' = r.product_name AND o->>'specs' = r.old_specs
                                     THEN jsonb_set(o, '{specs}', to_jsonb(r.new_specs)) ELSE o END), '[]'::jsonb)
        INTO v_old FROM jsonb_array_elements(v_old) o;
    END IF;
  END LOOP;

  FOR r IN
    WITH m AS (
      SELECT o.product_name, o.specs, -o.quantity AS q FROM jsonb_to_recordset(v_old)
        AS o(product_name text, specs text, quantity int, svc boolean) WHERE o.svc
      UNION ALL
      SELECT e.product_name, e.specs, e.quantity FROM jsonb_to_recordset(v_new)
        AS e(product_name text, specs text, quantity int, svc boolean) WHERE e.svc
    )
    SELECT m.product_name, m.specs, sum(m.q)::int AS delta FROM m
     GROUP BY m.product_name, m.specs HAVING sum(m.q) <> 0 ORDER BY sum(m.q), m.product_name
  LOOP
    IF r.delta < 0 THEN
      v_left := -r.delta;
      FOR d IN SELECT po.id, po.quantity FROM public.production_orders po
                WHERE po.sale_id = p_sale AND po.item_name = r.product_name AND COALESCE(po.specs, '') = r.specs
                  AND po.status = 'PENDING'
                  AND NOT EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.production_order_id = po.id
                                   AND dl.status IN ('IN_ROUTE', 'DELIVERED'))
                ORDER BY po.created_at DESC, po.id FOR UPDATE
      LOOP
        EXIT WHEN v_left = 0;
        v_cut_qty := LEAST(v_left, d.quantity);
        IF v_cut_qty = d.quantity THEN
          DELETE FROM public.deliveries WHERE production_order_id = d.id;
          DELETE FROM public.production_orders WHERE id = d.id;
        ELSE
          UPDATE public.production_orders SET quantity = quantity - v_cut_qty WHERE id = d.id;
          UPDATE public.deliveries SET notes = 'Aguardando produção: ' || (d.quantity - v_cut_qty) || 'x ' || r.product_name
           WHERE production_order_id = d.id AND status = 'PENDING';
        END IF;
        v_left := v_left - v_cut_qty;
      END LOOP;
      -- Sobrou redução e existe OS do item que não é mais pendente (ou já saiu para entrega).
      IF v_left > 0 AND EXISTS (SELECT 1 FROM public.production_orders po WHERE po.sale_id = p_sale AND po.item_name = r.product_name) THEN
        RAISE EXCEPTION 'A produção de % já começou, terminou ou saiu para entrega: não é possível remover nem reduzir.', r.product_name
          USING HINT = 'LOCKED';
      END IF;
    ELSE
      SELECT po.id INTO v_po FROM public.production_orders po
       WHERE po.sale_id = p_sale AND po.item_name = r.product_name AND COALESCE(po.specs, '') = r.specs AND po.status = 'PENDING'
         AND NOT EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.production_order_id = po.id AND dl.status IN ('IN_ROUTE', 'DELIVERED'))
       ORDER BY po.created_at DESC, po.id LIMIT 1 FOR UPDATE;
      IF FOUND THEN
        UPDATE public.production_orders SET quantity = quantity + r.delta WHERE id = v_po;
        UPDATE public.deliveries dl SET notes = 'Aguardando produção: ' || po.quantity || 'x ' || r.product_name
          FROM public.production_orders po
         WHERE po.id = v_po AND dl.production_order_id = po.id AND dl.status = 'PENDING';
      ELSIF m_production THEN
        INSERT INTO public.production_orders (store_id, sale_id, customer_name, customer_phone, customer_address, item_name, specs, quantity, date, status)
        VALUES (s.store_id, p_sale, n.customer_name, n.customer_phone, n.customer_address, r.product_name, r.specs, r.delta, now(), 'PENDING')
        RETURNING id INTO v_po;
        IF n.delivery_type = 'DELIVERY' AND m_deliveries THEN
          INSERT INTO public.deliveries (store_id, sale_id, production_order_id, customer_name, address, date, status, notes, origin)
          VALUES (s.store_id, p_sale, v_po, n.customer_name, COALESCE(NULLIF(n.customer_address, ''), 'Endereço não informado'),
                  COALESCE(n.delivery_date, CURRENT_DATE), 'PENDING', 'Aguardando produção: ' || r.delta || 'x ' || r.product_name, 'PRODUCTION');
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Retirada virou entrega: as OS pendentes que já existiam ganham a entrega delas.
  IF v_delivery_switched_on AND m_deliveries THEN
    INSERT INTO public.deliveries (store_id, sale_id, production_order_id, customer_name, address, date, status, notes, origin)
    SELECT s.store_id, p_sale, po.id, n.customer_name, COALESCE(NULLIF(n.customer_address, ''), 'Endereço não informado'),
           COALESCE(n.delivery_date, CURRENT_DATE), 'PENDING', 'Aguardando produção: ' || po.quantity || 'x ' || po.item_name, 'PRODUCTION'
      FROM public.production_orders po
     WHERE po.sale_id = p_sale AND NOT EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.production_order_id = po.id);
  END IF;

  -- Entrega dos itens prontos (a que não é de OS).
  IF n.delivery_type = 'DELIVERY' AND m_deliveries THEN
    v_ready_changed := v_delivery_switched_on OR EXISTS (
      SELECT 1 FROM (
        SELECT o.k, o.product_name, -o.quantity AS q FROM jsonb_to_recordset(v_old)
          AS o(k text, product_name text, quantity int, by_order boolean, svc boolean) WHERE NOT o.svc AND NOT o.by_order
        UNION ALL
        SELECT e.k, e.product_name, e.quantity FROM jsonb_to_recordset(v_new)
          AS e(k text, product_name text, quantity int, by_order boolean, svc boolean) WHERE NOT e.svc AND NOT e.by_order
      ) m GROUP BY m.k, m.product_name HAVING sum(m.q) <> 0);

    IF v_ready_changed THEN
      SELECT dl.id INTO v_delivery FROM public.deliveries dl
       WHERE dl.sale_id = p_sale AND dl.production_order_id IS NULL AND dl.status = 'PENDING'
       ORDER BY dl.created_at, dl.id LIMIT 1 FOR UPDATE;

      IF v_delivered THEN
        -- Só o acréscimo vai para uma entrega pendente; o que já saiu não muda.
        SELECT string_agg(g.q || 'x ' || g.name, E'\n') INTO v_ready FROM (
          SELECT max(m.product_name) AS name, sum(m.q) AS q FROM (
            SELECT o.k, o.product_name, -o.quantity AS q FROM jsonb_to_recordset(v_old)
              AS o(k text, product_name text, quantity int, by_order boolean, svc boolean) WHERE NOT o.svc AND NOT o.by_order
            UNION ALL
            SELECT e.k, e.product_name, e.quantity FROM jsonb_to_recordset(v_new)
              AS e(k text, product_name text, quantity int, by_order boolean, svc boolean) WHERE NOT e.svc AND NOT e.by_order
          ) m GROUP BY m.k HAVING sum(m.q) > 0) g;
        IF v_ready IS NOT NULL THEN
          IF v_delivery IS NOT NULL THEN
            UPDATE public.deliveries SET notes = concat_ws(E'\n', NULLIF(notes, ''), v_ready) WHERE id = v_delivery;
          ELSE
            INSERT INTO public.deliveries (store_id, sale_id, customer_name, address, date, status, notes, origin)
            VALUES (s.store_id, p_sale, n.customer_name, COALESCE(NULLIF(n.customer_address, ''), 'Endereço não informado'),
                    COALESCE(n.delivery_date, CURRENT_DATE), 'PENDING', v_ready, 'SALES');
          END IF;
        END IF;
      ELSE
        -- Itens prontos da venda, mais os de encomenda já recebida.
        SELECT string_agg(e.quantity || 'x ' || e.product_name, E'\n') INTO v_ready
          FROM jsonb_to_recordset(v_new) AS e(product_id uuid, product_name text, quantity int, by_order boolean, svc boolean)
         WHERE NOT e.svc AND (NOT e.by_order OR EXISTS (SELECT 1 FROM public.orders o WHERE o.sale_id = p_sale
                               AND o.product_id IS NOT DISTINCT FROM e.product_id AND o.status = 'RECEIVED'));
        IF v_ready IS NULL THEN
          DELETE FROM public.deliveries WHERE sale_id = p_sale AND production_order_id IS NULL AND status = 'PENDING';
        ELSIF v_delivery IS NOT NULL THEN
          UPDATE public.deliveries SET notes = v_ready WHERE id = v_delivery;
          DELETE FROM public.deliveries WHERE sale_id = p_sale AND production_order_id IS NULL AND status = 'PENDING' AND id <> v_delivery;
        ELSIF EXISTS (SELECT 1 FROM public.deliveries dl WHERE dl.sale_id = p_sale AND dl.production_order_id IS NULL AND dl.status = 'CANCELED') THEN
          v_warn := v_warn || 'A entrega desta venda está cancelada e não foi recriada.'::text;
        ELSE
          INSERT INTO public.deliveries (store_id, sale_id, customer_name, address, date, status, notes, origin)
          VALUES (s.store_id, p_sale, n.customer_name, COALESCE(NULLIF(n.customer_address, ''), 'Endereço não informado'),
                  COALESCE(n.delivery_date, CURRENT_DATE), 'PENDING', v_ready, 'SALES');
        END IF;
      END IF;
    END IF;
  END IF;

  -- Dados do cliente nos registros ainda pendentes (só o que mudou).
  IF (n.customer_name, n.customer_phone, n.customer_address, n.delivery_date)
     IS DISTINCT FROM (s.customer_name, s.customer_phone, s.customer_address, s.delivery_date) THEN
    UPDATE public.deliveries SET
        customer_name = n.customer_name,
        address = CASE WHEN n.customer_address IS DISTINCT FROM s.customer_address
                       THEN COALESCE(NULLIF(n.customer_address, ''), 'Endereço não informado') ELSE address END,
        date = CASE WHEN n.delivery_date IS DISTINCT FROM s.delivery_date THEN COALESCE(n.delivery_date, date) ELSE date END
     WHERE sale_id = p_sale AND status = 'PENDING';
    UPDATE public.production_orders SET customer_name = n.customer_name, customer_phone = n.customer_phone, customer_address = n.customer_address
     WHERE sale_id = p_sale AND status = 'PENDING';
    UPDATE public.orders SET customer_name = n.customer_name WHERE sale_id = p_sale AND status = 'PENDING';
  END IF;

  DELETE FROM public.sale_items WHERE sale_id = p_sale;
  INSERT INTO public.sale_items (sale_id, store_id, product_id, product_name, description, quantity, unit_price, category,
    service_type, service_specs, color, variant_id, variant_name, by_order)
  SELECT p_sale, s.store_id, e.product_id, e.product_name, e.description, e.quantity, e.unit_price, e.category,
         e.service_type, e.service_specs, e.color, e.variant_id, e.variant_name, e.by_order
    FROM jsonb_to_recordset(v_new) AS e(product_id uuid, product_name text, description text, quantity int, unit_price numeric,
         category text, service_type text, service_specs text, color text, variant_id uuid, variant_name text, by_order boolean);

  -- Financeiro: parcelas pagas intactas; só a diferença do total mexe nas abertas, da última para a primeira.
  v_diff := round(v_total - s.total, 2);
  IF v_diff <> 0 THEN
    IF EXISTS (SELECT 1 FROM public.transactions t WHERE t.sale_id = p_sale AND t.store_id = s.store_id AND t.type = 'INCOME'
                AND upper(COALESCE(t.status, '')) IN ('PENDING', 'LATE')
                AND (COALESCE(t.paid_amount, 0) > 0
                     OR EXISTS (SELECT 1 FROM public.transaction_payments tp WHERE tp.transaction_id = t.id))) THEN
      RAISE EXCEPTION 'Há parcela com pagamento parcial registrado no formato antigo: ajuste pelo Financeiro.' USING HINT = 'LOCKED';
    END IF;

    v_cut := abs(v_diff);
    FOR d IN SELECT t.id, t.amount, t.has_boleto, t.attachment_url FROM public.transactions t
              WHERE t.sale_id = p_sale AND t.store_id = s.store_id AND t.type = 'INCOME' AND upper(COALESCE(t.status, '')) IN ('PENDING', 'LATE')
              ORDER BY t.due_date DESC NULLS LAST, t.created_at DESC, t.id DESC
    LOOP
      IF COALESCE(d.has_boleto, false) OR d.attachment_url IS NOT NULL THEN
        v_warn := v_warn || 'Uma parcela com boleto mudou de valor: confira o boleto.'::text;
      END IF;
      IF v_diff > 0 THEN
        UPDATE public.transactions SET amount = round(amount + v_diff, 2) WHERE id = d.id AND store_id = s.store_id;
        v_cut := 0;
      ELSIF v_cut >= d.amount - 0.005 THEN
        DELETE FROM public.transactions WHERE id = d.id AND store_id = s.store_id;
        v_cut := round(v_cut - d.amount, 2);
      ELSE
        UPDATE public.transactions SET amount = round(amount - v_cut, 2) WHERE id = d.id AND store_id = s.store_id;
        v_cut := 0;
      END IF;
      EXIT WHEN v_cut <= 0;
    END LOOP;

    -- Aumento sem parcela em aberto: cobrança pendente só da diferença.
    IF v_diff > 0 AND v_cut > 0 THEN
      v_due := COALESCE(NULLIF(v_data->>'due_date', '')::date, n.delivery_date, CURRENT_DATE);
      INSERT INTO public.transactions (store_id, sale_id, description, amount, type, category, date, due_date, status, payment_method)
      VALUES (s.store_id, p_sale, 'Restante Venda #' || v_short || ' - ' || n.customer_name,
              v_diff, 'INCOME', 'Vendas', s.date::date, v_due, 'PENDING', COALESCE(n.remaining_payment_method, n.payment_method));
    END IF;
  END IF;

  IF n.remaining_payment_method IS DISTINCT FROM s.remaining_payment_method THEN
    UPDATE public.transactions SET payment_method = n.remaining_payment_method
     WHERE sale_id = p_sale AND store_id = s.store_id AND type = 'INCOME' AND upper(COALESCE(status, '')) IN ('PENDING', 'LATE');
  END IF;
  IF n.customer_name IS DISTINCT FROM s.customer_name THEN
    UPDATE public.transactions SET description = replace(description, ' - ' || s.customer_name, ' - ' || n.customer_name)
     WHERE sale_id = p_sale AND store_id = s.store_id AND type = 'INCOME' AND upper(COALESCE(status, '')) IN ('PENDING', 'LATE');
  END IF;

  -- Cabeçalho da venda.
  IF NOT v_fin_ok THEN
    NULL; -- Financeiro não confere: os campos de pagamento ficam como estão.
  ELSIF v_open > 0.005 THEN
    IF s.payment_type IS DISTINCT FROM 'PARTIAL' THEN
      n.down_payment_method := COALESCE(s.down_payment_method, s.payment_method);
    END IF;
    n.payment_type := 'PARTIAL';
    n.down_payment := round(v_paid_ref, 2);
    n.remaining_amount := v_open;
    n.remaining_status := 'PENDING';
  ELSIF s.payment_type = 'PARTIAL' THEN
    n.down_payment := LEAST(COALESCE(s.down_payment, 0), v_total);
    n.remaining_amount := v_total - n.down_payment;
    n.remaining_status := 'PAID';
  ELSE
    n.down_payment := CASE WHEN COALESCE(s.down_payment, 0) > 0 THEN v_total ELSE 0 END;
    n.remaining_amount := 0;
    n.remaining_status := 'PAID';
  END IF;

  UPDATE public.sales SET
    customer_name = n.customer_name, customer_phone = n.customer_phone, customer_address = n.customer_address,
    delivery_type = n.delivery_type, delivery_date = n.delivery_date, observations = n.observations,
    payment_method = n.payment_method, remaining_payment_method = n.remaining_payment_method,
    down_payment_method = n.down_payment_method, total = v_total, discount = v_discount, payment_type = n.payment_type,
    down_payment = n.down_payment, remaining_amount = n.remaining_amount, remaining_status = n.remaining_status
   WHERE id = p_sale;

  v_result := jsonb_build_object('sale_id', p_sale, 'total', v_total, 'paid', round(v_paid_ref, 2), 'open', v_open,
    'stock', v_stock, 'warnings', (SELECT COALESCE(jsonb_agg(DISTINCT w), '[]'::jsonb) FROM unnest(v_warn) w));

  IF public.is_platform_admin() AND NOT COALESCE(p_dry_run, false) THEN
    PERFORM public.admin_log_audit(s.store_id, 'edit_sale',
      jsonb_build_object('sale_id', p_sale, 'total_antes', s.total, 'total', v_total, 'discount', v_discount, 'estoque', v_stock));
  END IF;

  -- Prévia: desfaz tudo o que o bloco gravou; as variáveis permanecem.
  IF COALESCE(p_dry_run, false) THEN
    RAISE EXCEPTION 'dry_run' USING ERRCODE = 'PDRY1';
  END IF;

  RETURN v_result;
EXCEPTION WHEN SQLSTATE 'PDRY1' THEN
  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.edit_sale(uuid, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_sale(uuid, jsonb, jsonb, jsonb, boolean) TO authenticated;

COMMIT;
