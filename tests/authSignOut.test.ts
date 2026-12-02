import { describe, it, expect, vi } from 'vitest';
import { LOGOUT_SCOPE, signOutThisDevice } from '../lib/authSignOut';

describe('Sair do app', () => {
  it('usa escopo local: não encerra as outras sessões da conta', () => {
    expect(LOGOUT_SCOPE).toBe('local');
  });

  it('chama signOut com { scope: "local" } exatamente uma vez', async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    await signOutThisDevice({ auth: { signOut } });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('não envia escopo global em nenhum caso', async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    await signOutThisDevice({ auth: { signOut } });
    const sent = signOut.mock.calls[0][0] as { scope?: string };
    expect(sent.scope).not.toBe('global');
    expect(sent.scope).not.toBe('others');
  });
});
