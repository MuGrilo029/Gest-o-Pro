// Limitador de taxa para Edge Functions (E01).
// - IP do cliente: o gateway do Supabase acrescenta o IP que viu no FIM do x-forwarded-for. O primeiro item
//   vem do cliente e pode ser forjado; por isso só o último item é usado (`clientIp`).
//   Não verificado no painel (MCP supabase-dev fora do ar): se a borda não acrescentar o cabeçalho, todas as
//   requisições sem XFF caem na chave 'unknown' e dividem o mesmo limite.
// - Limite global: `allowGlobal` usa a RPC `check_rate_limit` (migração 089, tabela `edge_rate_limits`, só
//   service_role), que vale entre todas as instâncias Deno. Se a RPC falhar ou não existir, cai no limite em
//   memória de cada instância (`allow`), que é o comportamento antigo.

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** Remove buckets expirados periodicamente. */
const cleanup = () => {
  const now = Date.now();
  for (const [k, b] of buckets) {
    if (b.resetAt <= now) buckets.delete(k);
  }
};

/**
 * Verifica e consome uma unidade do limite em memória (por instância).
 * @returns true se permitido, false se excedeu.
 */
export const allow = (key: string, limit: number, windowMs: number): boolean => {
  cleanup();
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count += 1;
  return true;
};

export interface RpcClient {
  rpc: (fn: string, params: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Verifica e consome uma unidade do limite global no banco (entre instâncias Deno).
 * Se a RPC falhar, aplica o limite em memória, sem derrubar a função.
 */
export const allowGlobal = async (
  admin: RpcClient | null | undefined,
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> => {
  if (admin) {
    try {
      const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const { data, error } = await admin.rpc('check_rate_limit', {
        p_key: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (!error && typeof data === 'boolean') return data;
    } catch {
      // cai no limite em memória abaixo
    }
  }
  return allow(key, limit, windowMs);
};

/** IP do cliente: o último item do x-forwarded-for (acrescentado pelo gateway, não pelo cliente). */
export const clientIp = (req: Request): string => {
  const xff = req.headers.get('x-forwarded-for');
  const last = xff?.split(',').at(-1)?.trim();
  return last || 'unknown';
};

/** Chave por IP confiável + rota (fallback quando não há usuário). */
export const clientKey = (req: Request, route: string): string => `${route}:${clientIp(req)}`;
