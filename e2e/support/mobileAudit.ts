import { Page, expect } from '@playwright/test';

/**
 * Auditoria de layout 390px:
 * 1) Sem rolagem horizontal e sem elementos visíveis passando da borda direita.
 * 2) Alvos de toque visíveis dentro de <main> ou diálogos com dimensão mínima de 44px (altura e largura >= 44px quando aplicável, ou ao menos altura >= 44px em botões largos).
 */
export const assertNoHorizontalOverflow = async (page: Page, contextLabel: string) => {
  const result = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const docOverflow = document.documentElement.scrollWidth > vw + 1;
    const out: string[] = [];
    const scrollsX = (el: Element | null): boolean => {
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const st = getComputedStyle(e);
        if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && e.scrollWidth > e.clientWidth) return true;
      }
      return false;
    };
    document.querySelectorAll('main *, [data-mobile-content] *, [role="dialog"] *').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const st = getComputedStyle(el);
      if (st.position === 'fixed' || st.visibility === 'hidden') return;
      if (r.right > vw + 4 && r.left < vw && !scrollsX(el.parentElement)) {
        const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40);
        out.push(`${el.tagName.toLowerCase()} [${Math.round(r.right)}px] ${label}`);
      }
    });
    return { docOverflow, out: out.slice(0, 8) };
  });

  expect(result.docOverflow, `Documento com scrollWidth > 390px em ${contextLabel}`).toBe(false);
  expect(result.out, `Conteúdo fora da tela em ${contextLabel}:\n${result.out.join('\n')}`).toEqual([]);
};

export const assertTouchTargets44 = async (page: Page, contextLabel: string, scopeSelector = 'main, [role="dialog"]') => {
  const small = await page.evaluate((selector) => {
    const bad: string[] = [];
    const containers = document.querySelectorAll(selector);
    const seen = new Set<Element>();
    containers.forEach(container => {
      container.querySelectorAll('button, a[href], [role="button"], [role="switch"]').forEach(el => {
        if (seen.has(el)) return;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const st = getComputedStyle(el);
        if (st.visibility === 'hidden' || st.display === 'none') return;
        if (r.height < 43.5 || r.width < 43.5) {
          const label = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40);
          bad.push(`${el.tagName.toLowerCase()} (${Math.round(r.width)}x${Math.round(r.height)}) "${label}"`);
        }
      });
    });
    return bad.slice(0, 12);
  }, scopeSelector);

  expect(small, `Alvos abaixo de 44px em ${contextLabel}:\n${small.join('\n')}`).toEqual([]);
};
