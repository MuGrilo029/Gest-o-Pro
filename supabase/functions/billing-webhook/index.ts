// Edge Function: billing-webhook (E02 e E03)
//
// Recebe eventos de cobrança do Asaas e aplica no banco pela RPC process_billing_event (idempotente pelo id).
// Formato conferido na documentação oficial do Asaas (docs.asaas.com, dez/2026):
//   - cabeçalho `asaas-access-token` com o token configurado no webhook;
//   - corpo: `id` (evt_...), `event` (nome), `payment` (PAYMENT_*) ou `subscription` (SUBSCRIPTION_*).
//
// Segredos (Supabase > Edge Functions > Secrets):
//   BILLING_WEBHOOK_TOKEN   token configurado no webhook do Asaas (32 a 255 caracteres)
//   BILLING_GRACE_DAYS      carência em dias para atraso (padrão 5)
//   SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são injetados pelo Supabase.
//
// Regras:
//   - Token primeiro (E03): token certo não passa pelo limite de taxa; token errado recebe 401 e conta no limite.
//     Sem BILLING_WEBHOOK_TOKEN configurado, a função recusa tudo (fail closed).
//   - A LOJA NUNCA VEM DO CORPO (E02). Ela é achada pelo vínculo gravado no servidor:
//     subscriptions.gateway_subscription_id = payment.subscription (ou subscription.id, em evento de assinatura).
//     Sem vínculo, o evento é ignorado. Não há vínculo gravado pelo código hoje: a gravação fica com quem cria
//     a assinatura no Asaas (pendente, ver relatório).
//   - O PLANO também vem do servidor (subscriptions.plan_id), inclusive 'customizado'.
//   - O vencimento é calculado no servidor: a partir do maior entre agora e o fim atual, +1 mês ou +1 ano.
//   - Eventos que o sistema não usa respondem 200 com status "ignorado" (o Asaas não reenvia).
//   - Evento repetido responde 200 com status "duplicado".
//
// Mapeamento (evento Asaas -> tipo no banco):
//   PAYMENT_CONFIRMED                       -> confirmed
//     (PAYMENT_RECEIVED não entra: o mesmo pagamento geraria duas renovações. Ver relatório.)
//   PAYMENT_OVERDUE                         -> late
//   PAYMENT_REFUNDED                        -> refunded
//   SUBSCRIPTION_INACTIVATED, SUBSCRIPTION_DELETED -> canceled
//     (a documentação não diz qual dos dois acontece no cancelamento; os dois encerram a assinatura. Confirmar.)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import { allowGlobal, clientKey } from '../_shared/rateLimit.ts';
import { safeEqual } from '../_shared/safeEqual.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = Deno.env.get('BILLING_WEBHOOK_TOKEN') || '';
const GRACE_DAYS = Math.max(0, Number(Deno.env.get('BILLING_GRACE_DAYS') ?? '5') || 5);

type Tipo = 'confirmed' | 'late' | 'canceled' | 'refunded';
const TIPO_POR_EVENTO: Record<string, Tipo> = {
  PAYMENT_CONFIRMED: 'confirmed',
  PAYMENT_OVERDUE: 'late',
  PAYMENT_REFUNDED: 'refunded',
  SUBSCRIPTION_INACTIVATED: 'canceled',
  SUBSCRIPTION_DELETED: 'canceled',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Soma um ciclo à data base: 1 mês (monthly) ou 1 ano (annual). */
const somaCiclo = (base: Date, ciclo: string): Date => {
  const d = new Date(base.getTime());
  // billing_cycle aceita 'monthly' e 'yearly' (009); 'annual' é aceito por segurança.
  if (ciclo === 'yearly' || ciclo === 'annual') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
};

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  // Sem segredo configurado: recusa tudo.
  if (!TOKEN) return json({ error: 'Webhook não configurado.' }, 503);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

  // E03: token certo não é limitado; só quem erra o token entra no limite por IP.
  const recebido = req.headers.get('asaas-access-token') || '';
  if (!(await safeEqual(recebido, TOKEN))) {
    if (!(await allowGlobal(admin, clientKey(req, 'billing-webhook'), 60, 60_000))) {
      return json({ error: 'Muitas requisições. Tente novamente em instantes.' }, 429);
    }
    return json({ error: 'Não autorizado.' }, 401);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Requisição inválida.' }, 400);
  }

  const eventoId = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!eventoId || eventoId.length > 128) return json({ error: 'Evento sem id válido.' }, 400);

  const evento = typeof body?.event === 'string' ? body.event : '';
  const tipo = TIPO_POR_EVENTO[evento];
  if (!tipo) return json({ status: 'ignorado: evento não usado' });

  // Assinatura do Asaas: em evento de pagamento vem em payment.subscription; em evento de assinatura, em subscription.id.
  const assinaturaAsaas = typeof body?.payment?.subscription === 'string'
    ? body.payment.subscription
    : typeof body?.subscription?.id === 'string' ? body.subscription.id : '';
  if (!assinaturaAsaas || assinaturaAsaas.length > 120) return json({ status: 'ignorado: sem assinatura' });

  // Loja e plano pelo vínculo gravado no servidor (nunca pelo corpo).
  const { data: sub, error: subError } = await admin
    .from('subscriptions')
    .select('store_id, plan_id, billing_cycle, current_period_end')
    .eq('gateway_subscription_id', assinaturaAsaas)
    .maybeSingle();
  if (subError) {
    console.error('billing-webhook: falha ao ler assinatura', eventoId, subError.code ?? '');
    return json({ error: 'Não foi possível aplicar o evento.' }, 500);
  }
  if (!sub?.store_id || !sub?.plan_id) return json({ status: 'ignorado: assinatura sem vínculo' });

  let periodEnd: string | null = null;
  if (tipo === 'confirmed') {
    const agora = new Date();
    const fimAtual = sub.current_period_end ? new Date(sub.current_period_end) : null;
    const base = fimAtual && fimAtual.getTime() > agora.getTime() ? fimAtual : agora;
    periodEnd = somaCiclo(base, String(sub.billing_cycle || 'monthly')).toISOString();
  }

  const { data, error } = await admin.rpc('process_billing_event', {
    p_event_id: eventoId,
    p_type: tipo,
    p_store: sub.store_id,
    p_plan: sub.plan_id,
    p_period_end: periodEnd,
    p_grace_days: GRACE_DAYS,
    p_gateway_subscription: assinaturaAsaas,
  });

  if (error) {
    // Sem detalhes internos na resposta; o erro fica só no log do Supabase.
    console.error('billing-webhook: falha ao aplicar evento', eventoId, error.code ?? '');
    return json({ error: 'Não foi possível aplicar o evento.' }, 500);
  }
  return json({ status: data });
});
