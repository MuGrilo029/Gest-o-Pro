/**
 * Modelo do dashboard financeiro (puro, sem Supabase). Contrato: gestao-pro-analise/contrato-dashboard-financeiro.md
 * (RPC admin_financeiro_dashboard, migração 078). Dinheiro sempre em centavos.
 * Regra: indicador sem número mostra o motivo; nunca se inventa número.
 */

export interface Metric {
  value: number | null;
  semDado: boolean;
  motivo: string | null;
}

export interface PlanRow {
  plano: string;
  rotulo: string;
  quantidade: number;
  mrrCentavos: number;
  semDado: boolean;
  motivo: string | null;
}

export interface FinanceDashboardData {
  source: 'rpc' | 'sample';
  geradoEm: string;
  periodo: { de: string; ate: string };
  testesExcluidos: number;
  /** Lojas excluídas do sistema, fora da base (campo novo da migração 079; ausente = aguardando o Backend). */
  lojasExcluidas: Metric;
  /** Pagantes excluídas no período sem encerramento antes (contador ao lado do churn; campo da 080). */
  excluidasDePagantes: Metric;
  /** Contadores da 081, fora do churn (campos inteiros vencidas_sem_renovacao e suspensas). */
  vencidasSemRenovacao: Metric;
  suspensasCount: Metric;
  pagantes: { quantidade: Metric; porPlano: PlanRow[]; legadosForaDosNumeros: number };
  mrr: Metric & { nota: string | null };
  ticket: Metric;
  recebido: { origem: string; total: Metric; porMes: { mes: string; centavos: number }[] };
  atrasados: { quantidade: Metric; mrrCentavos: number; faixas: { faixa: string; quantidade: number }[]; inadimplencia: Metric & { nota: string | null } };
  suspensos: { suspensasPeloAdmin: number; encerradasOuVencidas: number };
  trials: { ativos: number; vencemEm7Dias: number };
  conversao: { lojasConvertidas: Metric; taxa: Metric };
  churn: { encerradas: Metric; taxa: Metric };
  novosPagantes: Metric;
  renovacoes30: { quantidade: number; mrrCentavos: number };
  previsaoProximoMes: { mes: string; quantidade: number; mrrCentavos: number; nota: string | null };
  noLimiteDeVendedores: number;
  baseSituacao: { total: number; itens: { situacao: string; quantidade: number }[] };
}

/** Motivo enquanto o Backend não manda o campo novo (079). */
export const EXCLUIDAS_PENDING = 'Aguardando o Backend (migração 079).';

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** Indicador do contrato. Campo ausente vira "sem dado" com motivo técnico, nunca zero inventado. */
export const parseMetric = (m: any): Metric => {
  if (!m || typeof m !== 'object') return { value: null, semDado: true, motivo: 'Sem resposta do servidor para este indicador.' };
  const semDado = m.sem_dado === true || typeof m.valor !== 'number';
  return { value: semDado ? null : m.valor, semDado, motivo: str(m.motivo) };
};

const PLAN_KEYS = ['inicio', 'crescimento', 'avancado', 'customizado'];

/**
 * lojas_excluidas (contrato e 079): inteiro. Zero é valor real, não "sem dado".
 * Ausente (undefined) = contrato antigo, "aguardando o Backend". Objeto {valor, sem_dado} também é aceito.
 */
export const parseContadorInteiro = (v: unknown, pendente: string): Metric => {
  if (v === undefined) return { value: null, semDado: true, motivo: pendente };
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return { value: v, semDado: false, motivo: null };
  return parseMetric(v);
};

export const parseLojasExcluidas = (v: unknown): Metric => parseContadorInteiro(v, EXCLUIDAS_PENDING);

/** Motivos enquanto o Backend não manda os contadores da 081. */
export const VENCIDAS_PENDING = 'Aguardando o Backend (migração 081).';
export const SUSPENSAS_PENDING = 'Aguardando o Backend (migração 081).';

/** Motivo enquanto o Backend não manda excluidas_de_pagantes (080). */
export const EXCLUIDAS_DE_PAGANTES_PENDING = 'Aguardando o Backend (migração 080).';

/** Converte a resposta da RPC (snake_case) para o modelo da tela. */
export const parseFinanceDashboard = (raw: any, source: 'rpc' | 'sample' = 'rpc'): FinanceDashboardData => {
  const porPlanoRaw: any[] = Array.isArray(raw?.pagantes?.por_plano) ? raw.pagantes.por_plano : [];
  const porPlano: PlanRow[] = PLAN_KEYS.map(k => {
    const r = porPlanoRaw.find(x => x?.plano === k) ?? {};
    return { plano: k, rotulo: str(r.rotulo) ?? k, quantidade: num(r.quantidade), mrrCentavos: num(r.mrr_centavos), semDado: r.sem_dado === true, motivo: str(r.motivo) };
  });
  const faixasRaw: any[] = Array.isArray(raw?.atrasados?.faixas) ? raw.atrasados.faixas : [];
  const faixas = ['1-7', '8-30', 'mais de 30'].map(f => ({ faixa: f, quantidade: num(faixasRaw.find(x => x?.faixa === f)?.quantidade) }));
  const itens: any[] = Array.isArray(raw?.base_por_situacao?.itens) ? raw.base_por_situacao.itens : [];
  return {
    source,
    geradoEm: str(raw?.gerado_em) ?? '',
    periodo: { de: str(raw?.periodo?.de) ?? '', ate: str(raw?.periodo?.ate) ?? '' },
    testesExcluidos: num(raw?.lojas_de_teste_excluidas),
    lojasExcluidas: parseLojasExcluidas(raw?.lojas_excluidas),
    excluidasDePagantes: parseContadorInteiro(raw?.excluidas_de_pagantes, EXCLUIDAS_DE_PAGANTES_PENDING),
    vencidasSemRenovacao: parseContadorInteiro(raw?.vencidas_sem_renovacao, VENCIDAS_PENDING),
    suspensasCount: parseContadorInteiro(raw?.suspensas, SUSPENSAS_PENDING),
    pagantes: { quantidade: parseMetric(raw?.pagantes?.quantidade), porPlano, legadosForaDosNumeros: num(raw?.pagantes?.planos_legados_fora_dos_numeros) },
    mrr: { ...parseMetric(raw?.mrr_centavos), nota: str(raw?.mrr_centavos?.nota) },
    ticket: parseMetric(raw?.ticket_medio_centavos),
    recebido: {
      origem: str(raw?.recebido?.origem) ?? '',
      total: parseMetric(raw?.recebido?.total_centavos),
      porMes: Array.isArray(raw?.recebido?.por_mes) ? raw.recebido.por_mes.map((r: any) => ({ mes: String(r.mes), centavos: num(r.centavos) })) : [],
    },
    atrasados: {
      quantidade: parseMetric(raw?.atrasados?.quantidade),
      mrrCentavos: num(raw?.atrasados?.mrr_centavos),
      faixas,
      inadimplencia: { ...parseMetric(raw?.atrasados?.inadimplencia_pct), nota: str(raw?.atrasados?.inadimplencia_pct?.nota) },
    },
    suspensos: { suspensasPeloAdmin: num(raw?.suspensos?.suspensas_pelo_admin), encerradasOuVencidas: num(raw?.suspensos?.encerradas_ou_vencidas) },
    trials: { ativos: num(raw?.trials?.ativos), vencemEm7Dias: num(raw?.trials?.vencem_em_7_dias) },
    conversao: { lojasConvertidas: parseMetric(raw?.conversao_trial_para_pago?.lojas_convertidas), taxa: parseMetric(raw?.conversao_trial_para_pago?.taxa_pct) },
    churn: { encerradas: parseMetric(raw?.churn?.encerradas_no_periodo), taxa: parseMetric(raw?.churn?.taxa_pct) },
    novosPagantes: parseMetric(raw?.novos_pagantes),
    renovacoes30: { quantidade: num(raw?.renovacoes_proximos_30_dias?.quantidade), mrrCentavos: num(raw?.renovacoes_proximos_30_dias?.mrr_centavos) },
    previsaoProximoMes: { mes: str(raw?.previsao_proximo_mes?.mes) ?? '', quantidade: num(raw?.previsao_proximo_mes?.quantidade), mrrCentavos: num(raw?.previsao_proximo_mes?.mrr_centavos), nota: str(raw?.previsao_proximo_mes?.nota) },
    noLimiteDeVendedores: num(raw?.no_limite_de_vendedores?.quantidade),
    baseSituacao: { total: num(raw?.base_por_situacao?.total), itens: itens.map(i => ({ situacao: String(i.situacao), quantidade: num(i.quantidade) })) },
  };
};

/** Exemplo SÓ para desenvolvimento, com a forma do contrato (valores de exemplo, não são lojas reais). */
export const SAMPLE_RAW = {
  gerado_em: '2026-12-02T00:00:00+00:00',
  periodo: { de: '2026-01-01', ate: '2026-12-02' },
  lojas_de_teste_excluidas: 0,
  pagantes: {
    quantidade: { valor: 4, sem_dado: false },
    por_plano: [
      { plano: 'inicio', rotulo: 'Início', quantidade: 2, mrr_centavos: 9980, sem_dado: false },
      { plano: 'crescimento', rotulo: 'Crescimento', quantidade: 1, mrr_centavos: 9990, sem_dado: false },
      { plano: 'avancado', rotulo: 'Avançado', quantidade: 0, mrr_centavos: 0, sem_dado: true, motivo: 'Nenhuma loja paga neste plano.' },
      { plano: 'customizado', rotulo: 'Personalizado', quantidade: 1, mrr_centavos: 15000, sem_dado: false },
    ],
    planos_legados_fora_dos_numeros: 0,
  },
  mrr_centavos: { valor: 34970, sem_dado: false, nota: 'Assinatura mensal. Anual fora do cálculo por enquanto. Trial fora.' },
  ticket_medio_centavos: { valor: 8743, sem_dado: false },
  recebido: {
    origem: 'registrado_manualmente',
    total_centavos: { valor: 45000, sem_dado: false },
    por_mes: [
      { mes: '2026-11', centavos: 45000 },
      { mes: '2026-12', centavos: 0 },
    ],
  },
  atrasados: {
    quantidade: { valor: 1, sem_dado: false },
    mrr_centavos: 4990,
    faixas: [
      { faixa: '1-7', quantidade: 1 },
      { faixa: '8-30', quantidade: 0 },
      { faixa: 'mais de 30', quantidade: 0 },
    ],
    inadimplencia_pct: { valor: 20, sem_dado: false, nota: 'Atrasados ÷ (pagantes + atrasados).' },
  },
  suspensos: { suspensas_pelo_admin: 0, encerradas_ou_vencidas: 0 },
  trials: { ativos: 2, vencem_em_7_dias: 1 },
  conversao_trial_para_pago: {
    lojas_convertidas: { valor: 0, sem_dado: false },
    taxa_pct: { valor: null, sem_dado: true, motivo: 'Não há registro de quantas lojas estavam em teste no início do período.' },
  },
  churn: {
    encerradas_no_periodo: { valor: 0, sem_dado: false },
    taxa_pct: { valor: null, sem_dado: true, motivo: 'Não há foto dos pagantes no início do período.' },
  },
  novos_pagantes: { valor: 0, sem_dado: false },
  renovacoes_proximos_30_dias: { quantidade: 1, mrr_centavos: 4990 },
  previsao_proximo_mes: { mes: '2027-01', quantidade: 1, mrr_centavos: 4990, nota: 'Previsão: vale se as lojas renovarem. Não é recebimento.' },
  no_limite_de_vendedores: { quantidade: 0 },
  base_por_situacao: {
    total: 6,
    itens: [
      { situacao: 'pagante', quantidade: 4 },
      { situacao: 'atrasada', quantidade: 1 },
      { situacao: 'teste_ativo', quantidade: 1 },
    ],
  },
};

export const sampleFinanceData = (): FinanceDashboardData => parseFinanceDashboard(SAMPLE_RAW, 'sample');

/** Exemplo só fora de produção e só com a flag ligada. */
export const sampleDataAllowed = (env: { PROD: boolean; flag: string | undefined }): boolean =>
  !env.PROD && env.flag === 'true';

export const SAMPLE_LABEL = 'dado de exemplo';
