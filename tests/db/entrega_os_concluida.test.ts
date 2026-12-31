// Quem conclui a OS consegue criar e apagar a entrega? Regras em vigor: 053, 083 e 088.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let t: TestDb;
let store: string;
const quem: Record<string, string> = {};
const RLS = /row-level security/;

beforeAll(async () => {
  t = await createTestDb();
  quem.dono = await t.createUser('dono@teste.local');
  store = await t.createStore('Loja', quem.dono, { plan: 'avancado' });
  quem.gerente = await t.createUser('gerente@teste.local');
  await t.addMember(store, quem.gerente, 'MANAGER');
  for (const [nome, telas] of [['producao', ['PRODUCTION']], ['producaoEntregas', ['PRODUCTION', 'DELIVERIES']], ['producaoEncomendas', ['PRODUCTION', 'ORDERS']]] as const) {
    quem[nome] = await t.createUser(`${nome}@teste.local`);
    await t.addMember(store, quem[nome], 'SELLER');
    await t.sql(`UPDATE store_members SET permissions = $3::text[] WHERE store_id = $1 AND user_id = $2`, [store, quem[nome], telas]);
  }
}, 120_000);
afterAll(async () => { await t?.close(); });

const novaOs = async () => (await t.sql(`INSERT INTO production_orders (store_id, item_name) VALUES ($1, 'Mesa') RETURNING id`, [store]))[0].id;
// Como o app: id da entrega = id da OS, sem store_id (vem do padrão da coluna).
const criar = (who: string, os: string) =>
  t.as(who, `INSERT INTO deliveries (id, production_order_id, customer_name, status, origin) VALUES ($1, $1, 'C', 'PENDING', 'PRODUCTION')`, [os]);
const concluir = (who: string, os: string) => t.as(who, `UPDATE production_orders SET status = 'COMPLETED' WHERE id = $1 RETURNING id`, [os]);
const apagar = (who: string, os: string) => t.as(who, `DELETE FROM deliveries WHERE id = $1 AND status = 'PENDING' RETURNING id`, [os]);

describe('entrega da OS concluída, por papel', () => {
  it.each(['dono', 'gerente'])('%s conclui, cria e apaga', async nome => {
    const os = await novaOs();
    await criar(quem[nome], os);
    expect(await concluir(quem[nome], os)).toHaveLength(1);
    expect(await t.sql(`SELECT store_id FROM deliveries WHERE id = $1`, [os])).toEqual([{ store_id: store }]);
    expect(await apagar(quem[nome], os)).toHaveLength(1);
  });

  it.each(['producaoEntregas', 'producaoEncomendas'])('vendedor %s conclui e cria, mas não apaga (sem erro)', async nome => {
    const os = await novaOs();
    await criar(quem[nome], os);
    expect(await concluir(quem[nome], os)).toHaveLength(1);
    expect(await apagar(quem[nome], os)).toHaveLength(0);
  });

  it('vendedor só com Produção altera a OS, mas o banco recusa a entrega', async () => {
    const os = await novaOs();
    await expect(criar(quem.producao, os)).rejects.toThrow(RLS);
    expect(await concluir(quem.producao, os)).toHaveLength(1);
  });

  it('a chave primária recusa a segunda entrega da mesma OS', async () => {
    const os = await novaOs();
    await criar(quem.dono, os);
    await expect(criar(quem.gerente, os)).rejects.toThrow(/duplicate key/);
  });
});
