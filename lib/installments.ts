import type { Transaction } from '../types';
import { addMonthsToDate } from './recurringDates';

/** Id de cada parcela, sempre o mesmo a partir do primeiro: repetir o envio conflita em vez de criar outra série. */
export const installmentId = (firstId: string, index: number): string => {
  const cut = firstId.length - 12;
  const tail = (BigInt(`0x${firstId.slice(cut)}`) + BigInt(index)) % (BigInt(1) << BigInt(48));
  return firstId.slice(0, cut) + tail.toString(16).padStart(12, '0');
};

/** Parcelas nascem todas em aberto, com número e total. O vencimento sai sempre do dia original (31/01, 28/02, 31/03). */
export const buildInstallments = (t: Transaction, today: string): Transaction[] =>
  Array.from({ length: t.installmentsTotal || 1 }, (_, i) => {
    const dueDate = addMonthsToDate(t.dueDate, i);
    return {
      ...t,
      id: installmentId(t.id, i),
      description: `${t.description} (${i + 1}/${t.installmentsTotal})`,
      date: addMonthsToDate(t.date, i),
      dueDate,
      status: dueDate < today ? 'LATE' : 'PENDING',
      // Um arquivo não pode ser de duas contas: excluir uma apagaria o anexo da outra.
      attachmentUrl: i === 0 ? t.attachmentUrl : undefined,
      paymentMethod: undefined,
      currentInstallment: i + 1,
    } as Transaction;
  });
