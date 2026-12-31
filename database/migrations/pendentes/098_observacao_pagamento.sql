-- 098: observação do pagamento em transactions (pedido do dono, 31/12/2026).
-- Antes: a janela de pagamento tinha o campo "observação", mas não havia coluna e o texto se perdia.
-- Coluna payment_notes: texto, aceita nulo, até 1000 caracteres. Linhas existentes ficam nulas.
--
-- Conferido, sem ajuste necessário:
--   * RLS e grants de transactions são por linha e por tabela (059, 086): a coluna segue a mesma regra,
--     só dono e gerente da loja ativa leem e gravam; vendedor, entregador e anônimo não.
--   * create_sale (055, 060, 064) insere com lista de colunas: a observação fica nula. delete_sale (063) apaga a linha.
--   * Não há gatilho de auditoria em transactions; o único gatilho é a guarda de loja excluída (066).
--   * O push de conta vencida (054) lê colunas nomeadas: a observação não sai na notificação.
-- Aplicar antes de publicar o front que grava a coluna. Independente da 099. Idempotente.
--
-- >>> REVERTER (apaga as observações já gravadas; publicar antes o front que não grava a coluna)
-- BEGIN;
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_payment_notes_tamanho;
-- ALTER TABLE public.transactions DROP COLUMN IF EXISTS payment_notes;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
-- <<< REVERTER

BEGIN;

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS payment_notes text;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_payment_notes_tamanho;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_payment_notes_tamanho
  CHECK (payment_notes IS NULL OR char_length(payment_notes) <= 1000);

COMMENT ON COLUMN public.transactions.payment_notes IS 'Observação digitada na baixa do pagamento (até 1000 caracteres).';

-- O PostgREST só enxerga a coluna nova depois de recarregar o schema.
NOTIFY pgrst, 'reload schema';

COMMIT;
