import React from 'react';
import { Clock } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { planDisplayName } from '../lib/plans';
import { CONTATO_WHATSAPP_URL } from '../lib/support';

/**
 * Plano atual para o dono (pedido do dono de 17/12, branch teste).
 * A escolha de plano pelo cliente saiu: só o admin contrata o Personalizado. Aqui aparece o plano atual
 * e o convite para falar com a gente no WhatsApp.
 * - Durante o teste (`ended` falso): aparece com o teste ativo.
 * - Teste encerrado (`ended` verdadeiro): fica no gate de acesso, no lugar da tela de venda.
 */
export const PlanChoice: React.FC<{ ended?: boolean }> = ({ ended = false }) => {
  const { activeStore, subscription, isPlatformAdmin } = useStore();

  const eligible = ended ? subscription?.status === 'expired' : subscription?.status === 'trial';
  if (isPlatformAdmin || activeStore?.role !== 'OWNER' || !eligible) return null;

  return (
    <section className="mb-6 rounded-xl border border-wine-200 dark:border-slate-700 bg-wine-50/60 dark:bg-slate-900/40 p-5" aria-labelledby="plan-info-title">
      <div className="flex items-center gap-2 mb-1">
        <Clock size={16} className="text-wine-700 dark:text-slate-300" aria-hidden="true" />
        <h3 id="plan-info-title" className="text-lg font-semibold text-wine-900 dark:text-white">Seu plano</h3>
      </div>
      <p className="text-sm text-wine-700 dark:text-slate-300 mb-2">
        Plano atual: <strong data-testid="plan-current">{planDisplayName(subscription?.plan ?? null)}</strong>
      </p>
      <p className="text-sm text-wine-600 dark:text-slate-400">
        <a
          href={CONTATO_WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline hover:text-wine-900 dark:hover:text-white"
          data-testid="plan-whatsapp"
        >
          Fale com a gente no WhatsApp
        </a>
        .
      </p>
    </section>
  );
};
