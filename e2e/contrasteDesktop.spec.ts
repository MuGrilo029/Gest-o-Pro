// No modo claro do computador, todo texto precisa de contraste de pelo menos 4,5:1 com o fundo (WCAG AA).
// Fundos em degradê e botões desativados ficam fora da medição.
import { Page } from '@playwright/test';
import { test, expect, login } from './support/fixtures';

const scan = (page: Page) => page.evaluate(() => {
  const parse = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const over = (t: number[], b: number[]) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3]));
  const bgOf = (el: Element) => {
    const layers: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
      const st = getComputedStyle(e);
      if (st.backgroundImage !== 'none') return null;
      const c = parse(st.backgroundColor);
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    return layers.reduceRight((b, c) => over(c, b), [255, 255, 255]);
  };
  const out: any[] = [];
  const add = (el: Element, color: string, text: string) => {
    const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
    if (r.width < 2 || r.height < 2 || st.visibility === 'hidden') return;
    if (el.closest('[disabled],[aria-disabled="true"],svg')) return;
    const fg = parse(color); const bg = bgOf(el); if (!fg || !bg) return;
    let op = fg[3]; for (let e: Element | null = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    const a = lum(over([fg[0], fg[1], fg[2], op], bg)), b = lum(bg);
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (ratio < 4.5) out.push({ ratio: +ratio.toFixed(2), text: text.slice(0, 40), cls: String(el.className).slice(0, 200), bg: bg.map(Math.round).join(',') });
  };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const t = (n.textContent || '').trim(); if (t && n.parentElement && !['SCRIPT', 'STYLE', 'OPTION'].includes(n.parentElement.tagName)) add(n.parentElement, getComputedStyle(n.parentElement).color, t); }
  document.querySelectorAll('input[placeholder],textarea[placeholder]').forEach(el => { if (!(el as HTMLInputElement).value) add(el, getComputedStyle(el, '::placeholder').color, 'PH ' + el.getAttribute('placeholder')); });
  return out;
});

// Cores escolhidas pela loja, das médias às mais claras: nenhuma é bloqueada e nenhuma pode prejudicar a leitura.
for (const tema of ['light', 'dark'] as const) for (const cor of [null, '#0a6cff', '#22c55e', '#facc15', '#ffffff']) test(`textos legíveis no modo ${tema === 'light' ? 'claro' : 'escuro'} (marca ${cor ?? 'padrão'})`, async ({ page, db }) => {
  test.setTimeout(180_000);
  db!.stores[0].plan = 'avancado';
  await page.addInitScript((t) => localStorage.setItem('COM_STILLO_THEME', t), tema);
  if (cor) await page.route('**/rest/v1/rpc/store_brand_color**', r => r.fulfill({ json: cor }));
  await login(page, 'owner');
  const nav = page.getByRole('navigation');
  await expect(nav.getByRole('button').first()).toBeVisible();
  if (cor) await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--brand-ink'))).not.toBe('');
  const ruins: string[] = [];
  let telas = 0;
  const medir = async (tela: string) => {
    await page.waitForTimeout(500);
    telas++;
    for (const x of await scan(page)) ruins.push(`${tela}: "${x.text}" ${x.ratio}:1 fundo ${x.bg} [${x.cls}]`);
  };
  for (const l of (await nav.getByRole('button').allInnerTexts()).map(s => s.trim()).filter(Boolean)) {
    const b = nav.getByRole('button', { name: l, exact: true }).first();
    if (!(await b.isVisible())) continue;
    await b.click();
    await medir(l);
    if (!['Configurações', 'Relatórios'].includes(l)) continue;
    const tabs = page.locator('main').getByRole('tab');
    const abas = (await tabs.count()) ? tabs : page.locator('main button.rounded-t-lg, main button.font-black.uppercase.shrink-0');
    for (let i = 0; i < await abas.count(); i++) {
      const t = (await abas.nth(i).innerText()).trim();
      await abas.nth(i).click();
      await medir(`${l} > ${t}`);
    }
  }
  expect(telas).toBeGreaterThan(20);
  expect(ruins).toEqual([]);
});
