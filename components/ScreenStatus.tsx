import React, { Component } from 'react';
import { resetFailedScreens } from '../lib/lazyScreen';

/** Esqueleto no lugar do conteúdo enquanto a tela abre: menu e topo continuam no lugar. */
export const ScreenSkeleton: React.FC<{ dark?: boolean }> = ({ dark = false }) => {
  const block = dark ? 'bg-white/10' : 'bg-wine-100 dark:bg-slate-700';
  return (
    <div role="status" data-carregando className="w-full space-y-5 animate-pulse">
      <span className="sr-only">Carregando tela...</span>
      <div className={`h-8 w-2/3 max-w-xs rounded-lg ${block}`} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map(i => <div key={i} className={`h-20 rounded-xl ${block}`} />)}
      </div>
      <div className={`h-64 rounded-xl ${block}`} />
    </div>
  );
};

interface Props {
  children: React.ReactNode;
  /** Muda quando outra tela é aberta: o erro da anterior some. */
  screenKey: string;
  /** Fundo escuro fixo (celular): usa os textos claros mesmo com o tema claro. */
  dark?: boolean;
}

interface State {
  failed: boolean;
  screenKey: string;
}

// O projeto não declara @types/react, então a base da classe é tipada aqui explicitamente.
const ErrorBase = Component as unknown as new (props: Props) => {
  props: Props;
  state: State;
  setState(partial: Partial<State>): void;
};

/** Uma tela que falha (ou não baixa por falta de internet) não derruba o sistema: o menu continua funcionando. */
export class ScreenErrorBoundary extends ErrorBase {
  constructor(props: Props) {
    super(props);
    this.state = { failed: false, screenKey: props.screenKey };
  }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.screenKey !== state.screenKey ? { failed: false, screenKey: props.screenKey } : null;
  }

  componentDidCatch(error: Error) {
    console.error('Tela não abriu:', error.message);
    resetFailedScreens();
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={this.props.dark ? 'dark' : undefined}><div role="alert" className="min-h-[50vh] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-lg font-bold text-wine-900 dark:text-white">Esta tela não abriu.</p>
        <p className="max-w-md text-sm text-wine-ink dark:text-slate-300">
          Confira a internet e tente de novo. Se continuar, atualize o sistema: pode haver uma versão nova.
        </p>
        <div className="flex flex-wrap justify-center gap-2 mt-2">
          <button type="button" onClick={() => this.setState({ failed: false })} className="min-h-[44px] px-5 rounded-lg bg-wine-900 text-white text-sm font-semibold hover:bg-wine-800">
            Tentar de novo
          </button>
          <button type="button" onClick={() => window.location.reload()} className="min-h-[44px] px-5 rounded-lg border border-wine-200 dark:border-slate-600 text-wine-800 dark:text-slate-100 text-sm font-semibold">
            Atualizar o sistema
          </button>
        </div>
      </div></div>
    );
  }
}
