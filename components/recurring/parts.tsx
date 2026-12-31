import React from 'react';
import { AlertCircle, Info, X } from 'lucide-react';
import { Modal } from '../UI';
import { formatCurrency } from '../../lib/utils';

export const money = (value: number) => `R$ ${formatCurrency(value)}`;

/** Aparência das telas de contas fixas: no celular o app é sempre escuro e os toques têm 44px. */
export const theme = (mobile?: boolean) => mobile
  ? {
    label: 'block text-xs text-slate-300 space-y-1',
    input: 'w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/50',
    strong: 'text-white',
    muted: 'text-slate-400',
    box: 'rounded-xl bg-[#0B0F19] border border-white/10',
    info: 'bg-white/5 border-white/10 text-slate-200',
    warn: 'bg-amber-500/10 border-amber-500/30 text-amber-200',
    error: 'bg-rose-500/10 border-rose-500/30 text-rose-200',
    on: 'bg-rose-500/20 border-rose-400/60 text-white',
    off: 'bg-[#0B0F19] border-white/10 text-slate-300',
    button: 'min-h-[44px] min-w-[44px] px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60',
    primary: 'bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white',
    secondary: 'border border-white/15 text-slate-200',
    danger: 'bg-rose-500/15 border border-rose-500/30 text-rose-300',
  }
  : {
    label: 'block text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider space-y-1',
    input: 'w-full border border-wine-200 dark:border-slate-600 bg-wine-50 dark:bg-slate-700 rounded-lg px-3 py-2 text-base font-normal normal-case tracking-normal focus:ring-2 focus:ring-wine-500 focus:border-transparent outline-none text-black dark:text-white',
    strong: 'text-wine-900 dark:text-white',
    muted: 'text-slate-600 dark:text-slate-300',
    box: 'rounded-lg bg-wine-50 dark:bg-slate-900/50 border border-wine-100 dark:border-slate-700',
    info: 'bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-900/50 dark:border-slate-700 dark:text-slate-200',
    warn: 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-100',
    error: 'bg-red-50 border-red-200 text-red-800 dark:bg-red-900/20 dark:border-red-800 dark:text-red-200',
    on: 'bg-wine-100 border-wine-300 text-wine-900 dark:bg-wine-900/40 dark:border-wine-700 dark:text-white shadow-sm',
    off: 'bg-white border-wine-100 text-gray-600 hover:bg-gray-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300',
    button: 'min-h-[36px] px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50',
    primary: 'bg-wine-800 hover:bg-wine-900 text-white',
    secondary: 'border border-wine-200 dark:border-slate-600 text-wine-800 dark:text-wine-100 hover:bg-wine-50 dark:hover:bg-slate-700',
    danger: 'bg-red-600 hover:bg-red-700 text-white',
  };

/** Texto visível ligado ao campo. */
export const Field: React.FC<{ label: string; mobile?: boolean; children: React.ReactNode }> = ({ label, mobile, children }) => (
  <label className={theme(mobile).label}>
    <span>{label}</span>
    {children}
  </label>
);

export const Notice: React.FC<{ kind: 'info' | 'warn' | 'error'; mobile?: boolean; children: React.ReactNode }> = ({ kind, mobile, children }) => {
  const Icon = kind === 'info' ? Info : AlertCircle;
  return (
    <div role={kind === 'error' ? 'alert' : undefined} className={`flex items-start gap-2 p-3 rounded-lg border text-sm ${theme(mobile)[kind]}`}>
      <Icon size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 space-y-1">{children}</div>
    </div>
  );
};

/** Janela no computador, folha de baixo no celular. */
export const Sheet: React.FC<{ title: string; mobile?: boolean; onClose: () => void; children: React.ReactNode }> = ({ title, mobile, onClose, children }) => {
  // `contents`: a margem de quem lista os blocos da tela não desloca o fundo escuro.
  if (!mobile) return <div className="contents"><Modal isOpen onClose={onClose} title={title}>{children}</Modal></div>;
  return (
    <div className="contents">
      <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end justify-center" onClick={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={e => e.stopPropagation()}
          className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-[#182234] border-t border-white/10 rounded-t-3xl p-5 space-y-4 text-slate-100"
        >
          <div className="flex items-center justify-between pb-2 border-b border-white/10">
            <h3 className="font-bold text-base text-white">{title}</h3>
            <button type="button" onClick={onClose} aria-label="Fechar" className="min-w-[44px] min-h-[44px] rounded-full bg-slate-800 flex items-center justify-center text-slate-300 hover:text-white">
              <X size={18} />
            </button>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
};
