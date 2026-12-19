import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, ChevronDown, RotateCcw, X } from 'lucide-react';
import { DASH_CARD_CHOICES, DEFAULT_DASH_CARDS, DashCardPref } from '../../lib/mobilePrefs';

interface MobileDashboardSheetProps {
  open: boolean;
  cards: DashCardPref[];
  onChange: (next: DashCardPref[]) => void;
  onClose: () => void;
}

/**
 * Painel de ajustes do Dashboard (abre por baixo da tela). Mostra cada card com chave
 * liga/desliga e setas para subir e descer. Não deixa ocultar o último card visível.
 * Só muda a tela do próprio usuário: não altera números nem permissões.
 */
export const MobileDashboardSheet: React.FC<MobileDashboardSheetProps> = ({ open, cards, onChange, onClose }) => {
  if (!open) return null;

  const visibleCount = cards.filter((c) => c.visible).length;
  const labelFor = (id: string) => DASH_CARD_CHOICES.find((c) => c.id === id)?.label ?? id;

  const toggle = (id: string) => {
    const card = cards.find((c) => c.id === id);
    if (!card) return;
    if (card.visible && visibleCount <= 1) return; // a grade nunca fica vazia
    onChange(cards.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= cards.length) return;
    const next = [...cards];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const iconBtn =
    'min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed active:scale-95 transition-all';

  // Portal: o Dashboard tem animação (cria contexto de empilhamento), então o painel
  // precisa sair dali para ficar acima do cabeçalho e da barra inferior.
  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dash-sheet-title"
        className="w-full max-w-md max-h-[85vh] flex flex-col bg-[#182234] border border-white/10 rounded-t-3xl shadow-2xl animate-slide-up text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 pb-3 border-b border-white/10">
          <div className="min-w-0">
            <h2 id="dash-sheet-title" className="text-base font-bold text-white">Personalizar Dashboard</h2>
            <p className="text-xs text-slate-400 mt-0.5">Ligue ou desligue os cards e use as setas para mudar a ordem.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar ajustes" className={iconBtn}>
            <X size={18} />
          </button>
        </div>

        {visibleCount <= 1 && (
          <p role="status" className="mx-5 mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            Pelo menos um card precisa ficar visível. Para ocultar este, mostre outro antes.
          </p>
        )}

        <ul className="flex-1 min-h-0 overflow-y-auto p-5 space-y-2" aria-label="Cards do Dashboard">
          {cards.map((card, index) => {
            const label = labelFor(card.id);
            const lastVisible = card.visible && visibleCount <= 1;
            return (
              <li key={card.id} className="flex items-center gap-2 rounded-2xl bg-[#111827]/80 border border-white/5 px-3 py-2">
                <span className="flex-1 min-w-0 text-sm font-semibold text-white leading-snug break-words">{label}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={card.visible}
                  aria-label={`${label}: ${card.visible ? 'visível' : 'oculto'}`}
                  disabled={lastVisible}
                  onClick={() => toggle(card.id)}
                  data-testid={`card-${card.id}`}
                  className={`relative min-h-[44px] min-w-[52px] flex items-center disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  <span className={`relative block w-12 h-7 rounded-full transition-colors ${card.visible ? 'bg-rose-600' : 'bg-slate-700'}`}>
                    <span
                      className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
                        card.visible ? 'left-6' : 'left-1'
                      }`}
                    />
                  </span>
                </button>
                <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Subir ${label}`} className={iconBtn}>
                  <ChevronUp size={18} />
                </button>
                <button type="button" onClick={() => move(index, 1)} disabled={index === cards.length - 1} aria-label={`Descer ${label}`} className={iconBtn}>
                  <ChevronDown size={18} />
                </button>
              </li>
            );
          })}
        </ul>

        <div className="p-5 pt-3 border-t border-white/10 flex gap-2">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_DASH_CARDS.map((c) => ({ ...c })))}
            className="min-h-[44px] flex-1 px-3 rounded-xl bg-slate-800 border border-white/10 text-sm font-semibold text-slate-200 flex items-center justify-center gap-2"
          >
            <RotateCcw size={15} /> <span>Restaurar</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 px-3 rounded-xl bg-rose-600 text-sm font-bold text-white flex items-center justify-center"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
