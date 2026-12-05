// Etiquetas de curva compartidas por la ficha (js/pages/circuito.js), el mapa
// (js/track-map.js) y la lista de circuitos (js/pages/circuitos.js).
// Funciones puras, sin DOM y sin dependencias.

// Minúsculas y sin tildes, para comparar encabezados y trazados
// («Óvalo» → «ovalo», «Curva 1» → «curva 1»).
function normaliza(texto) {
  return texto.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function aTexto(valor) {
  return valor === null || valor === undefined ? '' : String(valor).trim();
}

// Un nombre ya numerado empieza por «Curva» o «Curvas», un espacio y un
// dígito: «Curva 1», «Curvas 1 y 2». Solo esos se dejan tal cual; los nombres
// propios que empiezan por «Curva» («Curva Grande», «Curva do Sol») siguen
// necesitando el número delante (ux-13, N-1). El corte descarta palabras como
// «Curvatura» y nombres sin dígito.
const RE_NOMBRE_CON_NUMERO = /^curvas?\s+\d/;

// ¿El nombre ya lleva el número de la curva? Lo usan etiquetaCurva() y la
// insignia del mapa, que no repite «Curva 1» junto al número (ux-13, N-2).
export function nombreConNumero(nombre) {
  const texto = aTexto(nombre);
  return texto !== '' && RE_NOMBRE_CON_NUMERO.test(normaliza(texto));
}

// Etiqueta de una curva: «Curva 1: La Source». En los óvalos el nombre ya es
// «Curva 1» o «Curvas 1 y 2»: se devuelve tal cual, sin «Curva 1: Curva 1»
// (ux-12, A-2).
export function etiquetaCurva(corner) {
  if (!corner || typeof corner !== 'object') return '';
  const numero = aTexto(corner.number);
  const nombre = aTexto(corner.name);
  if (nombreConNumero(nombre)) return nombre;
  if (numero === '') return nombre;
  return nombre === '' ? `Curva ${numero}` : `Curva ${numero}: ${nombre}`;
}

const LAYOUTS_OVALO = new Set(['ovalo', 'tri-ovalo']);

// Sufijo del chip de curvas, con el espacio inicial que separa del número
// (el número se pinta con cifra() para la animación de la página). En los
// óvalos las curvas documentadas son zonas del óvalo: «2 curvas» parecía un
// dato erróneo (ux-12, B-7).
export function sufijoCurvas(cantidad, layout) {
  const n = Number(cantidad);
  const total = Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  const esOvalo = typeof layout === 'string' && LAYOUTS_OVALO.has(normaliza(layout).trim());
  if (esOvalo) {
    return total === 1 ? ' zona de curva en la guía' : ' zonas de curva en la guía';
  }
  return total === 1 ? ' curva en la guía' : ' curvas en la guía';
}
