/**
 * Regras de classificação de despesas usadas nos relatórios (desktop e celular).
 * Puras: sem store e sem React. Mudar aqui muda o DRE nos dois lugares.
 */

const COST_KEYWORDS = ['matéria prima', 'insumo', 'produção', 'custo variável', 'cmv', 'frete de compra'];

/** Custo direto (entra no CMV) = categoria marcada como CMV ou nome que contém palavra-chave de custo. */
export const isDirectCost = (catObject: any, categoryName: string, groupName?: string) => {
    if (catObject?.isCmv) return true;
    const cat = (categoryName || '').toLowerCase();
    const grp = (groupName || '').toLowerCase();
    return COST_KEYWORDS.some(kw => cat.includes(kw) || grp.includes(kw));
};

/** Acha a categoria pelo id ou pelo nome (sem acento e sem caixa). Em caso de nome repetido, prefere a de despesa. */
export const matchCategory = (catName: string, categories: any[]) => {
    if (!catName) return undefined;

    // Suporte a match por ID (caso a categoria tenha sido salva pelo UUID no banco novo)
    const exactIdMatch = categories.find(c => c.id === catName);
    if (exactIdMatch) return exactIdMatch;

    const normalizedTarget = catName.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    if (!normalizedTarget) return undefined;

    const matches = categories.filter(c =>
        (c.name || '').normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim() === normalizedTarget
    );

    return matches.find(c => c.type === 'EXPENSE') || matches[0];
};
