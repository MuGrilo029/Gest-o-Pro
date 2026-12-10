// Diagnóstico (só leitura): compara as policies (pg_policies) produzidas pelas migrações com um retrato do banco
// real (policies.json: [{schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check}]).
// Uso: node tests/db/compara_policies.mjs <caminho/policies.json>
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { loadSchema } from './load.mjs';

const arq = process.argv[2];
if (!arq) { console.log('Uso: node tests/db/compara_policies.mjs <policies.json>'); process.exit(2); }
const norm = s => (s ?? '').replace(/\s+/g, ' ').trim();
const key = p => `${p.schemaname}.${p.tablename}.${p.policyname}`;
const sig = p => [p.permissive, norm(String(p.roles)).replace(/[{}"]/g, ''), p.cmd, norm(p.qual), norm(p.with_check)].join(' | ');
const real = new Map(JSON.parse(readFileSync(arq, 'utf8')).map(p => [key(p), p]));
const schemas = [...new Set([...real.values()].map(p => p.schemaname))];

const db = await PGlite.create();
await loadSchema(db, {});
const { rows } = await db.query(`SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
                                   FROM pg_policies WHERE schemaname = ANY($1)`, [schemas]);
await db.close();
const repo = new Map(rows.map(p => [key(p), p]));
const out = { iguais: 0, diferentes: [], so_no_banco: [], so_no_repo: [] };
for (const [k, r] of repo) {
  const b = real.get(k);
  if (!b) out.so_no_repo.push(k);
  else if (sig(b) !== sig(r)) out.diferentes.push({ policy: k, banco: sig(b), repo: sig(r) });
  else out.iguais++;
}
for (const k of real.keys()) if (!repo.has(k)) out.so_no_banco.push(k);
console.log(JSON.stringify(out, null, 1));
