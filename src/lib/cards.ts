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
 * Borra una compra con tarjeta completa: plan, cuotas, movimiento y gasto compartido.
 * Borrar solo el movimiento dejaría las cuotas sueltas en la tarjeta.
 *
 * Empieza por el plan: la base no deja borrar cuotas sueltas, pero las elimina junto con
 * su plan. Si no se puede borrar el plan, no cambia nada más.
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

  const deletePlan = () => supabase.from('installment_plans').delete().eq('id', planId).select('id');
  let result = await deletePlan();

  // 23503: el movimiento todavía apunta al plan. Se suelta, y se vuelve a unir si falla
  if (result.error?.code === '23503' && txIds.length > 0) {
    const { error: unlinkError } = await supabase
      .from('transactions').update({ installment_plan_id: null }).in('id', txIds);
    if (unlinkError) throw unlinkError;
    result = await deletePlan();
    if (result.error || !result.data?.length) {
      await supabase.from('transactions').update({ installment_plan_id: planId }).in('id', txIds);
    }
  }
  if (result.error) throw result.error;
  if (!result.data?.length) throw new Error('la base de datos no permitió borrar la compra');

  if (txIds.length > 0) {
    const linked = (await getSharedExpenses(userId)).filter(e => e.transaction_id && txIds.includes(e.transaction_id));
    for (const shared of linked) await deleteSharedExpense(userId, shared.id);

    const { error } = await supabase.from('transactions').delete().in('id', txIds);
    if (error) throw error;
    const { data: left } = await supabase.from('transactions').select('id').in('id', txIds);
    if (left?.length) throw new Error('se quitó de la tarjeta, pero el movimiento sigue en Transacciones: borralo desde ahí');
  }
}
