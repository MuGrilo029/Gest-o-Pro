-- 097: apagar anexo órfão de Produção sob medida (bucket producao-anexos), validado no servidor.
-- Anexo órfão = arquivo enviado que nenhum pedido (production_orders.attachments) referencia, por exemplo
-- quando o pedido falha ao ser gravado depois do upload.
-- A função só apaga se:
--   1. o caminho começa com o store_id da loja ativa do usuário (<store_id>/<arquivo>), sem '..' nem barra invertida;
--   2. o usuário é dono ou gerente dessa loja (mesma regra de exclusão de anexos da 053/087);
--   3. nenhum production_orders de nenhuma loja referencia o caminho.
-- Devolve true se apagou; false se o anexo ainda está em uso (nada é apagado).
-- Erros: CAMINHO_INVALIDO, ANEXO_DE_OUTRA_LOJA, SEM_PERMISSAO.
-- SECURITY DEFINER para apagar em storage.objects sem depender de DELETE de usuário; as validações acima são o controle.
-- Idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public.apagar_anexo_orfao(p_path text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_store uuid := public.current_store_id();
BEGIN
  -- Só caminhos de storage (<store_id>/<arquivo>). Anexos antigos são URL http(s): têm ':' no primeiro segmento e são recusados.
  IF p_path IS NULL OR p_path = '' OR position('..' IN p_path) > 0 OR position('\' IN p_path) > 0
     OR split_part(p_path, '/', 1) LIKE '%:%' OR left(p_path, 1) = '/' THEN
    RAISE EXCEPTION 'CAMINHO_INVALIDO' USING ERRCODE = '22023';
  END IF;

  IF v_store IS NULL OR split_part(p_path, '/', 1) <> v_store::text OR split_part(p_path, '/', 2) = '' THEN
    RAISE EXCEPTION 'ANEXO_DE_OUTRA_LOJA' USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_store_manager(v_store) THEN
    RAISE EXCEPTION 'SEM_PERMISSAO' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.production_orders po WHERE p_path = ANY (po.attachments)) THEN
    RETURN false;
  END IF;

  DELETE FROM storage.objects
   WHERE bucket_id = 'producao-anexos'
     AND name = p_path
     AND (storage.foldername(name))[1] = v_store::text;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.apagar_anexo_orfao(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apagar_anexo_orfao(text) TO authenticated, service_role;

COMMIT;
