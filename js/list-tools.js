// Utilidades de las listas con buscador (circuitos y coches). Módulo sin
// dependencias de página: solo DOM para escribir el anuncio, y siempre con
// textContent, nunca con sumideros.

// Retardo del anuncio: se espera a que la persona deje de teclear para no
// solapar el eco de las letras con el recuento (ux-9, M-1).
const RETARDO_ANUNCIO_MS = 400;

// Normaliza un texto para comparar: minúsculas y sin marcas diacríticas
// (tildes, diéresis y equivalentes). «Espana» encuentra «España» y
// «clasicos» encuentra «clásicos». null y undefined cuentan como cadena vacía.
export function normaliza(texto) {
  if (texto === null || texto === undefined) return '';
  return String(texto).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

// ¿Alguno de los campos coincide con la consulta? La consulta se normaliza
// aquí (normaliza es idempotente), así da igual si quien llama ya la pasó
// normalizada. Una consulta vacía coincide con todo (sin búsqueda). Los
// campos que no son texto se ignoran.
export function coincide(campos, consulta) {
  const buscado = normaliza(consulta);
  if (buscado === '') return true;
  if (!Array.isArray(campos)) return false;
  for (const campo of campos) {
    if (typeof campo === 'string' && normaliza(campo).includes(buscado)) return true;
  }
  return false;
}

// Crea una función anunciar(texto) que escribe en el elemento (una región
// role="status") una sola vez por acción: espera RETARDO_ANUNCIO_MS, cancela
// el aviso pendiente en cada llamada y no repite el mismo texto. El anuncio
// visible del recuento no pasa por aquí. Si el elemento no es un Element
// (por ejemplo, la página aún no lo tiene), anunciar no hace nada.
export function crearAnunciador(elemento) {
  if (!(elemento instanceof Element)) return () => {};
  let temporizador = null;
  let ultimo = '';
  return function anunciar(texto) {
    if (temporizador !== null) {
      clearTimeout(temporizador);
      temporizador = null;
    }
    const mensaje = typeof texto === 'string' ? texto.trim() : '';
    if (mensaje === '' || mensaje === ultimo) return;
    temporizador = setTimeout(() => {
      temporizador = null;
      ultimo = mensaje;
      elemento.textContent = mensaje;
    }, RETARDO_ANUNCIO_MS);
  };
}
