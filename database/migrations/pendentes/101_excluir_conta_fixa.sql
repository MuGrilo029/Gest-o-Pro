-- 101: "apagar conta fixa" apaga a regra de verdade (pedido do dono, 01/01/2027).
--
-- PENDENTE: NÃO aplicar sem aprovação do dono e backup antes. Só arquivo: nenhum banco recebeu esta migração.
-- Requer 099. Aditiva: só cria a função. Não muda tabela, FK, gatilho, job nem end_recurring_bill. Idempotente.
--
-- delete_recurring_bill(p_id, p_request_id, p_version): dono ou gerente, na loja ativa. Vale para regra ativa,
-- encerrada ou cancelada.
--   Apaga: a regra, as linhas dos meses (em cascata) e as contas em aberto, intactas, com vencimento depois de hoje
--          (mesma classificação do encerrar: _recurring_bill_plan).
--   Mantém em transactions, sem vínculo: pagas, vencidas, as que vencem hoje, alteradas e com baixa parcial.
-- Resposta no formato de end_recurring_bill:
--   {bill, replayed:false, removed, created:0, next_year:0, kept:[{month, transaction_id, due_date, reason}]}
--   repetição do mesmo p_request_id: {bill:{id}, replayed:true}. Quem reconhece a repetição é a auditoria, porque a
--   regra já não existe.
--
-- Reversão (o que já foi apagado não volta):
--   DROP FUNCTION IF EXISTS public.delete_recurring_bill(uuid, uuid, integer); NOTIFY pgrst, 'reload schema';

BEGIN;

CREATE OR REPLACE FUNCTION public.delete_recurring_bill(p_id uuid, p_request_id uuid, p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_store uuid := public._recurring_require('delete', false);
  v_ids uuid[];
  v_kept_ids uuid[];
  v_kept jsonb;
  v_removed integer;
  r public.recurring_bills;
BEGIN
  IF p_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'DADOS_INVALIDOS: falta o id da operação.' USING ERRCODE = 'P0001';
  END IF;

  -- Loja e depois a regra, como em _recurring_lock_bill. Não dá para usá-la aqui: na repetição a regra já não existe.
  PERFORM 1 FROM public.stores s WHERE s.id = v_store FOR NO KEY UPDATE;
  SELECT * INTO r FROM public.recurring_bills b WHERE b.id = p_id AND b.store_id = v_store FOR UPDATE;
  IF NOT FOUND THEN
    -- Comando novo, depois da trava: enxerga a exclusão que acabou de ser confirmada por outra chamada.
    IF EXISTS (SELECT 1 FROM public.admin_audit_logs l
                WHERE l.store_id = v_store AND l.action = 'recurring_bill_delete'
                  AND l.details->>'request_id' = p_request_id::text
                  AND l.details->'bill_ids' = jsonb_build_array(p_id)) THEN
      RETURN jsonb_build_object('bill', jsonb_build_object('id', p_id), 'replayed', true);
    END IF;
    RAISE EXCEPTION 'REGRA_NAO_ENCONTRADA: conta fixa não encontrada.' USING ERRCODE = 'P0001';
  END IF;
  IF p_version IS DISTINCT FROM r.version THEN
    RAISE EXCEPTION 'VERSAO_DIFERENTE: esta conta fixa mudou em outro aparelho.' USING ERRCODE = 'P0001';
  END IF;

  -- Trava as contas antes de classificar: a leitura seguinte já vê um pagamento que estava em andamento.
  PERFORM 1 FROM public.transactions t
   WHERE t.store_id = v_store
     AND t.id IN (SELECT m.transaction_id FROM public.recurring_bill_months m WHERE m.recurring_bill_id = p_id)
   ORDER BY t.id FOR UPDATE;
  -- 'END' a partir de uma data anterior a qualquer regra: classifica todos os meses.
  SELECT array_agg(p.transaction_id) FILTER (WHERE p.kept_reason IS NULL),
         array_agg(p.transaction_id) FILTER (WHERE p.kept_reason IS NOT NULL),
         COALESCE(jsonb_agg(jsonb_build_object('month', p.month, 'transaction_id', p.transaction_id, 'due_date', p.due_date, 'reason', p.kept_reason)
                            ORDER BY p.month) FILTER (WHERE p.kept_reason IS NOT NULL), '[]'::jsonb)
    INTO v_ids, v_kept_ids, v_kept
    FROM public._recurring_bill_plan(p_id, 'END', DATE '1900-01-01', NULL) p;

  -- A regra primeiro (os meses saem em cascata): sem vínculo, os gatilhos de transactions não têm o que fazer.
  DELETE FROM public.recurring_bills b WHERE b.id = p_id AND b.store_id = v_store;
  DELETE FROM public.transactions t WHERE t.store_id = v_store AND t.id = ANY (v_ids);
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  PERFORM public._recurring_audit(v_store, 'recurring_bill_delete', v_removed,
    jsonb_build_object('request_id', p_request_id, 'bill_ids', jsonb_build_array(p_id),
      'transaction_ids', COALESCE(to_jsonb(v_ids), '[]'::jsonb),
      'kept_count', jsonb_array_length(v_kept), 'kept_transaction_ids', COALESCE(to_jsonb(v_kept_ids), '[]'::jsonb)));

  RETURN jsonb_build_object('bill', public._recurring_bill_json(r), 'replayed', false, 'removed', v_removed,
    'created', 0, 'next_year', 0, 'kept', v_kept);
END $$;

REVOKE ALL ON FUNCTION public.delete_recurring_bill(uuid, uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_recurring_bill(uuid, uuid, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
