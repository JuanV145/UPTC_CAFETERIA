// Imágenes generadas en el navegador (lienzos y escenas 3D renderizadas).
//
// canvas.toDataURL() codifica en el hilo principal y devuelve un texto base64 enorme que luego se copia en
// estilos y atributos. canvas.toBlob() codifica fuera del hilo principal y una URL blob: es un texto corto.
// decode() deja la imagen lista para pintar, así no aparece en blanco o por partes al hacer scroll.

/** Codifica un lienzo y devuelve una URL blob: lista para <img src> o background-image. */
export function canvasToUrl(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<string> {
  return new Promise(resolve => {
    canvas.toBlob(blob => {
      // sin blob (lienzo vacío o navegador sin soporte) se cae al método síncrono: mismo resultado visual
      resolve(blob ? URL.createObjectURL(blob) : canvas.toDataURL(type, quality));
    }, type, quality);
  });
}

/** Decodifica la imagen antes de usarla; si falla, igual se resuelve (la imagen se pintará al llegar). */
export function preDecode(url: string): Promise<string> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  return img.decode().then(() => url, () => url);
}
