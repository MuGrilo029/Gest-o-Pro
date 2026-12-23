import { randomUUID } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { AddressInfo } from 'node:net';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { test, expect, Browser } from '@playwright/test';
import { installSupabaseMock, seedDefault } from '../e2e/support/supabaseMock';

/**
 * Mede o build de produção (PERF_DIST) com banco falso e dados de loja movimentada:
 * abertura do login, entrada até a primeira tela e troca entre módulos.
 * Rede e processador limitados pelo Chrome, só neste teste local. Nada sai desta máquina.
 */
const DIST = path.resolve(process.env.PERF_DIST || 'dist');
const RUNS = Number(process.env.PERF_RUNS || 5);
const OUT = process.env.PERF_OUT;

const PROFILES = {
  desktop: { mode: 'desktop', viewport: { width: 1366, height: 860 }, cpu: 2, kbps: 10_000, rtt: 40 },
  celular: { mode: 'mobile', viewport: { width: 390, height: 844 }, cpu: 4, kbps: 1_600, rtt: 150 },
} as const;
const MODULES: Record<keyof typeof PROFILES, string[]> = {
  desktop: ['Relatórios', 'Contas a Pagar', 'Boletos', 'Vendas / PDV', 'Histórico de Vendas', 'Orçamentos', 'Clientes', 'Estoque', 'Produção', 'Fornecedores', 'Encomendas', 'Entregas', 'Configurações', 'Equipe', 'Dashboard'],
  celular: ['Relatórios', 'Contas a Pagar', 'Boletos', 'Orçamentos', 'Clientes', 'Produção', 'Fornecedores', 'Encomendas', 'Entregas', 'Configurações', 'Equipe'],
};

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.jpg': 'image/jpeg', '.png': 'image/png' };
const cache = new Map<string, Buffer>();
let server: Server;
let base = '';

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const name = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(DIST, name === '/' ? 'index.html' : name);
    if (!file.startsWith(DIST) || !existsSync(file)) { res.writeHead(404).end(); return; }
    const ext = path.extname(file);
    const gz = /html|js|css|svg|json/.test(ext);
    if (!cache.has(file)) cache.set(file, gz ? gzipSync(readFileSync(file)) : readFileSync(file));
    const body = cache.get(file)!;
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'content-length': body.length, ...(gz ? { 'content-encoding': 'gzip' } : {}) }).end(body);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.close(); });

/** Loja movimentada: 300 produtos, 400 clientes, 800 vendas e 1.200 lançamentos. */
const seedBusy = () => {
  const db = seedDefault();
  db.stores[0].plan = 'avancado';
  const day = (i: number) => new Date(Date.now() - (i % 180) * 86400000).toISOString();
  for (let i = 0; i < 300; i++) db.table('products').push({ id: randomUUID(), name: `Produto ${i}`, sku: `P${i}`, price: 100 + i, cost: 50 + i / 2, quantity: i % 20, min_stock: 2, category: `Categoria ${i % 12}`, entry_date: day(i).slice(0, 10) });
  for (let i = 0; i < 400; i++) db.table('customers').push({ id: randomUUID(), name: `Cliente ${i}`, phone: '', email: '', address: '', cpf_cnpj: '' });
  const products = db.table('products');
  for (let i = 0; i < 800; i++) {
    const p = products[i % products.length];
    const id = randomUUID();
    db.table('sales').push({ id, date: day(i), total: p.price, discount: 0, status: i % 10 ? 'COMPLETED' : 'CANCELLED', payment_method: i % 2 ? 'Pix' : 'Cartão de Crédito', payment_type: 'FULL', customer_name: `Cliente ${i % 400}`, delivery_type: 'PICKUP', remaining_status: 'PAID',
      sale_items: [{ id: randomUUID(), sale_id: id, product_id: p.id, product_name: p.name, quantity: 1, unit_price: p.price, total: p.price }] });
  }
  for (let i = 0; i < 1200; i++) db.table('transactions').push({ id: randomUUID(), type: i % 2 ? 'INCOME' : 'EXPENSE', status: i % 5 ? 'PAID' : 'PENDING', amount: 50 + i, date: day(i), due_date: day(i), description: `Lançamento ${i}`, category: `Conta ${i % 8}`, account_type: 'FIXED' });
  return db;
};

/** Clica e espera, dentro da página, o conteúdo novo pintar (sem o tempo de ida e volta do Playwright). */
const switchTo = (label: string) => `new Promise((resolve, reject) => {
  const label = ${JSON.stringify(label)};
  const main = document.querySelector('main');
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label);
  if (!btn || !main) return reject(new Error('sem botão: ' + label));
  const isLoading = () => /Carregando/.test(main.textContent) || !!main.querySelector('[data-carregando]');
  const before = [...main.querySelectorAll('*')];
  const start = performance.now();
  btn.click();
  const tick = () => {
    if (performance.now() - start > 30000) return reject(new Error('não abriu: ' + label));
    const kept = before.filter(e => e.isConnected).length;
    const changed = kept < before.length / 2;
    if (changed && !isLoading()) return requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - start), 0));
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`;

const measure = async (browser: Browser, name: keyof typeof PROFILES) => {
  const p = PROFILES[name];
  const ctx = await browser.newContext({ viewport: p.viewport, isMobile: p.mode === 'mobile', hasTouch: p.mode === 'mobile', locale: 'pt-BR', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('dialog', d => { void d.dismiss(); });
  await page.addInitScript(mode => localStorage.setItem('COM_STILLO_VIEW_MODE', mode), p.mode);
  await installSupabaseMock(page, seedBusy());
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: p.rtt, downloadThroughput: p.kbps * 125, uploadThroughput: p.kbps * 125 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  const r: Record<string, number> = {};

  await page.goto(`${base}/`, { waitUntil: 'commit' });
  const email = page.getByLabel(/e-?mail/i).first();
  await email.waitFor();
  r['login: tela pronta'] = await page.evaluate(() => performance.now());
  await page.waitForLoadState('networkidle');
  r['login: primeira pintura'] = await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN);
  r['login: KB baixados'] = await page.evaluate(() => (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(e => e.name.startsWith(location.origin)).reduce((a, e) => a + e.encodedBodySize, 0) / 1024);

  await email.fill('dono@e2e.test');
  await page.getByLabel(/senha/i).first().fill('senha-dono');
  await page.evaluate(() => { (window as any).__t = performance.now(); });
  await page.getByRole('button', { name: /^entrar no sistema$/i }).click();
  await page.waitForFunction(() => {
    const m = document.querySelector('main');
    return !!m && m.textContent!.length > 200 && !/Carregando/.test(m.textContent!) && !m.querySelector('[data-carregando]');
  }, undefined, { polling: 'raf' });
  r['entrar: primeira tela'] = await page.evaluate(() => performance.now() - (window as any).__t);

  // O dono leva alguns segundos olhando a primeira tela antes de abrir outra.
  await page.waitForTimeout(4000);
  const nav = page.getByRole('navigation', { name: /navegação principal/i });
  for (const round of ['1a vez', 'de novo']) {
    for (const label of MODULES[name]) {
      if (name === 'celular') {
        await nav.getByRole('button', { name: 'Mais' }).click();
        const back = page.getByRole('button', { name: 'Voltar para Mais' });
        if (await back.isVisible()) await back.click();
        await page.getByRole('button', { name: label, exact: true }).waitFor();
      }
      r[`${round}: ${label}`] = await page.evaluate(switchTo(label)) as number;
      await page.waitForTimeout(150);
    }
  }
  await ctx.close();
  return r;
};

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

test('mede abertura, entrada e troca de telas', async ({ browser }) => {
  const result: Record<string, Record<string, number>> = {};
  for (const name of Object.keys(PROFILES) as (keyof typeof PROFILES)[]) {
    const runs: Record<string, number>[] = [];
    for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, name));
    const med: Record<string, number> = {};
    for (const k of Object.keys(runs[0])) med[k] = Math.round(median(runs.map(x => x[k])));
    for (const round of ['1a vez', 'de novo']) {
      const v = Object.entries(med).filter(([k]) => k.startsWith(`${round}:`)).map(([, x]) => x);
      med[`${round} (mediana das telas)`] = median(v);
      med[`${round} (pior tela)`] = Math.max(...v);
    }
    result[name] = med;
  }
  console.log(JSON.stringify(result, null, 1));
  if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 1));
  expect(Object.keys(result)).toHaveLength(2);
});
