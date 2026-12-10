// Diagnóstico (só leitura): compara as funções de public produzidas pelas migrações (PGlite) com um retrato
// do banco real (funcoes.json: [{assinatura, src_md5, security_definer, config, anon_exec, auth_exec, public_exec}]).
// Uso: node tests/db/compara_funcoes.mjs <caminho/funcoes.json>
// Assinatura comparada: nome(tipo1,tipo2). Hash: md5(prosrc) sem \r.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { loadSchema } from './load.mjs';

const arq = process.argv[2];
if (!arq) { console.log('Uso: node tests/db/compara_funcoes.mjs <funcoes.json>'); process.exit(2); }
const real = new Map(JSON.parse(readFileSync(arq, 'utf8')).map(f => [f.assinatura, f]));

const db = await PGlite.create();
await loadSchema(db, {});
const { rows } = await db.query(`
  SELECT p.proname || '(' || replace(oidvectortypes(p.proargtypes), ', ', ',') || ')' AS assinatura,
         md5(replace(p.prosrc, chr(13), '')) AS src_md5, p.prosecdef AS security_definer,
         COALESCE(p.proconfig, '{}') AS config,
         has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
         has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' ORDER BY 1`);
await db.close();
const repo = new Map(rows.map(r => [r.assinatura, r]));

const out = { iguais: 0, corpo_diferente: [], config_diferente: [], grant_diferente: [], so_no_banco: [], so_no_repo: [] };
for (const [a, r] of repo) {
  const b = real.get(a);
  if (!b) { out.so_no_repo.push(a); continue; }
  if (b.src_md5 !== r.src_md5) out.corpo_diferente.push(a);
  else out.iguais++;
  if (JSON.stringify([...(b.config ?? [])].sort()) !== JSON.stringify([...r.config].sort())) out.config_diferente.push(`${a} banco=${JSON.stringify(b.config)} repo=${JSON.stringify(r.config)}`);
  if (b.anon_exec !== r.anon_exec || b.auth_exec !== r.auth_exec || b.security_definer !== r.security_definer)
    out.grant_diferente.push(`${a} banco(def=${b.security_definer},anon=${b.anon_exec},auth=${b.auth_exec}) repo(def=${r.security_definer},anon=${r.anon_exec},auth=${r.auth_exec})`);
}
for (const a of real.keys()) if (!repo.has(a)) out.so_no_banco.push(a);
console.log(JSON.stringify(out, null, 1));
