import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { previewPayments } from '../lib/saleEdit';

const root = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** Última migração que cria a edit_sale: é a versão que vale no banco. */
const migration = readdirSync(path.join(root, 'database/migrations')).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()
  .map(f => read(`database/migrations/${f}`)).filter(sql => /FUNCTION public\.edit_sale\(/.test(sql)).at(-1)!;
const warning = migration.match(/IF NOT v_fin_ok THEN v_warn := v_warn \|\| '([^']+)'/)?.[1] ?? '';

// A tela trava itens e desconto pelo texto do aviso: se a frase mudar no banco, a trava para de funcionar sem erro.
describe('aviso do edit_sale quando o Financeiro não confere', () => {
  it('a frase da migração trava itens e desconto na tela', () => {
    expect(warning).not.toBe('');
    expect(previewPayments({ sale_id: 's1', total: 200, paid: 200, open: 0, stock: [], warnings: [warning] })).toMatchObject({ itemsLocked: true, warnings: [warning] });
  });

  it.each(['e2e/support/supabaseMock.ts', 'tests/editarVenda.test.ts'])('%s simula a mesma frase', file => {
    expect(read(file)).toContain(`'${warning}'`);
  });
});
