import React, { Component } from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
}

// O projeto não declara @types/react, então a base da classe é tipada aqui explicitamente.
const ErrorBase = Component as unknown as new (props: Props) => {
  props: Props;
  state: State;
  setState(partial: Partial<State>): void;
};

/** Limite de erro só da árvore mobile: uma tela que quebra não derruba o app inteiro. */
export class MobileErrorBoundary extends ErrorBase {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error(error.message);
  }

  private retry = () => this.setState({ hasError: false });

  render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div role="alert" data-testid="mobile-error-boundary" className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-[#0B0F19] text-center">
        <p className="text-base font-bold text-white">Algo deu errado nesta tela.</p>
        <p className="text-sm text-slate-300">Seus dados não foram perdidos. Tente de novo para recarregar a tela.</p>
        <button
          type="button"
          onClick={this.retry}
          className="min-h-[44px] min-w-[44px] px-5 rounded-xl bg-gradient-to-r from-red-900 via-wine-900 to-rose-900 text-white text-sm font-bold"
        >
          Tentar de novo
        </button>
      </div>
    );
  }
}
