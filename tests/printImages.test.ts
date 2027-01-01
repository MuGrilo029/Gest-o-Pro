// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('../contexts/StoreContext', () => ({ useStore: () => ({}) }));
vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { specsPhoto } from '../components/CustomProductionBoard';
import { waitForImages } from '../lib/printImages';

/** Imagem com o estado de carregamento controlado pelo teste (o jsdom não baixa imagem). */
const imagem = (root: HTMLElement, carregada: boolean) => {
  const img = document.createElement('img');
  const estado = { complete: carregada, naturalWidth: carregada ? 10 : 0 };
  Object.defineProperty(img, 'complete', { get: () => estado.complete });
  Object.defineProperty(img, 'naturalWidth', { get: () => estado.naturalWidth });
  root.appendChild(img);
  return (evento: 'load' | 'error') => {
    Object.assign(estado, { complete: true, naturalWidth: evento === 'load' ? 10 : 0 });
    img.dispatchEvent(new Event(evento));
  };
};

describe('espera das fotos antes de imprimir', () => {
  it('sem foto ou com tudo carregado, segue na hora', async () => {
    const root = document.createElement('div');
    expect(await waitForImages(root)).toBe(0);
    imagem(root, true);
    expect(await waitForImages(root)).toBe(0);
  });

  it('só termina depois da última foto e conta a que falhou', async () => {
    const root = document.createElement('div');
    const a = imagem(root, false);
    const b = imagem(root, false);
    const fim = vi.fn();
    const espera = waitForImages(root).then(n => { fim(); return n; });
    a('load');
    await new Promise(r => setTimeout(r, 20));
    expect(fim).not.toHaveBeenCalled();
    b('error');
    expect(await espera).toBe(1);
  });

  it('foto que nunca responde não prende a impressão além do prazo', async () => {
    const root = document.createElement('div');
    imagem(root, false);
    expect(await waitForImages(root, 20)).toBe(1);
  });
});

describe('foto de referência do serviço', () => {
  it('vem da ficha sob medida e da ficha antiga de estofado', () => {
    expect(specsPhoto(JSON.stringify({ custom: true, visualReference: 'https://x/a.png' }))).toBe('https://x/a.png');
    expect(specsPhoto(JSON.stringify({ model: 'Retrátil', visualReference: 'https://x/b.png' }))).toBe('https://x/b.png');
  });

  it.each([undefined, '', 'Marcenaria parceira, 80 cm', '80', 'null', '{"custom":true}', '{"visualReference":""}', '{"visualReference":5}'])('sem foto em %s', specs =>
    expect(specsPhoto(specs)).toBeUndefined());
});
