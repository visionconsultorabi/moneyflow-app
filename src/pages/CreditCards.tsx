import { useState, useEffect, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import type { Account, InstallmentPlan, CreditCardStatement } from '../types/database';
import { Plus, X, CreditCard, Edit2, CheckCircle, ChevronLeft, ChevronRight, Trash2, RotateCcw } from 'lucide-react';
import { MathInput } from '../components/MathInput';
import { currentMonth as getCurrentMonth, parseDateString, shiftMonths, today } from '../lib/dates';
import { suggestStatementDates } from '../lib/statements';
import { deleteCardPurchase, findStatementPayments, paymentDescription, undoStatementPayment } from '../lib/cards';

const formatMoney = (amount: number, currency = 'ARS') => new Intl.NumberFormat('es-AR', { style: 'currency', currency, minimumFractionDigits: 0 }).format(amount);

const formatDay = (date: string) => parseDateString(date).toLocaleDateString('es-AR', { day: '2-digit', month: 'short' });
const formatMonth = (month: string) => parseDateString(`${month}-01`).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

export function CreditCards() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [cards, setCards] = useState<Account[]>([]);
  const [plans, setPlans] = useState<InstallmentPlan[]>([]);
  const [statements, setStatements] = useState<CreditCardStatement[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [showStatementForm, setShowStatementForm] = useState(false);
  const [selectedCard, setSelectedCard] = useState<Account | null>(null);
  const [bankAccounts, setBankAccounts] = useState<Account[]>([]);
  
  // Payment states
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentStatement, setPaymentStatement] = useState<CreditCardStatement | null>(null);
  const [selectedSourceAccountId, setSelectedSourceAccountId] = useState('');
  const [paymentDate, setPaymentDate] = useState(today());
  const workingRef = useRef(false); // evita repetir un borrado con un doble toque
  const [checkedInstallmentIds, setCheckedInstallmentIds] = useState<Set<string>>(new Set());

  const [form, setForm] = useState({
    name: '', institution: '', last_four_digits: '', credit_limit: '',
    billing_close_day: '25', payment_due_day: '10', interest_rate: '',
    linked_account_id: '', color: '#8B5CF6', currency: 'ARS',
  });
  const [statementForm, setStatementForm] = useState({
    statement_month: getCurrentMonth(), // YYYY-MM
    close_date: '',
    due_date: '',
    total_amount: '',
    minimum_payment: '',
  });
  const [editingStatement, setEditingStatement] = useState<CreditCardStatement | null>(null);
  const [justPaidMonth, setJustPaidMonth] = useState<string | null>(null);
  const [savingStatement, setSavingStatement] = useState(false);
  const savingStatementRef = useRef(false); // bloquea el doble toque antes del re-render
  const [editingId, setEditingId] = useState<string | null>(null);
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth() + 1);
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());

  const navigateMonth = (direction: number) => {
    let nextMonth = currentMonth + direction;
    let nextYear = currentYear;
    if (nextMonth > 12) { nextMonth = 1; nextYear++; }
    if (nextMonth < 1) { nextMonth = 12; nextYear--; }
    setCurrentMonth(nextMonth);
    setCurrentYear(nextYear);
  };

  useEffect(() => { if (user) loadData(); }, [user]);

  async function loadData(showSpinner = true) {
    if (showSpinner) setLoading(true);
    const [cardsRes, plansRes, banksRes, statementsRes] = await Promise.all([
      supabase.from('accounts').select('*').eq('account_type', 'credit_card').eq('status', 'active').order('name'),
      supabase.from('installment_plans').select('*, installments(*)').order('created_at', { ascending: false }),
      supabase.from('accounts').select('*').neq('account_type', 'credit_card').eq('status', 'active').order('name'),
      supabase.from('credit_card_statements').select('*').order('statement_month', { ascending: false }),
    ]);
    if (cardsRes.data) setCards(cardsRes.data);
    if (plansRes.data) setPlans(plansRes.data as any);
    if (banksRes.data) setBankAccounts(banksRes.data);
    if (statementsRes.data) setStatements(statementsRes.data);
    setLoading(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const limit = parseFloat(form.credit_limit) || 0;
    
    const payload = {
      name: form.name,
      institution: form.institution || null,
      credit_limit: limit,
      billing_close_day: parseInt(form.billing_close_day) || 25,
      payment_due_day: parseInt(form.payment_due_day) || 10,
      interest_rate: parseFloat(form.interest_rate) || null,
      linked_account_id: form.linked_account_id || null,
      last_four_digits: form.last_four_digits || null,
      color: form.color,
      currency: form.currency,
    };

    if (editingId) {
      const { error } = await supabase.from('accounts').update(payload).eq('id', editingId);
      if (!error) {
        setEditingId(null);
        setShowForm(false);
        setForm({ name: '', institution: '', last_four_digits: '', credit_limit: '', billing_close_day: '25', payment_due_day: '10', interest_rate: '', linked_account_id: '', color: '#8B5CF6', currency: 'ARS' });
        loadData();
      }
    } else {
      const { error } = await supabase.from('accounts').insert({
        ...payload,
        user_id: user!.id,
        account_type: 'credit_card',
        initial_balance: limit,
        current_balance: limit,
        icon: '',
        include_in_total: false,
      });
      if (!error) {
        setShowForm(false);
        setForm({ name: '', institution: '', last_four_digits: '', credit_limit: '', billing_close_day: '25', payment_due_day: '10', interest_rate: '', linked_account_id: '', color: '#8B5CF6', currency: 'ARS' });
        loadData();
      }
    }
  }

  function startEdit(card: Account) {
    setForm({
      name: card.name,
      institution: card.institution || '',
      last_four_digits: card.last_four_digits || '',
      credit_limit: card.credit_limit?.toString() || '',
      billing_close_day: card.billing_close_day?.toString() || '25',
      payment_due_day: card.payment_due_day?.toString() || '10',
      interest_rate: card.interest_rate?.toString() || '',
      linked_account_id: card.linked_account_id || '',
      color: card.color || '#8B5CF6',
      currency: card.currency || 'ARS',
    });
    setEditingId(card.id);
    setShowForm(true);
  }


  async function handleSaveStatement(e: FormEvent) {
    e.preventDefault();
    if (!selectedCard || savingStatementRef.current) return;
    if (statementForm.due_date < statementForm.close_date) {
      alert('El vencimiento no puede ser anterior al cierre. Revisá las fechas.');
      return;
    }

    const values = {
      close_date: statementForm.close_date,
      due_date: statementForm.due_date,
      total_amount: parseFloat(statementForm.total_amount) || 0,
      minimum_payment: parseFloat(statementForm.minimum_payment) || 0,
    };

    savingStatementRef.current = true;
    setSavingStatement(true);
    const { data, error } = editingStatement
      ? await supabase.from('credit_card_statements').update(values).eq('id', editingStatement.id).select('id')
      : await supabase.from('credit_card_statements').insert({
          ...values,
          credit_card_id: selectedCard.id,
          statement_month: `${statementForm.statement_month}-01`,
          status: 'pending',
        }).select('id');
    savingStatementRef.current = false;
    setSavingStatement(false);

    if (error || !data?.length) {
      alert('Error al guardar el resumen: ' + (error?.message || 'no se guardó ningún cambio'));
      console.error(error);
      return;
    }
    // Mostrar el mes que se acaba de guardar
    const [year, month] = statementForm.statement_month.split('-').map(Number);
    setCurrentYear(year);
    setCurrentMonth(month);
    closeStatementForm();
    loadData();
  }

  /** Abre el formulario para un mes nuevo (YYYY-MM), con las fechas ya sugeridas. */
  function openStatementForm(card: Account, month: string, paidMonth: string | null = null) {
    setStatementForm({
      statement_month: month,
      ...suggestStatementDates(card, month, statements),
      total_amount: '',
      minimum_payment: '',
    });
    setEditingStatement(null);
    setJustPaidMonth(paidMonth);
    setSelectedCard(card);
    setShowStatementForm(true);
  }

  function openStatementEdit(card: Account, statement: CreditCardStatement) {
    setStatementForm({
      statement_month: statement.statement_month.slice(0, 7),
      close_date: statement.close_date,
      due_date: statement.due_date,
      total_amount: Number(statement.total_amount) ? String(statement.total_amount) : '',
      minimum_payment: Number(statement.minimum_payment) ? String(statement.minimum_payment) : '',
    });
    setEditingStatement(statement);
    setJustPaidMonth(null);
    setSelectedCard(card);
    setShowStatementForm(true);
  }

  function closeStatementForm() {
    setShowStatementForm(false);
    setEditingStatement(null);
    setJustPaidMonth(null);
  }

  function openPaymentModal(card: Account, statement: CreditCardStatement) {
    setSelectedCard(card);
    setPaymentStatement(statement);
    setSelectedSourceAccountId(card.linked_account_id || bankAccounts[0]?.id || '');
    setPaymentDate(today());
    
    // Filter pending installments for this card and statement month
    const insts = plans
      .filter(p => p.credit_card_id === card.id)
      .flatMap(p => (p.installments || []).filter(i => i.due_month === statement.statement_month && i.status === 'pending'));
    
    setCheckedInstallmentIds(new Set(insts.map(i => i.id)));
    setShowPaymentModal(true);
  }

  async function handleConfirmPayment() {
    if (!selectedCard || !paymentStatement || !selectedSourceAccountId || !paymentDate) return;
    
    const selectedInsts = plans
      .filter(p => p.credit_card_id === selectedCard.id)
      .flatMap(p => (p.installments || []).filter(i => checkedInstallmentIds.has(i.id)));
    
    const paidAmount = selectedInsts.reduce((sum, i) => sum + Number(i.amount), 0);
    
    if (paidAmount <= 0) {
      alert('Debes seleccionar al menos un ítem para pagar.');
      return;
    }

    setLoading(true);
    setShowPaymentModal(false);

    try {
      // 1. Create transfer transaction
      const { error: txError } = await supabase.from('transactions').insert({
        user_id: user!.id,
        account_id: selectedSourceAccountId,
        to_account_id: selectedCard.id,
        type: 'transfer',
        amount: paidAmount,
        description: paymentDescription(selectedCard.name, paymentStatement.statement_month),
        transaction_date: paymentDate,
        payment_method: 'transfer',
      });

      if (txError) throw txError;

      // 2. Mark selected installments as paid
      const targetInstIds = Array.from(checkedInstallmentIds);
      if (targetInstIds.length > 0) {
        const { error: instError } = await supabase.from('installments')
          .update({ status: 'paid', paid_date: paymentDate })
          .in('id', targetInstIds);
        if (instError) throw instError;
      }

      // 3. Check if all installments for this month/card are now paid
      const allInstsForMonth = plans
        .filter(p => p.credit_card_id === selectedCard.id)
        .flatMap(p => (p.installments || []).filter(i => i.due_month === paymentStatement.statement_month));
      
      const pendingRemaining = allInstsForMonth.filter(i => i.status === 'pending' && !checkedInstallmentIds.has(i.id));
      
      // La base solo admite 'pending' o 'paid': un pago parcial sigue pendiente, con su paid_amount
      const newStatus = pendingRemaining.length === 0 ? 'paid' : 'pending';

      // 4. Update statement status
      const { error: stmtError } = await supabase.from('credit_card_statements').update({
        status: newStatus,
        paid_amount: (paymentStatement.paid_amount || 0) + paidAmount,
        paid_date: paymentDate,
      }).eq('id', paymentStatement.id);

      if (stmtError) throw stmtError;

      // 5. Offer to set up next month's statement once this one is settled
      const nextMonth = shiftMonths(paymentStatement.statement_month, 1);
      const nextExists = statements.some(s => s.credit_card_id === selectedCard.id && s.statement_month === nextMonth);
      if (newStatus === 'paid' && !nextExists) {
        openStatementForm(selectedCard, nextMonth.slice(0, 7), paymentStatement.statement_month.slice(0, 7));
      } else {
        alert('Pago registrado correctamente');
      }
    } catch (err: any) {
      console.error(err);
      alert('Error al registrar el pago: ' + err.message);
    } finally {
      loadData();
    }
  }

  async function handleUndoPayment(card: Account, statement: CreditCardStatement) {
    if (workingRef.current) return;
    workingRef.current = true;
    try {
      const payments = await findStatementPayments(statement);
      const month = formatMonth(statement.statement_month.slice(0, 7));
      const detail = payments.length > 0
        ? `Se ${payments.length === 1 ? 'borra este pago' : 'borran estos pagos'} y la plata vuelve a la cuenta:\n${payments
            .map(p => `• ${formatMoney(Number(p.amount), p.account?.currency)} desde ${p.account?.name || 'otra cuenta'}, ${parseDateString(p.transaction_date).toLocaleDateString('es-AR')}`)
            .join('\n')}`
        : 'No encontré el movimiento del pago, así que el saldo de tus cuentas no va a cambiar.';
      if (!confirm(`¿Deshacer el pago de ${card.name} de ${month}?\n\n${detail}\n\nLas cuotas de ese mes vuelven a quedar pendientes.`)) return;

      setLoading(true);
      await undoStatementPayment(statement, payments, plans);
    } catch (err: any) {
      console.error(err);
      alert('No se completó: ' + err.message + '. Podés volver a intentarlo.');
    } finally {
      workingRef.current = false;
      loadData();
    }
  }

  async function handleDeletePurchase(card: Account, plan: InstallmentPlan) {
    if (workingRef.current) return;
    const count = plan.installments?.length || plan.installment_count;
    const name = plan.description || 'Compra sin descripción';
    if (!confirm(`¿Borrar "${name}" de ${card.name}?\n\nTotal: ${formatMoney(Number(plan.total_amount), card.currency)} en ${count} ${count === 1 ? 'cuota' : 'cuotas'}.\nSe borra el movimiento y ${count === 1 ? 'su cuota' : 'todas sus cuotas, también las de otros meses'}. No se puede deshacer.`)) return;

    workingRef.current = true;
    try {
      await deleteCardPurchase(user!.id, plan.id);
    } catch (err: any) {
      console.error(err);
      alert('No se pudo borrar: ' + err.message + '.');
    } finally {
      workingRef.current = false;
      loadData(false); // sin spinner, para no perder el lugar en la lista
    }
  }

  if (loading) return <div className="spinner" />;

  function getCardUtilization(card: Account) {
    const limit = Number(card.credit_limit) || 0;
    const available = Number(card.current_balance);
    const used = limit - available;
    const pct = limit ? Math.round((used / limit) * 100) : 0;
    return { limit, available, used, pct };
  }


  return (
    <div>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div>
          <h1 className="page-title">Tarjetas de Crédito</h1>
          <p className="page-subtitle">{cards.length} tarjeta{cards.length !== 1 ? 's' : ''}</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          <Plus size={18} /> Nueva
        </button>
      </div>

      {/* Month Navigator */}
      <div className="card" style={{ padding: '8px 16px', marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button className="btn btn-ghost btn-icon" onClick={() => navigateMonth(-1)} aria-label="Mes anterior" style={{ width: 40, height: 40 }}>
          <ChevronLeft size={20} />
        </button>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 700, textTransform: 'capitalize' }}>
            {new Date(currentYear, currentMonth - 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })}
          </div>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={() => navigateMonth(1)} aria-label="Mes siguiente" style={{ width: 40, height: 40 }}>
          <ChevronRight size={20} />
        </button>
      </div>

      {cards.length === 0 ? (
        <div className="empty-state">
          <CreditCard size={64} />
          <h3>Sin tarjetas</h3>
          <p>Agregá tu primera tarjeta de crédito para gestionar cuotas y límites</p>
          <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => setShowForm(true)}>
            <Plus size={18} /> Agregar Tarjeta
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {cards.map(card => {
            const { available } = getCardUtilization(card);
            
            // Filter installments for the selected month
            const selectedMonthStr = `${currentYear}-${currentMonth.toString().padStart(2, '0')}-01`;
            const cardInstallments = plans
              .filter(p => p.credit_card_id === card.id)
              .flatMap(p => (p.installments || []).filter(i => i.due_month === selectedMonthStr))
              .sort((a, b) => a.installment_number - b.installment_number);
            
            const cardMonthlyTotal = cardInstallments.reduce((sum, i) => sum + Number(i.amount), 0);
            
            // Find statement for selected month
            const statement = statements.find(s => s.credit_card_id === card.id && s.statement_month === selectedMonthStr);

            return (
              <div key={card.id} className="card" style={{ padding: 12 }}>
                {/* Compact Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div style={{ width: 32, height: 20, borderRadius: 3, background: `linear-gradient(135deg, ${card.color}, ${card.color}dd)`, border: '1px solid rgba(255,255,255,0.1)' }} />
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>{card.name}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{card.institution}</div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{formatMoney(available, card.currency)}</div>
                    <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>DISPONIBLE</div>
                  </div>
                </div>

                {/* Dates & Statements */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                  <div style={{ padding: '6px 10px', background: 'var(--bg-elevated)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: 9, color: 'var(--text-muted)', fontWeight: 600 }}>CIERRE</div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>
                      {statement ? formatDay(statement.close_date) : '---'}
                    </div>
                  </div>
                  <div style={{ padding: '6px 10px', background: 'var(--bg-elevated)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: 9, color: 'var(--text-muted)', fontWeight: 600 }}>VENCIMIENTO</div>
                    <div style={{ fontSize: 12, fontWeight: 500, color: statement && statement.status !== 'paid' ? 'var(--danger)' : 'inherit' }}>
                      {statement ? formatDay(statement.due_date) : '---'}
                    </div>
                  </div>
                </div>

                {statement ? (
                  <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                    <button onClick={(e) => { e.stopPropagation(); openStatementEdit(card, statement); }} className="btn btn-ghost" style={{ height: 32, minHeight: 32, fontSize: 11, padding: '0 12px' }}>
                      <Edit2 size={12} /> Corregir fechas
                    </button>
                    {(statement.status === 'paid' || Number(statement.paid_amount) > 0 || cardInstallments.some(i => i.status === 'paid')) && (
                      <button onClick={(e) => { e.stopPropagation(); handleUndoPayment(card, statement); }} className="btn btn-ghost" style={{ height: 32, minHeight: 32, fontSize: 11, padding: '0 12px' }}>
                        <RotateCcw size={12} /> Deshacer pago
                      </button>
                    )}
                  </div>
                ) : (
                  <button onClick={(e) => { e.stopPropagation(); openStatementForm(card, selectedMonthStr.slice(0, 7)); }} className="btn btn-ghost btn-block" style={{ height: 32, minHeight: 32, fontSize: 11, marginBottom: 12, border: '1px dashed var(--border-strong)' }}>
                    <Plus size={12} /> Configurar fechas del mes
                  </button>
                )}

                {/* Installment List (Compact) */}
                {cardInstallments.length > 0 ? (
                  <div style={{ background: 'var(--bg-primary)', borderRadius: 'var(--radius-sm)', padding: 8, marginTop: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', borderBottom: '1px solid var(--border-subtle)', marginBottom: 4 }}>
                      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)' }}>CUOTAS DEL MES</span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)' }}>MONTO</span>
                    </div>
                    {cardInstallments.map(inst => {
                      const plan = plans.find(p => p.id === inst.installment_plan_id);
                      return (
                        <div key={inst.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px', fontSize: 12.5 }}>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontWeight: 450 }}>{plan?.description}</span>
                            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Cuota {inst.installment_number} de {plan?.installment_count}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontWeight: 600 }}>{formatMoney(Number(inst.amount), card.currency)}</span>
                            {inst.status === 'paid' ? (
                              <CheckCircle size={12} color="var(--success)" style={{ margin: '0 10px' }} />
                            ) : plan && (
                              <button onClick={(e) => { e.stopPropagation(); handleDeletePurchase(card, plan); }} className="btn btn-ghost" aria-label={`Borrar ${plan.description || 'compra'}`} style={{ width: 32, height: 32, minHeight: 32, padding: 0 }}>
                                <Trash2 size={14} color="var(--text-muted)" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 8px 4px', borderTop: '1px solid var(--border-subtle)', marginTop: 4 }}>
                      <span style={{ fontSize: 11, fontWeight: 700 }}>SUBTOTAL TARJETA</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--primary-500)' }}>{formatMoney(cardMonthlyTotal, card.currency)}</span>
                    </div>
                    {statement && statement.status !== 'paid' && (
                      <button onClick={(e) => { e.stopPropagation(); openPaymentModal(card, statement); }} className="btn btn-primary btn-block" style={{ height: 32, minHeight: 32, fontSize: 12, marginTop: 8 }}>
                        Pagar Resumen
                      </button>
                    )}
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', padding: '12px', fontSize: 11, color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderRadius: 'var(--radius-sm)' }}>
                    No hay cuotas para este mes
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 12 }}>
                  <button onClick={(e) => { e.stopPropagation(); navigate(`/accounts/${card.id}`); }} className="btn btn-ghost btn-xs" style={{ fontSize: 11 }}>
                    Movimientos
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); startEdit(card); }} className="btn btn-ghost btn-xs">
                    <Edit2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Monthly Grand Total */}
          {(() => {
            const selectedMonthStr = `${currentYear}-${currentMonth.toString().padStart(2, '0')}-01`;
            const installmentTotalsByCurrency = cards.reduce((acc, card) => {
              const cardInstallments = plans
                .filter(p => p.credit_card_id === card.id)
                .flatMap(p => (p.installments || []).filter(i => i.due_month === selectedMonthStr));
              const total = cardInstallments.reduce((s, i) => s + Number(i.amount), 0);
              if (total > 0) {
                acc[card.currency || 'ARS'] = (acc[card.currency || 'ARS'] || 0) + total;
              }
              return acc;
            }, {} as Record<string, number>);

            return (
              <div className="card" style={{ background: 'var(--bg-elevated)', border: '1px solid var(--primary-500)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 500 }}>TOTAL CUOTAS DEL MES</div>
                    <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--primary-400)' }}>
                      {Object.keys(installmentTotalsByCurrency).length === 0 ? (
                        formatMoney(0)
                      ) : (
                        Object.entries(installmentTotalsByCurrency).map(([curr, amount]) => (
                          <div key={curr} style={{ fontSize: 20 }}>{formatMoney(amount, curr)}</div>
                        ))
                      )}
                    </div>
                  </div>
                  <CreditCard size={32} color="var(--primary-500)" style={{ opacity: 0.5 }} />
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* New Card Modal */}
      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-header">
              <h2 className="modal-title">{editingId ? 'Editar Tarjeta' : 'Nueva Tarjeta'}</h2>
              <button className="modal-close" onClick={() => { setShowForm(false); setEditingId(null); setForm({ name: '', institution: '', last_four_digits: '', credit_limit: '', billing_close_day: '25', payment_due_day: '10', interest_rate: '', linked_account_id: '', color: '#8B5CF6', currency: 'ARS' }); }}><X size={18} /></button>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 16, padding: '0 4px' }}>
               Configurá los valores base. Podrás ajustar las fechas exactas de cada mes usando el botón "Configurar fechas" en la vista principal.
            </p>
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label className="form-label">Nombre</label>
                <input className="form-input" value={form.name} onChange={e => setForm({...form, name: e.target.value})} placeholder="Ej: Visa Gold" required />
              </div>
              <div className="form-group">
                <label className="form-label">Banco Emisor</label>
                <input className="form-input" value={form.institution} onChange={e => setForm({...form, institution: e.target.value})} placeholder="Ej: Santander" />
              </div>
              <div className="form-group">
                <label className="form-label">Últimos 4 dígitos</label>
                <input className="form-input" value={form.last_four_digits} onChange={e => setForm({...form, last_four_digits: e.target.value})} placeholder="1234" maxLength={4} />
              </div>
              <div className="form-group">
                <label className="form-label">Moneda</label>
                <select className="form-select" value={form.currency} onChange={e => setForm({...form, currency: e.target.value})}>
                  <option value="ARS">ARS - Peso Argentino</option>
                  <option value="USD">USD - Dólar</option>
                  <option value="EUR">EUR - Euro</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Límite de Crédito</label>
                <MathInput className="form-input" value={form.credit_limit} onChange={e => setForm({...form, credit_limit: e.target.value})} placeholder="500000" required />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Día de Cierre</label>
                  <input className="form-input" type="number" min="1" max="31" value={form.billing_close_day} onChange={e => setForm({...form, billing_close_day: e.target.value})} />
                </div>
                <div className="form-group">
                  <label className="form-label">Día de Vencimiento</label>
                  <input className="form-input" type="number" min="1" max="31" value={form.payment_due_day} onChange={e => setForm({...form, payment_due_day: e.target.value})} />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Tasa de Interés Anual (%)</label>
                <MathInput className="form-input" value={form.interest_rate} onChange={e => setForm({...form, interest_rate: e.target.value})} placeholder="Opcional" />
              </div>
              {bankAccounts.length > 0 && (
                <div className="form-group">
                  <label className="form-label">Cuenta para Débito Automático</label>
                  <select className="form-select" value={form.linked_account_id} onChange={e => setForm({...form, linked_account_id: e.target.value})}>
                    <option value="">Sin vincular</option>
                    {bankAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
              )}
              <div className="form-group">
                <label className="form-label">Color</label>
                <input type="color" value={form.color} onChange={e => setForm({...form, color: e.target.value})} style={{ width: 60, height: 40, border: 'none', background: 'none', cursor: 'pointer' }} />
              </div>
              <button type="submit" className="btn btn-primary btn-block btn-lg">
                {editingId ? 'Guardar Cambios' : 'Crear Tarjeta'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* New Statement Modal */}
      {showStatementForm && selectedCard && (
        <div className="modal-overlay" onClick={closeStatementForm}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-handle" />
            <div className="modal-header">
              <h2 className="modal-title">{editingStatement ? 'Corregir fechas' : 'Configurar fechas'} - {selectedCard.name}</h2>
              <button className="modal-close" onClick={closeStatementForm}><X size={18} /></button>
            </div>
            <div style={{ padding: '0 4px 16px', fontSize: 12, color: 'var(--text-secondary)' }}>
              {justPaidMonth && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, color: 'var(--success)', fontWeight: 600 }}>
                  <CheckCircle size={14} /> Pago de {formatMonth(justPaidMonth)} registrado
                </div>
              )}
              {justPaidMonth ? 'Dejá listo el resumen de ' : 'Resumen de '}<b>{formatMonth(statementForm.statement_month)}</b>.{' '}
              {editingStatement
                ? 'Las compras ya cargadas no cambian de mes.'
                : 'Las fechas son sugeridas: comparalas con las de tu banco.'}
            </div>
            <form onSubmit={handleSaveStatement}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group">
                  <label className="form-label">Fecha de Cierre</label>
                  <input className="form-input" type="date" value={statementForm.close_date} onChange={e => setStatementForm({...statementForm, close_date: e.target.value})} required />
                </div>
                <div className="form-group">
                  <label className="form-label">Fecha de Vencimiento</label>
                  <input className="form-input" type="date" value={statementForm.due_date} onChange={e => setStatementForm({...statementForm, due_date: e.target.value})} required />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Monto Total (opcional)</label>
                <MathInput className="form-input" value={statementForm.total_amount} onChange={e => setStatementForm({...statementForm, total_amount: e.target.value})} placeholder="0.00" />
              </div>
              <div className="form-group">
                <label className="form-label">Pago Mínimo (opcional)</label>
                <MathInput className="form-input" value={statementForm.minimum_payment} onChange={e => setStatementForm({...statementForm, minimum_payment: e.target.value})} placeholder="0.00" />
              </div>
              <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={savingStatement}>
                {savingStatement ? 'Guardando...' : editingStatement ? 'Guardar cambios' : 'Guardar Resumen'}
              </button>
              {justPaidMonth && (
                <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={closeStatementForm}>Ahora no</button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Detailed Payment Modal */}
      {showPaymentModal && selectedCard && paymentStatement && (
        <div className="modal-overlay" onClick={() => setShowPaymentModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: 500 }}>
            <div className="modal-handle" />
            <div className="modal-header">
              <h2 className="modal-title">Registrar Pago - {selectedCard.name}</h2>
              <button className="modal-close" onClick={() => setShowPaymentModal(false)}><X size={18} /></button>
            </div>
            
            <div style={{ padding: '0 4px 12px', fontSize: 12, color: 'var(--text-secondary)' }}>
              Selecciona las cuotas y consumos del mes que deseas pagar. Los ítems no seleccionados quedarán pendientes.
            </div>

            <div className="form-group">
              <label className="form-label">Pagar desde cuenta</label>
              <select 
                className="form-select" 
                value={selectedSourceAccountId} 
                onChange={e => setSelectedSourceAccountId(e.target.value)}
                required
              >
                <option value="" disabled>Seleccionar cuenta...</option>
                {bankAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({formatMoney(Number(a.current_balance), a.currency)})</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Fecha del pago</label>
              <input className="form-input" type="date" value={paymentDate} onChange={e => setPaymentDate(e.target.value)} required />
            </div>

            <div className="form-group" style={{ marginBottom: 20 }}>
              <label className="form-label" style={{ marginBottom: 8 }}>Consumos Pendientes del Mes</label>
              <div style={{ 
                maxHeight: 250, 
                overflowY: 'auto', 
                background: 'var(--bg-primary)', 
                borderRadius: 'var(--radius-sm)', 
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column'
              }}>
                {(() => {
                  const cardInsts = plans
                    .filter(p => p.credit_card_id === selectedCard.id)
                    .flatMap(p => (p.installments || []).filter(i => i.due_month === paymentStatement.statement_month && i.status === 'pending'))
                    .sort((a, b) => a.installment_number - b.installment_number);

                  if (cardInsts.length === 0) {
                    return (
                      <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                        No hay cuotas pendientes para este mes.
                      </div>
                    );
                  }

                  return cardInsts.map(inst => {
                    const plan = plans.find(p => p.id === inst.installment_plan_id);
                    const isChecked = checkedInstallmentIds.has(inst.id);
                    return (
                      <div 
                        key={inst.id} 
                        style={{ 
                          display: 'flex', 
                          alignItems: 'center', 
                          justifyContent: 'space-between', 
                          padding: '10px 12px', 
                          borderBottom: '1px solid var(--border-subtle)',
                          cursor: 'pointer',
                          background: isChecked ? 'var(--bg-elevated)' : 'transparent',
                          transition: 'background 0.15s ease'
                        }}
                        onClick={() => {
                          const next = new Set(checkedInstallmentIds);
                          if (next.has(inst.id)) {
                            next.delete(inst.id);
                          } else {
                            next.add(inst.id);
                          }
                          setCheckedInstallmentIds(next);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <input 
                            type="checkbox" 
                            checked={isChecked}
                            onChange={() => {}} // Handled by div click
                            style={{ width: 16, height: 16, cursor: 'pointer' }}
                          />
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: 13, fontWeight: 500 }}>{plan?.description}</span>
                            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Cuota {inst.installment_number} de {plan?.installment_count}</span>
                          </div>
                        </div>
                        <span style={{ fontSize: 13, fontWeight: 700 }}>
                          {formatMoney(Number(inst.amount), selectedCard.currency)}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            <div style={{ 
              background: 'var(--bg-elevated)', 
              padding: '12px 16px', 
              borderRadius: 'var(--radius-sm)', 
              border: '1px solid var(--border-subtle)', 
              display: 'flex', 
              justifyContent: 'space-between', 
              alignItems: 'center', 
              marginBottom: 10 
            }}>
              <div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>Total Seleccionado a Pagar</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--primary-500)', marginTop: 2 }}>
                  {formatMoney(
                    plans
                      .filter(p => p.credit_card_id === selectedCard.id)
                      .flatMap(p => (p.installments || []).filter(i => checkedInstallmentIds.has(i.id)))
                      .reduce((sum, i) => sum + Number(i.amount), 0),
                    selectedCard.currency
                  )}
                </div>
              </div>
              <button 
                className="btn btn-primary" 
                onClick={handleConfirmPayment}
                disabled={checkedInstallmentIds.size === 0 || !selectedSourceAccountId || !paymentDate}
                style={{ height: 38, padding: '0 16px' }}
              >
                Confirmar Pago
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
