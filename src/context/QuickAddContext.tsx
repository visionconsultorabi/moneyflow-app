import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './AuthContext';
import { QuickAdd } from '../components/QuickAdd';
import type { HistoryItem } from '../lib/suggestions';
import type { Account, Category, CreditCardStatement } from '../types/database';

const HISTORY_SIZE = 300;

export interface QuickAddData {
  accounts: Account[];
  categories: Category[];
  statements: CreditCardStatement[];
  history: HistoryItem[];
}

export interface QuickAddPreset {
  accountId?: string;
  type?: 'expense' | 'income';
}

interface QuickAddContextType {
  openQuickAdd: (preset?: QuickAddPreset) => void;
}

const QuickAddContext = createContext<QuickAddContextType | undefined>(undefined);

interface QuickAddProviderProps {
  children: ReactNode;
  /** Se llama al cerrar el panel si se guardó al menos un movimiento. */
  onSaved: () => void;
}

/**
 * Mantiene cargado lo que necesita el panel de carga rápida, para que abra al instante.
 * Al abrirlo se actualiza en segundo plano.
 */
export function QuickAddProvider({ children, onSaved }: QuickAddProviderProps) {
  const { user } = useAuth();
  const userId = user?.id;
  const [data, setData] = useState<QuickAddData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [preset, setPreset] = useState<QuickAddPreset | null>(null);

  const refresh = useCallback(async () => {
    const [accounts, categories, statements, history] = await Promise.all([
      supabase.from('accounts').select('*').eq('status', 'active').order('created_at'),
      supabase.from('categories').select('*').order('name'),
      supabase.from('credit_card_statements').select('*').order('statement_month', { ascending: false }),
      supabase.from('transactions')
        .select('type, description, category_id, account_id, payment_method, is_recurring')
        .order('created_at', { ascending: false })
        .limit(HISTORY_SIZE),
    ]);

    // Sin resúmenes las cuotas caerían en el mes equivocado: se trata como error
    if (accounts.error || categories.error || statements.error) {
      console.error('Error loading quick add data:', accounts.error || categories.error || statements.error);
      setLoadError(true);
      return;
    }
    setLoadError(false);
    setData({
      accounts: accounts.data,
      categories: categories.data,
      statements: statements.data,
      history: (history.data || []) as HistoryItem[],
    });
  }, []);

  useEffect(() => { if (userId) refresh(); }, [userId, refresh]);

  const openQuickAdd = useCallback((next: QuickAddPreset = {}) => {
    setPreset(next);
    refresh();
  }, [refresh]);

  function handleClose(savedCount: number) {
    setPreset(null);
    if (savedCount > 0) {
      refresh();
      onSaved();
    }
  }

  return (
    <QuickAddContext.Provider value={{ openQuickAdd }}>
      {children}
      {preset && userId && (
        <QuickAdd
          userId={userId}
          preset={preset}
          data={data}
          loadError={loadError}
          onRetry={refresh}
          onClose={handleClose}
        />
      )}
    </QuickAddContext.Provider>
  );
}

export function useQuickAdd() {
  const context = useContext(QuickAddContext);
  if (!context) throw new Error('useQuickAdd must be used within QuickAddProvider');
  return context;
}
