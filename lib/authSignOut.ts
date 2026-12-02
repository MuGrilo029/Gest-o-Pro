/**
 * Sair do botão do app encerra só esta sessão (este aparelho/aba).
 * Escopo 'global' derrubaria as outras sessões da conta (outros aparelhos), o que não é o esperado
 * para o botão Sair (decisão do dono, 2/12). Encerrar todas as sessões fica para uma ação própria.
 */
export const LOGOUT_SCOPE = 'local' as const;

export interface SignOutCapable {
  auth: {
    signOut: (options: { scope: typeof LOGOUT_SCOPE }) => Promise<unknown>;
  };
}

export const signOutThisDevice = (client: SignOutCapable): Promise<unknown> =>
  client.auth.signOut({ scope: LOGOUT_SCOPE });
