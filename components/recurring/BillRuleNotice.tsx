import React from 'react';
import type { useBillRule } from '../../hooks/useBillRule';
import type { RuleFields } from '../../lib/recurringBills';
import { ruleState, todayInBrazil } from '../../lib/recurringDates';
import type { Transaction } from '../../types';
import { Notice, theme } from './parts';

/** O que já foi digitado no formulário da conta segue para a mudança das próximas; o resto vem da regra. */
export const typedFields = (form: Partial<Transaction>, opened?: Transaction): Partial<RuleFields> => {
  if (!opened) return {};
  const out: Partial<RuleFields> = {};
  if (form.description && form.description !== opened.description) out.description = form.description;
  if (form.category && form.category !== opened.category) out.category = form.category;
  if (Number(form.amount) > 0 && Number(form.amount) !== opened.amount) out.amount = Number(form.amount);
  if (form.dueDate && form.dueDate.slice(0, 10) !== opened.dueDate.slice(0, 10)) out.dueDay = Number(form.dueDate.slice(8, 10));
  return out;
};

/** Avisa que a conta aberta vem de uma conta fixa e separa "só esta" de "esta e as próximas". */
export const BillRuleNotice: React.FC<{ link: ReturnType<typeof useBillRule>; mobile?: boolean; disabled?: boolean; onChangeNext: () => void; onDeleteFuture: () => void }> = ({ link, mobile, disabled, onChangeNext, onDeleteFuture }) => {
  if (!link) return null;
  if (link === 'error') return <Notice kind="warn" mobile={mobile}><p>Não foi possível conferir se esta conta é de uma conta fixa. Salvar aqui muda só esta conta.</p></Notice>;
  const state = ruleState(link.rule, todayInBrazil());
  const canChange = state === 'active' || state === 'not_started';
  return (
    <Notice kind="info" mobile={mobile}>
      <p>Esta conta vem de uma conta fixa. <strong>Salvar</strong> ou <strong>Excluir</strong> vale só para esta.</p>
      {canChange && (
        <button type="button" onClick={onChangeNext} disabled={disabled} className={`${theme(mobile).button} ${theme(mobile).secondary}`}>
          Mudar esta e as próximas
        </button>
      )}
      {canChange && (
        <button type="button" onClick={onDeleteFuture} disabled={disabled} className={`${theme(mobile).button} ${theme(mobile).danger}`}>
          Apagar lançamentos futuros
        </button>
      )}
    </Notice>
  );
};
