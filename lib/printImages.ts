/** Espera máxima por fotos antes de imprimir. Passado o prazo, imprime com o que já chegou. */
export const PRINT_IMAGES_TIMEOUT_MS = 10_000;

const settled = (img: HTMLImageElement) =>
  img.complete ? Promise.resolve() : new Promise<void>(resolve => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => resolve(), { once: true });
  });

/**
 * window.print() não espera imagem: a que ainda está baixando sai em branco no papel.
 * Espera todas as imagens de `root` abrirem ou falharem e devolve quantas não abriram.
 */
export const waitForImages = async (root: ParentNode, timeoutMs = PRINT_IMAGES_TIMEOUT_MS): Promise<number> => {
  const images = Array.from(root.querySelectorAll('img'));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([Promise.all(images.map(settled)), deadline]);
  clearTimeout(timer);
  return images.filter(img => !img.complete || img.naturalWidth === 0).length;
};
