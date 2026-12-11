// Estados del ciclo de vida de un pedido (CREADO → PAGADO → EN_PREPARACION → LISTO → ENTREGADO),
// tal como los define el contrato del proyecto, con el texto que muestra el celular de la landing.

export interface OrderStep {
  code: 'CREADO' | 'PAGADO' | 'EN_PREPARACION' | 'LISTO' | 'ENTREGADO';
  label: string;
  hint: string;
  chip: string;
  title: [string, string];
  sub: string;
}

export const orderSteps: OrderStep[] = [
  { code: 'CREADO', label: 'Creado', hint: 'Armas el pedido desde el celular', chip: '● CREADO', title: ['Pedido', 'creado'], sub: 'Un capuchino y un mocaccino en el carrito.' },
  { code: 'PAGADO', label: 'Pagado', hint: 'Se descuenta de tu saldo', chip: '● PAGADO', title: ['Pago', 'confirmado'], sub: 'Se descontaron $11.500 de tu saldo.' },
  { code: 'EN_PREPARACION', label: 'En preparación', hint: 'El barista ya prepara tu café', chip: '● EN PREPARACIÓN', title: ['En', 'preparación'], sub: 'El barista ya prepara tu café.' },
  { code: 'LISTO', label: 'Listo', hint: 'Te llega el aviso al celular', chip: '● LISTO', title: ['Pasa a', 'recogerlo'], sub: 'Muestra el código en la barra de pedidos web.' },
  { code: 'ENTREGADO', label: 'Entregado', hint: 'Recoges con tu código', chip: '● ENTREGADO', title: ['¡A', 'disfrutar!'], sub: 'Tu café está servido. Gracias por no hacer fila.' }
];

// Escenario de Ana para la portada: saldo de $50.000 y un pedido de bebidas de $11.500 (capuchino + mocaccino).
export const DEMO_BALANCE = 50000;
export const DEMO_TOTAL = 11500;
export const money = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');
