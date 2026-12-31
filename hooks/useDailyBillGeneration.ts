import { useEffect, useRef } from 'react';
import { useAppStore } from '../store';
import { useStore } from '../contexts/StoreContext';
import { generateMissingBills, recurringBillsAvailable } from '../lib/recurringBills';
import { todayInBrazil } from '../lib/recurringDates';

const KEY = 'CONTAS_FIXAS_GERADAS_';

/** Pede a geração das contas fixas ao abrir o sistema, uma vez por dia e por loja. O job do banco faz o mesmo de madrugada. */
export const useDailyBillGeneration = () => {
  const { isInitialized, refreshData } = useAppStore();
  const { isManager, isModuleEnabled, activeStore, status } = useStore();
  const running = useRef(false);
  const missing = useRef(false);
  const storeId = activeStore?.id;
  const enabled = isInitialized && status === 'ready' && isManager && isModuleEnabled('financial') && !!storeId;

  useEffect(() => {
    if (!enabled) return;
    const run = async () => {
      const today = todayInBrazil();
      if (running.current || missing.current || document.visibilityState === 'hidden' || localStorage.getItem(KEY + storeId) === today) return;
      running.current = true;
      try {
        // Banco sem a migração: não chama a geração nem pergunta de novo até recarregar o sistema.
        missing.current = !(await recurringBillsAvailable().catch(() => true));
        if (missing.current) return;
        const res = await generateMissingBills();
        // Com falha, tenta na próxima abertura.
        if (!res.ok) return;
        if (!res.data.failed) localStorage.setItem(KEY + storeId, today);
        if (res.data.created > 0) await refreshData(true);
      } finally {
        running.current = false;
      }
    };
    run();
    // Sistema que fica aberto de um dia para o outro gera ao voltar para a tela.
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [enabled, storeId]);
};
