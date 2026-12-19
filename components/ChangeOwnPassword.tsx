import React, { useState } from 'react';
import { changeOwnPassword, ownPasswordProblem } from '../lib/ownPassword';
import { PASSWORD_RULE_LABEL } from '../lib/utils';

/** Troca a senha de quem está logado. Fica fora do formulário de Dados da Empresa. */
export const ChangeOwnPassword: React.FC = () => {
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const problem = ownPasswordProblem(next, confirm);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    setMessage(null);
    try {
      await changeOwnPassword(next);
      setNext('');
      setConfirm('');
      setMessage({ kind: 'ok', text: 'Senha trocada.' });
    } catch (err: any) {
      setMessage({ kind: 'error', text: err?.message || 'Não foi possível trocar a senha.' });
    } finally {
      setBusy(false);
    }
  };

  const field = 'mt-1 w-full min-h-[44px] rounded-lg border border-wine-200 dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900';

  return (
    <section className="max-w-2xl mb-6 p-4 rounded-lg border border-wine-100 dark:border-slate-700" aria-labelledby="own-password-title">
      <h3 id="own-password-title" className="text-lg font-semibold text-wine-900 dark:text-white mb-2">Minha senha</h3>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">Nova senha ({PASSWORD_RULE_LABEL})
          <input type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} className={field} aria-describedby="own-password-help" />
        </label>
        <label className="block text-sm">Confirmar nova senha
          <input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={field} />
        </label>
        <p id="own-password-help" className="text-xs text-wine-500 dark:text-slate-400">Se você entrou com a senha provisória, troque por uma sua aqui.</p>
        {problem && next !== '' && <p role="status" className="text-xs text-amber-800 dark:text-amber-200">{problem}</p>}
        {message && <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'text-sm text-red-700 dark:text-red-300' : 'text-sm text-green-700 dark:text-green-300'}>{message.text}</p>}
        <button type="submit" disabled={busy || problem !== null} className="px-4 py-2 rounded-lg bg-wine-900 text-white text-sm font-semibold disabled:opacity-50">
          {busy ? 'Trocando…' : 'Trocar senha'}
        </button>
      </form>
    </section>
  );
};
