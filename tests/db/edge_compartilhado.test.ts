// Peças compartilhadas das Edge Functions (E01, E04, E07), sem banco.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeEqual } from '../../supabase/functions/_shared/safeEqual';
import { allow, allowGlobal, clientIp, clientKey } from '../../supabase/functions/_shared/rateLimit';
import { TELAS_VENDEDOR, telasPermitidas } from '../../supabase/functions/_shared/permissoes';

const lerAspas = (texto: string) => [...texto.matchAll(/'([A-Z_]+)'/g)].map(m => m[1]);

describe('E04: safeEqual', () => {
  it('iguais são aceitos; diferentes (mesmo tamanho, tamanho diferente, prefixo) são recusados', async () => {
    expect(await safeEqual('segredo-123', 'segredo-123')).toBe(true);
    expect(await safeEqual('segredo-123', 'segredo-124')).toBe(false);
    expect(await safeEqual('segredo', 'segredo-123')).toBe(false);
    expect(await safeEqual('segredo-123', 'segredo')).toBe(false);
  });

  it('vazio nunca passa, nem vazio contra vazio (falha fechada)', async () => {
    expect(await safeEqual('', '')).toBe(false);
    expect(await safeEqual('', 'segredo')).toBe(false);
    expect(await safeEqual('segredo', '')).toBe(false);
  });
});

describe('E01: IP do cliente e limite', () => {
  const req = (xff?: string) => new Request('http://local/x', { method: 'POST', headers: xff ? { 'x-forwarded-for': xff } : {} });

  it('usa o ÚLTIMO item do x-forwarded-for (o que o gateway acrescenta), nunca o primeiro forjado', () => {
    expect(clientIp(req('10.6.6.6, 203.0.113.50'))).toBe('203.0.113.50');
    expect(clientKey(req('1.2.3.4, 203.0.113.50'), 'manage-users')).toBe('manage-users:203.0.113.50');
  });

  it('sem cabeçalho, cai em "unknown"', () => {
    expect(clientIp(req())).toBe('unknown');
  });

  it('trocar o primeiro item não escapa do limite', () => {
    const chaves = [0, 1, 2, 3].map(i => clientKey(req(`9.9.9.${i}, 203.0.113.60`), 'r'));
    expect(new Set(chaves).size).toBe(1);
  });

  it('sem banco, o limite em memória conta: 2 por janela, o 3º é recusado', async () => {
    const chave = `teste-memoria-${Math.random()}`;
    expect(await allowGlobal(null, chave, 2, 60_000)).toBe(true);
    expect(await allowGlobal(null, chave, 2, 60_000)).toBe(true);
    expect(await allowGlobal(null, chave, 2, 60_000)).toBe(false);
  });

  it('se a RPC do banco falhar (ou lançar), usa o limite em memória sem derrubar a função', async () => {
    const chave = `teste-falha-${Math.random()}`;
    const falha = { rpc: async () => { throw new Error('rede caiu'); } };
    expect(await allowGlobal(falha, chave, 1, 60_000)).toBe(true);
    expect(await allowGlobal(falha, chave, 1, 60_000)).toBe(false);
    const erro = { rpc: async () => ({ data: null, error: { message: 'x' } }) };
    expect(await allowGlobal(erro, `${chave}-2`, 1, 60_000)).toBe(true);
  });

  it('a RPC decide quando responde booleano', async () => {
    const nega = { rpc: async () => ({ data: false, error: null }) };
    expect(await allowGlobal(nega, `global-${Math.random()}`, 99, 60_000)).toBe(false);
    const passa = { rpc: async () => ({ data: true, error: null }) };
    expect(await allowGlobal(passa, `global-${Math.random()}`, 1, 60_000)).toBe(true);
  });

  it('allow em memória respeita a janela', () => {
    const chave = `janela-${Math.random()}`;
    expect(allow(chave, 1, 60_000)).toBe(true);
    expect(allow(chave, 1, 60_000)).toBe(false);
  });
});

describe('E07: telas que o vendedor pode receber', () => {
  it('a lista branca é exatamente AppView menos as telas de dono/gerente e do painel do admin (lidas do app)', () => {
    const types = readFileSync(new URL('../../types.ts', import.meta.url), 'utf8');
    const modules = readFileSync(new URL('../../lib/modules.ts', import.meta.url), 'utf8');
    const appView = lerAspas(types.slice(types.indexOf('export type AppView'), types.indexOf(';', types.indexOf('export type AppView'))));
    const bloco = (nome: string) => {
      const i = modules.indexOf(`export const ${nome}`);
      return lerAspas(modules.slice(i, modules.indexOf(';', i)));
    };
    const excluir = new Set([...bloco('MANAGER_ONLY_VIEWS'), ...bloco('PLATFORM_ADMIN_VIEWS')]);
    const esperado = appView.filter(v => !excluir.has(v)).sort();
    expect(appView.length).toBeGreaterThan(10);
    expect([...TELAS_VENDEDOR].sort()).toEqual(esperado);
  });

  it('descarta telas fora da lista, valores que não são texto e repetidos', () => {
    expect(telasPermitidas(['SALES', 'SETTINGS', 'FOO', 'SALES', 42, null, 'DASHBOARD'])).toEqual(['SALES', 'DASHBOARD']);
    expect(telasPermitidas(['ADMIN_FINANCE', 'STORE_ADMIN', 'TEAM'])).toEqual([]);
  });
});
