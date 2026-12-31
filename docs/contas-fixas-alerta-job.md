# Contas fixas: aviso de rotina diária parada (item 11)

Situação: **definido aqui, não montado**. O job (`database/manual/099b_agendar_contas_fixas.sql.desligado`) continua desligado até o aviso funcionar.

## O que já existe na 099
Cada execução grava uma linha em `recurring_bill_runs`: início, fim, lojas, contas criadas, falhas (só ids e código).

## Consulta de saúde
Devolve uma linha; `alerta = true` pede aviso.

```sql
SELECT ultima.finished_at AS ultima_concluida,
       ultima.failed AS falhas,
       (ultima.finished_at IS NULL OR ultima.finished_at < now() - interval '26 hours' OR ultima.failed > 0) AS alerta
  FROM (SELECT 1) AS sempre
  LEFT JOIN LATERAL (SELECT finished_at, failed FROM public.recurring_bill_runs
                      WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1) AS ultima ON true;
```

Cobre: job nunca executado, parado, interrompido no meio e concluído com falhas.

## Como fica a verificação
- Roda **fora do pg_cron**, uma vez por dia, algumas horas depois das 00:15 de Brasília. Se o pg_cron parar, um aviso agendado nele pararia junto.
- Hoje só o `postgres` lê a tabela. Para não entregar a senha do banco a um serviço externo, a proposta é uma função só de leitura, com EXECUTE apenas para `service_role`, que devolve o resultado acima. Ela entra quando o canal for escolhido, com revisão da Segurança.
- Se a própria verificação não conseguir consultar o banco, isso também é alerta.

## Se o job parar de registrar execuções
A procedure usa uma trava para não rodar duas vezes ao mesmo tempo. Chamada à mão que termine em erro deixa a trava presa enquanto a conexão dela estiver aberta, e as seguintes saem sem fazer nada. Para achar a conexão: `SELECT pid FROM pg_locks WHERE locktype = 'advisory';` (confira que é ela antes de encerrar com `pg_terminate_backend`).

## Chamada manual do job
Só em **sessão dedicada** (conexão aberta para isso e fechada depois), nunca em conexão compartilhada ou de pool. Ao terminar, com sucesso ou erro, rodar na mesma sessão:

```sql
SELECT pg_advisory_unlock(hashtextextended('generate_due_recurring_bills', 0));
```

`false` com um aviso de que a trava não era sua é o esperado quando a execução terminou bem (a procedure já a soltou).

## Antes de ligar o 099b
Testar com o **pg_cron real** (não só no PGlite) se a conexão do job fecha e solta a trava, inclusive quando a execução termina em erro. Sem esse teste, o job não é ligado.

## Falta o dono decidir
Quem recebe e por qual canal (e-mail, WhatsApp ou outro).

## Antes disso
Conferir à mão com a consulta acima. Abrir a tela de contas fixas continua gerando o que falta, sem depender do job.
