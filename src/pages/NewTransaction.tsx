import { useState, useEffect, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import type { Account, Category, CreditCardStatement } from '../types/database';
import { ArrowLeft } from 'lucide-react';
import { CompactSelector } from '../components/CompactSelector';
import { MathInput } from '../components/MathInput';
import { SharedExpenseFields, type SharedFormValue } from '../components/SharedExpenseFields';
import { today } from '../lib/dates';
import { parseAmount } from '../lib/mathUtils';
import { getDefaultPersonName } from '../lib/sharedExpenses';
import { createTransaction, getFirstInstallmentMonth } from '../lib/transactions';

const INSTALLMENT_OPTIONS = [1, 2, 3, 5, 6, 9, 12, 18, 24];

export function NewTransaction() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectedAccountId = searchParams.get('account') || '';
  const preselectedType = (searchParams.get('type') as 'expense' | 'income' | 'transfer') || 'expense';

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [creditCards, setCreditCards] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [statements, setStatements] = useState<CreditCardStatement[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    type: preselectedType,
    amount: '',
    account_id: preselectedAccountId,
    category_id: '',
    description: '',
    transaction_date: today(),
    payment_method: 'debit' as 'cash' | 'debit' | 'credit' | 'transfer',
    to_account_id: '',
    // Installment fields
    credit_card_id: '',
    installment_count: 1,
    has_interest: false,
    interest_rate: '',
  });
  const [shared, setShared] = useState<SharedFormValue>({
    enabled: false,
    paid_by: 'user',
    person_name: getDefaultPersonName(),
    split_type: 'half',
    custom_value: '',
  });

  useEffect(() => { if (user) loadData(); }, [user]);

  // Synchronize credit_card_id for transfers from credit cards
  useEffect(() => {
    if (form.type === 'transfer') {
      const isCC = creditCards.some(c => c.id === form.account_id);
      if (isCC) {
        setForm(f => ({ ...f, credit_card_id: f.account_id }));
      } else {
        setForm(f => ({ ...f, credit_card_id: '' }));
      }
    }
  }, [form.account_id, form.type, creditCards]);

  async function loadData() {
    setLoading(true);
    const [accsRes, catsRes, statementsRes] = await Promise.all([
      supabase.from('accounts').select('*').eq('status', 'active').order('created_at'),
      supabase.from('categories').select('*').order('name'),
      supabase.from('credit_card_statements').select('*').order('statement_month', { ascending: false }),
    ]);
    if (accsRes.data) {
      const all = accsRes.data as Account[];
      const bankAndOthers = all.filter(a => a.account_type !== 'credit_card');
      const cards = all.filter(a => a.account_type === 'credit_card');
      setAccounts(bankAndOthers);
      setCreditCards(cards);

      // Pre-select account if provided in search params
      if (preselectedAccountId) {
        const matchingCard = cards.find(c => c.id === preselectedAccountId);
        const matchingAccount = bankAndOthers.find(a => a.id === preselectedAccountId);

        if (matchingCard) {
          setForm(f => ({
            ...f,
            type: preselectedType || 'expense',
            payment_method: 'credit',
            credit_card_id: matchingCard.id,
            account_id: matchingCard.id,
          }));
        } else if (matchingAccount) {
          const defaultPaymentMethod = matchingAccount.account_type === 'cash' ? 'cash' : 'debit';
          setForm(f => ({
            ...f,
            type: preselectedType || 'expense',
            payment_method: f.type === 'transfer' ? 'transfer' : defaultPaymentMethod,
            account_id: matchingAccount.id,
          }));
        }
      } else {
        // Auto-select first account (prefer bank/cash for source)
        const firstSource = bankAndOthers[0] || all[0];
        if (firstSource) setForm(f => ({ ...f, account_id: firstSource.id }));
      }
    }
    if (catsRes.data) setCategories(catsRes.data);
    if (statementsRes.data) setStatements(statementsRes.data);
    setLoading(false);
  }

  const filteredCategories = categories.filter(c =>
    form.type === 'transfer' ? false : c.type === form.type || c.type === 'both'
  );

  const isCreditCard = form.payment_method === 'credit' || (form.type === 'transfer' && creditCards.some(c => c.id === form.account_id));
  const selectedCard = creditCards.find(c => c.id === form.credit_card_id);
  const selectedAccount = accounts.find(a => a.id === form.account_id) || selectedCard;
  const currency = selectedAccount?.currency || 'ARS';
  const amount = parseAmount(form.amount);
  const rate = parseFloat(form.interest_rate) || 0;
  const isShared = shared.enabled && form.type !== 'income';
  // Si pagó la otra persona, el gasto no sale de mis cuentas
  const iPaid = !isShared || shared.paid_by === 'user';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (amount <= 0) return;
    setSaving(true);

    try {
      const accountId = isCreditCard ? form.credit_card_id : form.account_id;
      const defaultDesc = form.type === 'transfer'
        ? `Transferencia a ${accounts.find(a => a.id === form.to_account_id)?.name || 'Cuenta'}`
        : form.type === 'income' ? 'Ingreso' : 'Gasto';

      await createTransaction(user!.id, {
        type: form.type,
        amount,
        account_id: accountId,
        to_account_id: form.to_account_id,
        category_id: form.category_id,
        category_name: categories.find(c => c.id === form.category_id)?.name,
        description: form.description || defaultDesc,
        transaction_date: form.transaction_date,
        payment_method: form.type === 'transfer' ? 'transfer' : form.payment_method,
        card: isCreditCard
          ? {
              installment_count: form.installment_count,
              interest_rate: form.has_interest ? rate : 0,
              first_installment_month: getFirstInstallmentMonth(form.transaction_date, selectedCard, statements),
            }
          : undefined,
        shared: isShared ? { ...shared, custom_value: parseFloat(shared.custom_value) || 0 } : null,
      });

      navigate(-1);
    } catch (err) {
      console.error('Error creating transaction:', err);
      alert('Error al crear la transacción');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button className="btn btn-ghost" onClick={() => navigate(-1)} style={{ padding: 8, minHeight: 'auto' }}>
            <ArrowLeft size={22} />
          </button>
          <div>
            <h1 className="page-title">
              {form.type === 'income' ? 'Nuevo Ingreso' : form.type === 'transfer' ? 'Nueva Transferencia' : 'Nuevo Gasto'}
            </h1>
            {selectedAccount && preselectedAccountId && (
              <p className="page-subtitle" style={{ color: 'var(--primary-400)', fontWeight: 500, fontSize: 13, marginTop: 2 }}>
                {selectedAccount.icon || (isCreditCard ? '💳' : '🏦')} Cuenta predeterminada: {selectedAccount.name}
              </p>
            )}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit}>
        {/* Type selector */}
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`tab ${form.type === 'expense' ? 'active' : ''}`}
            onClick={() => setForm(f => ({
              ...f,
              type: 'expense',
              payment_method: f.credit_card_id && creditCards.some(c => c.id === f.credit_card_id) ? 'credit' : (f.payment_method === 'transfer' ? 'debit' : f.payment_method)
            }))}
          >
            Gasto
          </button>
          <button
            type="button"
            className={`tab ${form.type === 'income' ? 'active' : ''}`}
            onClick={() => setForm(f => ({
              ...f,
              type: 'income',
              payment_method: f.payment_method === 'credit' || f.payment_method === 'transfer' ? 'debit' : f.payment_method,
              account_id: accounts.some(a => a.id === f.account_id) ? f.account_id : (accounts[0]?.id || '')
            }))}
          >
            Ingreso
          </button>
          <button
            type="button"
            className={`tab ${form.type === 'transfer' ? 'active' : ''}`}
            onClick={() => setForm(f => ({
              ...f,
              type: 'transfer',
              payment_method: 'transfer'
            }))}
          >
            Transferencia
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Amount */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Monto Total</label>
            <div style={{ position: 'relative' }}>
              <span className="amount-currency">
                {new Intl.NumberFormat('es-AR', { style: 'currency', currency, minimumFractionDigits: 0 }).format(0).replace(/\d/g, '').trim()}
              </span>
              <MathInput
                className="form-input amount-input"
                value={form.amount}
                onChange={e => setForm({ ...form, amount: e.target.value })}
                placeholder="0"
                required
                autoFocus
              />
            </div>
          </div>

          {/* Payment Method Selector for Expenses */}
          {form.type === 'expense' && iPaid && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Método de Pago</label>
              <div className="tabs" style={{ padding: 2 }}>
                <button
                  type="button"
                  className={`tab ${form.payment_method === 'cash' ? 'active' : ''}`}
                  onClick={() => setForm(f => {
                    const cashAcc = accounts.find(a => a.account_type === 'cash');
                    return {
                      ...f,
                      payment_method: 'cash',
                      account_id: cashAcc ? cashAcc.id : (accounts.some(a => a.id === f.account_id) ? f.account_id : accounts[0]?.id || '')
                    };
                  })}
                >
                  Efectivo
                </button>
                <button
                  type="button"
                  className={`tab ${form.payment_method === 'debit' ? 'active' : ''}`}
                  onClick={() => setForm(f => ({
                    ...f,
                    payment_method: 'debit',
                    account_id: accounts.some(a => a.id === f.account_id && a.account_type !== 'cash')
                      ? f.account_id
                      : (accounts.find(a => a.account_type !== 'cash')?.id || accounts[0]?.id || '')
                  }))}
                >
                  Débito
                </button>
                <button
                  type="button"
                  className={`tab ${form.payment_method === 'credit' ? 'active' : ''}`}
                  onClick={() => setForm(f => ({
                    ...f,
                    payment_method: 'credit',
                    credit_card_id: f.credit_card_id || (creditCards[0]?.id || '')
                  }))}
                >
                  Crédito
                </button>
              </div>
            </div>
          )}

          {/* Account / Card Selector */}
          {iPaid && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
              {form.type === 'transfer' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <CompactSelector
                    label="Desde"
                    options={[...accounts, ...creditCards]}
                    selectedId={form.account_id}
                    onChange={id => setForm({ ...form, account_id: id })}
                  />
                  <CompactSelector
                    label="Hacia"
                    options={([...accounts, ...creditCards]).filter(a => a.id !== form.account_id)}
                    selectedId={form.to_account_id}
                    onChange={id => setForm({ ...form, to_account_id: id })}
                  />
                </div>
              ) : isCreditCard ? (
                <CompactSelector
                  label="Tarjeta de Crédito"
                  options={creditCards}
                  selectedId={form.credit_card_id}
                  onChange={id => setForm({ ...form, credit_card_id: id })}
                  placeholder="Seleccionar tarjeta..."
                />
              ) : (
                <CompactSelector
                  label={form.type === 'income' ? 'Cuenta de Destino' : 'Cuenta'}
                  options={accounts}
                  selectedId={form.account_id}
                  onChange={id => setForm({ ...form, account_id: id })}
                  placeholder="Seleccionar cuenta..."
                />
              )}
            </div>
          )}

          {/* Credit Card Installments */}
          {isCreditCard && iPaid && (
            <div style={{ marginTop: -4 }}>
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label className="form-label">Cuotas</label>
                <div className="installment-options">
                  {INSTALLMENT_OPTIONS.map(n => (
                    <button
                      key={n}
                      type="button"
                      className={`installment-option ${form.installment_count === n ? 'selected' : ''}`}
                      onClick={() => setForm({ ...form, installment_count: n })}
                    >
                      {n === 1 ? '1' : n}
                    </button>
                  ))}
                </div>
              </div>

              {form.installment_count > 1 && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignItems: 'end' }}>
                  <div className="form-group">
                    <label className="form-label">Interés</label>
                    <div className="tabs" style={{ padding: 2 }}>
                      <button type="button" className={`tab ${!form.has_interest ? 'active' : ''}`} onClick={() => setForm({ ...form, has_interest: false })}>
                        Sin
                      </button>
                      <button type="button" className={`tab ${form.has_interest ? 'active' : ''}`} onClick={() => setForm({ ...form, has_interest: true })}>
                        Con
                      </button>
                    </div>
                  </div>
                  {form.has_interest && (
                    <div className="form-group">
                      <label className="form-label">TNA %</label>
                      <input
                        className="form-input"
                        type="number"
                        step="0.1"
                        value={form.interest_rate}
                        onChange={e => setForm({ ...form, interest_rate: e.target.value })}
                        placeholder="120"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Category Selector */}
          {form.type !== 'transfer' && (
            <CompactSelector
              label="Categoría"
              options={filteredCategories}
              selectedId={form.category_id}
              onChange={id => setForm({ ...form, category_id: id })}
              placeholder="Sin categoría"
              variant="grid"
              hideIcons
            />
          )}

          {(form.type === 'expense' || form.type === 'transfer') && (
            <SharedExpenseFields value={shared} onChange={setShared} amount={amount} />
          )}
        </div>

        {/* Description */}
        <div className="form-group" style={{ marginTop: 12 }}>
          <label className="form-label">Descripción</label>
          <input className="form-input" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="¿En qué gastaste?" />
        </div>

        {/* Date */}
        <div className="form-group">
          <label className="form-label">Fecha</label>
          <input className="form-input" type="date" value={form.transaction_date} onChange={e => setForm({ ...form, transaction_date: e.target.value })} />
        </div>

        {/* Submit */}
        <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={saving || !amount} style={{ marginTop: 16 }}>
          {saving ? 'Guardando...' : form.type === 'income' ? 'Registrar Ingreso' : form.type === 'transfer' ? 'Registrar Transferencia' : 'Registrar Gasto'}
        </button>
      </form>
    </div>
  );
}
