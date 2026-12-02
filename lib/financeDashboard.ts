/**
 * Dashboard financeiro do painel admin (plano: gestao-pro-analise/plano-dashboard-financeiro.md, seções 2 e Definições).
 * Funções puras: formatação, faixas de atraso, percentuais e a regra de "sem dado". Sem Supabase, sem React.
 */

export type DashboardPlanKey = 'inicio' | 'crescimento' | 'avancado' | 'customizado';

export const DASHBOARD_PLANS: { key: DashboardPlanKey; label: string }[] = [
  { key: 'inicio', label: 'Início' },
  { key: 'crescimento', label: 'Crescimento' },
  { key: 'avancado', label: 'Avançado' },
  { key: 'customizado', label: 'Personalizado' },
];

export const MANUAL_RECEIVED_NOTICE = 'Recebido registrado manualmente; cobrança automática não está ligada.';

export type OverdueBucket = '1-7' | '8-30' | '30+';

export const OVERDUE_BUCKETS: { key: OverdueBucket; label: string }[] = [
  { key: '1-7', label: '1 a 7 dias' },
  { key: '8-30', label: '8 a 30 dias' },
  { key: '30+', label: 'mais de 30 dias' },
];

/** Número de dias de atraso (dia inteiro, em UTC). Zero ou negativo = não está atrasado. */
export const daysOverdue = (validUntil: Date, today: Date): number => {
  const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.floor((day(today) - day(validUntil)) / 86_400_000);
};

/** Faixa de atraso do indicador: 1 a 7, 8 a 30, mais de 30. Null quando não está atrasado. */
export const overdueBucket = (days: number): OverdueBucket | null => {
  if (!Number.isFinite(days) || days < 1) return null;
  if (days <= 7) return '1-7';
  if (days <= 30) return '8-30';
  return '30+';
};

/** Centavos em reais com separador de milhar: 1234567 -> "R$ 12.345,67". */
export const formatCentsBRL = (cents: number): string => {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centavos = (abs % 100).toString().padStart(2, '0');
  return `${negative ? '-' : ''}R$ ${reais},${centavos}`;
};

/** Valor para o indicador: null (sem dado) vira "—", que é o texto que a tela mostra. */
export const formatIndicatorCents = (cents: number | null): string => (cents === null ? '—' : formatCentsBRL(cents));

/** Ticket médio: MRR ÷ pagantes, em centavos arredondados. Sem pagantes = null ("—"), nunca zero. */
export const averageTicketCents = (mrrCents: number, payers: number): number | null =>
  payers > 0 ? Math.round(mrrCents / payers) : null;

/** Inadimplência: atrasados ÷ pagantes, com uma casa decimal ("12,5%"). Sem pagantes = "—". */
export const delinquencyLabel = (overdue: number, payers: number): string =>
  payers > 0 ? `${((overdue / payers) * 100).toFixed(1).replace('.', ',')}%` : '—';

/** Texto de "sem dado" do indicador: só quando não há número. Zero é dado real (ex.: MRR zero), não "sem dado". */
export const indicatorEmptyText = (value: number | null, emptyText: string): string | null =>
  value === null ? emptyText : null;

/** Recebido por mês: preenche meses sem pagamento com zero, na ordem dos meses pedidos (AAAA-MM). */
export const receivedByMonth = (
  payments: { paidAt: string; amountCents: number }[],
  months: string[],
): { month: string; cents: number }[] => {
  const totals = new Map<string, number>(months.map(m => [m, 0]));
  for (const p of payments) {
    const month = p.paidAt.slice(0, 7);
    if (totals.has(month)) totals.set(month, (totals.get(month) ?? 0) + p.amountCents);
  }
  return months.map(month => ({ month, cents: totals.get(month) ?? 0 }));
};

/** Sem recebimento no período: a tela mostra o texto de "sem dado" em vez do gráfico vazio. */
export const hasAnyReceived = (series: { cents: number }[]): boolean => series.some(s => s.cents > 0);

/** Pagantes por plano em uma lista. Plano fora da lista não entra. */
export const payersByPlan = (stores: { planCode: string; status: string }[]): Record<DashboardPlanKey, number> => {
  const out: Record<DashboardPlanKey, number> = { inicio: 0, crescimento: 0, avancado: 0, customizado: 0 };
  for (const s of stores) {
    if (s.status !== 'active') continue;
    if (s.planCode in out) out[s.planCode as DashboardPlanKey] += 1;
  }
  return out;
};

/** Meses (AAAA-MM) dos últimos N meses até o mês de `today`, em ordem crescente. */
export const lastMonths = (today: Date, count: number): string[] => {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
};
