import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, UserPlus, X } from 'lucide-react';
import { alertDialog, confirmDialog } from '../UI';
import { CUSTOM_PLAN_CODE, CUSTOM_PLAN_NAME, PLANS, planSellersLabel } from '../../lib/plans';
import { SignupRequestRow, approveSignup, listSignupRequests, refuseSignup } from '../../lib/signupQueue';

/**
 * Fila de cadastros públicos (migração 090). Só o dono do SaaS vê esta tela; o banco confere de novo.
 * - Aprovar: escolhe plano, modo e prazo (mesmas regras do "Criar loja"), confirma e a loja nasce pronta.
 * - Recusar: confirma; sai da fila, os dados pessoais do pedido são apagados (e-mail, nome e loja) e a recusa fica na auditoria.
 * - Atualiza sozinha a cada 15 s (só com a aba aberta); pedidos novos aparecem sem recarregar.
 */

const REFRESH_MS = 15_000;

const btn = 'px-3.5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 disabled:opacity-50';
const btnPrimary = `${btn} bg-[#6366F1] text-white hover:bg-[#5558E6]`;
const btnOutline = `${btn} border border-white/[0.1] bg-[#131826] text-slate-200 hover:bg-white/[0.06]`;
const btnDanger = `${btn} border border-[#F43F5E]/35 bg-[#F43F5E]/10 text-[#FB7185] hover:bg-[#F43F5E]/20`;
const field = 'mt-1 w-full rounded-lg border border-white/[0.08] px-3 py-2 text-sm bg-[#0D111C] text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50';

const PLAN_OPTIONS = [...PLANS.map(p => ({ code: p.code as string, name: `${p.name} (${planSellersLabel(p)})` })), { code: CUSTOM_PLAN_CODE as string, name: CUSTOM_PLAN_NAME }];
const planName = (code: string) => (code === CUSTOM_PLAN_CODE ? CUSTOM_PLAN_NAME : PLANS.find(p => p.code === code)?.name ?? code);
const dateText = (d: Date) => d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const ApproveForm: React.FC<{
  row: SignupRequestRow;
  busy: boolean;
  onApprove: (input: { plan: string; mode: 'trial' | 'paid'; days?: number }) => void;
  onCancel: () => void;
}> = ({ row, busy, onApprove, onCancel }) => {
  const [plan, setPlan] = useState<string>('inicio');
  const [mode, setMode] = useState<'trial' | 'paid'>('trial');
  const [days, setDays] = useState('30');
  const daysNum = Math.floor(Number(days));
  const customNeedsPaid = plan === CUSTOM_PLAN_CODE && mode !== 'paid';
  const valid = !customNeedsPaid && (mode === 'trial' || (daysNum >= 1 && daysNum <= 3650));

  return (
    <form
      onSubmit={e => { e.preventDefault(); if (valid) onApprove({ plan, mode, days: mode === 'paid' ? daysNum : undefined }); }}
      className="mt-3 space-y-3 rounded-lg border border-[#6366F1]/30 bg-[#0D111C] p-3 text-sm"
      data-testid="fila-form-aprovar"
    >
      <label className="block">
        <span className="text-xs font-semibold uppercase text-slate-400">Plano</span>
        <select aria-label="Plano da loja" value={plan} onChange={e => setPlan(e.target.value)} className={field} disabled={busy}>
          {PLAN_OPTIONS.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-xs font-semibold uppercase text-slate-400">Modo</span>
          <select aria-label="Modo" value={mode} onChange={e => setMode(e.target.value as 'trial' | 'paid')} className={field} disabled={busy}>
            <option value="trial">Teste (prazo padrão)</option>
            <option value="paid">Pago</option>
          </select>
        </label>
        {mode === 'paid' && (
          <label className="block">
            <span className="text-xs font-semibold uppercase text-slate-400">Dias</span>
            <input aria-label="Dias de acesso" inputMode="numeric" value={days} onChange={e => setDays(e.target.value.replace(/\D/g, ''))} className={field} disabled={busy} />
          </label>
        )}
      </div>
      {customNeedsPaid && <p className="text-xs text-[#FB7185]">O plano {CUSTOM_PLAN_NAME} é só para loja paga.</p>}
      {row.memberElsewhere && (
        <p className="text-xs text-amber-300" data-testid="fila-aviso-membro">Esta conta já participa de outra loja (ex.: como vendedor). Aprovar cria uma loja própria para ela.</p>
      )}
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} disabled={busy} className={btnOutline}>Cancelar</button>
        <button type="submit" disabled={busy || !valid} className={`${btnPrimary} flex items-center gap-1.5`}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} Aprovar e criar loja
        </button>
      </div>
    </form>
  );
};

export const SignupQueuePanel: React.FC<{ onApproved: () => void }> = ({ onApproved }) => {
  const [rows, setRows] = useState<SignupRequestRow[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const sending = useRef(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await listSignupRequests();
      if (data === null) { setUnavailable(true); setRows([]); return; }
      setRows(data);
    } catch (e: any) {
      setError(e?.message || 'Não foi possível carregar os cadastros pendentes.');
      setRows([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Atualização automática: consulta simples e segura (a fila é pequena e a tabela não tem realtime aberto).
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !sending.current) load();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const run = async (id: string, action: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusyId(id);
    try {
      await action();
    } catch (e: any) {
      await alertDialog(e?.message || 'Não foi possível concluir.', 'Erro');
    } finally {
      sending.current = false;
      setBusyId(null);
      await load();
    }
  };

  const approve = (row: SignupRequestRow, input: { plan: string; mode: 'trial' | 'paid'; days?: number }) => {
    const prazo = input.mode === 'paid' ? `pago por ${input.days} dia(s)` : 'em teste (prazo padrão)';
    const membro = row.memberElsewhere ? '\n\nAtenção: esta conta já participa de outra loja.' : '';
    return run(row.id, async () => {
      const ok = await confirmDialog(
        `Aprovar ${row.fullName || row.email} (${row.email}) e criar a loja "${row.storeName}" no plano ${planName(input.plan)}, ${prazo}? O acesso é liberado na hora.${membro}`,
        { title: 'Aprovar cadastro', confirmLabel: 'Aprovar', danger: false },
      );
      if (!ok) return;
      await approveSignup(row.id, { ...input, confirmMember: row.memberElsewhere });
      setOpenId(null);
      onApproved();
      await alertDialog(`Cadastro aprovado. A loja "${row.storeName}" foi criada e ${row.email} já pode entrar.`, 'Pronto');
    });
  };

  const refuse = (row: SignupRequestRow) => run(row.id, async () => {
    const ok = await confirmDialog(
      `Recusar o cadastro de ${row.fullName || row.email} (${row.email})? A pessoa sai da fila e continua sem acesso. Os dados dela saem do pedido (e-mail, nome e loja); a recusa fica registrada na auditoria. Ela pode enviar um novo pedido depois.`,
      { title: 'Recusar cadastro', confirmLabel: 'Recusar', danger: true },
    );
    if (!ok) return;
    await refuseSignup(row.id);
    if (openId === row.id) setOpenId(null);
  });

  if (unavailable) return null;

  const count = rows?.length ?? 0;
  return (
    <section className="bg-[#131826] rounded-xl border border-white/[0.06] p-4 space-y-3" data-testid="fila-cadastros" aria-labelledby="fila-cadastros-titulo">
      <div className="flex items-center justify-between gap-2">
        <h2 id="fila-cadastros-titulo" className="flex items-center gap-2 text-base font-semibold text-[#F8FAFC]">
          <UserPlus size={18} className="text-[#818CF8]" aria-hidden="true" /> Cadastros pendentes
          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${count ? 'bg-amber-400/15 text-amber-300 border border-amber-400/30' : 'bg-white/[0.06] text-slate-400'}`} data-testid="fila-contagem">{count}</span>
        </h2>
      </div>

      {rows === null && <p className="flex items-center gap-2 text-sm text-slate-300"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Carregando…</p>}
      {error && <p role="alert" className="text-sm text-[#FB7185]">{error}</p>}
      {rows !== null && !error && count === 0 && <p className="text-sm text-slate-400">Nenhum cadastro aguardando aprovação.</p>}

      {count > 0 && (
        <ul className="space-y-2">
          {rows!.map(row => (
            <li key={row.id} className="rounded-lg border border-white/[0.06] bg-[#0B0E17] p-3" data-testid="fila-item">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0 space-y-0.5 text-sm">
                  <p className="font-semibold text-slate-100 break-words">{row.fullName || 'Sem nome'}</p>
                  <p className="text-slate-300 break-all">{row.email}</p>
                  <p className="text-xs text-slate-400">Loja: {row.storeName} · {dateText(row.createdAt)}</p>
                </div>
                <div className="grid grid-cols-2 gap-2 md:flex md:shrink-0">
                  <button
                    onClick={() => setOpenId(openId === row.id ? null : row.id)}
                    disabled={busyId !== null}
                    className={`${btnPrimary} min-h-[44px] md:min-h-0`}
                    aria-expanded={openId === row.id}
                    aria-label={`Aprovar cadastro de ${row.email}`}
                  >Aprovar</button>
                  <button
                    onClick={() => refuse(row)}
                    disabled={busyId !== null}
                    className={`${btnDanger} min-h-[44px] md:min-h-0 flex items-center justify-center gap-1`}
                    aria-label={`Recusar cadastro de ${row.email}`}
                  ><X size={14} aria-hidden="true" /> Recusar</button>
                </div>
              </div>
              {openId === row.id && (
                <ApproveForm row={row} busy={busyId === row.id} onApprove={input => approve(row, input)} onCancel={() => setOpenId(null)} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
