import { api } from './client';

export const PRODUCT_CATEGORIES = ['BREAKFAST', 'LUNCH', 'DRINK', 'SNACK'] as const;

export type ProductCategory = typeof PRODUCT_CATEGORIES[number];

export interface MenuProduct {
  id: string;
  name: string;
  description: string;
  category: ProductCategory;
  price: number;
  isAvailable: boolean;
  isRetired: boolean;
  createdAt: string;
  updatedAt: string;
  retiredAt: string | null;
}

export interface ProductFilters {
  category?: ProductCategory;
  isAvailable?: boolean;
}

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  BREAKFAST: 'Desayunos',
  LUNCH: 'Almuerzos',
  DRINK: 'Bebidas',
  SNACK: 'Antojos'
};

const priceFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0
});

export function formatProductPrice(price: number) {
  return priceFormatter.format(price);
}

export function listProducts(filters: ProductFilters = {}, signal?: AbortSignal) {
  const query = new URLSearchParams();
  if (filters.category) query.set('category', filters.category);
  if (filters.isAvailable !== undefined) query.set('isAvailable', String(filters.isAvailable));
  const suffix = query.size ? `?${query}` : '';
  return api<MenuProduct[]>(`/products${suffix}`, { signal });
}
