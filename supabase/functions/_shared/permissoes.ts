// Telas que um vendedor pode receber em `permissions` (E07).
// Espelha AppView (types.ts) menos MANAGER_ONLY_VIEWS e PLATFORM_ADMIN_VIEWS (lib/modules.ts).
// tests/db/edge_seguranca.test.ts confere esta lista com os dois arquivos do app, para não divergir.
export const TELAS_VENDEDOR = [
  'DASHBOARD',
  'SALES',
  'SALES_HISTORY',
  'INVENTORY',
  'SUPPLIERS',
  'CUSTOMERS',
  'DELIVERIES',
  'PRODUCTION',
  'ORDERS',
  'IMPORT_EXPORT',
  'QUOTES',
  'STOCK_LOGS',
] as const;

/** Mantém só as telas da lista branca, sem repetição. Qualquer outro valor é descartado. */
export const telasPermitidas = (valores: unknown[]): string[] => {
  const permitidas = new Set<string>(TELAS_VENDEDOR);
  const saida: string[] = [];
  for (const v of valores) {
    if (typeof v === 'string' && permitidas.has(v) && !saida.includes(v)) saida.push(v);
  }
  return saida;
};
