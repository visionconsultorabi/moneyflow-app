/**
 * Fechas "de calendario" en formato YYYY-MM-DD, siempre en hora local.
 *
 * No usar `new Date().toISOString().split('T')[0]` para obtener el día: devuelve la
 * fecha en UTC, que en Argentina ya es la de mañana a partir de las 21:00.
 */

type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function toDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function today(): string {
  return toDateString(new Date());
}

export function currentMonth(): string {
  return today().slice(0, 7);
}

/** Convierte YYYY-MM-DD en un Date local. `new Date('YYYY-MM-DD')` lo interpreta en UTC. */
export function parseDateString(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Próxima fecha de un movimiento recurrente.
 * `anchor` es la fecha de inicio: fija el día del mes, para que un vencimiento del 31
 * caiga el 28 en febrero y vuelva al 31 en marzo.
 */
export function nextOccurrence(current: string, frequency: Frequency, anchor: string = current): string {
  const [y, m, d] = current.slice(0, 10).split('-').map(Number);

  if (frequency === 'daily') return toDateString(new Date(y, m - 1, d + 1));
  if (frequency === 'weekly') return toDateString(new Date(y, m - 1, d + 7));

  const anchorDay = Number(anchor.slice(8, 10)) || d;
  const targetYear = frequency === 'yearly' ? y + 1 : y;
  const targetMonth = frequency === 'yearly' ? m - 1 : m; // índice 0-11; 12 pasa a enero
  const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
  return toDateString(new Date(targetYear, targetMonth, Math.min(anchorDay, lastDay)));
}

/** Desplaza una fecha (YYYY-MM-DD) en meses; si el día no existe, usa el último del mes. */
export function shiftMonths(date: string, months: number): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const lastDay = new Date(y, m + months, 0).getDate();
  return toDateString(new Date(y, m - 1 + months, Math.min(d, lastDay)));
}
