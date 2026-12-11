import { useEffect, useMemo, useState } from 'react';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ApiError } from '../api/client';
import {
  CATEGORY_LABELS,
  formatProductPrice,
  listProducts,
  type MenuProduct,
  type ProductCategory
} from '../api/menu';
import { useSession } from '../auth/session';
import { LockIcon } from './icons';

type CategoryFilter = ProductCategory | 'ALL';
type LoadState = 'idle' | 'loading' | 'success' | 'error';

function MenuSkeleton() {
  return (
    <div className="catalog__grid catalog__grid--loading" aria-hidden="true">
      {[0, 1].map(i => <div className="catalog-card catalog-card--skeleton" key={i}><i /><i /><i /><i /></div>)}
    </div>
  );
}

function ProductCard({ product, index }: { product: MenuProduct; index: number }) {
  return (
    <article className="catalog-card" data-category={product.category}>
      <div className="catalog-card__top">
        <span className="catalog-card__category">{CATEGORY_LABELS[product.category]}</span>
        <span className="catalog-card__number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
      </div>
      <div className="catalog-card__body">
        <h3>{product.name}</h3>
        <p>{product.description}</p>
      </div>
      <div className="catalog-card__foot">
        <strong>{formatProductPrice(product.price)}</strong>
        <span className={`catalog-card__status${product.isAvailable ? '' : ' is-unavailable'}`}>
          <i aria-hidden="true" />{product.isAvailable ? 'Disponible' : 'Agotado'}
        </span>
      </div>
    </article>
  );
}

export function MenuCatalog() {
  const { user, ready, signIn } = useSession();
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [products, setProducts] = useState<MenuProduct[]>([]);
  const [state, setState] = useState<LoadState>('idle');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!ready || !user) {
      setProducts([]);
      setState('idle');
      return;
    }

    const controller = new AbortController();
    setState('loading');
    setError('');
    listProducts({}, controller.signal)
      .then(result => {
        setProducts(result.filter(product => !product.isRetired));
        setState('success');
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        const message = cause instanceof ApiError && cause.status === 0
          ? 'No pudimos conectar con el menú. Revisa que el BFF y el gateway estén activos.'
          : 'No pudimos cargar la carta en este momento.';
        setError(message);
        setState('error');
      });

    return () => controller.abort();
  }, [ready, retry, user]);

  const categories = useMemo(() => {
    return [...new Set(products.map(product => product.category))];
  }, [products]);

  const filterLabels = useMemo<Array<{ value: CategoryFilter; label: string }>>(() => [
    { value: 'ALL', label: 'Todo' },
    ...categories.map(value => ({ value, label: CATEGORY_LABELS[value] }))
  ], [categories]);

  const visibleProducts = useMemo(() => products
    .filter(product => category === 'ALL' || product.category === category)
    .filter(product => !onlyAvailable || product.isAvailable), [category, onlyAvailable, products]);

  useEffect(() => {
    if (category !== 'ALL' && !categories.includes(category)) setCategory('ALL');
  }, [categories, category]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => ScrollTrigger.refresh());
    return () => cancelAnimationFrame(frame);
  }, [ready, state, user, visibleProducts]);

  const showFilters = ready && Boolean(user);

  return (
    <section className="catalog" id="menu" aria-labelledby="catalog-title">
      <div className="catalog__word" aria-hidden="true">Carta</div>
      <div className="catalog__inner">
        <header className="catalog__header" data-reveal>
          <div>
            <p className="eyebrow">Menú</p>
            <h2 className="display" id="catalog-title">La carta<br /><em>de hoy</em></h2>
          </div>
          <p className="catalog__lead">Productos, precios y disponibilidad directamente desde la cafetería. Lo que ves aquí es lo que puedes pedir.</p>
        </header>

        {showFilters && (
          <div className="catalog__toolbar" aria-label="Filtros de la carta">
            <div className="catalog__filters" role="group" aria-label="Filtrar por categoría">
              {filterLabels.map(filter => (
                <button
                  type="button"
                  key={filter.value}
                  aria-pressed={category === filter.value}
                  onClick={() => setCategory(filter.value)}
                >{filter.label}</button>
              ))}
            </div>
            <button
              type="button"
              className="catalog__availability"
              role="switch"
              aria-checked={onlyAvailable}
              onClick={() => setOnlyAvailable(value => !value)}
            >
              <span aria-hidden="true"><i /></span>
              Solo disponibles
            </button>
          </div>
        )}

        <div className="catalog__content" aria-live="polite" aria-busy={state === 'loading'}>
          {!ready && <MenuSkeleton />}

          {ready && !user && (
            <div className="catalog__gate">
              <div className="catalog__gate-icon"><LockIcon /></div>
              <div>
                <p className="catalog__gate-kicker">Carta en vivo</p>
                <h3>Ingresa para consultar el menú</h3>
                <p>La sesión protege la comunicación con la plataforma. El navegador consulta la carta a través del BFF y nunca almacena tu token.</p>
              </div>
              <button type="button" className="btn btn--dark btn--md" onClick={() => signIn('/#menu')}>Ingresar y ver la carta</button>
            </div>
          )}

          {ready && user && state === 'loading' && <MenuSkeleton />}

          {ready && user && state === 'error' && (
            <div className="catalog__message" role="alert">
              <span>Fuera de servicio</span>
              <h3>La carta no respondió</h3>
              <p>{error}</p>
              <button type="button" className="btn btn--dark btn--md" onClick={() => setRetry(value => value + 1)}>Intentar de nuevo</button>
            </div>
          )}

          {ready && user && state === 'success' && visibleProducts.length === 0 && (
            <div className="catalog__message">
              <span>Sin coincidencias</span>
              <h3>No hay productos con estos filtros</h3>
              <p>Prueba otra categoría o vuelve a mostrar los productos agotados.</p>
              <button type="button" className="btn btn--dark btn--md" onClick={() => { setCategory('ALL'); setOnlyAvailable(false); }}>Limpiar filtros</button>
            </div>
          )}

          {ready && user && state === 'success' && visibleProducts.length > 0 && (
            <div className="catalog__grid">
              {visibleProducts.map((product, index) => <ProductCard product={product} index={index} key={product.id} />)}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
