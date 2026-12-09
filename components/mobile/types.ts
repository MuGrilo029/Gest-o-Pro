import { AppView } from '../../types';

export type MobileTab = 'DASHBOARD' | 'POS' | 'HISTORY' | 'INVENTORY' | 'MORE';

/** Tela do sistema correspondente a cada aba nativa do celular; 'MORE' agrupa as demais. */
export const MOBILE_TAB_VIEW: Partial<Record<MobileTab, AppView>> = {
  DASHBOARD: 'DASHBOARD',
  POS: 'SALES',
  HISTORY: 'SALES_HISTORY',
  INVENTORY: 'INVENTORY',
};

export const MOBILE_TAB_ORDER: MobileTab[] = ['DASHBOARD', 'POS', 'HISTORY', 'INVENTORY', 'MORE'];

export type TimeFilterOption = 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR';

export interface MobileCartItem {
  id: string;
  productId: string;
  name: string;
  sku?: string;
  category?: string;
  unitPrice: number;
  quantity: number;
  image?: string;
  variantId?: string;
  variantName?: string;
  color?: string;
}

export interface QuickActionItem {
  id: string;
  label: string;
  icon: string;
  tabTarget: MobileTab;
  color: string;
}

export interface MetricCardData {
  title: string;
  value: string;
  subValue?: string;
  trend?: {
    value: string;
    isPositive: boolean;
    label: string;
  };
  iconName: string;
  colorScheme: 'wine' | 'emerald' | 'amber' | 'indigo' | 'blue' | 'rose';
  onClick?: () => void;
}
