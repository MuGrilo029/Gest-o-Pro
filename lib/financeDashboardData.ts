import { callAdminFunction } from './adminApi';
import { FinanceDashboardData, parseFinanceDashboard, sampleDataAllowed, sampleFinanceData } from './financeDashboardModel';

/** Adaptador: RPC quando existir; senão exemplo (só fora de produção com flag); senão indisponível. */
export type FinanceDashboardResult =
  | { kind: 'data'; data: FinanceDashboardData }
  | { kind: 'unavailable'; reason: 'rpc-missing' };

/** Busca o dashboard: RPC quando existe; senão exemplo (só se permitido); senão "indisponível". */
export const loadFinanceDashboard = async (
  params: { from: string; to: string },
  env: { PROD: boolean; flag: string | undefined } = { PROD: import.meta.env.PROD, flag: import.meta.env.VITE_FINANCE_DASHBOARD_SAMPLE },
): Promise<FinanceDashboardResult> => {
  const res = await callAdminFunction<any>('admin_finance_dashboard', { p_from: params.from, p_to: params.to });
  if (res.available) return { kind: 'data', data: parseFinanceDashboard(res.data) };
  if (sampleDataAllowed(env)) return { kind: 'data', data: sampleFinanceData() };
  return { kind: 'unavailable', reason: 'rpc-missing' };
};
