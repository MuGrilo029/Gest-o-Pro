import React from 'react';
import { MobileDeliveries } from './MobileDeliveries';

interface MobileDelivererAppProps {
  userName: string;
  darkMode?: boolean;
  onLogout?: () => void;
}

/**
 * Casca do papel ENTREGADOR no celular (decisão 71): só a tela de entregas.
 * Sem abas de venda, estoque ou menu Mais, e sem a versão desktop.
 */
export const MobileDelivererApp: React.FC<MobileDelivererAppProps> = ({ userName, darkMode = true, onLogout }) => (
  <div className={darkMode ? 'dark' : ''}>
    <div className="min-h-screen bg-[#0B0E17] text-slate-100 px-3 pt-3 pb-6 max-w-md mx-auto">
      <header className="flex items-center justify-between gap-3 mb-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-rose-400">Entregador</p>
          <p className="text-sm font-semibold truncate">{userName}</p>
        </div>
        {onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[44px] min-w-[44px] px-4 rounded-xl border border-white/15 text-sm font-semibold text-slate-200"
          >
            Sair
          </button>
        )}
      </header>
      <main>
        <MobileDeliveries />
      </main>
    </div>
  </div>
);
