// Bebidas del menú destacado. `kind` elige el modelo 3D (ver experience/vessels.ts) y
// `deco` lo que flota alrededor y el fondo (granos, cacao, naranja, limón con hielo).
// Esta selección editorial alimenta únicamente el preloader y la escena 3D de acceso. No se presenta
// como carta: los productos y la disponibilidad visibles vienen de GET /api/v1/products.

export type ProductKind = 'tinto' | 'cap' | 'latte' | 'moca' | 'chocolate' | 'jugo' | 'limonada';
export type Deco = 'beans' | 'cocoa' | 'citrus' | 'lemon';

export interface Product {
  name: string;
  desc: string;
  price: string;
  meta: string[];
  cat: string;
  kind: ProductKind;
  deco: Deco;
  /** fondo, color del nombre y color del texto sobre el fondo */
  bg: string;
  ink: string;
  fg: string;
}

export const products: Product[] = [
  { name: 'Tinto', desc: 'Café de origen colombiano, recién colado. Corto, intenso y como te guste: con o sin azúcar.', price: '$2.000', meta: ['6 oz', 'Caliente', 'Café de origen'], cat: 'Bebidas calientes', kind: 'tinto', deco: 'beans', bg: '#3B2416', ink: '#2B1A10', fg: '#F7EFE1' },
  { name: 'Capuchino', desc: 'Espresso con leche espumada y un corazón de espuma encima. El favorito entre clases.', price: '$5.500', meta: ['8 oz', 'Caliente', 'Leche espumada'], cat: 'Bebidas calientes', kind: 'cap', deco: 'beans', bg: '#B9773B', ink: '#7A3E12', fg: '#FBF3E6' },
  { name: 'Latte', desc: 'Espresso suave con mucha leche vaporizada. Para quien lo quiere tranquilo.', price: '$5.000', meta: ['10 oz', 'Caliente', 'Suave'], cat: 'Bebidas calientes', kind: 'latte', deco: 'beans', bg: '#DDBF92', ink: '#8A5A2B', fg: '#2B1A10' },
  { name: 'Mocaccino', desc: 'Espresso, chocolate y leche espumada, con un hilo de chocolate por encima.', price: '$6.000', meta: ['8 oz', 'Caliente', 'Con chocolate'], cat: 'Bebidas calientes', kind: 'moca', deco: 'beans', bg: '#6A3A22', ink: '#5A2A14', fg: '#FBF3E6' },
  { name: 'Chocolate', desc: 'Chocolate de mesa con leche, espeso y caliente, como en casa. Con malvaviscos.', price: '$4.500', meta: ['10 oz', 'Caliente', 'Con malvaviscos'], cat: 'Bebidas calientes', kind: 'chocolate', deco: 'cocoa', bg: '#7A2416', ink: '#8E2A18', fg: '#FBF3E6' },
  { name: 'Jugo natural', desc: 'Fruta de temporada recién licuada, en agua o en leche.', price: '$4.000', meta: ['12 oz', 'Frío', 'Fruta natural'], cat: 'Bebidas frías', kind: 'jugo', deco: 'citrus', bg: '#E2802A', ink: '#A8460A', fg: '#2B1A10' },
  { name: 'Limonada', desc: 'Limón recién exprimido con hielo. Para el calor del mediodía.', price: '$3.500', meta: ['12 oz', 'Fría', 'Con hielo'], cat: 'Bebidas frías', kind: 'limonada', deco: 'lemon', bg: '#A9C24F', ink: '#4C6614', fg: '#22300A' }
];

export const kindNames: Record<ProductKind, string> = {
  tinto: 'Tinto', cap: 'Capuchino', latte: 'Latte', moca: 'Mocaccino', chocolate: 'Chocolate', jugo: 'Jugo', limonada: 'Limonada'
};
