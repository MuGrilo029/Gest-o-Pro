import { useEffect, useState } from 'react';
import { readBillRule, type BillMonth, type RecurringBill } from '../lib/recurringBills';

/** A regra da conta aberta no formulário. 'error' = não deu para conferir; null = conta comum. */
export const useBillRule = (transactionId: string | undefined, enabled: boolean): { rule: RecurringBill; month: BillMonth } | 'error' | null => {
  const [found, setFound] = useState<{ id: string; value: { rule: RecurringBill; month: BillMonth } | 'error' | null }>();
  useEffect(() => {
    let current = true;
    setFound(undefined);
    if (!transactionId || !enabled) return;
    readBillRule(transactionId).then(value => current && setFound({ id: transactionId, value: value === undefined ? 'error' : value }));
    return () => { current = false; };
  }, [transactionId, enabled]);
  return found && found.id === transactionId ? found.value : null;
};
