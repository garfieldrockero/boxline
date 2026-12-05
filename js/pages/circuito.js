// circuito.html: mapa interactivo (los nombres de curva van en sus insignias)
// y detalle de curvas, tiempos de referencia y comparación con tu vuelta
// (minutos y segundos en dos campos).

import { h, clear } from '../dom.js';
import {
  loadCircuitIndex, loadCircuit, loadCars, loadReferenceTimes, loadGlossary, idFromUrl, findEntry, DataError
} from '../data.js';
import { renderTrackMap } from '../track-map.js';
import { etiquetaCurva, sufijoCurvas } from '../corner-label.js';
import { lapTimeFromParts, formatLapTime, formatDelta, splitLapTimeFields } from '../laptime.js';
import { richText } from '../glossary.js';
import { addLap, bestLap, lapsFor } from '../storage.js';
import { compareLap } from '../compare.js';
import { decodificarTitulo } from '../effects.js';
import * as ui from '../ui.js';

// El h1 de esta ficha lo pinta main() con el nombre real del circuito: se
// marca para que initEffects() no anime el texto provisional («Circuito»).
// decodificarTitulo() se llama después de escribir el nombre, en pintar().
const tituloPagina = document.getElementById('circuito-titulo');
if (tituloPagina instanceof HTMLElement) {
  tituloPagina.setAttribute('data-titulo-dinamico', '');
}

ui.init();
ui.initMorphCabecera(document.getElementById('circuito-titulo'), 'circuitos.html');

const NIVEL_LICENCIAS = ['P', 'A', 'B', 'C', 'D', 'R'];
const NIVEL_DIVISIONES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

const INTENSIDAD = {
  heavy: 'Frenada fuerte',
  medium: 'Frenada media',
  light: 'Frenada ligera',
  lift: 'Solo levantando el pie',
  none: 'Sin frenar'
};

// Intensidades con frenada real: con el resto (lift, none) la referencia se
// anuncia como «Referencia», no como «Referencia de frenada» (ux-12, M-2).
const CON_FRENADA = new Set(['heavy', 'medium', 'light']);

// Cifra que js/effects.js cuenta desde 0 al entrar en la vista. El span lleva
// solo el número (data-count guarda el valor sin formato) y conserva el texto
// ya formateado por la página.
function cifra(valor, texto = String(valor)) {
  return h('span', { 'data-count': String(valor) }, texto);
}

// Los mismos patrones que traen los campos en el HTML.
const MIN_RE = /^[0-9]?$/;
const SEG_RE = /^[0-5]?[0-9]([.,][0-9]{1,3})?$/;

const ERROR_TIEMPO = 'Revisa el tiempo: minutos de 0 a 9 y segundos de 0 a 59, '
  + 'con hasta 3 decimales (el total debe estar entre 0:30 y 10:00).';

let circuit = null;
let cars = null;
let ref = null;
let glossary = null; // puede no existir aún (los enlaces degradan a texto)
let cocheActual = '';
let mapApi = null;
let mejorCargado = null; // ms escritos en los campos al precargar tu mejor vuelta

function mensajeError(err) {
  if (err instanceof DataError) return `Los datos no son válidos: ${err.message}`;
  return 'No se han podido cargar los datos.';
}

// Error de carga (índice, circuito, coches o referencias): se ocultan los
// paneles y el motivo queda en el resumen, con el enlace de vuelta.
function falloDatos(err) {
  document.title = 'Error de datos · Box Line';
  document.getElementById('circuito-titulo').textContent = 'No se han podido cargar los datos';
  const resumen = document.getElementById('circuito-resumen');
  clear(resumen);
  resumen.append(`${mensajeError(err)} Recarga la página o inténtalo más tarde. `);
  resumen.append(h('a', { href: 'circuitos.html' }, 'Volver a la lista de circuitos'));
  ocultarPaneles();
  // El motivo ya se muestra en el resumen (una sola vez visible, con el
  // enlace para volver): en #estado queda oculto a la vista para que el
  // lector de pantalla lo anuncie sin repetirlo en pantalla.
  ui.showStatus(`${mensajeError(err)} Recarga la página o inténtalo más tarde.`, 'error', { oculto: true });
}

function ocultarPaneles() {
  for (const panel of document.querySelectorAll('main .panel, main .circuit-stage')) {
    panel.hidden = true;
  }
  // La barra de anclas internas (Trazada, Curvas, Tiempos, Comparar) apunta
  // a paneles que quedan ocultos: sin datos serían enlaces muertos.
  const anclas = document.querySelector('main .page-nav');
  if (anclas instanceof Element) anclas.hidden = true;
}

function noEncontrado() {
  document.title = 'Circuito no encontrado · Box Line';
  document.getElementById('circuito-titulo').textContent = 'Circuito no encontrado';
  const resumen = document.getElementById('circuito-resumen');
  clear(resumen);
  resumen.append('Ese circuito no existe o el enlace no es correcto. ');
  resumen.append(h('a', { href: 'circuitos.html' }, 'Volver a la lista de circuitos'));
  ocultarPaneles();
  ui.showStatus('Circuito no encontrado. Vuelve a elegir uno desde la página de circuitos.', 'error');
}

function par(termo, valor) {
  return h('div', {}, h('dt', {}, termo), h('dd', {}, valor));
}

function nombreCoche(id) {
  const car = cars && Array.isArray(cars.cars) ? cars.cars.find((c) => c.id === id) : null;
  return car ? car.name : id;
}

// "2026-12-03" → "03/12/2026" (fecha local, sin crear objetos Date).
function fechaLocal(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const partes = iso.split('-');
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

// Divide los ms en los dos campos. null si los minutos no caben en un dígito.
function partirTiempo(ms) {
  const min = Math.floor(ms / 60000);
  if (min > 9) return null;
  const resto = ms - min * 60000;
  const seg = Math.floor(resto / 1000);
  const milis = resto % 1000;
  return {
    min: String(min),
    seg: `${String(seg).padStart(2, '0')}.${String(milis).padStart(3, '0')}`
  };
}

function renderDetalle(corner) {
  const detalle = document.getElementById('curva-detalle');
  clear(detalle);
  if (!corner) {
    detalle.append(h('h3', { class: 'section-title' }, 'Detalle de curva'));
    detalle.append(
      h('p', { class: 'state-empty' },
        'Enfoca o pulsa una curva del mapa para ver la marcha, el punto de frenada y los consejos.'));
    return;
  }
  detalle.append(h('h3', { class: 'section-title' }, etiquetaCurva(corner)));
  // La frenada y su referencia visual son dos datos distintos: cada uno va
  // en su par dt/dd (diseno-1 §5.5), y la referencia solo aparece si existe.
  const intensidad = corner.brake ? corner.brake.intensity : '';
  const pares = [
    par('Marcha', h('span', { class: 'gear-badge' }, String(corner.gear))),
    par('Velocidad de referencia', `${corner.speedKmh} km/h`),
    par('Frenada', INTENSIDAD[intensidad] || 'Frenada')
  ];
  if (corner.brake && corner.brake.marker) {
    // La referencia de frenada puede traer marcas de glosario (M-2), como
    // el resto de los consejos: se pinta igual, con enlaces al glosario.
    // Con «lift» o sin frenada el texto aclara que no se frena: el término
    // «Referencia de frenada» solo vale con heavy, medium o light (ux-12).
    const tituloRef = CON_FRENADA.has(intensidad) ? 'Referencia de frenada' : 'Referencia';
    pares.push(par(tituloRef, richText(corner.brake.marker, glossary)));
  }
  pares.push(
    par('Vértice', richText(corner.apex, glossary)),
    par('Salida', richText(corner.exit, glossary)),
    par('Dónde apurar', richText(corner.push, glossary)),
    par('Error típico', richText(corner.mistakes, glossary)),
    par('Pianos', richText(corner.kerbs, glossary)));
  detalle.append(h('dl', { class: 'detail-grid' }, pares));
}

// Resumen corto de la curva para el párrafo con aria-live (#curva-anuncio,
// que crea el HTML): quien usa lector de pantalla oye qué ha cambiado.
function anuncioCurva(corner) {
  const anuncio = document.getElementById('curva-anuncio');
  if (!anuncio) return;
  // Misma guarda que renderDetalle(): sin brake la curva no rompe el anuncio
  // y la frenada se dice como «Frenada» (ux-13, N-3).
  const clave = corner.brake ? corner.brake.intensity : '';
  const intensidad = INTENSIDAD[clave] || 'Frenada';
  const texto = `${etiquetaCurva(corner)}. Marcha ${corner.gear}, `
    + `${corner.speedKmh} km/h, ${intensidad.toLowerCase()}.`;
  if (anuncio.textContent !== texto) anuncio.textContent = texto;
}

function onCurva(corner) {
  renderDetalle(corner);
  anuncioCurva(corner);
}

// UX M1: la insignia del mapa es la única puerta al detalle de cada curva.
// Si renderTrackMap no dibuja el mapa (geometría que no se puede procesar,
// canvas no disponible…), esta lista de respaldo hace el mismo trabajo desde
// #curva-detalle, sin depender del SVG.
function listaRespaldo() {
  const items = circuit.corners.map((corner) => {
    const etiqueta = etiquetaCurva(corner);
    const boton = h('button', {
      type: 'button',
      class: 'button button--ghost corner-button',
      'aria-label': `Ver el detalle de ${etiqueta}`
    }, etiqueta);
    boton.addEventListener('click', () => elegirCurvaSinMapa(corner));
    return h('li', { class: 'corner-item' }, boton);
  });
  return h('section', { class: 'corner-list' },
    h('h3', { class: 'section-title' }, 'Curvas'),
    h('p', { class: 'state-empty' },
      'Elige una curva de la lista para ver su marcha, su frenada y sus consejos.'),
    h('ol', { class: 'corner-list__items', role: 'list' }, items));
}

function elegirCurvaSinMapa(corner) {
  renderDetalle(corner);
  const detalle = document.getElementById('curva-detalle');
  if (!detalle) return;
  // La lista se vuelve a poner debajo del detalle: sin ella no habría forma
  // de elegir otra curva sin recargar la página.
  detalle.append(listaRespaldo());
  anuncioCurva(corner);
  // El botón pulsado desaparece con el repintado: el foco pasa al título del
  // detalle en lugar de caer en <body> y perder el sitio.
  const titulo = detalle.querySelector('h3');
  if (titulo instanceof HTMLElement) {
    titulo.setAttribute('tabindex', '-1');
    titulo.focus({ preventScroll: true });
  }
}

function renderListaRespaldo() {
  const detalle = document.getElementById('curva-detalle');
  if (!detalle) return;
  clear(detalle);
  detalle.append(h('h3', { class: 'section-title' }, 'Detalle de curva'));
  detalle.append(h('p', { class: 'state-empty' },
    'El mapa no se ha podido dibujar. Elige una curva de la lista para ver su detalle.'));
  detalle.append(listaRespaldo());
}

// Acerca el detalle a la vista tras una elección (suave solo si la persona no
// prefiere menos movimiento). En escritorio el detalle ya está arriba en la
// columna derecha: scrollIntoView sobre él basta. En móvil, cuando la elección
// viene del mapa, el desplazamiento se limita para que el mapa no desaparezca
// de la pantalla si cabe (A-2 de ux-6).
function llevarDetalleALaVista(opciones = {}) {
  const detalle = document.getElementById('curva-detalle');
  if (!detalle || typeof detalle.scrollIntoView !== 'function') return;
  const caja = detalle.getBoundingClientRect();
  if (caja.top >= 0 && caja.bottom <= window.innerHeight) return;
  // UX M5: si el detalle ya asoma en la vista (aunque no quepa entero), la
  // página no se mueve. Desplazarla entonces solo descoloca al piloto, que
  // acaba de tocar una curva en el mapa.
  const altoVisible = Math.min(caja.bottom, window.innerHeight) - Math.max(caja.top, 0);
  const altoReferencia = Math.min(caja.height, window.innerHeight);
  if (caja.height > 0 && altoVisible >= altoReferencia * 0.5) return;
  const suave = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mqColumnas = window.matchMedia('(min-width: 64rem)');
  const desdeMapa = Boolean(opciones && opciones.desdeMapa);
  const mapa = desdeMapa ? document.getElementById('mapa') : null;
  if (!mqColumnas.matches && mapa instanceof Element && caja.bottom > window.innerHeight) {
    // Se baja lo justo para que el final del detalle entre en la vista, pero
    // nunca hasta sacar el mapa entero: se deja al menos su borde inferior.
    const mapaCaja = mapa.getBoundingClientRect();
    const necesario = caja.bottom - window.innerHeight + 12;
    const tope = Math.max(0, mapaCaja.bottom - 8);
    const delta = Math.min(necesario, tope);
    if (delta > 0) {
      window.scrollBy({ top: delta, behavior: suave ? 'smooth' : 'auto' });
      return;
    }
  }
  detalle.scrollIntoView({ block: 'nearest', behavior: suave ? 'smooth' : 'auto' });
}

function renderFuente() {
  const p = document.getElementById('ref-fuente');
  clear(p);
  if (ref.source === 'iracing-api') {
    p.append(h('span', { class: 'badge-api' }, 'Datos de la API de iRacing (agregados)'), ' ');
  } else {
    p.append(h('span', { class: 'badge-estimate' }, 'Estimación'), ' ');
  }
  p.append(ref.note);
}

// Sin ninguna entrada de referencia para este circuito (problema 3 de
// prueba-20): se ocultan el selector y la tabla, y también el comparador, que
// necesita un coche de referencia (sin él no puede comparar ni guardar una
// vuelta con sentido). Queda un estado vacío claro en #ref-fuente. Nunca se
// preselecciona un coche que no tenga datos.
function mostrarSinReferencias() {
  cocheActual = '';
  const sel = document.getElementById('ref-coche');
  if (sel instanceof HTMLElement) {
    const campo = sel.closest('.field');
    if (campo instanceof HTMLElement) campo.hidden = true;
    sel.hidden = true;
  }
  const tabla = document.getElementById('tabla-ref');
  if (tabla instanceof HTMLElement) {
    const marco = tabla.closest('.table-scroll');
    if (marco instanceof HTMLElement) marco.hidden = true;
    tabla.hidden = true;
  }
  const leyenda = document.querySelector('#tiempos .table-legend');
  if (leyenda instanceof HTMLElement) leyenda.hidden = true;
  const fuente = document.getElementById('ref-fuente');
  if (fuente instanceof HTMLElement) {
    // N-9 de ux-10: se cambia solo la clase que sobra y se añade la del
    // estado, sin pisar (con className) las demás clases del párrafo.
    fuente.classList.remove('hint');
    fuente.classList.add('state-empty');
    fuente.textContent = 'Todavía no hay tiempos de referencia para este circuito.';
  }
  const comparar = document.getElementById('comparar');
  if (comparar instanceof HTMLElement) comparar.hidden = true;
  const enlace = document.querySelector('main .page-nav a[href="#comparar"]');
  if (enlace instanceof Element) {
    const item = enlace.closest('li');
    if (item instanceof HTMLElement) item.hidden = true;
  }
}

function filaTuya(ms) {
  // En modo comparación: Nivel · Tu tiempo · Mediana · P25 · Diferencia.
  return h('tr', { class: 'is-you' },
    h('th', { scope: 'row' }, 'Tú'),
    h('td', { class: 'time' }, formatLapTime(ms)),
    h('td', { class: 'time' }, '—'),
    h('td', { class: 'time' }, '—'),
    h('td', { class: 'delta' }, '—'));
}

// cmp === null → tabla de referencia; si no, tabla de comparación.
function renderTabla(cmp) {
  const tabla = document.getElementById('tabla-ref');
  const caption = tabla.querySelector('caption');
  const headRow = tabla.querySelector('thead tr');
  const tbody = tabla.querySelector('tbody');

  // El caption dice qué coche se compara y la fecha de los datos.
  if (caption) {
    caption.textContent = `Coche de referencia: ${nombreCoche(cocheActual)}. Datos del ${fechaLocal(ref.generated)}`;
  }

  const ths = cmp
    ? [
        h('th', { scope: 'col' }, 'Nivel'),
        h('th', { scope: 'col', class: 'time' }, 'Tu tiempo'),
        h('th', { scope: 'col', class: 'time' }, 'Mediana'),
        h('th', { scope: 'col', class: 'time' }, 'P25'),
        h('th', { scope: 'col', class: 'delta' }, 'Diferencia')
      ]
    : [
        h('th', { scope: 'col' }, 'Nivel'),
        h('th', { scope: 'col', class: 'time' }, 'Mediana'),
        h('th', { scope: 'col', class: 'time' }, 'P25'),
        h('th', { scope: 'col', class: 'pos' }, 'Muestras')
      ];
  headRow.replaceChildren(...ths);

  const entry = findEntry(ref, circuit.id, cocheActual);
  const lic = entry && entry.byLicense ? entry.byLicense : {};
  const div = entry && entry.byDivision ? entry.byDivision : {};
  const licCmp = cmp ? new Map(cmp.byLicense.map((r) => [r.key, r])) : null;
  const divCmp = cmp ? new Map(cmp.byDivision.map((r) => [r.key, r])) : null;

  // La referencia más rápida de la tabla se marca en morado (.is-best).
  let mejorMediana = Number.POSITIVE_INFINITY;
  for (const fuente of [lic, div]) {
    for (const celda of Object.values(fuente)) {
      if (celda && Number.isInteger(celda.median) && celda.median < mejorMediana) {
        mejorMediana = celda.median;
      }
    }
  }
  let mejorMarcada = false;

  function fila(label, celda, filaCmp) {
    const tds = [];
    if (cmp) tds.push(h('td', { class: 'time' }, '—'));
    tds.push(h('td', { class: 'time' }, celda ? formatLapTime(celda.median) : '—'));
    tds.push(h('td', { class: 'time' }, celda ? formatLapTime(celda.p25) : '—'));
    if (cmp) {
      if (filaCmp && filaCmp.delta !== null && filaCmp.delta !== undefined) {
        const clase = filaCmp.delta > 0
          ? 'delta delta--slower'
          : filaCmp.delta < 0 ? 'delta delta--faster' : 'delta';
        tds.push(h('td', { class: clase }, formatDelta(filaCmp.delta)));
      } else {
        tds.push(h('td', { class: 'delta' }, '—'));
      }
    } else {
      // Con estimaciones no hay muestras: mejor un «—» que un 0 con pinta de dato.
      tds.push(h('td', { class: 'pos' }, celda && celda.n > 0 ? String(celda.n) : '—'));
    }
    const esMejor = !mejorMarcada && celda !== null && celda.median === mejorMediana;
    if (esMejor) mejorMarcada = true;
    return h('tr', { class: esMejor ? 'is-best' : null },
      h('th', { scope: 'row' }, label),
      tds);
  }

  const rows = [];
  if (cmp) rows.push(filaTuya(cmp.ms));
  for (const k of NIVEL_LICENCIAS) {
    // La fila se anuncia como «Licencia P», «Licencia A»…: el texto oculto
    // (visually-hidden) lo completa para el lector de pantalla.
    const etiqueta = [h('span', { class: 'visually-hidden' }, 'Licencia '), k];
    rows.push(fila(etiqueta, lic[k] || null, licCmp ? licCmp.get(k) || null : null));
  }
  for (const k of NIVEL_DIVISIONES) {
    rows.push(fila(`División ${k}`, div[k] || null, divCmp ? divCmp.get(k) || null : null));
  }
  tbody.replaceChildren(...rows);
}

function comparar(ms, { guardar = false } = {}) {
  const entry = findEntry(ref, circuit.id, cocheActual);
  const base = entry ? compareLap(ms, entry) : null;
  const cmp = {
    ms,
    byLicense: base ? base.byLicense : [],
    byDivision: base ? base.byDivision : [],
    level: base ? base.level : null
  };
  renderTabla(cmp);

  const out = document.getElementById('resultado-comparar');
  clear(out);
  out.append(h('p', {}, h('strong', {}, `Tu vuelta con el ${nombreCoche(cocheActual)}: ${formatLapTime(ms)}`)));
  if (!entry) {
    out.append(
      h('p', { class: 'state-empty' },
        'No hay tiempos de referencia para este circuito con ese coche todavía.'));
  } else if (cmp.level) {
    const partes = [];
    if (cmp.level.license) partes.push(`licencia ${cmp.level.license}`);
    if (cmp.level.division) partes.push(`división ${cmp.level.division}`);
    out.append(h('p', {}, `Con este coche vas a ritmo de ${partes.join(' y de ')}.`));
  } else {
    out.append(
      h('p', {},
        'Tu vuelta es más lenta que todas las referencias de este coche en este circuito. '
        + 'Empieza por las frenadas de las curvas lentas: ahí se pierde más tiempo.'));
  }

  if (guardar) {
    const res = addLap({
      circuit: circuit.id,
      car: cocheActual,
      ms,
      date: ui.todayIso(),
      note: ''
    });
    if (res.ok) {
      // La casilla no se queda marcada: la siguiente comparación no
      // guardaría otra vuelta igual sin que la persona lo pida.
      const casilla = document.getElementById('cmp-guardar');
      if (casilla) casilla.checked = false;
      const msg = 'Vuelta guardada. La casilla queda desmarcada para no guardarla dos veces.';
      ui.showStatus(msg);
      // M3: el aviso también se ve junto al formulario, que está al final
      // de la página; #estado queda arriba, fuera de la vista.
      ui.showFormStatus('form-comparar', msg);
    } else {
      ui.showStatus(res.error, 'error');
      ui.showFormStatus('form-comparar', res.error, 'error');
    }
  }
}

function escribirTiempo(ms) {
  const partes = ms === null ? null : partirTiempo(ms);
  document.getElementById('cmp-min').value = partes ? partes.min : '';
  document.getElementById('cmp-seg').value = partes ? partes.seg : '';
  return partes;
}

// Precarga tu mejor vuelta con el coche elegido y la compara.
function aplicarMejor() {
  const mejor = cocheActual ? bestLap(circuit.id, cocheActual) : null;
  const partes = escribirTiempo(mejor ? mejor.ms : null);
  if (mejor && partes) {
    mejorCargado = mejor.ms;
    comparar(mejor.ms, { guardar: false });
  } else {
    mejorCargado = null;
    renderTabla(null);
    clear(document.getElementById('resultado-comparar'));
  }
}

// Al cambiar de coche no se pisa lo que la persona acaba de escribir:
// solo se recarga si los campos están vacíos o siguen mostrando la mejor
// vuelta del coche anterior. Si no, se refresca la tabla con su tiempo.
function alCambiarCoche() {
  const minEl = document.getElementById('cmp-min');
  const segEl = document.getElementById('cmp-seg');
  const msCampos = lapTimeFromParts(minEl.value, segEl.value);
  const vacios = minEl.value.trim() === '' && segEl.value.trim() === '';
  const eraElMejor = msCampos !== null && msCampos === mejorCargado;
  cocheActual = document.getElementById('ref-coche').value;
  if (vacios || eraElMejor) {
    aplicarMejor();
    return;
  }
  mejorCargado = null;
  if (msCampos !== null) {
    comparar(msCampos, { guardar: false });
  } else {
    renderTabla(null);
    clear(document.getElementById('resultado-comparar'));
  }
}

// Busca el párrafo de ayuda que apunta aria-describedby (lo crea el HTML).
function ayudaDeCampos(campos) {
  for (const campo of campos) {
    const desc = campo.getAttribute('aria-describedby');
    if (!desc) continue;
    for (const id of desc.trim().split(/\s+/)) {
      const el = document.getElementById(id);
      if (el) return el;
    }
  }
  return null;
}

function marcar(campo, invalido) {
  campo.setAttribute('aria-invalid', invalido ? 'true' : 'false');
}

function prepararFormulario() {
  const minEl = document.getElementById('cmp-min');
  const segEl = document.getElementById('cmp-seg');
  const form = document.getElementById('form-comparar');
  const ayuda = ayudaDeCampos([segEl, minEl]);
  const ayudaBase = ayuda ? ayuda.textContent : '';

  // N4: si un campo ya está marcado como inválido y la persona lo corrige
  // (evento input), se recalcula en el momento: si el tiempo ya es válido,
  // se quita aria-invalid y la ayuda vuelve a su texto de siempre. Nunca se
  // añaden errores antes de enviar: primero hay interacción.
  const revisarTiempo = () => {
    const minOk = MIN_RE.test(minEl.value.trim());
    const segOk = SEG_RE.test(segEl.value.trim());
    const ms = minOk && segOk ? lapTimeFromParts(minEl.value, segEl.value) : null;
    if (ms !== null) {
      marcar(minEl, false);
      marcar(segEl, false);
      if (ayuda) ayuda.textContent = ayudaBase;
    } else {
      marcar(minEl, !minOk);
      marcar(segEl, !segOk || (minOk && segOk));
    }
  };

  for (const campo of [minEl, segEl]) {
    campo.addEventListener('input', () => {
      if (campo.getAttribute('aria-invalid') === 'true') revisarTiempo();
    });
  }

  // Pegar un tiempo completo («2:18.452») en el campo de minutos lo reparte
  // entre los dos campos (ux-3 §3.5). El resto de pegados va normal.
  minEl.addEventListener('paste', (ev) => {
    const datos = ev.clipboardData;
    if (datos === null || typeof datos.getData !== 'function') return;
    const partes = splitLapTimeFields(datos.getData('text'));
    if (partes === null) return;
    ev.preventDefault();
    minEl.value = partes.min;
    segEl.value = partes.seg;
    // Pegar ya es interacción: el tiempo se revisa en el momento.
    revisarTiempo();
  });

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const minOk = MIN_RE.test(minEl.value.trim());
    const segOk = SEG_RE.test(segEl.value.trim());
    const ms = minOk && segOk ? lapTimeFromParts(minEl.value, segEl.value) : null;
    if (ms === null) {
      // Si los dos patrones van bien, lo que falla es el rango: se señala
      // en el campo de segundos.
      marcar(minEl, !minOk);
      marcar(segEl, !segOk || (minOk && segOk));
      if (ayuda) ayuda.textContent = ERROR_TIEMPO;
      ui.showStatus('El tiempo no tiene el formato correcto.', 'error');
      // N4: el foco va al primer campo inválido (los minutos van primero).
      (minOk ? segEl : minEl).focus();
      return;
    }
    marcar(minEl, false);
    marcar(segEl, false);
    if (ayuda) ayuda.textContent = ayudaBase;
    comparar(ms, { guardar: document.getElementById('cmp-guardar').checked });
  });
}

function pintar() {
  document.title = `${circuit.name} · Box Line`;
  const titulo = document.getElementById('circuito-titulo');
  titulo.textContent = circuit.name;
  decodificarTitulo(titulo);
  const resumen = document.getElementById('circuito-resumen');
  clear(resumen);
  resumen.append(richText(circuit.summary, glossary));
  // El país como texto y el resto de datos en chips (diseno-1 §5.4): nada
  // de cadenas de «·».
  resumen.after(h('p', { class: 'card-meta' },
    circuit.country,
    ' ',
    h('span', { class: 'chip' }, circuit.layout),
    ' ',
    h('span', { class: 'chip' },
      h('span', {},
        cifra(circuit.lengthKm, circuit.lengthKm.toLocaleString('es-ES', { maximumFractionDigits: 3 })),
        ' km')),
    ' ',
    // N-3 de ux-10: el recuento es el de las curvas documentadas en la guía,
    // no el oficial, y la ficha debe decirlo igual que la lista (M-4). En los
    // óvalos son zonas de curva (ux-12, B-7).
    h('span', { class: 'chip' },
      h('span', {},
        cifra(circuit.corners.length),
        sufijoCurvas(circuit.corners.length, circuit.layout))),
    ' ',
    h('span', { class: 'chip' },
      circuit.direction === 'cw' ? 'Sentido horario' : 'Sentido antihorario')));

  // Mapa: las insignias llevan el número y el nombre, así que la lista de
  // curvas ya no existe. La selección del mapa rellena el detalle.
  const mapaEl = document.getElementById('mapa');
  mapApi = renderTrackMap(mapaEl, circuit, { onSelect: onCurva });

  // UX M1: renderTrackMap devuelve una API vacía si no puede dibujar; su SVG
  // (.track-overlay) es la última pieza que crea. Sin él no hay insignias y,
  // sin lista, no habría ninguna forma de leer las curvas: se oculta el zoom
  // (tres botones que no harían nada), se avisa en la figura y se pinta la
  // lista de respaldo en el detalle.
  const mapaDibujado = Boolean(document.querySelector('#mapa .track-overlay'));
  let respaldo = false;
  if (!mapaDibujado) {
    respaldo = true;
    const zoom = document.querySelector('#mapa .map-zoom');
    if (zoom instanceof HTMLElement) zoom.hidden = true;
    const aviso = document.querySelector('#mapa .track-map-figure__status');
    if (aviso instanceof HTMLElement) {
      const previo = aviso.textContent.trim();
      const texto = 'El mapa no se ha podido dibujar; las curvas están en la lista de al lado.';
      aviso.hidden = false;
      aviso.textContent = previo.length > 0 ? `${previo} ${texto}` : texto;
    }
    const anuncio = document.getElementById('curva-anuncio');
    if (anuncio) {
      anuncio.textContent = 'El mapa no se ha podido dibujar. Las curvas están en la lista del detalle.';
    }
  }
  // M5/A-2: al elegir una curva desde el propio mapa en pantallas estrechas,
  // el detalle queda debajo y se acerca a la vista sin sacar el mapa de la
  // pantalla si cabe. El corte es el mismo que el del CSS de las dos columnas
  // (64rem). Se escucha el contenedor (clic y Enter/Espacio del marcador), no
  // la selección: así el detalle no salta al recorrer los marcadores con las
  // flechas.
  const mqColumnas = window.matchMedia('(min-width: 64rem)');
  const detalleDesdeMapa = () => {
    if (!mqColumnas.matches) llevarDetalleALaVista({ desdeMapa: true });
  };
  mapaEl.addEventListener('click', detalleDesdeMapa);
  mapaEl.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') detalleDesdeMapa();
  });

  // Consejos generales (con enlaces al glosario si traen marcas).
  const tips = document.getElementById('tips-generales');
  clear(tips);
  for (const tip of circuit.generalTips) {
    tips.append(h('li', {}, richText(tip, glossary)));
  }

  // Flujo: la curva 1 viene preseleccionada al cargar (en móvil, sin este
  // paso, el detalle nace vacío fuera de la vista). La preselección no acerca
  // el mapa: se abre siempre con el circuito completo. Solo acerca una
  // elección de la persona en el mapa (y no en pantallas estrechas, UX M5).
  if (circuit.corners.length === 0) {
    renderDetalle(null);
  } else if (respaldo) {
    // Sin mapa no hay insignias: el detalle arranca con la lista de curvas.
    renderListaRespaldo();
  } else {
    mapApi.select(circuit.corners[0].id);
  }

  // Capas del mapa.
  document.getElementById('capas').addEventListener('change', (ev) => {
    const t = ev.target;
    if (t instanceof HTMLInputElement && typeof t.dataset.layer === 'string') {
      mapApi.setLayer(t.dataset.layer, t.checked);
    }
  });

  // Coche de referencia: solo los que tienen entrada en reference-times.json
  // para este circuito (problema 3 de prueba-20), en el orden del índice de
  // coches. El parámetro ?car= (validado contra la lista de coches) manda si
  // existe y tiene referencias; si no, se preselecciona el coche de tu mejor
  // vuelta guardada en este circuito, y como último recurso el primero con
  // referencias (M-6). Sin ningún coche con datos no hay selector ni tabla.
  const sel = document.getElementById('ref-coche');
  const cochesConRef = cars.cars.filter((c) => findEntry(ref, circuit.id, c.id) !== null);
  if (cochesConRef.length === 0) {
    mostrarSinReferencias();
    return;
  }

  const paramCar = idFromUrl('car', cars.cars.map((c) => c.id));
  clear(sel);
  for (const car of cochesConRef) sel.append(h('option', { value: car.id }, car.name));
  const vueltasCircuito = lapsFor(circuit.id);
  const carMejor = vueltasCircuito.length > 0 ? vueltasCircuito[0].car : '';
  cocheActual = ui.elegirCocheInicial(cochesConRef.map((c) => c.id), paramCar, carMejor);
  sel.value = cocheActual;

  renderFuente();
  sel.addEventListener('change', alCambiarCoche);

  prepararFormulario();
  aplicarMejor();
}

async function main() {
  ui.showStatus('Cargando el circuito…', 'loading');

  // El glosario puede no existir todavía: sin él, las marcas de los textos
  // solo pasan la comprobación de sintaxis y richText degrada a texto plano.
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  // Del fichero de circuitos solo se pide el índice; el circuito elegido se
  // descarga aparte en cuanto se conoce el id de la URL.
  let indice = null;
  try {
    [indice, cars, ref] = await Promise.all([
      loadCircuitIndex(glossary),
      loadCars(glossary),
      loadReferenceTimes()
    ]);
  } catch (err) {
    // Sin datos no hay mapa ni comparación posibles: se ocultan los paneles
    // (igual que cuando el circuito no existe) y queda solo el error,
    // en vez de una página a medias con un formulario muerto.
    falloDatos(err);
    return;
  }

  const id = idFromUrl('id', indice.circuits.map((c) => c.id));
  if (!id) {
    noEncontrado();
    return;
  }

  try {
    circuit = await loadCircuit(id, glossary);
  } catch (err) {
    falloDatos(err);
    return;
  }

  ui.showStatus('');
  pintar();
}

main();
