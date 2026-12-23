# Medição de performance

Mede o build pronto, com o banco falso dos testes (nunca o banco real): tempo até o login, entrada no sistema e troca de telas, no desktop e no celular (390 px).

```bash
VITE_SUPABASE_URL=https://e2e-mock.supabase.co VITE_SUPABASE_ANON_KEY=e2e-mock-anon-key npx vite build --outDir "<pasta>" --emptyOutDir
PERF_DIST="<pasta>" PERF_OUT="<arquivo>.json" PERF_RUNS=5 npx playwright test -c perf
```

Rode sozinho, sem outros testes ao mesmo tempo, e compare sempre na mesma máquina. Não faz parte da suíte normal.
