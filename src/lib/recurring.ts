import { supabase } from './supabase';
import { nextOccurrence, today } from './dates';
import type { RecurringTransaction } from '../types/database';

export interface RecurringResult {
  created: number;
  /** Descripciones de los recurrentes que no se pudieron registrar. */
  failed: string[];
}

const MAX_PERIODS_PER_RUN = 60;

let running: Promise<RecurringResult> | null = null;

/**
 * Registra los movimientos recurrentes vencidos.
 * Si ya hay una ejecución en curso devuelve esa misma, para no duplicar movimientos.
 */
export function processDueRecurring(userId: string): Promise<RecurringResult> {
  if (!running) {
    running = run(userId).finally(() => { running = null; });
  }
  return running;
}

async function run(userId: string): Promise<RecurringResult> {
  const result: RecurringResult = { created: 0, failed: [] };
  const todayStr = today();

  const { data, error } = await supabase
    .from('recurring_transactions')
    .select('*')
    .eq('status', 'active')
    .lte('next_occurrence', todayStr);

  if (error) {
    console.error('Error reading recurring transactions:', error);
    return result;
  }

  for (const rec of (data || []) as RecurringTransaction[]) {
    try {
      let due = rec.next_occurrence.slice(0, 10);
      for (let i = 0; i < MAX_PERIODS_PER_RUN && due <= todayStr; i++) {
        if (await registerOccurrence(userId, rec, due)) result.created++;

        // Solo se avanza después de confirmar que el movimiento quedó guardado
        const next = nextOccurrence(due, rec.frequency, rec.start_date);
        const { error: updateError } = await supabase
          .from('recurring_transactions')
          .update({ next_occurrence: next })
          .eq('id', rec.id);
        if (updateError) throw updateError;
        due = next;
      }
    } catch (err) {
      console.error(`Error processing recurring "${rec.description}":`, err);
      result.failed.push(rec.description);
    }
  }

  return result;
}

/** Devuelve true si creó el movimiento, false si ya existía de un intento anterior. */
async function registerOccurrence(userId: string, rec: RecurringTransaction, date: string): Promise<boolean> {
  const { data: existing, error: findError } = await supabase
    .from('transactions')
    .select('id')
    .eq('recurring_id', rec.id)
    .eq('transaction_date', date)
    .limit(1);
  if (findError) throw findError;
  if (existing && existing.length > 0) return false;

  const { error } = await supabase.from('transactions').insert({
    user_id: userId,
    account_id: rec.account_id,
    type: rec.type,
    amount: rec.amount,
    category_id: rec.category_id,
    description: rec.description,
    transaction_date: date,
    is_recurring: true,
    recurring_id: rec.id,
  });
  if (error) throw error;
  return true;
}
