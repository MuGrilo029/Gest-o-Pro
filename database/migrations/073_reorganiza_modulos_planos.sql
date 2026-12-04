-- 073: reorganiza modulos por plano (decisao do dono, 27/11).
-- Crescimento perde Relatorios, Producao e Orcamentos (vao para o Avancado).
-- Inicio inalterado. Avancado e Trial mantem tudo. Custom acompanha o Crescimento.
-- Idempotente. Nao altera linhas de lojas; recalcula o cache de modulos das lojas com assinatura.

BEGIN;

-- Desliga os modulos que saem do Crescimento (e do legado custom).
UPDATE public.plan_modules
   SET enabled = false
 WHERE plan_key IN ('crescimento', 'custom')
   AND module_key IN ('reports', 'production', 'quotes');

-- Garante que Avancado e Trial tenham esses modulos ligados.
UPDATE public.plan_modules
   SET enabled = true
 WHERE plan_key IN ('avancado', 'trial')
   AND module_key IN ('reports', 'production', 'quotes');

-- Recalcula o cache das lojas com assinatura (servidor).
DO $r$
DECLARE
  rec record;
BEGIN
  FOR rec IN SELECT sb.store_id FROM public.subscriptions sb LOOP
    PERFORM public.apply_store_modules(rec.store_id);
  END LOOP;
END
$r$;

COMMIT;
