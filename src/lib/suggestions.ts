import type { Category, PaymentMethod, TransactionType } from '../types/database';

/** Movimiento pasado, del más reciente al más antiguo, usado para sugerir. */
export interface HistoryItem {
  type: TransactionType;
  description: string | null;
  category_id: string | null;
  account_id: string;
  payment_method: PaymentMethod | null;
  is_recurring: boolean | null;
}

export interface Suggestion {
  category_id: string | null;
  account_id: string | null;
}

const normalize = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const words = (text: string) => text.split(/[^a-z0-9]+/).filter(Boolean);

/** Qué tan parecida es una descripción pasada a lo que se está escribiendo (0 = nada). */
function matchScore(query: string, description: string): number {
  if (description === query) return 4;
  if (description.startsWith(query)) return 3;
  const descriptionWords = words(description);
  if (descriptionWords.some(w => w.startsWith(query))) return 2;
  const queryWords = words(query).filter(w => w.length >= 4);
  return queryWords.some(w => descriptionWords.includes(w)) ? 1 : 0;
}

/** Valores ordenados del más repetido al menos repetido; los empates quedan por orden de aparición. */
function byFrequency(values: (string | null)[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value);
}

/** Sugiere categoría y cuenta según movimientos anteriores con una descripción parecida. */
export function suggest(
  description: string,
  type: TransactionType,
  history: HistoryItem[],
  categories: Category[],
): Suggestion {
  const query = normalize(description);
  if (query.length < 3) return { category_id: null, account_id: null };

  let best = 0;
  let matches: HistoryItem[] = [];
  for (const item of history) {
    if (item.type !== type || !item.description) continue;
    const score = matchScore(query, normalize(item.description));
    if (score > best) {
      best = score;
      matches = [item];
    } else if (score > 0 && score === best) {
      matches.push(item);
    }
  }

  const valid = new Set(categories.map(c => c.id));
  const categoryId = byFrequency(matches.map(m => m.category_id)).find(id => valid.has(id));
  if (categoryId) {
    return {
      category_id: categoryId,
      account_id: byFrequency(matches.filter(m => m.category_id === categoryId).map(m => m.account_id))[0] || null,
    };
  }

  // Sin historial: probar con el nombre de la categoría ("super" → "Supermercado")
  const byName = categories.find(c => matchScore(query, normalize(c.name)) > 0);
  return {
    category_id: byName?.id || null,
    account_id: byFrequency(matches.map(m => m.account_id))[0] || null,
  };
}

/** Ordena opciones por cuánto se usaron; las que nunca se usaron mantienen su orden al final. */
export function sortByUsage<T extends { id: string }>(options: T[], usedIds: (string | null)[]): T[] {
  const rank = new Map(byFrequency(usedIds).map((id, index) => [id, index]));
  return [...options].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
}
