// Ponte só para o endereço fixo da branch de teste: a manage-users aceita chamadas do navegador apenas do
// endereço publicado. Aqui seguem somente a sessão, a chave pública e o corpo; cookies do site nunca saem.
// Login e permissão continuam conferidos pela função no Supabase. Em qualquer outro endereço responde 404.
const TEST_HOST = 'gest-o-pro-git-teste-murlos-projects.vercel.app';
const TARGET = 'https://yfyckreoprwfwhjadfkl.supabase.co/functions/v1/manage-users';

const reply = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('host') !== TEST_HOST) return reply(404, 'Não encontrado.');
  const authorization = request.headers.get('authorization');
  if (!authorization) return reply(401, 'Faça login novamente.');
  try {
    const res = await fetch(TARGET, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authorization, apikey: request.headers.get('apikey') || '' },
      body: await request.text(),
    });
    return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch {
    return reply(502, 'O servidor não respondeu. Tente de novo.');
  }
}
