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

/**
 * Contraste de texto visível (WCAG): cada texto na tela compara sua cor com o fundo efetivo
 * (primeiro ancestral com fundo opaco). Texto com razão < `min` é reportado.
 */
export const findLowContrastText = async (page: Page, scopeSelector = 'main', min = 4.5): Promise<string[]> =>
  page.evaluate(({ selector, min }) => {
    const parse = (c: string): [number, number, number, number] | null => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    // Fundo em gradiente não tem uma cor só: o texto é pulado (o desenho é escuro por padrão).
    const bgOf = (el: Element): [number, number, number] | null => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        if (getComputedStyle(e).backgroundImage !== 'none') return null;
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c[3] > 0.9) return [c[0], c[1], c[2]];
      }
      return [255, 255, 255];
    };
    const out: string[] = [];
    document.querySelectorAll(selector).forEach(root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || '').trim();
        const el = node.parentElement;
        if (!text || !el) continue;
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || st.display === 'none') continue;
        const fg = parse(st.color);
        if (!fg) continue;
        const bg = bgOf(el);
        if (!bg) continue;
        const a = lum(fg), b = lum(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < min) out.push(`${ratio.toFixed(1)}:1 "${text.slice(0, 40)}"`);
      }
    });
    return out.slice(0, 10);
  }, { selector: scopeSelector, min });

/** Avisa quando a barra de filtros rola na horizontal (o usuário não vê que há mais opções). */
export const assertNoHiddenHorizontalScroll = async (page: Page, contextLabel: string) => {
  const hidden = await page.evaluate(() => {
    const out: string[] = [];
    document.querySelectorAll('main *').forEach(el => {
      const st = getComputedStyle(el);
      if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2) {
        out.push((el.getAttribute('aria-label') || el.className || el.tagName).toString().slice(0, 50));
      }
    });
    return out;
  });
  expect(hidden, `Barra com rolagem horizontal escondida em ${contextLabel}: ${hidden.join(' | ')}`).toEqual([]);
};

/** Contraste do texto de dica (placeholder) de cada campo visível, WCAG >= `min`. */
export const findLowContrastPlaceholders = async (page: Page, scopeSelector = 'main', min = 4.5): Promise<string[]> =>
  page.evaluate(({ selector, min }) => {
    const parse = (c: string): number[] | null => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      return m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el: Element): number[] => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && (c[3] ?? 1) > 0.9) return c;
      }
      return [255, 255, 255];
    };
    const out: string[] = [];
    document.querySelectorAll(selector).forEach(root => {
      root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const ph = parse(getComputedStyle(el, '::placeholder').color);
        if (!ph) return;
        const bg = bgOf(el);
        const a = lum(ph), b = lum(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < min) out.push(`${ratio.toFixed(1)}:1 "${(el.getAttribute('placeholder') || '').slice(0, 40)}"`);
      });
    });
    return out.slice(0, 10);
  }, { selector: scopeSelector, min });
