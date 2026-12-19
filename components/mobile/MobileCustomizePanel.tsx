import React from 'react';
import { ChevronUp, ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { MobileTab } from './types';
import {
  BAR_TAB_CHOICES,
  DASH_CARD_CHOICES,
  DEFAULT_BAR_TABS,
  DEFAULT_DASH_CARDS,
  MAX_BAR_SHORTCUTS,
  MobilePrefs,
} from '../../lib/mobilePrefs';

interface MobileCustomizePanelProps {
  prefs: MobilePrefs;
  onChange: (next: MobilePrefs) => void;
}

/** Escolha dos atalhos da barra inferior e dos cards do Dashboard. Salva na hora, por usuário. */
export const MobileCustomizePanel: React.FC<MobileCustomizePanelProps> = ({ prefs, onChange }) => {
  const barCount = prefs.barTabs.length;
  const visibleCards = prefs.dashCards.filter((c) => c.visible).length;

  const toggleBarTab = (id: MobileTab) => {
    const isOn = prefs.barTabs.includes(id);
    if (isOn) {
      if (barCount <= 1) return; // a barra precisa de pelo menos um atalho
      onChange({ ...prefs, barTabs: prefs.barTabs.filter((t) => t !== id) });
    } else {
      if (barCount >= MAX_BAR_SHORTCUTS) return;
      onChange({ ...prefs, barTabs: [...prefs.barTabs, id] });
    }
  };

  const toggleCard = (id: string) => {
    const card = prefs.dashCards.find((c) => c.id === id);
    if (!card) return;
    if (card.visible && visibleCards <= 1) return; // pelo menos um card visível
    onChange({
      ...prefs,
      dashCards: prefs.dashCards.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)),
    });
  };

  const moveCard = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= prefs.dashCards.length) return;
    const next = [...prefs.dashCards];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ ...prefs, dashCards: next });
  };

  const labelFor = (id: string) => DASH_CARD_CHOICES.find((c) => c.id === id)?.label ?? id;

  const btnBase =
    'min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-all';

  return (
    <section aria-labelledby="personalizar-titulo" className="space-y-3">
      <div className="flex items-center gap-2 px-1">
        <SlidersHorizontal size={14} className="text-rose-400" />
        <h3 id="personalizar-titulo" className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Personalizar
        </h3>
      </div>

      {/* Atalhos da barra inferior */}
      <fieldset className="rounded-2xl bg-[#111827]/80 border border-white/10 p-3.5 space-y-2">
        <legend className="px-1 text-sm font-semibold text-white">
          Barra inferior <span className="text-xs font-normal text-slate-400">({barCount} de {MAX_BAR_SHORTCUTS})</span>
        </legend>
        <p className="text-xs text-slate-400">Escolha até {MAX_BAR_SHORTCUTS} atalhos. O botão de menu no topo sempre abre todos os módulos.</p>
        <div className="grid grid-cols-1 gap-1">
          {BAR_TAB_CHOICES.map((choice) => {
            const checked = prefs.barTabs.includes(choice.id);
            const blocked = !checked && barCount >= MAX_BAR_SHORTCUTS;
            const lastOne = checked && barCount <= 1;
            return (
              <label
                key={choice.id}
                className={`min-h-[44px] flex items-center gap-3 px-2 py-2 rounded-xl ${blocked ? 'opacity-50' : 'hover:bg-white/5'}`}
              >
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-rose-600"
                  checked={checked}
                  disabled={blocked || lastOne}
                  onChange={() => toggleBarTab(choice.id)}
                  data-testid={`bar-${choice.id}`}
                />
                <span className="text-sm text-slate-100">{choice.label}</span>
              </label>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => onChange({ ...prefs, barTabs: [...DEFAULT_BAR_TABS] })}
          className="min-h-[44px] w-full px-3 rounded-xl bg-slate-800 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2"
        >
          <RotateCcw size={14} /> Restaurar barra padrão
        </button>
      </fieldset>

      {/* Cards do Dashboard */}
      <fieldset className="rounded-2xl bg-[#111827]/80 border border-white/10 p-3.5 space-y-2">
        <legend className="px-1 text-sm font-semibold text-white">Cards do Dashboard</legend>
        <p className="text-xs text-slate-400">Marque o que aparece e use as setas para mudar a ordem. Pelo menos um card fica visível.</p>
        <ul className="space-y-1">
          {prefs.dashCards.map((card, index) => (
            <li key={card.id} className="flex items-center gap-2">
              <label className="flex-1 min-h-[44px] flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-white/5">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-rose-600"
                  checked={card.visible}
                  disabled={card.visible && visibleCards <= 1}
                  onChange={() => toggleCard(card.id)}
                  data-testid={`card-${card.id}`}
                />
                <span className="text-sm text-slate-100">{labelFor(card.id)}</span>
              </label>
              <button
                type="button"
                onClick={() => moveCard(index, -1)}
                disabled={index === 0}
                aria-label={`Subir ${labelFor(card.id)}`}
                className={btnBase}
              >
                <ChevronUp size={18} />
              </button>
              <button
                type="button"
                onClick={() => moveCard(index, 1)}
                disabled={index === prefs.dashCards.length - 1}
                aria-label={`Descer ${labelFor(card.id)}`}
                className={btnBase}
              >
                <ChevronDown size={18} />
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => onChange({ ...prefs, dashCards: DEFAULT_DASH_CARDS.map((c) => ({ ...c })) })}
          className="min-h-[44px] w-full px-3 rounded-xl bg-slate-800 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2"
        >
          <RotateCcw size={14} /> Restaurar dashboard padrão
        </button>
      </fieldset>
    </section>
  );
};
