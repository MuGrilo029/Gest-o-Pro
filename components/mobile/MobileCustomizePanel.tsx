import React from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { MobileTab } from './types';
import {
  BAR_TAB_CHOICES,
  DEFAULT_BAR_TABS,
  MAX_BAR_SHORTCUTS,
  MobilePrefs,
} from '../../lib/mobilePrefs';

interface MobileCustomizePanelProps {
  prefs: MobilePrefs;
  onChange: (next: MobilePrefs) => void;
}

/** Escolha dos atalhos da barra inferior. Salva na hora, por usuário. */
export const MobileCustomizePanel: React.FC<MobileCustomizePanelProps> = ({ prefs, onChange }) => {
  const barCount = prefs.barTabs.length;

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

      <p className="px-1 text-xs text-slate-400">
        Os cards do Dashboard ficam no botão de ajustes, no topo do próprio Dashboard.
      </p>
    </section>
  );
};
