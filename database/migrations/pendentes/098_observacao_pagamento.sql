-- 098: observação do pagamento em transactions (pedido do dono, 31/12/2026).
-- Antes: a janela de pagamento tinha o campo "observação", mas não havia coluna e o texto se perdia.
-- Coluna payment_notes: texto, aceita nulo, até 500 caracteres. Linhas existentes ficam nulas.
--
-- Conferido, sem ajuste necessário:
--   * RLS e grants de transactions são por linha e por tabela (059, 086): a coluna segue a mesma regra,
--     só dono e gerente da loja ativa leem e gravam; vendedor, entregador e anônimo não.
--   * create_sale (055, 060, 064) insere com lista de colunas: a observação fica nula. delete_sale (063) apaga a linha.
--   * Não há gatilho de auditoria em transactions; o único gatilho é a guarda de loja excluída (066).
--   * O push de conta vencida (054) lê colunas nomeadas: a observação não sai na notificação.
-- Aplicar antes de publicar o front que grava a coluna. Independente da 099.
--
-- ATENÇÃO: o arquivo tem DUAS transações e não pode ser enviado dentro de uma só (nada de psql -1 nem de ferramenta que
-- envolva o arquivo em BEGIN/COMMIT). Numa transação única, o bloqueio total da etapa 1 duraria até o fim da varredura.
--   Etapa 1: cria a coluna e o CHECK com NOT VALID. Bloqueia a tabela por um instante e não lê as linhas; o limite já vale
--            para toda gravação nova.
--   Etapa 2: valida as linhas existentes sem impedir leitura nem gravação.
-- Se a espera pelo bloqueio passar de 5 s, a etapa falha com "lock timeout" e nada dela fica: rode o arquivo de novo.
-- Idempotente, inclusive se a primeira execução parar entre as duas etapas.
--
-- >>> REVERTER (apaga as observações já gravadas; publicar antes o front que não grava a coluna)
-- BEGIN;
-- SET LOCAL lock_timeout = '5s';
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_payment_notes_tamanho;
-- ALTER TABLE public.transactions DROP COLUMN IF EXISTS payment_notes;
-- NOTIFY pgrst, 'reload schema';
-- COMMIT;
-- <<< REVERTER

-- Etapa 1 -------------------------------------------------------------------------------------------------------
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS payment_notes text;

DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.transactions'::regclass AND conname = 'transactions_payment_notes_tamanho') THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_payment_notes_tamanho
      CHECK (payment_notes IS NULL OR char_length(payment_notes) <= 500) NOT VALID;
  END IF;
END
$check$;

COMMENT ON COLUMN public.transactions.payment_notes IS 'Observação digitada na baixa do pagamento (até 500 caracteres).';

-- O PostgREST só enxerga a coluna nova depois de recarregar o schema.
NOTIFY pgrst, 'reload schema';

COMMIT;

-- Etapa 2 -------------------------------------------------------------------------------------------------------
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.transactions VALIDATE CONSTRAINT transactions_payment_notes_tamanho;

COMMIT;
