// 095 (modelos sob medida no banco), 096 (gate custom_production em production_orders), 097 (apagar anexo órfão).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let admin: string, ownerA: string, managerA: string, sellerTudo: string, sellerPadrao: string, sellerSemVenda: string, entrA: string;
let ownerB: string, ownerC: string;
let storeA: string, storeB: string, storeC: string;
const RLS = /row-level security/;

beforeAll(async () => {
  t = await createTestDb();
  admin = await t.createUser('admin@teste.local', { platformAdmin: true });
  ownerA = await t.createUser('dono.a@teste.local');
  managerA = await t.createUser('gerente.a@teste.local');
  ownerB = await t.createUser('dono.b@teste.local');
  ownerC = await t.createUser('dono.c@teste.local');
  storeA = await t.createStore('Loja A', ownerA, { plan: 'avancado' });
  storeB = await t.createStore('Loja B', ownerB, { plan: 'avancado' });
  storeC = await t.createStore('Loja C', ownerC, { plan: 'crescimento' }); // tem production, não tem custom_production
  // Loja B: produção sob medida revogada por override (como uma revogação do admin).
  await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'custom_production', 'revoke', 'teste')`, [storeB]);
  await t.addMember(storeA, managerA, 'MANAGER');

  sellerTudo = await t.createUser('vend.tudo@teste.local');
  await t.addMember(storeA, sellerTudo, 'SELLER');
  await t.sql(`UPDATE public.store_members SET permissions = ARRAY['PRODUCTION']::text[] WHERE store_id = $1 AND user_id = $2`, [storeA, sellerTudo]);
  sellerPadrao = await t.createUser('vend.padrao@teste.local');
  await t.addMember(storeA, sellerPadrao, 'SELLER');
  sellerSemVenda = await t.createUser('vend.dashboard@teste.local');
  await t.addMember(storeA, sellerSemVenda, 'SELLER');
  await t.sql(`UPDATE public.store_members SET permissions = ARRAY['DASHBOARD']::text[] WHERE store_id = $1 AND user_id = $2`, [storeA, sellerSemVenda]);

  entrA = await t.createUser('entregador.a@teste.local');
  await t.sql(`INSERT INTO public.store_members (store_id, user_id, role) VALUES ($1, $2, 'ENTREGADOR')`, [storeA, entrA]);
  await t.sql(`UPDATE public.profiles SET active_store_id = $1 WHERE id = $2`, [storeA, entrA]);

  await t.sql(`INSERT INTO public.custom_production_models (id, store_id, name, status, version, content)
    VALUES ('m-a', $1, 'Sofá', 'PUBLICADO', 2, '{"description":"d","blocks":[]}'::jsonb)`, [storeA]);
}, 120_000);

afterAll(async () => { await t?.close(); });

describe('095: modelos sob medida', () => {
  it('dono lê e grava modelo da própria loja', async () => {
    const [novo] = await t.as(ownerA, `INSERT INTO public.custom_production_models (id, store_id, name, content) VALUES ('m-dono', $1, 'Sofá', '{"blocks":[]}'::jsonb) RETURNING id`, [storeA]);
    expect(novo.id).toBe('m-dono');
    const lidos = await t.as(ownerA, `SELECT id FROM public.custom_production_models WHERE store_id = $1 ORDER BY id`, [storeA]);
    expect(lidos.map((r: any) => r.id)).toEqual(['m-a', 'm-dono']);
  });

  it('gerente grava; vendedor com a tela PRODUCTION só lê', async () => {
    const [g] = await t.as(managerA, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-ger', $1, 'G') RETURNING id`, [storeA]);
    expect(g.id).toBe('m-ger');
    const lidos = await t.as(sellerTudo, `SELECT id FROM public.custom_production_models WHERE store_id = $1`, [storeA]);
    expect(lidos.length).toBe(3);
    expect(await t.fails(sellerTudo, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-v', $1, 'V')`, [storeA])).toMatch(RLS);
  });

  it('vendedor com permissão padrão (SALES, QUOTES) lê os modelos para PDV e Orçamentos, mas não grava', async () => {
    const lidos = await t.as(sellerPadrao, `SELECT id FROM public.custom_production_models WHERE store_id = $1 ORDER BY id`, [storeA]);
    expect(lidos.map((r: any) => r.id)).toEqual(['m-a', 'm-dono', 'm-ger']);
    expect(await t.fails(sellerPadrao, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-p', $1, 'P')`, [storeA])).toMatch(RLS);
    const upd = await t.as(sellerPadrao, `UPDATE public.custom_production_models SET name = 'X' WHERE id = 'm-a' RETURNING id`);
    expect(upd).toEqual([]);
  });

  it('vendedor só com DASHBOARD (sem PRODUCTION, SALES nem QUOTES) não lê nem grava modelos', async () => {
    const lidos = await t.as(sellerSemVenda, `SELECT id FROM public.custom_production_models WHERE store_id = $1`, [storeA]);
    expect(lidos).toEqual([]);
    expect(await t.fails(sellerSemVenda, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-p', $1, 'P')`, [storeA])).toMatch(RLS);
  });

  it('vendedor com a tela PRODUCTION não altera nem apaga (UPDATE e DELETE filtram 0 linhas)', async () => {
    const upd = await t.as(sellerTudo, `UPDATE public.custom_production_models SET name = 'X' WHERE id = 'm-a' RETURNING id`);
    expect(upd).toEqual([]);
    const del = await t.as(sellerTudo, `DELETE FROM public.custom_production_models WHERE id = 'm-a' RETURNING id`);
    expect(del).toEqual([]);
    const [{ name }] = await t.sql(`SELECT name FROM public.custom_production_models WHERE id = 'm-a'`);
    expect(name).toBe('Sofá');
  });

  it('entregador não lê modelos', async () => {
    expect(await t.as(entrA, `SELECT id FROM public.custom_production_models WHERE store_id = $1`, [storeA])).toEqual([]);
  });

  it('anônimo não lê nem grava', async () => {
    expect(await t.fails(null, `SELECT id FROM public.custom_production_models`)).toMatch(/permission denied/);
    expect(await t.fails(null, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-anon', $1, 'A')`, [storeA])).toMatch(/permission denied/);
  });

  it('dono de outra loja não lê nem grava na loja A', async () => {
    expect(await t.as(ownerB, `SELECT id FROM public.custom_production_models WHERE store_id = $1`, [storeA])).toEqual([]);
    expect(await t.fails(ownerB, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-x', $1, 'X')`, [storeA])).toMatch(RLS);
  });

  it('com custom_production revogado, o dono não grava modelo (gate no pode_gravar)', async () => {
    expect(await t.fails(ownerB, `INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-b', $1, 'B')`, [storeB])).toMatch(RLS);
  });

  it('o modelo publicado é o mesmo que volta ao ler (conteúdo em jsonb)', async () => {
    const [{ content, status, version }] = await t.as(ownerA, `SELECT content, status, version FROM public.custom_production_models WHERE id = 'm-a'`);
    expect(content).toEqual({ description: 'd', blocks: [] });
    expect([status, version]).toEqual(['PUBLICADO', 2]);
  });

  it('CHECK recusa status fora de RASCUNHO/PUBLICADO e versão menor que 1', async () => {
    expect(await t.fails(ownerA, `INSERT INTO public.custom_production_models (id, store_id, name, status) VALUES ('m-s', $1, 'S', 'OUTRO')`, [storeA])).toMatch(/check constraint/);
    expect(await t.fails(ownerA, `INSERT INTO public.custom_production_models (id, store_id, name, version) VALUES ('m-v0', $1, 'S', 0)`, [storeA])).toMatch(/check constraint/);
  });

  it('o mesmo id pode existir em duas lojas (chave é store_id + id)', async () => {
    // Preparação como superusuário: a loja C não tem custom_production, então o dono não gravaria por RLS.
    await t.sql(`INSERT INTO public.custom_production_models (id, store_id, name) VALUES ('m-a', $1, 'Igual')`, [storeC]);
    const rows = await t.sql(`SELECT store_id FROM public.custom_production_models WHERE id = 'm-a' ORDER BY store_id`);
    expect(rows.length).toBe(2);
  });
});

describe('096: gate custom_production em production_orders', () => {
  it('pedido comum (sem campos sob medida) segue com o gate production', async () => {
    const [p] = await t.as(ownerB, `INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'Mesa comum') RETURNING id`, [storeB]);
    expect(p.id).toBeTruthy();
  });

  it('pedido sob medida (prazo, valor, sinal ou anexo) é recusado sem custom_production', async () => {
    expect(await t.fails(ownerB, `INSERT INTO production_orders (store_id, item_name, total_value) VALUES ($1, 'Sob medida', 900)`, [storeB])).toMatch(RLS);
    expect(await t.fails(ownerB, `INSERT INTO production_orders (store_id, item_name, deadline) VALUES ($1, 'Sob medida', '2027-01-10')`, [storeB])).toMatch(RLS);
    expect(await t.fails(ownerB, `INSERT INTO production_orders (store_id, item_name, down_payment) VALUES ($1, 'Sob medida', 100)`, [storeB])).toMatch(RLS);
    expect(await t.fails(ownerB, `INSERT INTO production_orders (store_id, item_name, attachments) VALUES ($1, 'Sob medida', ARRAY[$2])`, [storeB, `${storeB}/a.jpg`])).toMatch(RLS);
  });

  it('pedido sob medida é aceito com custom_production ligado', async () => {
    const [p] = await t.as(ownerA, `INSERT INTO production_orders (store_id, item_name, total_value) VALUES ($1, 'Sob medida', 900) RETURNING id`, [storeA]);
    expect(p.id).toBeTruthy();
  });

  it('pedido sob medida existente não é alterado quando o módulo está desligado', async () => {
    await t.sql(`INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'Comum para 096')`, [storeA]);
    await t.sql(`INSERT INTO store_module_overrides (store_id, module_key, action, reason) VALUES ($1, 'custom_production', 'revoke', 'teste 096')`, [storeA]);
    try {
      const upd = await t.as(ownerA, `UPDATE production_orders SET status = 'COMPLETED' WHERE store_id = $1 AND total_value IS NOT NULL RETURNING id`, [storeA]);
      expect(upd).toEqual([]);
      const comum = await t.as(ownerA, `UPDATE production_orders SET status = 'COMPLETED' WHERE store_id = $1 AND total_value IS NULL RETURNING id`, [storeA]);
      expect(comum.length).toBeGreaterThan(0);
    } finally {
      await t.sql(`UPDATE store_module_overrides SET revoked_at = now() WHERE store_id = $1 AND reason = 'teste 096'`, [storeA]);
    }
  });
});

describe('097: apagar anexo órfão', () => {
  const up = (store: string, nome: string) => t.sql(`INSERT INTO storage.objects (bucket_id, name) VALUES ('producao-anexos', $1)`, [`${store}/${nome}`]);
  const existe = async (path: string) => (await t.sql(`SELECT 1 FROM storage.objects WHERE bucket_id = 'producao-anexos' AND name = $1`, [path])).length === 1;

  beforeAll(async () => {
    await up(storeA, 'orfao.jpg');
    await up(storeA, 'em-uso.jpg');
    await up(storeA, 'de-outro-seller.jpg');
    await up(storeB, 'da-loja-b.jpg');
    await t.sql(`INSERT INTO public.production_orders (store_id, item_name, total_value, attachments) VALUES ($1, 'Com anexo', 10, ARRAY[$2])`, [storeA, `${storeA}/em-uso.jpg`]);
  });

  it('dono apaga anexo da própria loja que nenhum pedido usa', async () => {
    const [{ 'apagar_anexo_orfao': ok }] = await t.as(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/orfao.jpg`]);
    expect(ok).toBe(true);
    expect(await existe(`${storeA}/orfao.jpg`)).toBe(false);
  });

  it('gerente também pode apagar', async () => {
    await up(storeA, 'orfao-gerente.jpg');
    const [{ apagar_anexo_orfao: ok }] = await t.as(managerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/orfao-gerente.jpg`]);
    expect(ok).toBe(true);
  });

  it('anexo ainda referenciado por um pedido não é apagado (devolve false)', async () => {
    const [{ apagar_anexo_orfao: ok }] = await t.as(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/em-uso.jpg`]);
    expect(ok).toBe(false);
    expect(await existe(`${storeA}/em-uso.jpg`)).toBe(true);
  });

  it('caminho de outra loja é recusado e nada é apagado', async () => {
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeB}/da-loja-b.jpg`])).toMatch(/ANEXO_DE_OUTRA_LOJA/);
    expect(await existe(`${storeB}/da-loja-b.jpg`)).toBe(true);
  });

  it('caminho com .. ou barra invertida é recusado (não sai da pasta da loja)', async () => {
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/../${storeB}/da-loja-b.jpg`])).toMatch(/CAMINHO_INVALIDO/);
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}\\..\\x.jpg`])).toMatch(/CAMINHO_INVALIDO/);
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [''])).toMatch(/CAMINHO_INVALIDO/);
  });

  it('caminho só com a pasta da loja (sem nome de arquivo) é recusado', async () => {
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/`])).toMatch(/ANEXO_DE_OUTRA_LOJA/);
  });

  it('vendedor (sem ser dono ou gerente) é recusado', async () => {
    await up(storeA, 'vendedor-tenta.jpg');
    expect(await t.fails(sellerTudo, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/vendedor-tenta.jpg`])).toMatch(/SEM_PERMISSAO/);
    expect(await existe(`${storeA}/vendedor-tenta.jpg`)).toBe(true);
  });

  it('anexo antigo com URL http(s) é recusado como CAMINHO_INVALIDO (a função só trata caminho de storage)', async () => {
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`https://exemplo.supabase.co/storage/v1/object/public/producao-anexos/${storeA}/antigo.jpg`])).toMatch(/CAMINHO_INVALIDO/);
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`http:${storeA}/antigo.jpg`])).toMatch(/CAMINHO_INVALIDO/);
    expect(await t.fails(ownerA, `SELECT public.apagar_anexo_orfao($1)`, [`/${storeA}/antigo.jpg`])).toMatch(/CAMINHO_INVALIDO/);
  });

  it('anônimo não executa a função', async () => {
    expect(await t.fails(null, `SELECT public.apagar_anexo_orfao($1)`, [`${storeA}/x.jpg`])).toMatch(/permission denied/);
  });
});
