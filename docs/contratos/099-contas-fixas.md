# Contrato da 099: contas fixas por regra

Para o front. Desenho: versão 3.4. Chamadas por `supabase.rpc(nome, { parâmetros })`. A migração ainda não foi aplicada em nenhum banco.

## Regras gerais

- Nenhuma função recebe a loja: vale a loja ativa do usuário. Só dono e gerente chamam.
- Datas em texto `AAAA-MM-DD`. Meses sempre no dia 1 (`2027-01-01`).
- O "hoje" é o de Brasília, calculado no banco.
- Todas devolvem um objeto JSON. Erro vem em `error.message` no formato `CODIGO: texto em português`. Use o código, não o texto.
- Renomear categoria sempre atualiza a regra no banco (e a `version`) e o `generated_category`, mesmo se outra categoria da loja mantiver o nome antigo.
- `bill` é a regra atualizada: `id, description, category, amount, due_day, has_boleto, start_month, end_month, version, last_request_id, created_at, updated_at`.

## Leitura direta (SELECT)

- `recurring_bills`: as regras da loja ativa.
- `recurring_bill_months`: `recurring_bill_id, month, transaction_id, generated_amount, generated_due_date, generated_description, generated_category, generated_has_boleto, created_at, deleted_transaction_id` (este é só da auditoria; a tela não usa).
  - Linha com `transaction_id` nulo: conta **excluída** pelo lojista.
  - Mês dentro do período e sem linha: **não gerada** (até o mês atual) ou ainda não criada (ano seguinte).
  - `generated_due_date` é o vencimento a restaurar ao reabrir um boleto pago.
- Inserir, alterar e apagar direto nessas tabelas é recusado. Excluir uma conta continua sendo DELETE em `transactions`; o banco marca o mês sozinho.

## Funções

### `create_recurring_bill`
`p_id uuid, p_description text, p_category text, p_amount numeric, p_due_day int, p_has_boleto boolean, p_start_month date, p_end_month date = null`

Retorno: `{ bill, created, replayed }`. `created` = contas da regra que existem agora (0 se ela começa no ano que vem).
Repita com o **mesmo `p_id`** após queda de rede ou clique duplo: devolve `replayed: true` e não duplica.
Erros próprios: `MES_PASSADO`, `MES_DISTANTE` (mais de 12 meses à frente), `FIM_ANTES_DO_INICIO`, `LIMITE_REGRAS` (100 ativas), `ID_EM_USO` (mesmo id com outro conteúdo).

### `preview_recurring_bill_change`
`p_id uuid, p_action text, p_month date, p_open_transaction_id uuid = null`

Não grava nada.
- `p_action = 'UPDATE'`: `p_month` é o primeiro mês da mudança. Aceita `p_open_transaction_id`.
- `p_action = 'END'`: `p_month` é o novo último mês (nulo = sem fim).

Retorno: `{ version, effective_month, shifted, updated, removed, created, next_year, kept }`
- `next_year`: contas que nascerão em janeiro do ano que vem, já com a regra nova.
- `created`: contas do ano atual que faltam e serão criadas na hora.

### `update_recurring_bill`
`p_id uuid, p_request_id uuid, p_version int, p_from_month date, p_description text, p_category text, p_amount numeric, p_due_day int, p_has_boleto boolean, p_open_transaction_id uuid = null`

Envie todos os campos, mesmo os que não mudaram. `start_month` não é editável.
- `p_from_month`: de `start_month` até janeiro do ano que vem (ou até `start_month`, se for depois disso), e nunca depois do fim.
- `p_open_transaction_id`: a conta aberta na tela; `p_from_month` precisa ser o mês dela. Vencida e intacta: muda junto. Paga ou alterada: a mudança começa no mês seguinte (`shifted: true`).

Retorno: `{ bill, replayed, effective_month, shifted, updated, created, next_year, kept }`

### `end_recurring_bill`
`p_id uuid, p_request_id uuid, p_version int, p_end_month date`

`p_end_month` é o último mês com conta. Nulo tira o fim. **Cancelar**: envie o mês anterior a `start_month`.
Retorno: `{ bill, replayed, removed, created, next_year, kept }`

### `generate_my_recurring_bills`
Sem parâmetros. Gera o que falta na loja ativa, do mês atual a dezembro.
Retorno: `{ created, processed, failed, more }`
- **Teto: 25 regras por chamada.** Se `more` for `true`, falta continuar: chame de novo. Bastam 4 chamadas para 100 regras; pare em 5.
- Limite: 30 chamadas por minuto por usuário.

### `create_recurring_bill_month`
`p_id uuid, p_month date`

Cria a conta de um mês "Não gerada", de `start_month` até o mês atual (ou até o fim da regra). Ela nasce com o valor **atual** da regra.
Retorno: `{ status, month, transaction_id }`, com `status` = `created` ou `already_handled` (já existe, ou foi excluída; se excluída, `transaction_id` é nulo).
Erro próprio: `MES_FORA_DO_PERIODO`.

## `kept`: contas que não mudam
Lista de `{ month, transaction_id, due_date, reason }`, em ordem de mês. `reason`:
- `PAGA`: paga;
- `ALTERADA`: ajustada, com anexo ou paga em parte;
- `VENCIDA`: vencimento antes de hoje;
- `VENCE_HOJE`: só em encerrar.

## Repetição de editar e encerrar (`p_request_id`)
Crie um uuid por operação e guarde até receber resposta. Se ela se perder, repita com o **mesmo** `p_request_id`: o banco devolve `{ bill, replayed: true }`, sem as contagens. O banco lembra só a última operação de cada regra. Operação nova = uuid novo.

## Códigos de erro

| Código | Quando | O que a tela faz |
|---|---|---|
| `SEM_PERMISSAO` | não é dono nem gerente | esconder a ação |
| `LOJA_SEM_ACESSO` | sem loja ativa, ou loja suspensa, vencida ou excluída | fluxo atual de loja sem acesso |
| `MODULO_DESLIGADO` | Financeiro desligado. Não vale para encerrar ou antecipar; vale para adiar o fim | avisar |
| `DADOS_INVALIDOS` | campo vazio, fora do limite ou mês que não é dia 1 | mostrar o texto |
| `MES_PASSADO` | início antes do mês atual | oferecer o mês atual |
| `MES_DISTANTE` | início além de 12 meses | mostrar o texto |
| `FIM_ANTES_DO_INICIO` | fim antes do início (exceto cancelar) | mostrar o texto |
| `MES_INVALIDO` | mês da edição fora do permitido | mostrar o texto |
| `MES_FORA_DO_PERIODO` | mês não pode ser criado à mão | recarregar |
| `LIMITE_REGRAS` | já há 100 regras ativas | mostrar o texto |
| `ID_EM_USO` | id já usado com outro conteúdo | recarregar; novo id |
| `REGRA_NAO_ENCONTRADA` | não existe na loja ativa | recarregar |
| `REGRA_ENCERRADA` | encerrada ou cancelada não muda mais | recarregar |
| `VERSAO_DIFERENTE` | mudou em outro aparelho | recarregar e mostrar o valor novo |
| `CONTA_NAO_ENCONTRADA` | a conta aberta não é desse mês da regra, ou foi excluída | recarregar |
| `MUITAS_CHAMADAS` | limite por minuto | esperar e tentar de novo |

Limites: descrição até 200 caracteres, categoria até 120, valor maior que 0 até 9.999.999,99 com 2 casas, dia de 1 a 31.

## Prévia do cadastro
É calculada na tela, sem chamar o banco. Use os casos de `tests/fixtures/contasFixasDatas.json`, os mesmos dos testes do banco.
