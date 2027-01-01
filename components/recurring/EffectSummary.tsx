import React from 'react';
import type { ChangeEffect, KeptReason } from '../../lib/recurringBills';
import { monthLabel } from '../../lib/recurringDates';
import { formatDisplayDate } from '../../lib/utils';
import { Notice, theme } from './parts';

const REASONS: Record<KeptReason, string> = {
  PAGA: 'paga',
  ALTERADA: 'valor, dados ou anexo alterados',
  VENCIDA: 'já venceu',
  VENCE_HOJE: 'vence hoje',
};

const bills = (n: number) => (n === 1 ? '1 conta' : `${n} contas`);

/** O que a mudança faz em cada conta, antes de confirmar. */
export const EffectSummary: React.FC<{ effect: ChangeEffect; action: 'UPDATE' | 'END' | 'DELETE'; nextYear: number; keepsDate?: boolean; mobile?: boolean }> = ({ effect, action, nextYear, keepsDate, mobile }) => {
  const nothingNow = !effect.updated && !effect.removed && !effect.created;
  const born = effect.nextYear > 0;
  return (
    <div className="space-y-3" data-testid="effect-summary">
      <Notice kind="info" mobile={mobile}>
        {action === 'UPDATE' && nothingNow && <p className="font-semibold">{`0 contas agora${born ? `; as de ${nextYear} nascem com o novo valor.` : '.'}`}</p>}
        {action === 'END' && nothingNow && <p className="font-semibold">Nenhuma conta muda agora.</p>}
        {action === 'DELETE' && nothingNow && <p className="font-semibold">Nenhum lançamento será apagado.</p>}
        {effect.updated > 0 && <p className="font-semibold">{`${bills(effect.updated)} em aberto ${effect.updated === 1 ? 'muda' : 'mudam'}${effect.effectiveMonth ? `, a partir de ${monthLabel(effect.effectiveMonth)}` : ''}.`}</p>}
        {effect.removed > 0 && <p className="font-semibold">{`${bills(effect.removed)} em aberto ${effect.removed === 1 ? 'será removida' : 'serão removidas'}.`}</p>}
        {effect.created > 0 && <p className="font-semibold">{`${bills(effect.created)} ${effect.created === 1 ? 'será criada' : 'serão criadas'} agora.`}</p>}
        {born && !(action === 'UPDATE' && nothingNow) && <p>{`As contas de ${nextYear} serão criadas em janeiro${action === 'UPDATE' ? ', já com a mudança' : ''}.`}</p>}
      </Notice>
      {effect.shifted && (
        <Notice kind="warn" mobile={mobile}>
          <p>{`A conta aberta está paga ou foi ajustada e não muda${effect.effectiveMonth ? `: a mudança começa em ${monthLabel(effect.effectiveMonth)}` : ''}.`}</p>
        </Notice>
      )}
      {keepsDate && <Notice kind="warn" mobile={mobile}><p>O novo dia já passou neste mês: a conta deste mês recebe os outros dados e mantém o vencimento.</p></Notice>}
      {effect.kept.length > 0 && (
        <div className={`p-3 text-sm ${theme(mobile).box}`}>
          <p className={`font-semibold ${theme(mobile).strong}`}>{`${bills(effect.kept.length)} ${effect.kept.length === 1 ? 'fica como está' : 'ficam como estão'}:`}</p>
          <ul className={theme(mobile).muted}>
            {effect.kept.map(k => <li key={k.transactionId}>{`${monthLabel(k.month)}, vencimento ${formatDisplayDate(k.dueDate)}: ${REASONS[k.reason] ?? 'não muda'}`}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
};
