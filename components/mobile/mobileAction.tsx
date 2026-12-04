import React, { useCallback, useState } from 'react';

/**
 * Estado de salvar/excluir para telas mobile: marca ocupado durante a ação
 * e guarda uma mensagem de erro visível quando a ação lança exceção.
 */
export const useMobileAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => unknown, failMessage: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'erro desconhecido');
      setError(failMessage);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
};

export const MobileActionError: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <p role="alert" className="text-xs font-semibold text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl p-2.5">
      {message}
    </p>
  ) : null;
