import { supabase } from './supabase';
import { addSharedExpense, calculateSplitAmount, setDefaultPersonName } from './sharedExpenses';
import type {
  Account,
  CreditCardStatement,
  PaidBy,
  PaymentMethod,
  SplitType,
  TransactionType,
} from '../types/database';

export interface SharedInput {
  paid_by: PaidBy;
  person_name: string;
  split_type: SplitType;
  custom_value: number;
}

export interface NewTransactionInput {
  type: TransactionType;
  amount: number;
  account_id: string;
  to_account_id?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  description: string;
  transaction_date: string;
  payment_method: PaymentMethod;
  /** Presente cuando el origen es una tarjeta de crédito. */
  card?: {
    installment_count: number;
    /** TNA en %; 0 = sin interés. */
    interest_rate: number;
    first_installment_month: string;
  };
  shared?: SharedInput | null;
}

const formatArs = (amount: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0 }).format(amount);

function addMonths(monthStr: string, months: number): string {
  const [y, m] = monthStr.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

/** Mes (YYYY-MM-01) en el que vence la primera cuota de una compra con tarjeta. */
export function getFirstInstallmentMonth(
  date: string,
  card: Account | undefined,
  statements: CreditCardStatement[],
): string {
  // Primer resumen cargado que cierra en o después de la compra
  const statement = statements
    .filter(s => s.credit_card_id === card?.id)
    .sort((a, b) => a.close_date.localeCompare(b.close_date))
    .find(s => s.close_date >= date);
  if (statement) return statement.statement_month;

  // Sin resumen cargado: se estima con el día de cierre de la tarjeta
  const day = Number(date.slice(8, 10));
  const closesBefore = !!card?.billing_close_day && day > card.billing_close_day;
  return addMonths(date, closesBefore ? 2 : 1);
}

export function calculateInstallment(amount: number, count: number, interestRate: number) {
  if (interestRate > 0) {
    const total = amount * Math.pow(1 + interestRate / 100 / 12, count);
    const installmentAmount = Math.ceil(total / count);
    return { installmentAmount, financingCost: installmentAmount * count - amount };
  }
  return { installmentAmount: Math.ceil(amount / count), financingCost: 0 };
}

/**
 * Guarda un movimiento con todo lo que implica: plan de cuotas si es con tarjeta y
 * registro en cuentas compartidas si se divide. Lanza el error si algo falla.
 */
export async function createTransaction(userId: string, input: NewTransactionInput): Promise<void> {
  const { shared, card } = input;
  const split = shared ? calculateSplitAmount(input.amount, shared.split_type, shared.custom_value) : null;
  const notes = shared && split ? `Compartido con ${shared.person_name} (${split.label})` : null;
  const categoryId = input.type !== 'transfer' ? input.category_id || null : null;
  let transactionId: string | null = null;

  // Si pagó la otra persona no salió plata de mis cuentas: solo se anota la deuda
  if (!shared || shared.paid_by === 'user') {
    let planId: string | null = null;

    if (card) {
      const { installmentAmount, financingCost } = calculateInstallment(
        input.amount, card.installment_count, card.interest_rate,
      );

      const { data: plan, error: planError } = await supabase.from('installment_plans').insert({
        user_id: userId,
        credit_card_id: input.account_id,
        total_amount: input.amount,
        installment_count: card.installment_count,
        installment_amount: installmentAmount,
        interest_rate: card.interest_rate,
        financing_cost: financingCost,
        first_installment_month: card.first_installment_month,
        description: input.description,
        category_id: input.category_id || null,
        status: 'active',
      }).select().single();
      if (planError) throw planError;
      planId = plan.id;

      const { error: installmentsError } = await supabase.from('installments').insert(
        Array.from({ length: card.installment_count }, (_, i) => ({
          installment_plan_id: plan.id,
          installment_number: i + 1,
          amount: installmentAmount,
          due_month: addMonths(card.first_installment_month, i),
          status: 'pending',
        })),
      );
      if (installmentsError) throw installmentsError;
    }

    const { data: tx, error: txError } = await supabase.from('transactions').insert({
      user_id: userId,
      account_id: input.account_id,
      type: input.type,
      amount: input.amount,
      category_id: categoryId,
      description: input.description,
      transaction_date: input.transaction_date,
      payment_method: input.payment_method,
      to_account_id: input.type === 'transfer' ? input.to_account_id || null : null,
      is_installment_purchase: !!planId,
      ...(planId ? { installment_plan_id: planId } : {}),
      notes,
    }).select().single();
    if (txError) throw txError;
    transactionId = tx.id;

    if (planId) {
      await supabase.from('installment_plans').update({ transaction_id: tx.id }).eq('id', planId);
    }
  }

  if (shared && split) {
    const person = shared.person_name || 'Pareja';
    setDefaultPersonName(shared.person_name);
    await addSharedExpense(userId, {
      transaction_id: transactionId,
      person_name: person,
      paid_by: shared.paid_by,
      original_amount: input.amount,
      split_type: shared.split_type,
      split_ratio: split.splitRatio,
      calculated_amount: split.calculatedAmount,
      description: input.description,
      date: input.transaction_date,
      category_name: input.category_name || null,
      status: 'pending',
      notes: shared.paid_by === 'other'
        ? `Pagó ${person} · Debo devolver ${formatArs(split.calculatedAmount)}`
        : `Pagué yo · Me debe reintegrar ${formatArs(split.calculatedAmount)}`,
    });
  }
}
