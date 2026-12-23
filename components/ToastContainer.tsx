import React from 'react';
import { AlertCircle, CheckCircle, Info, X } from 'lucide-react';
import { removeToast, useToasts } from '../lib/toasts';

const ICONS = { success: CheckCircle, error: AlertCircle, info: Info };
const DESKTOP = { success: 'bg-emerald-700', error: 'bg-red-600', info: 'bg-blue-600' };
const MOBILE = {
  success: 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200',
  error: 'bg-red-950/95 border-red-500/40 text-red-200',
  info: 'bg-wine-950/95 border-rose-600/40 text-rose-200',
};

/** Avisos rápidos do sistema. No celular ficam centralizados abaixo do topo, com botão de fechar de 44 px. */
export const ToastContainer: React.FC<{ mobile?: boolean }> = ({ mobile = false }) => {
  const toasts = useToasts();
  if (toasts.length === 0) return null;

  return (
    <div
      className={`fixed pointer-events-none print:hidden flex flex-col gap-2 z-[210] ${
        mobile ? 'top-16 left-4 right-4 max-w-md mx-auto' : 'top-4 left-4 right-4 sm:left-auto items-start sm:items-end max-w-xs sm:max-w-sm'
      }`}
    >
      {toasts.map(t => {
        const Icon = ICONS[t.type];
        return (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            data-toast={t.type}
            className={`pointer-events-auto flex items-center gap-3 shadow-lg ${
              mobile
                ? `justify-between pl-4 pr-1 py-1 rounded-2xl border text-sm font-bold animate-slide-up ${MOBILE[t.type]}`
                : `px-3 sm:px-4 py-2 sm:py-3 rounded-lg text-white text-sm font-medium animate-slide-in-right ${DESKTOP[t.type]}`
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Icon size={18} className="shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{t.message}</span>
            </span>
            <button
              type="button"
              onClick={() => removeToast(t.id)}
              aria-label="Fechar aviso"
              className={mobile ? 'min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0' : 'ml-2 hover:bg-white/20 p-1 rounded shrink-0'}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
