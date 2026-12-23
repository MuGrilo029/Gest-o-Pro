-- 091: conta apagada não deixa pedido pendurado na fila do admin.
-- Antes: ao apagar o login, o FK anulava user_id e o gatilho só trocava e-mail/nome; o status
-- ficava 'pending', então o pedido aparecia na fila sem conta (aprovar dava CONTA_INEXISTENTE).
-- Agora: pedido pendente de conta apagada vira 'refused' (motivo 'conta apagada'), sem e-mail nem nome.
-- Depende de 090. Idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public._signup_request_anonymize()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $function$
BEGIN
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS NULL THEN
    NEW.email := 'conta-apagada';
    NEW.full_name := NULL;
    IF NEW.status = 'pending' THEN
      NEW.status := 'refused';
      NEW.decided_at := coalesce(NEW.decided_at, now());
      NEW.reason := coalesce(NEW.reason, 'conta apagada');
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._signup_request_anonymize() FROM PUBLIC, anon, authenticated;

-- Pedidos já órfãos (conta apagada antes desta correção) saem da fila.
UPDATE public.signup_requests
   SET status = 'refused', decided_at = coalesce(decided_at, now()), reason = coalesce(reason, 'conta apagada')
 WHERE user_id IS NULL AND status = 'pending';

COMMIT;
