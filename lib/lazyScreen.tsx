import React from 'react';

/**
 * Tela carregada sob demanda que também pode ser baixada antes do clique.
 * Com o arquivo já na memória ela abre direto, sem passar pelo aviso de carregamento
 * (o React segura esse aviso na tela por cerca de 300 ms, mesmo quando o arquivo chega antes).
 */
export interface LazyScreen {
  (props: any): any;
  displayName?: string;
  preload: () => Promise<void>;
}

/** Deixa as telas que falharam prontas para baixar de novo. Chamado quando o aviso de erro já está na tela. */
export const resetFailedScreens = () => {
  failedResets.forEach(reset => reset());
  failedResets.clear();
};
const failedResets = new Set<() => void>();

export const lazyScreen = <T extends Record<string, any>>(loader: () => Promise<T>, name: keyof T): LazyScreen => {
  let ready: React.ComponentType<any> | null = null;
  let pending: Promise<{ default: React.ComponentType<any> }> | null = null;

  const load = () => {
    pending ??= loader().then(
      m => {
        // memo: digitar na busca do menu ou recolher a barra lateral não redesenha a tela inteira.
        ready = React.memo(m[name] as React.ComponentType<any>) as unknown as React.ComponentType<any>;
        return { default: ready };
      },
      err => {
        pending = null;
        // O lazy que falhou só é trocado depois que o erro aparece na tela (resetFailedScreens);
        // trocar aqui faria o React tentar baixar sem parar, sem nunca mostrar o erro.
        failedResets.add(() => { Pending = React.lazy(load); });
        throw err;
      },
    );
    return pending;
  };
  let Pending = React.lazy(load);

  const Screen = ((props: any) => {
    // Escolhido uma vez por montagem: a tela aberta não é remontada quando o arquivo termina de baixar.
    const [Component] = React.useState<React.ComponentType<any>>(() => ready ?? (Pending as unknown as React.ComponentType<any>));
    return <Component {...props} />;
  }) as LazyScreen;
  Screen.displayName = `Lazy(${String(name)})`;
  // Baixar antes é só adiantamento: se falhar, a tela tenta de novo ao abrir.
  Screen.preload = () => load().then(() => undefined, () => undefined);
  return Screen;
};

/**
 * Baixa as telas uma de cada vez, quando o navegador está ocioso. Respeita o modo de economia de dados
 * e conexões muito lentas. Devolve a função que cancela.
 */
export const preloadWhenIdle = (screens: LazyScreen[]): (() => void) => {
  const connection = (navigator as any).connection;
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return () => {};
  let cancelled = false;
  const idle: (cb: () => void) => void = (window as any).requestIdleCallback
    ? cb => (window as any).requestIdleCallback(cb, { timeout: 2000 })
    : cb => window.setTimeout(cb, 200);
  const queue = [...screens];
  const next = () => {
    if (cancelled) return;
    const screen = queue.shift();
    if (screen) void screen.preload().then(() => idle(next));
  };
  idle(next);
  return () => { cancelled = true; };
};
