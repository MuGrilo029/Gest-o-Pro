import { describe, expect, it } from 'vitest';
import { baseSum, formatCentsBRL, formatPct, metricText, taxaNote, semTesteNote, FAIXA_LABEL, MANUAL_RECEIVED_NOTICE, CHURN_TEXT, BASE_TEXT, EXCLUIDAS_TEXT, EXCLUIDAS_DE_PAGANTES_TEXT } from '../lib/financeDashboard';

describe('notas da tela', () => {
  it('taxa com dado mostra o percentual', () => {
    expect(taxaNote({ value: 12.5, semDado: false, motivo: null } as any, formatPct)).toBe('Taxa: 12,5%');
  });

  it('taxa sem dado não repete o ponto final do motivo', () => {
    const m = { value: null, semDado: true, motivo: 'Não há foto dos pagantes no início do período.' } as any;
    expect(taxaNote(m, formatPct)).toBe('Taxa sem dado: Não há foto dos pagantes no início do período.');
    expect(taxaNote({ value: null, semDado: true, motivo: 'Sem base.' } as any, formatPct)).not.toMatch(/\.\.$/);
  });

  it('taxa sem dado e sem motivo mostra "sem dado"', () => {
    expect(taxaNote({ value: null, semDado: true, motivo: null } as any, formatPct)).toBe('Taxa sem dado: sem dado.');
  });

  it('aviso de loja de teste só aparece quando há loja de teste excluída dos números', () => {
    expect(semTesteNote(0)).toBe('');
    expect(semTesteNote(1)).toBe('Não inclui 1 loja(s) de teste.');
  });
});
import { EXCLUIDAS_DE_PAGANTES_PENDING, EXCLUIDAS_PENDING,SAMPLE_RAW, parseFinanceDashboard, parseMetric, sampleDataAllowed, sampleFinanceData } from '../lib/financeDashboardModel';
import exemplo from './fixtures/contrato-dashboard-financeiro-exemplo';

describe('formatação', () => {
  it('centavos em reais com milhar', () => {
    expect(formatCentsBRL(0)).toBe('R$ 0,00');
    expect(formatCentsBRL(4900)).toBe('R$ 49,00');
    expect(formatCentsBRL(123456789)).toBe('R$ 1.234.567,89');
  });

  it('percentual com uma casa decimal', () => {
    expect(formatPct(50)).toBe('50,0%');
    expect(formatPct(12.5)).toBe('12,5%');
  });

  it('rótulos das faixas do contrato', () => {
    expect(FAIXA_LABEL['1-7']).toBe('1 a 7 dias');
    expect(FAIXA_LABEL['8-30']).toBe('8 a 30 dias');
    expect(FAIXA_LABEL['mais de 30']).toBe('mais de 30 dias');
  });
});

describe('indicador: número ou motivo, nunca número inventado', () => {
  it('com número, mostra o número formatado', () => {
    expect(metricText({ value: 4900, semDado: false, motivo: null }, formatCentsBRL)).toBe('R$ 49,00');
  });

  it('sem dado, mostra o motivo que o servidor mandou', () => {
    expect(metricText({ value: null, semDado: true, motivo: 'Nenhuma loja atrasada.' })).toBe('Nenhuma loja atrasada.');
  });

  it('sem dado e sem motivo, mostra "—" (não zero)', () => {
    expect(metricText({ value: null, semDado: true, motivo: null })).toBe('—');
  });

  it('zero com sem_dado false é dado real (zero), não "sem dado"', () => {
    expect(metricText({ value: 0, semDado: false, motivo: null })).toBe('0');
  });

  it('parseMetric: resposta ausente vira sem dado com motivo técnico', () => {
    const m = parseMetric(undefined);
    expect(m.semDado).toBe(true);
    expect(m.value).toBeNull();
    expect(m.motivo).toMatch(/Sem resposta/);
  });

  it('parseMetric: sem_dado true ignora valor enviado', () => {
    const m = parseMetric({ valor: 99, sem_dado: true, motivo: 'x' });
    expect(m.value).toBeNull();
  });
});

describe('conversão do contrato (exemplo real da 078)', () => {
  it('lê o exemplo inteiro sem perder planos nem faixas', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(d.source).toBe('rpc');
    expect(d.pagantes.porPlano.map(p => p.plano)).toEqual(['inicio', 'crescimento', 'avancado', 'customizado']);
    expect(d.atrasados.faixas.map(f => f.faixa)).toEqual(['1-7', '8-30', 'mais de 30']);
    expect(d.recebido.porMes.length).toBe(12);
  });

  it('valores do exemplo batem com o contrato', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(d.pagantes.quantidade.value).toBe(1);
    expect(d.mrr.value).toBe(4900);
    expect(d.ticket.value).toBe(4900);
    expect(d.recebido.total.semDado).toBe(true);
    expect(d.recebido.total.motivo).toMatch(/Nenhum pagamento/);
    expect(d.churn.taxa.semDado).toBe(true);
  });

  it('a soma da base por situação bate com o total (exemplo)', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(baseSum(d.baseSituacao.itens)).toBe(d.baseSituacao.total);
  });

  it('o exemplo de desenvolvimento segue o mesmo formato', () => {
    const d = sampleFinanceData();
    expect(d.source).toBe('sample');
    expect(baseSum(d.baseSituacao.itens)).toBe(d.baseSituacao.total);
    expect(d.pagantes.porPlano.reduce((s, p) => s + p.quantidade, 0)).toBe(d.pagantes.quantidade.value);
    expect(SAMPLE_RAW.mrr_centavos.valor).toBe(d.mrr.value);
  });

  it('o exemplo do desenvolvimento some a MRR por plano', () => {
    const d = sampleFinanceData();
    expect(d.pagantes.porPlano.reduce((s, p) => s + p.mrrCentavos, 0)).toBe(d.mrr.value);
  });
});

describe('dado de exemplo nunca em produção', () => {
  it('só com flag ligada e fora de produção', () => {
    expect(sampleDataAllowed({ PROD: false, flag: 'true' })).toBe(true);
    expect(sampleDataAllowed({ PROD: true, flag: 'true' })).toBe(false);
    expect(sampleDataAllowed({ PROD: false, flag: undefined })).toBe(false);
    expect(sampleDataAllowed({ PROD: false, flag: 'false' })).toBe(false);
  });

  it('o exemplo vem marcado na fonte', () => {
    expect(sampleFinanceData().source).toBe('sample');
  });
});

describe('texto fixo', () => {
  it('o aviso de recebido manual é o texto combinado', () => {
    expect(MANUAL_RECEIVED_NOTICE).toBe('Recebido registrado manualmente; cobrança automática não está ligada.');
  });
});

describe('definições de churn, base e excluídas (Produto)', () => {
  it('churn: pagantes que saíram por encerramento ou exclusão, em % das pagantes do início, cada loja uma vez', () => {
    expect(CHURN_TEXT).toBe('Pagantes que saíram no período, por encerramento ou exclusão, em % das pagantes que havia no início. Cada loja conta uma vez.');
  });

  it('base: todas as lojas cadastradas, por situação atual', () => {
    expect(BASE_TEXT).toBe('Todas as lojas cadastradas, por situação atual.');
  });

  it('excluídas: fora da base, remete ao contador de pagantes', () => {
    expect(EXCLUIDAS_TEXT).toBe("Lojas excluídas pelo admin no período. Não entram na base. Excluir apaga a loja e os dados; não é cancelamento de assinatura. As pagantes excluídas estão no churn (ver 'Excluídas de pagantes').");
  });

  it('excluídas de pagantes: texto do Produto', () => {
    expect(EXCLUIDAS_DE_PAGANTES_TEXT).toBe('Pagantes que foram excluídas no período sem encerramento antes. Continuam no churn. Excluir remove a loja e os dados; não é cancelamento de assinatura, mas a receita dela deixa de entrar.');
  });
});

describe('contadores da 081: vencidas_sem_renovacao e suspensas (fora do churn)', () => {
  it('ausentes: aguardando o Backend (081), nunca zero', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(metricText(d.vencidasSemRenovacao)).toBe('Aguardando o Backend (migração 081).');
    expect(metricText(d.suspensasCount)).toBe('Aguardando o Backend (migração 081).');
  });

  it('inteiro 0 é valor real', () => {
    const d = parseFinanceDashboard({ ...exemplo, vencidas_sem_renovacao: 0, suspensas: 0 }, 'rpc');
    expect(metricText(d.vencidasSemRenovacao)).toBe('0');
    expect(metricText(d.suspensasCount)).toBe('0');
  });

  it('inteiro 3 mostra 3', () => {
    const d = parseFinanceDashboard({ ...exemplo, vencidas_sem_renovacao: 3, suspensas: 3 }, 'rpc');
    expect(d.vencidasSemRenovacao.value).toBe(3);
    expect(d.suspensasCount.value).toBe(3);
  });
});

describe('contador Excluídas de pagantes (campo excluidas_de_pagantes da 080)', () => {
  it('ausente: aguardando o Backend (080), nunca zero', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(d.excluidasDePagantes.semDado).toBe(true);
    expect(metricText(d.excluidasDePagantes)).toBe(EXCLUIDAS_DE_PAGANTES_PENDING);
  });

  it('inteiro 0 é valor real (nenhuma pagante excluída)', () => {
    const d = parseFinanceDashboard({ ...exemplo, excluidas_de_pagantes: 0 }, 'rpc');
    expect(d.excluidasDePagantes.semDado).toBe(false);
    expect(metricText(d.excluidasDePagantes)).toBe('0');
  });

  it('inteiro 2 mostra 2', () => {
    const d = parseFinanceDashboard({ ...exemplo, excluidas_de_pagantes: 2 }, 'rpc');
    expect(d.excluidasDePagantes.value).toBe(2);
    expect(metricText(d.excluidasDePagantes)).toBe('2');
  });
});

describe('indicador Excluídas (campo novo da 079)', () => {
  it('sem o campo no contrato, mostra "aguardando o Backend", nunca zero', () => {
    const d = parseFinanceDashboard(exemplo, 'rpc');
    expect(d.lojasExcluidas.semDado).toBe(true);
    expect(d.lojasExcluidas.value).toBeNull();
    expect(metricText(d.lojasExcluidas)).toBe(EXCLUIDAS_PENDING);
  });

  it('contrato: lojas_excluidas inteiro 17 mostra 17 (não "sem resposta")', () => {
    const raw = { ...exemplo, lojas_excluidas: 17 };
    const d = parseFinanceDashboard(raw, 'rpc');
    expect(d.lojasExcluidas.semDado).toBe(false);
    expect(d.lojasExcluidas.value).toBe(17);
    expect(metricText(d.lojasExcluidas)).toBe('17');
  });

  it('contrato: lojas_excluidas inteiro 0 é valor real, não "sem dado"', () => {
    const raw = { ...exemplo, lojas_excluidas: 0 };
    const d = parseFinanceDashboard(raw, 'rpc');
    expect(d.lojasExcluidas.semDado).toBe(false);
    expect(metricText(d.lojasExcluidas)).toBe('0');
  });

  it('objeto {valor, sem_dado} continua aceito', () => {
    const raw = { ...exemplo, lojas_excluidas: { valor: 3, sem_dado: false } };
    expect(parseFinanceDashboard(raw, 'rpc').lojasExcluidas.value).toBe(3);
  });

  it('com o campo marcado sem dado, mostra o motivo do servidor', () => {
    const raw = { ...exemplo, lojas_excluidas: { sem_dado: true, motivo: 'Nenhuma loja excluída.' } };
    const d = parseFinanceDashboard(raw, 'rpc');
    expect(metricText(d.lojasExcluidas)).toBe('Nenhuma loja excluída.');
  });
});
