/**
 * Funções de exibição do dashboard financeiro (puras). Regras do plano: gestao-pro-analise/plano-dashboard-financeiro.md.
 */
import { Metric } from './financeDashboardModel';

export const MANUAL_RECEIVED_NOTICE = 'Recebido registrado manualmente; cobrança automática não está ligada.';

/** Textos da seção "Definições (Produto)" de gestao-pro-analise/plano-dashboard-financeiro.md. */
export const CHURN_TEXT = 'Pagantes que saíram no período, por encerramento ou exclusão, em % das pagantes que havia no início. Cada loja conta uma vez.';
export const BASE_TEXT = 'Todas as lojas cadastradas, por situação atual.';
export const EXCLUIDAS_TEXT = "Lojas excluídas pelo admin no período. Não entram na base. Excluir apaga a loja e os dados; não é cancelamento de assinatura. As pagantes excluídas estão no churn (ver 'Excluídas de pagantes').";
/** Textos dos contadores da 081 (fora do churn). Texto provisório até o Produto fechar a seção Definições. */
export const VENCIDAS_TEXT = 'Pagantes com o prazo vencido e sem renovação. Não entram no churn: não foi ação do admin.';
export const SUSPENSAS_TEXT = 'Lojas suspensas pelo admin agora. Não entram no churn.';
export const EXCLUIDAS_DE_PAGANTES_TEXT = 'Pagantes que foram excluídas no período sem encerramento antes. Continuam no churn. Excluir remove a loja e os dados; não é cancelamento de assinatura, mas a receita dela deixa de entrar.';

/** Centavos em reais com separador de milhar: 1234567 -> "R$ 12.345,67". */
export const formatCentsBRL = (cents: number): string => {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centavos = (abs % 100).toString().padStart(2, '0');
  return `${negative ? '-' : ''}R$ ${reais},${centavos}`;
};

/** Percentual com uma casa decimal: 50 -> "50,0%". */
export const formatPct = (valor: number): string => `${valor.toFixed(1).replace('.', ',')}%`;

/**
 * Texto do indicador: o número formatado quando existe; senão o motivo que o servidor mandou.
 * Sem motivo, "—". Nunca mostra zero no lugar de "sem dado".
 */
export const metricText = (m: Metric, fmt: (v: number) => string = String): string => {
  if (m.semDado || m.value === null) return m.motivo ?? '—';
  return fmt(m.value);
};

/**
 * Nota de taxa: "Taxa: 12,5%" quando existe; sem dado, "Taxa sem dado: <motivo>." sem ponto final duplicado.
 */
export const taxaNote = (m: Metric, fmt: (v: number) => string = String): string => {
  if (m.semDado || m.value === null) {
    const motivo = (m.motivo ?? 'sem dado').trim().replace(/\.+$/, '');
    return `Taxa sem dado: ${motivo}.`;
  }
  return `Taxa: ${fmt(m.value)}`;
};

/** Aviso fixo de loja de teste fora dos números (vazio quando não há loja de teste excluída). */
export const semTesteNote = (testes: number): string =>
  testes > 0 ? `Não inclui ${testes} loja(s) de teste.` : '';

/** Rótulo da faixa de atraso, como aparece na tela. */
export const FAIXA_LABEL: Record<string, string> = {
  '1-7': '1 a 7 dias',
  '8-30': '8 a 30 dias',
  'mais de 30': 'mais de 30 dias',
};

/** Rótulo de situação da base (contrato base_por_situacao). */
export const SITUACAO_LABEL: Record<string, string> = {
  pagante: 'Pagantes',
  atrasada: 'Atrasadas',
  teste_ativo: 'Testes ativos',
  teste_vencido: 'Testes vencidos',
  suspensa: 'Suspensas',
  encerrada: 'Encerradas',
  outra: 'Outras',
};

/** Soma da base por situação, para conferir com o total do servidor. */
export const baseSum = (itens: { quantidade: number }[]): number => itens.reduce((s, i) => s + i.quantidade, 0);
