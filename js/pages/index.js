// index.html: recuentos de circuitos, coches y curvas, y vista previa del
// mapa de Spa en #mapa-portada (MAPA-V2 A4): solo canvas, sin marcadores.

import { h, clear } from '../dom.js';
import { loadCircuitIndex, loadCircuit, loadCars, loadGlossary, DataError } from '../data.js';
import { renderTrackMap } from '../track-map.js';
import * as ui from '../ui.js';

ui.init();

// Sin datos válidos, sin Spa o con un render que falla, la figura no se
// queda en un hueco vacío: un aviso breve FUERA del enlace de la portada y
// con role="status" (B-6 de ux-6), para que el lector de pantalla lo anuncie
// sin que lo tape el aria-label del enlace. La atribución de OpenStreetMap
// se queda en su sitio.
function avisoVistaPrevia() {
  const fig = document.getElementById('mapa-portada');
  if (!(fig instanceof Element)) return;
  fig.classList.remove('is-loading');
  const enlace = fig.closest('a');
  const contenedor = enlace instanceof Element ? enlace.parentElement : fig.parentElement;
  if (!(contenedor instanceof Element)) return;
  if (contenedor.querySelector('.state-error') !== null) return;
  const aviso = h('p', { class: 'state-error', role: 'status' }, 'Vista previa no disponible');
  if (enlace instanceof Element) enlace.after(aviso);
  else fig.after(aviso);
}

async function main() {
  ui.showStatus('Cargando los datos…', 'loading');

  // El glosario puede no existir todavía: sin él solo se comprueba la
  // sintaxis de las marcas de los textos, y richText degrada a texto plano.
  let glossary = null;
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  let circuits = null;
  let cars = null;
  try {
    [circuits, cars] = await Promise.all([loadCircuitIndex(glossary), loadCars(glossary)]);
  } catch (err) {
    const motivo = err instanceof DataError
      ? `Los datos no son válidos: ${err.message}`
      : 'No se han podido cargar los datos.';
    ui.showStatus(`${motivo} Recarga la página o inténtalo más tarde.`, 'error');
    // Sin datos no hay mapa: fuera el esqueleto de carga y aviso breve en
    // la figura (el enlace de la portada sigue llevando a la ficha de Spa).
    avisoVistaPrevia();
    return;
  }

  ui.showStatus('');
  const totalCurvas = circuits.circuits.reduce((n, c) => n + c.turns, 0);
  // Cada cifra va en su propio span con data-count: js/effects.js la cuenta
  // desde 0 la primera vez que entra en la vista. El span solo lleva el
  // número, sin sufijo, para que el efecto pueda leer su formato.
  const cifra = (valor) => h('span', { 'data-count': String(valor) }, String(valor));
  const recuento = () => [
    'Ya hay ',
    cifra(circuits.circuits.length),
    ' circuitos, ',
    cifra(cars.cars.length),
    ' coches y ',
    cifra(totalCurvas),
    ' curvas fichadas: marcha, frenada y consejos en cada una.'
  ];
  const cont = document.getElementById('recuentos');
  if (cont) {
    clear(cont);
    cont.append(h('p', { class: 'lede' }, ...recuento()));
  } else {
    // Respaldo por si faltara el contenedor #recuentos en el HTML: se usa
    // la zona del héroe como alternativa.
    const acciones = document.querySelector('.hero__actions');
    if (acciones) acciones.after(h('p', { class: 'card-meta' }, ...recuento()));
  }

  // A4: vista previa de Spa. Solo pinta los canvas; los marcadores y el
  // teclado quedan para la ficha del circuito. La portada no descarga los
  // circuitos: pide solo el de Spa, y solo si está en el índice. Si el
  // render no puede pintarse, la figura muestra el aviso breve en vez de
  // quedar a medias.
  const fig = document.getElementById('mapa-portada');
  const haySpa = circuits.circuits.some((c) => c.id === 'spa');
  if (fig instanceof Element && haySpa) {
    try {
      const spa = await loadCircuit('spa', glossary);
      renderTrackMap(fig, spa, { preview: true });
    } catch {
      avisoVistaPrevia();
    }
  } else {
    avisoVistaPrevia();
  }
}

main();
