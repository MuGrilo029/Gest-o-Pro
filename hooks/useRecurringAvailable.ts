import { useEffect, useState } from 'react';
import { useStore } from '../contexts/StoreContext';
import { recurringBillsAvailable } from '../lib/recurringBills';

/** true quando o banco já tem as contas fixas e quem usa é dono ou gerente. Enquanto confere, false: nada pisca na tela. */
export const useRecurringAvailable = (enabled = true): boolean => {
  const { isManager, activeStore } = useStore();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let current = true;
    if (!enabled || !isManager) { setAvailable(false); return; }
    recurringBillsAvailable().then(ok => current && setAvailable(ok), () => current && setAvailable(true));
    return () => { current = false; };
  }, [enabled, isManager, activeStore?.id]);
  return available;
};
