import { describe, expect, it } from 'vitest';
import { CONTATO_WHATSAPP_URL } from '../lib/support';

describe('contato por WhatsApp', () => {
  it('usa wa.me com DDI 55, DDD 62 e o número do dono', () => {
    expect(CONTATO_WHATSAPP_URL).toBe('https://wa.me/5562994232948');
    const digits = CONTATO_WHATSAPP_URL.replace('https://wa.me/', '');
    expect(digits).toMatch(/^55\d{10,11}$/);
    expect(digits.slice(2, 4)).toBe('62');
  });
});
