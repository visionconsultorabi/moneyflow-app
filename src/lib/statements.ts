import { shiftMonths } from './dates';
import type { Account, CreditCardStatement } from '../types/database';

/**
 * Fechas sugeridas para el resumen de un mes (YYYY-MM).
 * Parte del último resumen cargado de la tarjeta, para respetar los días reales del
 * banco; si no hay ninguno, usa los días de cierre y vencimiento de la tarjeta.
 */
export function suggestStatementDates(
  card: Account,
  month: string,
  statements: CreditCardStatement[],
): { close_date: string; due_date: string } {
  const target = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);

  const previous = statements
    .filter(s => s.credit_card_id === card.id && s.statement_month < target)
    .sort((a, b) => b.statement_month.localeCompare(a.statement_month))[0];

  if (previous) {
    const [prevYear, prevMonth] = previous.statement_month.split('-').map(Number);
    const gap = (year - prevYear) * 12 + (monthNumber - prevMonth);
    return { close_date: shiftMonths(previous.close_date, gap), due_date: shiftMonths(previous.due_date, gap) };
  }

  const closeDay = card.billing_close_day || 25;
  const dueDay = card.payment_due_day || 10;
  // Enero tiene 31 días: sirve de base para ubicar cualquier día y luego recortarlo
  const dayInMonth = (day: number, offset: number) =>
    shiftMonths(`${year}-01-${String(day).padStart(2, '0')}`, monthNumber - 1 + offset);
  return {
    close_date: dayInMonth(closeDay, closeDay < dueDay ? 0 : -1),
    due_date: dayInMonth(dueDay, 0),
  };
}
