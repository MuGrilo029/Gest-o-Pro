import { test, expect, login } from './support/fixtures';
import { assertNoHorizontalOverflow, assertTouchTargets44, assertNoHiddenHorizontalScroll, findLowContrastText } from './support/mobileAudit';
import * as path from 'path';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const SHOTS_DIR = 'C:/Users/muril/OpenBot/Shared/mobile-ux-screens/modulos';

const MODULOS: { label: string; file: string }[] = [
  { label: 'Contas a Pagar', file: '01-contas-pagar' },
  { label: 'Contas a Receber', file: '02-contas-receber' },
  { label: 'Boletos', file: '03-boletos' },
  { label: 'Entregas', file: '04-entregas' },
  { label: 'Encomendas', file: '05-encomendas' },
  { label: 'Fornecedores', file: '06-fornecedores' },
  { label: 'Orçamentos', file: '07-orcamentos' },
  { label: 'Produção', file: '08-producao' },
  { label: 'Relatórios', file: '09-relatorios' },
];

test.describe('auditoria mobile 390px — módulos', () => {
  for (const mod of MODULOS) {
    test(`${mod.label}: sem overflow, alvos 44px, contraste, captura`, async ({ page, db }) => {
      // Avançado libera Entregas, Orçamentos, Produção e Relatórios (a loja de teste é Crescimento).
      db!.stores[0].plan = 'avancado';
      await page.addInitScript(() => localStorage.setItem('COM_STILLO_VIEW_MODE', 'mobile'));
      await login(page, 'owner');
      await page.getByRole('navigation', { name: 'Navegação Principal' }).getByRole('button', { name: 'Mais' }).click();
      await page.getByRole('button', { name: new RegExp(`^${mod.label}`) }).first().click();
      await page.waitForLoadState('networkidle');
      await expect(page.getByText(/^carregando/i)).toHaveCount(0, { timeout: 15000 });
      await assertNoHorizontalOverflow(page, mod.label);
      await assertTouchTargets44(page, mod.label, 'main');
      await assertNoHiddenHorizontalScroll(page, mod.label);
      expect(await findLowContrastText(page, 'main'), `Contraste baixo em ${mod.label}`).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS_DIR, `${mod.file}.png`), fullPage: false });
    });
  }
});
