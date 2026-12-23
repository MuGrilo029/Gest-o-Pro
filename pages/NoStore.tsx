import React, { useEffect, useState } from 'react';
import { Store, LogOut, RefreshCcw, Clock, Ban } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStore } from '../contexts/StoreContext';
import { MODULES } from '../lib/modules';
import { MySignupRequest, mySignupRequest, sendSignupAgain } from '../lib/signupQueue';
import { CONTATO_WHATSAPP_URL } from '../lib/support';

/**
 * Tela para quem entrou mas ainda não participa de nenhuma loja.
 * O administrador da plataforma cria a primeira loja aqui; os demais
 * esperam ser adicionados por um dono ou gerente.
 * Cadastro público (090): mostra "em análise" ou "não aprovado" até o admin decidir.
 */
export const NoStore: React.FC = () => {
  const { user, signOut } = useAuth();
  const { isPlatformAdmin, createStore, reload } = useStore();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [request, setRequest] = useState<MySignupRequest | null>(null);
  const [checking, setChecking] = useState(false);
  const [againName, setAgainName] = useState('');
  const [againBusy, setAgainBusy] = useState(false);
  const [againError, setAgainError] = useState('');

  useEffect(() => {
    if (isPlatformAdmin) return;
    let alive = true;
    mySignupRequest().then(r => { if (alive) setRequest(r); });
    return () => { alive = false; };
  }, [isPlatformAdmin]);

  // Enquanto o cadastro está pendente, consulta o status sozinho: ao ser aprovado, recarrega e entra.
  // Para quando sai de "pending" (aprovado ou recusado), e a tela não recarrega em loop.
  useEffect(() => {
    if (isPlatformAdmin || request?.status !== 'pending') return;
    let busy = false;
    const id = window.setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await mySignupRequest();
        if (!r) return;
        setRequest(r);
        if (r.status === 'approved') await reload();
      } finally {
        busy = false;
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [isPlatformAdmin, request?.status, reload]);

  const sendAgain = async (e: React.FormEvent) => {
    e.preventDefault();
    const nome = againName.trim();
    if (nome.length < 2) { setAgainError('Informe o nome da loja (de 2 a 100 caracteres).'); return; }
    setAgainBusy(true);
    setAgainError('');
    try {
      await sendSignupAgain(nome);
      setRequest(await mySignupRequest());
    } catch (err: any) {
      setAgainError(err?.message || 'Não foi possível enviar o pedido.');
    } finally {
      setAgainBusy(false);
    }
  };

  const checkAgain = async () => {
    setChecking(true);
    try {
      const r = await mySignupRequest();
      setRequest(r);
      await reload();
    } finally {
      setChecking(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await createStore(name, MODULES.filter(m => !m.core && m.defaultEnabled).map(m => m.key));
    } catch (err: any) {
      setError(err.message || 'Não foi possível criar a loja.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-wine-50 dark:bg-slate-900 px-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-wine-100 dark:border-slate-700 p-8">
        <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-wine-50 dark:bg-slate-700 flex items-center justify-center text-wine-700 dark:text-wine-300">
          <Store size={32} />
        </div>

        {isPlatformAdmin ? (
          <>
            <h1 className="text-2xl font-bold text-center text-wine-950 dark:text-white mb-2">Crie sua primeira loja</h1>
            <p className="text-center text-wine-600 dark:text-slate-400 mb-6">
              Depois você liga e desliga módulos e adiciona a equipe em "Administração (Lojas)".
            </p>
            <form onSubmit={handleCreate} className="space-y-4">
              <label className="block">
                <span className="block text-xs font-semibold text-wine-700 dark:text-slate-300 uppercase mb-1">Nome da loja</span>
                <input
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                  autoFocus
                  className="w-full px-4 py-3 rounded-lg border border-wine-200 dark:border-slate-600 bg-wine-50/50 dark:bg-slate-700 text-wine-950 dark:text-white focus:outline-none focus:ring-2 focus:ring-wine-500"
                />
              </label>
              {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="w-full py-3 rounded-lg bg-wine-900 text-white font-semibold hover:bg-wine-800 disabled:opacity-50 transition-colors"
              >
                {saving ? 'Criando...' : 'Criar loja'}
              </button>
            </form>
          </>
        ) : request?.status === 'pending' || request?.status === 'approved' ? (
          <div data-testid="cadastro-em-analise">
            <h1 className="text-2xl font-bold text-center text-wine-950 dark:text-white mb-2 flex items-center justify-center gap-2">
              <Clock size={22} aria-hidden="true" /> Aguardando a aprovação do administrador
            </h1>
            <p className="text-center text-wine-600 dark:text-slate-400 mb-6">
              Recebemos o cadastro da loja <strong className="text-wine-900 dark:text-white">{request.storeName}</strong>.
              Esta tela atualiza sozinha: o acesso entra assim que a equipe do Gestão Pro aprovar. Nenhum e-mail é enviado.
            </p>
            <button
              onClick={checkAgain}
              disabled={checking}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-lg bg-wine-900 text-white font-semibold hover:bg-wine-800 disabled:opacity-60 transition-colors"
            >
              <RefreshCcw size={18} className={checking ? 'animate-spin' : ''} /> Verificar de novo
            </button>
            <a
              href={CONTATO_WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="cadastro-whatsapp"
              className="mt-3 w-full flex items-center justify-center gap-2 py-3 rounded-lg border border-wine-200 dark:border-slate-600 text-wine-900 dark:text-white font-semibold hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
            >
              Falar no WhatsApp
            </a>
          </div>
        ) : request?.status === 'refused' ? (
          <div data-testid="cadastro-recusado">
            <h1 className="text-2xl font-bold text-center text-wine-950 dark:text-white mb-2 flex items-center justify-center gap-2">
              <Ban size={22} aria-hidden="true" /> Cadastro não aprovado
            </h1>
            <p className="text-center text-wine-600 dark:text-slate-400 mb-6">
              O cadastro de <strong className="text-wine-900 dark:text-white">{user?.email}</strong> não foi aprovado.
              Se acha que é um engano, fale com a gente no WhatsApp.
            </p>
            <form onSubmit={sendAgain} className="space-y-3" data-testid="cadastro-recusado-novo-pedido">
              <p className="text-center text-sm text-wine-600 dark:text-slate-400">
                Quer tentar de novo? Envie um novo pedido com o nome da loja.
              </p>
              <input
                aria-label="Nome da loja"
                value={againName}
                onChange={e => setAgainName(e.target.value)}
                maxLength={100}
                placeholder="Nome da loja"
                disabled={againBusy}
                className="w-full rounded-lg border border-wine-200 dark:border-white/10 bg-white dark:bg-[#0D111C] px-3 py-2 text-sm"
              />
              {againError && <p role="alert" className="text-sm text-red-600">{againError}</p>}
              <button
                type="submit"
                disabled={againBusy}
                className="w-full py-3 rounded-lg bg-wine-900 text-white font-semibold hover:bg-wine-800 disabled:opacity-60 transition-colors"
              >
                {againBusy ? 'Enviando...' : 'Enviar novo pedido'}
              </button>
            </form>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-bold text-center text-wine-950 dark:text-white mb-2">Você ainda não está em uma loja</h1>
            <p className="text-center text-wine-600 dark:text-slate-400 mb-6">
              Peça ao dono ou gerente da loja para adicionar o e-mail{' '}
              <strong className="text-wine-900 dark:text-white">{user?.email}</strong> na equipe.
              Depois, toque em "Verificar de novo".
            </p>
            <button
              onClick={() => reload()}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-lg bg-wine-900 text-white font-semibold hover:bg-wine-800 transition-colors"
            >
              <RefreshCcw size={18} /> Verificar de novo
            </button>
          </>
        )}

        <button
          onClick={() => signOut()}
          className="mt-4 w-full flex items-center justify-center gap-2 py-2 text-sm text-wine-600 dark:text-slate-400 hover:text-red-600 transition-colors"
        >
          <LogOut size={16} /> Sair
        </button>
      </div>
    </div>
  );
};
