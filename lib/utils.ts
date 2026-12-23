/**
 * Utilitários para lidar com datas (YYYY-MM-DD) sem problemas de fuso horário.
 */

/**
 * Converte uma string 'YYYY-MM-DD' ou ISO Timestamp em um objeto Date local (meia-noite).
 * Evita o problema onde '2023-10-25' vira '2023-10-24 21:00' devido ao GMT-3.
 */
/** Senha mínima (decisão 42): 8 caracteres, sem exigir números. Mesma regra do servidor (manage-users). */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
/** Senha provisória padrão quando o campo fica vazio (decisão 40). O usuário troca depois. */
export const DEFAULT_TEMP_PASSWORD = '12345678';
export const PASSWORD_RULE_LABEL = `mínimo ${PASSWORD_MIN_LENGTH} caracteres`;

/** Valida a senha digitada. Vazio = usa a senha provisória padrão (quem chama decide). */
export const passwordProblem = (p: string): string | null => {
  if (!p) return null;
  if (p.length < PASSWORD_MIN_LENGTH) return `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  if (p.length > PASSWORD_MAX_LENGTH) return `A senha pode ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`;
  return null;
};

export const parseISO = (dateStr: string): Date => {
    if (!dateStr) return new Date();

    // Se for um timestamp ISO completo (contém T ou espaço e :), tenta dar parse direto
    // mas ajustando para meio-dia para evitar problemas de fuso no Dashboard
    if (dateStr.includes('T') || (dateStr.includes('-') && dateStr.includes(':'))) {
        const d = new Date(dateStr);
        return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
    }

    const [year, month, day] = dateStr.split('-').map(Number);
    // Mês no JS é 0-indexed (Janeiro = 0)
    return new Date(year, month - 1, day, 12, 0, 0); // Usamos meio-dia para garantir margem de erro
};

/**
 * Verifica se uma data está dentro do período selecionado.
 * Centraliza a lógica para evitar discrepâncias entre telas.
 */
export const isInRange = (
    dateString: string,
    timeRange: 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR' | 'CUSTOM',
    options: {
        customStart?: string;
        customEnd?: string;
        selectedMonth?: number;
        selectedYear?: number;
    } = {}
) => {
    if (!dateString) return false;

    const dateToCheck = parseISO(dateString);
    dateToCheck.setHours(0, 0, 0, 0);

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const { customStart, customEnd, selectedMonth, selectedYear } = options;

    if (timeRange === 'CUSTOM') {
        // Compara dia com dia: parseISO devolve meio-dia, então o início precisa ir para 00:00 (senão o 1º dia sai).
        if (customStart) {
            const startLimit = parseISO(customStart);
            startLimit.setHours(0, 0, 0, 0);
            if (dateToCheck < startLimit) return false;
        }
        if (customEnd) {
            const endLimit = parseISO(customEnd);
            endLimit.setHours(23, 59, 59, 999);
            if (dateToCheck > endLimit) return false;
        }
        return true;
    }

    if (timeRange === 'TODAY') return dateToCheck.getTime() === today.getTime();

    if (timeRange === 'WEEK') {
        const weekAgo = new Date(today);
        // "7 dias" = hoje e os 6 dias anteriores (mesma regra do gráfico).
        weekAgo.setDate(today.getDate() - 6);
        return dateToCheck >= weekAgo && dateToCheck <= today;
    }

    if (timeRange === 'MONTH') {
        const month = selectedMonth ?? today.getMonth();
        const year = selectedYear ?? today.getFullYear();
        return dateToCheck.getMonth() === month && dateToCheck.getFullYear() === year;
    }

    if (timeRange === 'YEAR') {
        const year = selectedYear ?? today.getFullYear();
        return dateToCheck.getFullYear() === year;
    }

    return true;
};

/**
 * Converte um objeto Date em uma string 'YYYY-MM-DD' segura para o banco.
 * Utiliza o padrão sueco ('sv') que é idêntico ao ISO YYYY-MM-DD.
 */
export const formatISO = (date: Date): string => {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(date);
};

/** Data e hora atuais no fuso oficial de Brasília (ISO com offset -03:00). */
export const formatBrazilDateTime = (date: Date = new Date()): string => {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
        result[part.type] = part.value;
        return result;
    }, {});

    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}-03:00`;
};

/** Formata timestamps sempre no horário de Brasília. */
export const formatBrazilDateTimeDisplay = (dateString: string, withSeconds = false): string => {
    if (!dateString) return '-';
    return new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: withSeconds ? 'medium' : 'short'
    }).format(new Date(dateString));
};

/**
 * Formata uma string 'YYYY-MM-DD' para o padrão brasileiro 'DD/MM/YYYY'.
 */
export const formatDisplayDate = (dateStr: string): string => {
    if (!dateStr) return '-';
    if (dateStr.includes('T') || dateStr.includes(':')) {
        return new Intl.DateTimeFormat('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        }).format(new Date(dateStr));
    }
    const [year, month, day] = dateStr.split('-');
    return `${day}/${month}/${year}`;
};

/**
 * Compara se duas datas (strings ISO) são do mesmo mês e ano.
 */
export const isSameMonth = (dateStrA: string, dateStrB: string): boolean => {
    const dateA = parseISO(dateStrA);
    const dateB = parseISO(dateStrB);
    return dateA.getMonth() === dateB.getMonth() && dateA.getFullYear() === dateB.getFullYear();
};

/**
 * Gera um UUID v4 de forma segura, com fallback para contextos não seguros.
 */
export const getUUID = (): string => {
    try {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) {
            return crypto.randomUUID();
        }
    } catch (e) {
        // Silenciosamente falha para o fallback
    }

    // Fallback: Gerador simples de ID único
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
};

/**
 * Formata um número para moeda brasileira (BRL).
 */
export const formatCurrency = (value: number): string => {
    return Number(value || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
};

/** Anos do filtro: de 2024 até o ano atual, para a lista não parar no tempo. */
export const yearOptions = (now = new Date()): number[] =>
  Array.from({ length: Math.max(1, now.getFullYear() - 2023) }, (_, i) => 2024 + i);
