import type { ReactNode } from 'react';
import { BagIcon, BellIcon, CardIcon, PhoneIcon } from './icons';

export function Strip() {
  const items: [ReactNode, string][] = [
    [<PhoneIcon />, 'Pide desde el celular'], [<CardIcon />, 'Paga con tu saldo'],
    [<BellIcon />, 'Te avisamos cuando esté listo'], [<BagIcon />, 'Recoges sin hacer fila']
  ];
  return (
    <div className="strip" aria-label="Ventajas">
      <div className="strip__row">
        {items.map(([icon, text]) => <div className="strip__item" key={text}><i>{icon}</i>{text}</div>)}
      </div>
    </div>
  );
}

const Tile = ({ color }: { color: string }) => <span className="mini__tile" style={{ background: color }} />;
const row = { display: 'flex', gap: 10, alignItems: 'center' } as const;
const caps = { fontWeight: 800, letterSpacing: '1.4px' } as const;

const steps: { n: string; state: string; title: string; text: string; art: ReactNode }[] = [
  {
    n: '01', state: 'CREADO', title: 'Elige', text: 'Mira las bebidas del día con sus precios y lo que queda disponible. Arma tu pedido en segundos.',
    art: (
      <div className="mini">
        <div className="mini__row"><span style={row}><Tile color="#B9773B" /><b>Capuchino</b></span><span className="mini__plus">✓</span></div>
        <div className="mini__row"><span style={row}><Tile color="#6A3A22" /><b>Mocaccino</b></span><span className="mini__plus">✓</span></div>
        <div className="mini__row"><span style={row}><Tile color="#3B2416" />Tinto</span><span className="mini__plus">+</span></div>
      </div>
    )
  },
  {
    n: '02', state: 'PAGADO', title: 'Paga con tu saldo', text: 'El valor se descuenta de tu saldo al confirmar. Sin efectivo y sin datáfono en la caja.',
    art: <div className="mini"><small style={caps}>SALDO</small><div className="mini__big">$38.500</div><div className="mini__row" style={{ marginTop: 6 }}><span>Pedido #0142</span><b>−$11.500</b></div></div>
  },
  {
    n: '03', state: 'EN PREPARACIÓN', title: 'Te avisamos', text: 'La barra recibe tu pedido al instante. Cuando tu café esté listo, te llega la notificación.',
    art: (
      <div className="mini" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <span className="mini__tile" style={{ background: 'var(--oro)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>🔔</span>
        <span><b>¡Tu pedido está listo!</b><br /><small style={{ color: 'var(--tinta-suave)' }}>Pedido #0142 · ahora</small></span>
      </div>
    )
  },
  {
    n: '04', state: 'ENTREGADO', title: 'Recoge', text: 'Muestra tu código en la barra de pedidos web, recibe y listo. Tu café, tu momento.',
    art: <div className="mini" style={{ background: 'var(--oro)' }}><small style={caps}>CÓDIGO</small><div className="mini__big" style={{ fontSize: 64 }}>0142</div></div>
  }
];

/** Cuatro pasos; en escritorio el scroll se vuelve horizontal (ver experience/choreography.ts). */
export function HowItWorks() {
  return (
    <section className="how" id="como" aria-labelledby="how-title">
      <div className="how__pin">
        <div className="how__track" data-skew>
          <div className="how__intro">
            <p className="eyebrow">Cómo funciona</p>
            <h2 className="display" id="how-title"><span className="line"><span className="line__in">De la fila</span></span><span className="line"><span className="line__in">al <em>listo</em></span></span></h2>
            <p className="lead">Cuatro pasos desde que eliges en el celular hasta que recoges en la barra. Sin turnos, sin afán.</p>
          </div>
          {steps.map(s => (
            <article className="step" key={s.n}>
              <div className="step__top"><span className="step__n">{s.n}</span><span className="step__state">{s.state}</span></div>
              <div className="step__art" aria-hidden="true">{s.art}</div>
              <div><h3>{s.title}</h3><p>{s.text}</p></div>
            </article>
          ))}
        </div>
        <div className="how__bar" aria-hidden="true"><span /></div>
      </div>
    </section>
  );
}
