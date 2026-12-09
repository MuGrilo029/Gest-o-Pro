import { supabase } from './supabase';
import { fileExtension, storeFilePath } from './storagePath';

/**
 * Imagens de produto, logo e referência de OS: bucket `products` (público), arquivo em `{store_id}/…`.
 * Só JPEG, PNG e WEBP, até 5 MB. O nome do arquivo é gerado pelo app (storeFilePath), nunca o original.
 * O bucket recebe o mesmo limite pelo lado do Backend (allowed_mime_types e file_size_limit).
 */
export const PRODUCT_IMAGE_BUCKET = 'products';
export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const PRODUCT_IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp';

/** Mensagem de erro para o usuário, ou null se o arquivo pode ser enviado. */
export const productImageProblem = (file: { name: string; type?: string; size: number }): string | null => {
  const ext = fileExtension(file.name);
  if (!TYPES[ext]) return 'Envie uma imagem JPG, PNG ou WEBP.';
  if (file.type && !ALLOWED_MIME.includes(file.type)) return 'Envie uma imagem JPG, PNG ou WEBP.';
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) return 'A imagem passa de 5 MB. Reduza o tamanho e tente de novo.';
  return null;
};

/**
 * Envia a imagem para a pasta da loja e devolve a URL pública.
 * Lança Error com a mensagem para o usuário em caso de arquivo recusado ou falha do storage.
 */
export const uploadProductImage = async (
  storeId: string | null | undefined,
  file: File,
  prefix = '',
): Promise<string> => {
  const problem = productImageProblem(file);
  if (problem) throw new Error(problem);
  const ext = fileExtension(file.name);
  const path = storeFilePath(storeId, `arquivo.${ext}`, prefix);
  const { error } = await supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(path, file, { contentType: TYPES[ext] });
  if (error) throw new Error('Não foi possível enviar a imagem. Tente novamente.');
  const { data } = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
  return data.publicUrl;
};
