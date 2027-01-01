import React, { useState } from 'react';
import { Lock, LogOut, RefreshCcw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStore } from '../contexts/StoreContext';

/** Entrou na loja, mas nenhuma tela está liberada (permissões e módulos). Vale para desktop e celular. */
export const NoScreens: React.FC = () => {
  const { signOut } = useAuth();
  const { reload } = useStore();
  const [checking, setChecking] = useState(false);

  const checkAgain = async () => {
    setChecking(true);
    try {
      await reload();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div data-testid="nenhuma-tela" className="min-h-screen flex items-center justify-center bg-wine-50 dark:bg-slate-900 px-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-wine-100 dark:border-slate-700 p-8">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-wine-50 dark:bg-slate-700 flex items-center justify-center text-wine-700 dark:text-wine-300">
          <Lock size={32} aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-center text-wine-950 dark:text-white mb-2">Nenhuma tela liberada</h1>
        <p className="text-center text-wine-600 dark:text-slate-400 mb-6">
          Seu acesso a esta loja ainda não tem nenhuma tela liberada. Peça ao dono ou gerente da loja para liberar.
        </p>
        <button
          type="button"
          onClick={checkAgain}
          disabled={checking}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 py-3 rounded-lg bg-wine-900 text-white font-semibold hover:bg-wine-800 disabled:opacity-60 transition-colors"
        >
          <RefreshCcw size={18} aria-hidden="true" /> {checking ? 'Verificando...' : 'Verificar de novo'}
        </button>
        <button
          type="button"
          onClick={() => signOut()}
          className="mt-3 w-full min-h-[44px] flex items-center justify-center gap-2 py-3 rounded-lg text-wine-800 dark:text-slate-200 font-semibold hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
        >
          <LogOut size={18} aria-hidden="true" /> Sair
        </button>
      </div>
    </div>
  );
};
