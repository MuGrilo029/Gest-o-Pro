import { callAdminFunction } from './adminApi';
import { FinanceDashboardData, parseFinanceDashboard, sampleDataAllowed, sampleFinanceData } from './financeDashboardModel';

/**
 * Adaptador: chama a RPC admin_financeiro_dashboard (078). Sem a RPC: exemplo só fora de produção com flag;
 * senão "indisponível". Em produção o exemplo nunca aparece.
 */
export type FinanceDashboardResult =
  | { kind: 'data'; data: FinanceDashboardData }
  | { kind: 'unavailable'; reason: 'rpc-missing' };

/** Período opcional (YYYY-MM-DD). Sem período, a RPC usa os últimos 12 meses. */
export const loadFinanceDashboard = async (
  params: { de: string | null; ate: string | null } = { de: null, ate: null },
  env: { PROD: boolean; flag: string | undefined } = { PROD: import.meta.env.PROD, flag: import.meta.env.VITE_FINANCE_DASHBOARD_SAMPLE },
): Promise<FinanceDashboardResult> => {
  const res = await callAdminFunction<any>('admin_financeiro_dashboard', { p_de: params.de, p_ate: params.ate });
  if (res.available) return { kind: 'data', data: parseFinanceDashboard(res.data, 'rpc') };
  if (sampleDataAllowed(env)) return { kind: 'data', data: sampleFinanceData() };
  return { kind: 'unavailable', reason: 'rpc-missing' };
};
