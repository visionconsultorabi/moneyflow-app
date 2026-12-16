import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import { ChipPicker } from './ChipPicker';
import { SharedExpenseFields, type SharedFormValue } from './SharedExpenseFields';
import type { QuickAddData, QuickAddPreset } from '../context/QuickAddContext';
import { parseDateString, today } from '../lib/dates';
import { hasMathOperation, parseAmount } from '../lib/mathUtils';
import { getDefaultPersonName } from '../lib/sharedExpenses';
import { sortByUsage, suggest } from '../lib/suggestions';
import { createTransaction, getFirstInstallmentMonth } from '../lib/transactions';

const INSTALLMENT_OPTIONS = [1, 2, 3, 6, 9, 12, 18, 24];
const OPERATORS = [
  { symbol: '+', label: 'Sumar' },
  { symbol: '-', label: 'Restar' },
  { symbol: '*', label: 'Multiplicar' },
  { symbol: '/', label: 'Dividir' },
];

const formatMoney = (amount: number, currency: string) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency, minimumFractionDigits: 0 }).format(amount);

const newShared = (): SharedFormValue => ({
  enabled: false,
  paid_by: 'user',
  person_name: getDefaultPersonName(),
  split_type: 'half',
  custom_value: '',
});

interface QuickAddProps {
  userId: string;
  preset: QuickAddPreset;
  data: QuickAddData | null;
  loadError: boolean;
  onRetry: () => void;
  onClose: (savedCount: number) => void;
}

export function QuickAdd({ userId, preset, data, loadError, onRetry, onClose }: QuickAddProps) {
  const navigate = useNavigate();
  const amountRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  const [type, setType] = useState<'expense' | 'income'>(preset.type || 'expense');
  const [amountText, setAmountText] = useState('');
  const [description, setDescription] = useState('');
  // null = sin elegir a mano: se usa la sugerencia
  const [pickedCategory, setPickedCategory] = useState<string | null>(null);
  const [pickedAccount, setPickedAccount] = useState<string | null>(preset.accountId || null);
  // Cuenta del último guardado: se propone si no hay elección ni sugerencia
  const [previousAccount, setPreviousAccount] = useState<string | null>(null);
  const [date, setDate] = useState(today);
  const [installments, setInstallments] = useState(1);
  const [shared, setShared] = useState(newShared);
  const [showMore, setShowMore] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedCount, setSavedCount] = useState(0);
  const [lastSaved, setLastSaved] = useState('');

  const categories = useMemo(() => {
    if (!data) return [];
    const ofType = data.categories.filter(c => c.type === type || c.type === 'both');
    return sortByUsage(ofType, data.history.filter(h => h.type === type).map(h => h.category_id));
  }, [data, type]);

  const accounts = useMemo(() => {
    if (!data) return [];
    const usable = type === 'income' ? data.accounts.filter(a => a.account_type !== 'credit_card') : data.accounts;
    return sortByUsage(usable, data.history.filter(h => h.type === type).map(h => h.account_id));
  }, [data, type]);

  const suggestion = useMemo(
    () => suggest(description, type, data?.history || [], categories),
    [description, type, data, categories],
  );

  const isUsable = (id: string | null | undefined) => accounts.some(a => a.id === id);
  const lastUsedAccount = data?.history.find(h => h.type === type && !h.is_recurring && isUsable(h.account_id))?.account_id;
  const accountId = [pickedAccount, suggestion.account_id, previousAccount, lastUsedAccount].find(isUsable) || accounts[0]?.id || '';
  const categoryId = pickedCategory ?? suggestion.category_id ?? '';

  const account = accounts.find(a => a.id === accountId);
  const category = categories.find(c => c.id === categoryId);
  const currency = account?.currency || 'ARS';
  const isCard = account?.account_type === 'credit_card';
  const amount = parseAmount(amountText);
  const otherPaid = type === 'expense' && shared.enabled && shared.paid_by === 'other';
  const canSave = amount > 0 && !!account && !saving;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingRef.current) onClose(savedCount);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, savedCount]);

  async function save(keepOpen: boolean) {
    if (!canSave || !account || savingRef.current) return;
    if (type === 'expense' && shared.enabled && !shared.person_name.trim()) {
      setShowMore(true);
      setError('Falta indicar con quién compartes el gasto.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await createTransaction(userId, {
        type,
        amount,
        account_id: account.id,
        category_id: category?.id,
        category_name: category?.name,
        description: description.trim() || category?.name || (type === 'income' ? 'Ingreso' : 'Gasto'),
        transaction_date: date,
        payment_method: isCard ? 'credit' : account.account_type === 'cash' ? 'cash' : 'debit',
        card: isCard
          ? {
              installment_count: installments,
              interest_rate: 0,
              first_installment_month: getFirstInstallmentMonth(date, account, data?.statements || []),
            }
          : undefined,
        shared: type === 'expense' && shared.enabled
          ? { ...shared, custom_value: parseFloat(shared.custom_value) || 0 }
          : null,
      });
    } catch (err) {
      console.error('Error creating transaction:', err);
      setError(isCard && !otherPaid
        ? 'No se pudo guardar. Antes de reintentar, revisa en Tarjetas que la compra no haya quedado cargada a medias.'
        : 'No se pudo guardar. Revisa tu conexión y vuelve a intentarlo; no perdiste lo que escribiste.');
      return;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    if (!keepOpen) {
      onClose(savedCount + 1);
      return;
    }

    // La fecha y la cuenta elegida a mano se mantienen, para cargar varios seguidos
    setSavedCount(n => n + 1);
    setLastSaved(`${formatMoney(amount, currency)} · ${description.trim() || category?.name || 'Sin categoría'}`);
    setPreviousAccount(account.id);
    setAmountText('');
    setDescription('');
    setPickedCategory(null);
    setInstallments(1);
    setShared(newShared());
    amountRef.current?.focus();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    save(false);
  }

  function changeType(next: 'expense' | 'income') {
    setType(next);
    setPickedCategory(null);
    setInstallments(1);
  }

  function goTo(path: string) {
    onClose(savedCount);
    navigate(path);
  }

  const details = [
    date !== today() && parseDateString(date).toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }),
    isCard && installments > 1 && `${installments} cuotas`,
    type === 'expense' && shared.enabled && 'compartido',
  ].filter(Boolean).join(' · ');

  return (
    <div
      className="modal-overlay"
      onClick={() => { if (!amountText && !description && !saving) onClose(savedCount); }}
    >
      <div
        className="modal-content quick-add"
        role="dialog"
        aria-modal="true"
        aria-label="Nuevo movimiento"
        onClick={e => e.stopPropagation()}
      >
        <div className="quick-header">
          <div className="tabs" style={{ flex: 1, marginBottom: 0 }}>
            <button type="button" className={`tab ${type === 'expense' ? 'active' : ''}`} onClick={() => changeType('expense')}>Gasto</button>
            <button type="button" className={`tab ${type === 'income' ? 'active' : ''}`} onClick={() => changeType('income')}>Ingreso</button>
            <button type="button" className="tab" onClick={() => goTo('/new-transaction?type=transfer')}>Transferencia</button>
          </div>
          <button type="button" className="modal-close" aria-label="Cerrar" disabled={saving} onClick={() => onClose(savedCount)}>
            <X size={18} />
          </button>
        </div>

        {lastSaved && (
          <div className="quick-saved" role="status">
            <Check size={16} />
            <span>Guardado: {lastSaved}</span>
            {savedCount > 1 && <span className="quick-hint">{savedCount} cargados</span>}
          </div>
        )}

        <form onSubmit={handleSubmit} className="quick-form">
          <div>
            <div className="quick-amount">
              <span aria-hidden="true">{currency === 'ARS' ? '$' : currency}</span>
              <input
                ref={amountRef}
                aria-label="Monto"
                inputMode="decimal"
                enterKeyHint="next"
                autoComplete="off"
                autoFocus
                placeholder="0"
                value={amountText}
                onChange={e => setAmountText(e.target.value.replace(/[^0-9+\-*/xX%(),.\s]/g, ''))}
                onKeyDown={e => {
                  // Enter en el monto pasa a la descripción en vez de guardar a medias
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    descriptionRef.current?.focus();
                  }
                }}
              />
              <div className="quick-operators">
                {OPERATORS.map(op => (
                  <button
                    key={op.symbol}
                    type="button"
                    aria-label={op.label}
                    tabIndex={-1}
                    // Evita perder el foco, que en el celular cerraría el teclado
                    onPointerDown={e => e.preventDefault()}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => setAmountText(text => (text ? text + op.symbol : text))}
                  >
                    {op.symbol === '*' ? '×' : op.symbol === '/' ? '÷' : op.symbol === '-' ? '−' : op.symbol}
                  </button>
                ))}
              </div>
            </div>
            {amount > 0 && (hasMathOperation(amountText) || /[.,]/.test(amountText)) && (
              <div className="quick-hint" style={{ marginLeft: 0, marginTop: 4 }}>= {formatMoney(amount, currency)}</div>
            )}
          </div>

          <input
            ref={descriptionRef}
            className="form-input quick-description"
            aria-label="Descripción"
            enterKeyHint="done"
            autoComplete="off"
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder={type === 'income' ? '¿De qué es el ingreso?' : '¿En qué gastaste?'}
          />

          {loadError && !data ? (
            <div className="quick-error" role="alert">
              No se pudieron cargar tus cuentas.{' '}
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Reintentar</button>
            </div>
          ) : !data ? (
            <div className="quick-hint" style={{ marginLeft: 0 }}>Cargando cuentas y categorías…</div>
          ) : accounts.length === 0 ? (
            <div className="quick-error" role="alert">
              Primero necesitas crear una cuenta.{' '}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => goTo('/accounts')}>Crear cuenta</button>
            </div>
          ) : (
            <>
              <ChipPicker
                key={`cat-${type}`}
                label="Categoría"
                options={categories.map(c => ({ id: c.id, name: c.name }))}
                selectedId={categoryId}
                onChange={id => setPickedCategory(id === categoryId ? '' : id)}
                visible={8}
                hint={pickedCategory === null && category ? 'sugerida' : undefined}
              />
              {!otherPaid && (
                <ChipPicker
                  key={`acc-${type}`}
                  label={type === 'income' ? 'Entra en' : 'Pagué con'}
                  options={accounts.map(a => ({
                    id: a.id,
                    name: a.name,
                    icon: a.icon || (a.account_type === 'credit_card' ? '💳' : undefined),
                  }))}
                  selectedId={accountId}
                  onChange={setPickedAccount}
                  visible={5}
                />
              )}

              <button type="button" className="quick-more" aria-expanded={showMore} onClick={() => setShowMore(s => !s)}>
                <ChevronDown size={16} style={{ transform: showMore ? 'rotate(180deg)' : undefined }} />
                Más opciones
                <span className="quick-hint">{details || (isCard ? 'fecha, cuotas, compartido' : type === 'expense' ? 'fecha, compartido' : 'fecha')}</span>
              </button>

              {showMore && (
                <>
                  <div>
                    <label className="quick-label" htmlFor="quick-date">Fecha</label>
                    <input
                      id="quick-date"
                      className="form-input"
                      type="date"
                      value={date}
                      onChange={e => setDate(e.target.value || today())}
                    />
                  </div>
                  {isCard && !otherPaid && (
                    <div role="group" aria-label="Cuotas">
                      <div className="quick-label">
                        Cuotas
                        <button
                          type="button"
                          className="quick-link"
                          onClick={() => goTo(`/new-transaction?account=${accountId}&type=expense`)}
                        >
                          ¿Con interés? Formulario completo
                        </button>
                      </div>
                      <div className="chips">
                        {INSTALLMENT_OPTIONS.map(n => (
                          <button
                            key={n}
                            type="button"
                            className={`chip ${installments === n ? 'selected' : ''}`}
                            aria-pressed={installments === n}
                            onClick={() => setInstallments(n)}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {type === 'expense' && <SharedExpenseFields value={shared} onChange={setShared} amount={amount} />}
                </>
              )}
            </>
          )}

          {error && <div className="quick-error" role="alert">{error}</div>}

          <div className="quick-actions">
            <button type="button" className="btn btn-secondary" disabled={!canSave} onClick={() => save(true)}>
              Guardar y cargar otro
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSave}>
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
