import { describe, it, expect, vi } from 'vitest';
import { productImageProblem, PRODUCT_IMAGE_MAX_BYTES } from '../lib/productImage';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

const f = (name: string, type: string, size = 1000) => ({ name, type, size });

describe('productImageProblem (F04)', () => {
  it('aceita JPEG, PNG e WEBP', () => {
    expect(productImageProblem(f('a.jpg', 'image/jpeg'))).toBeNull();
    expect(productImageProblem(f('a.jpeg', 'image/jpeg'))).toBeNull();
    expect(productImageProblem(f('a.PNG', 'image/png'))).toBeNull();
    expect(productImageProblem(f('a.webp', 'image/webp'))).toBeNull();
  });

  it('recusa SVG, HTML e GIF, mesmo com extensão de imagem', () => {
    expect(productImageProblem(f('x.svg', 'image/svg+xml'))).not.toBeNull();
    expect(productImageProblem(f('x.html', 'text/html'))).not.toBeNull();
    expect(productImageProblem(f('x.png', 'text/html'))).not.toBeNull();
    expect(productImageProblem(f('x.gif', 'image/gif'))).not.toBeNull();
  });

  it('recusa extensão fora da lista quando o tipo não é informado', () => {
    expect(productImageProblem(f('x.exe', ''))).not.toBeNull();
    expect(productImageProblem(f('semextensao', ''))).not.toBeNull();
  });

  it('limite de 5 MB: no limite passa, acima recusa', () => {
    expect(productImageProblem(f('a.png', 'image/png', PRODUCT_IMAGE_MAX_BYTES))).toBeNull();
    expect(productImageProblem(f('a.png', 'image/png', PRODUCT_IMAGE_MAX_BYTES + 1))).toMatch(/5 MB/);
  });
});
