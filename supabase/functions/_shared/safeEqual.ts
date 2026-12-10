// Comparação em tempo constante via HMAC-SHA256 (E04):
// Ambos os valores geram digests de 32 bytes antes da comparação, não vazando o tamanho do segredo.
const enc = new TextEncoder();
const keyPromise = crypto.subtle.importKey(
  'raw',
  crypto.getRandomValues(new Uint8Array(32)),
  { name: 'HMAC', hash: 'SHA-256' },
  false,
  ['sign'],
);

export const safeEqual = async (a: string, b: string): Promise<boolean> => {
  const key = await keyPromise;
  const [da, db] = await Promise.all([
    crypto.subtle.sign('HMAC', key, enc.encode(a)),
    crypto.subtle.sign('HMAC', key, enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    diff |= x[i] ^ y[i];
  }
  return diff === 0 && a.length > 0 && b.length > 0;
};
