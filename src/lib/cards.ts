import { supabase } from './supabase';
import { deleteSharedExpense, getSharedExpenses } from './sharedExpenses';
import type { CreditCardStatement, InstallmentPlan, Transaction } from '../types/database';

const PAYMENT_PREFIX = 'Pago Tarjeta:';

/** Descripción del pago de un resumen. El mes (YYYY-MM) permite encontrarlo para deshacerlo. */
export function paymentDescription(cardName: string, statementMonth: string): string {
  return `${PAYMENT_PREFIX} ${cardName} (${statementMonth.slice(0, 7)})`;
}

export async function findStatementPayments(statement: CreditCardStatement): Promise<Transaction[]> {
  const { data, error } = await supabase
    .from('transactions')
    .select('*, account:account_id(*)')
    .eq('type', 'transfer')
    .eq('to_account_id', statement.credit_card_id)
    .order('transaction_date', { ascending: true });
  if (error) throw error;

  const month = `(${statement.statement_month.slice(0, 7)})`;
  return ((data || []) as Transaction[]).filter(
    tx => tx.description?.startsWith(PAYMENT_PREFIX) && tx.description.endsWith(month),
  );
}

/**
 * Deshace los pagos de un resumen: borra las transferencias y deja las cuotas pendientes.
 * El resumen se actualiza al final: si algo falla antes, sigue pagado y se puede reintentar.
 */
export async function undoStatementPayment(
  statement: CreditCardStatement,
  payments: Transaction[],
  plans: InstallmentPlan[],
): Promise<void> {
  if (payments.length > 0) {
    const { data, error } = await supabase
      .from('transactions').delete().in('id', payments.map(p => p.id)).select('id');
    if (error) throw error;
    if (data?.length !== payments.length) throw new Error('no se pudo borrar el movimiento del pago');
  }

  const paidIds = plans
    .filter(p => p.credit_card_id === statement.credit_card_id)
    .flatMap(p => (p.installments || []).filter(i => i.due_month === statement.statement_month && i.status === 'paid'))
    .map(i => i.id);
  if (paidIds.length > 0) {
    const { error } = await supabase
      .from('installments').update({ status: 'pending', paid_date: null }).in('id', paidIds);
    if (error) throw error;
  }

  const { data, error } = await supabase
    .from('credit_card_statements')
    .update({ status: 'pending', paid_amount: 0, paid_date: null })
    .eq('id', statement.id)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('no se pudo actualizar el resumen');
}

/**
 * Borra una compra con tarjeta completa: cuotas, movimiento, gasto compartido y plan.
 * Borrar solo el movimiento dejaría las cuotas sueltas en la tarjeta.
 */
export async function deleteCardPurchase(userId: string, planId: string): Promise<void> {
  const { data: installments, error: readError } = await supabase
    .from('installments').select('id, status').eq('installment_plan_id', planId);
  if (readError) throw readError;
  if (installments?.some(i => i.status === 'paid')) {
    throw new Error('la compra tiene cuotas pagadas. Primero deshacé el pago de esos meses en Tarjetas');
  }

  const { data: txs, error: txReadError } = await supabase
    .from('transactions').select('id').eq('installment_plan_id', planId);
  if (txReadError) throw txReadError;
  const txIds = (txs || []).map(t => t.id as string);

  if (installments?.length) {
    const { data, error } = await supabase
      .from('installments').delete().eq('installment_plan_id', planId).select('id');
    if (error) throw error;
    if (data?.length !== installments.length) throw new Error('no se pudieron borrar las cuotas');
  }

  // El plan y el movimiento se apuntan entre sí: hay que soltar uno antes de borrar
  const { error: unlinkError } = await supabase
    .from('installment_plans').update({ transaction_id: null }).eq('id', planId);
  if (unlinkError) throw unlinkError;

  if (txIds.length > 0) {
    const linked = (await getSharedExpenses(userId)).filter(s => s.transaction_id && txIds.includes(s.transaction_id));
    for (const shared of linked) await deleteSharedExpense(userId, shared.id);

    const { data, error } = await supabase.from('transactions').delete().in('id', txIds).select('id');
    if (error) throw error;
    if (data?.length !== txIds.length) throw new Error('no se pudo borrar el movimiento');
  }

  const { error: planError } = await supabase.from('installment_plans').delete().eq('id', planId);
  if (planError) throw planError;
}
