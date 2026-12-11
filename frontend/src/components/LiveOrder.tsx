import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { DEMO_BALANCE, DEMO_TOTAL, money, orderSteps } from '../data/order';

interface Props {
  /** estado actual (0 = CREADO … 4 = ENTREGADO); el scroll lo avanza mientras la sección está fija */
  step: number;
  onSelect: (i: number) => void;
}

/** Pedido en vivo: el celular recorre los estados del pedido de Ana. */
export function LiveOrder({ step, onSelect }: Props) {
  const root = useRef<HTMLElement>(null);
  const prev = useRef<number | null>(null);
  const balance = useRef({ v: DEMO_BALANCE });
  const s = orderSteps[step];

  useLayoutEffect(() => {
    const el = root.current!;
    const q = (sel: string) => el.querySelector(sel);
    const instant = prev.current === null;
    const d = (t: number) => (instant ? 0 : t);
    if (!instant) gsap.fromTo([q('.phone__chip'), q('.phone__title'), q('.phone__sub')], { opacity: 0, y: -10 }, { opacity: 1, y: 0, duration: .5, ease: 'expo.out', stagger: .05 });
    const paint = () => { const txt = money(balance.current.v); q('[data-wallet]')!.textContent = txt; q('[data-phone-saldo]')!.textContent = txt; };
    gsap.to(balance.current, { v: step >= 1 ? DEMO_BALANCE - DEMO_TOTAL : DEMO_BALANCE, duration: d(1.2), ease: 'power3.out', onUpdate: paint, onComplete: paint });
    gsap.to(q('.wallet__delta'), { opacity: step >= 1 ? 1 : 0, y: step >= 1 ? 0 : 8, duration: d(.5) });
    gsap.to(q('.phone__code'), { opacity: step >= 3 ? 1 : .25, scale: step === 3 ? 1.04 : 1, duration: d(.5), ease: 'back.out(2)' });
    gsap.to(q('.phone__toast'), { yPercent: step === 3 ? 0 : -140, opacity: step === 3 ? 1 : 0, duration: d(.7), ease: step === 3 ? 'back.out(1.6)' : 'power2.in' });
    if (!instant && step > (prev.current ?? 0)) gsap.fromTo(q('.phone'), { rotate: 0 }, { rotate: step % 2 ? 2 : -2, duration: .25, yoyo: true, repeat: 1, ease: 'power2.out' });
    prev.current = step;
  }, [step]);

  return (
    <section className="live" id="pedido" aria-labelledby="live-title" ref={root}>
      <div className="live__pin">
        <div className="live__copy">
          <p className="eyebrow" style={{ color: 'var(--oro)' }}>Tu pedido, en vivo</p>
          <h2 className="display" id="live-title"><span className="line"><span className="line__in">Sin filas</span></span><span className="line"><span className="line__in"><em>sin afán</em></span></span></h2>
          <ol className="states">
            {orderSteps.map((o, k) => (
              <li key={o.code}>
                <button type="button" className={k < step ? 'done' : undefined} aria-current={k === step ? 'step' : undefined} onClick={() => onSelect(k)}>
                  <span className="dot" /><span><strong>{o.label}</strong><small>{o.hint}</small></span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <div className="phone" aria-hidden="true">
          <div className="phone__screen">
            <span className="phone__notch" />
            <div className="phone__toast"><i>🔔</i><span><strong>¡Tu pedido está listo!</strong><small>Pedido #0142 · ahora</small></span></div>
            <div className="phone__bar"><span>12:09</span><span>●●● 5G</span></div>
            <div className="phone__head"><span>Pedido #0142</span><span className="phone__saldo" data-phone-saldo>{money(DEMO_BALANCE)}</span></div>
            <span className="phone__chip">{s.chip}</span>
            <h3 className="phone__title">{s.title[0]}<br /><em>{s.title[1]}</em></h3>
            <p className="phone__sub">{s.sub}</p>
            <div className="phone__progress">{orderSteps.map((o, k) => <i key={o.code} className={k <= step ? 'on' : undefined} />)}</div>
            <div className="phone__code">
              <span><small style={{ fontWeight: 800, letterSpacing: '1.6px', fontSize: 11 }}>CÓDIGO</small><br /><b>0142</b></span>
              <svg width="54" height="54" viewBox="0 0 40 40"><circle cx="20" cy="20" r="19" fill="#1F1610" /><ellipse cx="20" cy="20" rx="8" ry="12.5" transform="rotate(35 20 20)" fill="#FFC72C" /><path d="M14.5 27.5C22 22 18 17.5 25.5 12.5" stroke="#1F1610" strokeWidth="2" fill="none" /></svg>
            </div>
            <div className="phone__items">
              <div><span>Capuchino</span><span>$5.500</span></div>
              <div><span>Mocaccino</span><span>$6.000</span></div>
              <div className="tot"><span>Total</span><span>{money(DEMO_TOTAL)}</span></div>
            </div>
          </div>
        </div>

        <div className="live__side">
          <div className="wallet">
            <small>SALDO DISPONIBLE</small>
            <div className="wallet__amt" data-wallet>{money(DEMO_BALANCE)}</div>
            <p className="wallet__note">Pagas con tu saldo, sin efectivo.</p>
            <span className="wallet__delta">−{money(DEMO_TOTAL)} · Pedido #0142</span>
          </div>
          <p className="live__quote"><b>Ana</b> pidió un capuchino y un mocaccino entre clases. Pagó con su saldo y lo recogió cuando le llegó el aviso.</p>
        </div>
      </div>
    </section>
  );
}
