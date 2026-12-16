import { Users } from 'lucide-react';
import { MathInput } from './MathInput';
import { calculateSplitAmount } from '../lib/sharedExpenses';
import type { PaidBy, SplitType } from '../types/database';

const SPLIT_OPTIONS: { type: SplitType; label: string }[] = [
  { type: 'half', label: '1/2 (50%)' },
  { type: 'third', label: '1/3 (33%)' },
  { type: 'two_thirds', label: '2/3 (67%)' },
  { type: 'full', label: '100%' },
  { type: 'custom_amount', label: 'Monto Fijo' },
  { type: 'custom_percentage', label: '% Exacto' },
];

export interface SharedFormValue {
  enabled: boolean;
  paid_by: PaidBy;
  person_name: string;
  split_type: SplitType;
  custom_value: string;
}

interface SharedExpenseFieldsProps {
  value: SharedFormValue;
  onChange: (value: SharedFormValue) => void;
  amount: number;
}

export function SharedExpenseFields({ value, onChange, amount }: SharedExpenseFieldsProps) {
  const set = (changes: Partial<SharedFormValue>) => onChange({ ...value, ...changes });
  const preview = calculateSplitAmount(amount, value.split_type, parseFloat(value.custom_value) || 0);
  const otherPaid = value.paid_by === 'other';
  const tone = otherPaid ? 'danger' : 'success';

  return (
    <div
      style={{
        background: value.enabled ? 'var(--bg-elevated)' : 'transparent',
        border: `1px solid ${value.enabled ? 'var(--primary-500)' : 'var(--border-default)'}`,
        borderRadius: 'var(--radius-lg)',
        padding: '12px 14px',
        transition: 'all 0.2s ease',
      }}
    >
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Users size={18} color={value.enabled ? 'var(--primary-500)' : 'var(--text-muted)'} />
          <span style={{ fontWeight: 600, fontSize: 14 }}>Dividir / Gasto Compartido o Reintegro</span>
        </div>
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={e => set({ enabled: e.target.checked })}
          style={{ width: 18, height: 18, accentColor: 'var(--primary-500)' }}
        />
      </label>

      {value.enabled && (
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="form-label" style={{ fontSize: 12 }}>¿Quién realizó el pago?</label>
            <div className="tabs" style={{ padding: 2 }}>
              <button
                type="button"
                className={`tab ${!otherPaid ? 'active' : ''}`}
                onClick={() => set({ paid_by: 'user' })}
                style={{ background: !otherPaid ? 'var(--success)' : undefined, color: !otherPaid ? '#fff' : undefined, fontSize: 12 }}
              >
                💳 Yo pagué (Me debe reintegrar)
              </button>
              <button
                type="button"
                className={`tab ${otherPaid ? 'active' : ''}`}
                onClick={() => set({ paid_by: 'other' })}
                style={{ background: otherPaid ? 'var(--danger)' : undefined, color: otherPaid ? '#fff' : undefined, fontSize: 12 }}
              >
                👤 La otra persona pagó (Debo devolver)
              </button>
            </div>
          </div>

          <div>
            <label className="form-label" style={{ fontSize: 12 }}>Persona / Compartido con</label>
            <input
              className="form-input"
              type="text"
              value={value.person_name}
              onChange={e => set({ person_name: e.target.value })}
              placeholder="Ej: Pareja, Lucas, Mamá..."
              required
            />
          </div>

          <div>
            <label className="form-label" style={{ fontSize: 12 }}>¿Cómo se divide / reintegra?</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              {SPLIT_OPTIONS.map(opt => (
                <button
                  key={opt.type}
                  type="button"
                  className={`btn ${value.split_type === opt.type ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => set({ split_type: opt.type })}
                  style={{ padding: '6px 4px', fontSize: 11, textAlign: 'center', justifyContent: 'center' }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {(value.split_type === 'custom_amount' || value.split_type === 'custom_percentage') && (
              <div style={{ marginTop: 8 }}>
                <MathInput
                  className="form-input"
                  value={value.custom_value}
                  onChange={e => set({ custom_value: e.target.value })}
                  placeholder={value.split_type === 'custom_amount' ? 'Monto exacto a computar ($)' : 'Porcentaje exacto a computar (%)'}
                />
              </div>
            )}
          </div>

          {amount > 0 && (
            <div style={{ padding: 10, borderRadius: 6, background: `var(--${tone}-alpha)`, border: `1px solid var(--${tone})`, fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Monto a computar ({preview.label}):</span>
                <strong style={{ fontSize: 14, color: `var(--${tone})` }}>
                  {new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 0 }).format(preview.calculatedAmount)}
                </strong>
              </div>
              <div style={{ marginTop: 3, opacity: 0.9 }}>
                {otherPaid
                  ? `➕ Suma a lo que debes devolverle a ${value.person_name || 'la otra persona'}.`
                  : `➖ Resta de tu deuda / a tu favor con ${value.person_name || 'la otra persona'}.`}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
