// Tests nativos de Box Line: laptime.js, dom.js, corner-label.js, data.js,
// glossary.js, track-geometry.js, track-canvas.js, track-map.js (vista previa,
// zoom y etiquetas compactas), storage.js, compare.js, las funciones puras de
// effects.js, la elección de circuito del analizador y los datos por clase de
// la ficha del circuito. Pinta el resultado con textContent (sin innerHTML).

import { h, s, clear } from './dom.js';
import { parseLapTime, lapTimeFromParts, splitLapTimeFields, formatLapTime, formatDelta } from './laptime.js';
import {
  validateCircuits, validateCircuit, validateCircuitIndex, validateCars, validateCarIndex, validateCarFile,
  validateReference, validateGlossary, CAR_CATEGORIES, CAR_SILHOUETTES, CLASS_IDS,
  loadCircuits, loadCircuit, loadCircuitIndex, loadCars, loadCar, clearDataCache, DataError, byteLength
} from './data.js';
import { etiquetaCurva, sufijoCurvas } from './corner-label.js';
import { richText } from './glossary.js';
import {
  cleanCenterline, chaikin, resampleByDistance, leftNormals, offsetMax, offsetPoints,
  fitTransform, buildTrack, pointAtS, edgePointAtS, linePointAtS, toScreen
} from './track-geometry.js';
import {
  readPalette, rgba, paintBase, fraccionDibujo,
  anchoAsfaltoPantalla, grosorTrazada, grosoresMapa, ORDEN_PINTADO, ESTILO_TRAZADA
} from './track-canvas.js';
import {
  renderTrackMap, proporcionMapa, anchoInsignia, separacionMinima, curvaMasCercana,
  insigniaEnPunto, limitarVista, vistaParaRango, nombreInsignia, colocarEtiquetas,
  estadosDeLeyenda
} from './track-map.js';
import { loadUserData, setAlias, addLap, deleteLap, clearAll, bestLap, lapsFor, getClaseCircuito, setClaseCircuito } from './storage.js';
import { compareLap } from './compare.js';
import { siguienteGlifo, formatoCuenta } from './effects.js';
import {
  decidirGuiaCircuito, etiquetaCircuito, textoAvisoGuiaManual
} from './pages/analizador.js';
import * as ui from './ui.js';
import { datosDeCurva } from './pages/circuito.js';

ui.init();

// tests-chart.js (y los módulos de análisis y encaje) publican su resultado con
// el evento «tests-resultado». El módulo de gráficas es independiente y no se
// importa desde aquí, así que su aviso se escucha desde el principio: si llega
// mientras las pruebas asíncronas de este módulo siguen en marcha, se guarda en
// la cola y se registra en cuanto el resumen está listo.
const avisosPruebas = [];
let procesarAvisoPruebas = null;
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('tests-resultado', (evento) => {
    const detalle = evento && typeof evento === 'object' ? evento.detail : null;
    if (!detalle || typeof detalle !== 'object') return;
    if (procesarAvisoPruebas) procesarAvisoPruebas(detalle);
    else avisosPruebas.push(detalle);
  });
}

const resultados = [];

function test(nombre, fn) {
  try {
    fn();
    resultados.push({ nombre, ok: true, msg: '' });
  } catch (e) {
    resultados.push({ nombre, ok: false, msg: e instanceof Error ? e.message : String(e) });
  }
}

function ok(cond, msg) {
  if (!cond) throw new Error(msg || 'comprobación fallida');
}

function eq(actual, esperado, nombre) {
  if (actual !== esperado) {
    throw new Error(`${nombre}: esperaba ${JSON.stringify(esperado)}, obtuvo ${JSON.stringify(actual)}`);
  }
}

function lanza(fn, nombre) {
  let error = null;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  if (!error) throw new Error(`${nombre}: debía lanzar un error`);
  return error;
}

// Resumen y aviso del final de la página con la concordancia de plural
// correcta: «185 pruebas, 1 fallo.», «Hay 3 pruebas fallando.»…
function resumenPruebas(total, fallos) {
  const totalTxt = `${total} ${total === 1 ? 'prueba' : 'pruebas'}`;
  if (fallos === 0) return `${totalTxt}, todo correcto.`;
  return `${totalTxt}, ${fallos} ${fallos === 1 ? 'fallo' : 'fallos'}.`;
}

function avisoFallos(fallos) {
  return `Hay ${fallos} ${fallos === 1 ? 'prueba fallando' : 'pruebas fallando'}. Revisa la lista.`;
}

// ---------- laptime.js ----------

test('parseLapTime: 2:51.512 → 171512', () => {
  eq(parseLapTime('2:51.512'), 171512, '2:51.512');
});

test('parseLapTime: 1:42.3 (decimas) → 102300', () => {
  eq(parseLapTime('1:42.3'), 102300, '1:42.3');
});

test('parseLapTime: 1:42.35 (centesimas) → 102350', () => {
  eq(parseLapTime('1:42.35'), 102350, '1:42.35');
});

test('parseLapTime: 51.512 sin minutos → 51512', () => {
  eq(parseLapTime('51.512'), 51512, '51.512');
});

test('parseLapTime: 99.999 sin minutos → 99999', () => {
  eq(parseLapTime('99.999'), 99999, '99.999');
});

test('parseLapTime: 0:30.000 (límite bajo) → 30000', () => {
  eq(parseLapTime('0:30.000'), 30000, 'límite bajo');
});

test('parseLapTime: 10:00.000 (límite alto) → 600000', () => {
  eq(parseLapTime('10:00.000'), 600000, 'límite alto');
});

test('parseLapTime: 0:29.999 fuera de rango → null', () => {
  eq(parseLapTime('0:29.999'), null, 'bajo el mínimo');
});

test('parseLapTime: 10:00.001 fuera de rango → null', () => {
  eq(parseLapTime('10:00.001'), null, 'sobre el máximo');
});

test('parseLapTime: espacios alrededor → 171512', () => {
  eq(parseLapTime('  2:51.512  '), 171512, 'con espacios');
});

test('parseLapTime: cadena vacía → null', () => {
  eq(parseLapTime(''), null, 'vacía');
});

test('parseLapTime: solo espacios → null', () => {
  eq(parseLapTime('   '), null, 'espacios');
});

test('parseLapTime: basura → null', () => {
  eq(parseLapTime('abc'), null, 'abc');
});

test('parseLapTime: <script>alert(1)</script> → null', () => {
  eq(parseLapTime('<script>alert(1)</script>'), null, 'script');
});

test('parseLapTime: sin decimales (2:51) → null', () => {
  eq(parseLapTime('2:51'), null, 'sin decimales');
});

test('parseLapTime: segundos 60 (2:60.000) → null', () => {
  eq(parseLapTime('2:60.000'), null, 'segundos 60');
});

test('parseLapTime: cuatro decimales → null', () => {
  eq(parseLapTime('2:51.5124'), null, 'cuatro decimales');
});

test('parseLapTime: cadena enorme → null', () => {
  eq(parseLapTime(`2:51.${'9'.repeat(5000)}`), null, 'enorme');
});

test('parseLapTime: sin minutos y tres dígitos (100.000) → null', () => {
  eq(parseLapTime('100.000'), null, 'tres dígitos');
});

test('parseLapTime: no es cadena (null, número) → null', () => {
  eq(parseLapTime(null), null, 'null');
  eq(parseLapTime(171512), null, 'número');
});

test('formatLapTime: 171512 → "2:51.512"', () => {
  eq(formatLapTime(171512), '2:51.512', '171512');
});

test('formatLapTime: 30000 → "0:30.000"', () => {
  eq(formatLapTime(30000), '0:30.000', '30000');
});

test('formatLapTime: 600000 → "10:00.000"', () => {
  eq(formatLapTime(600000), '10:00.000', '600000');
});

test('formatLapTime: 51512 → "0:51.512"', () => {
  eq(formatLapTime(51512), '0:51.512', '51512');
});

test('formatDelta: 348 → "+0.348"', () => {
  eq(formatDelta(348), '+0.348', 'positivo');
});

test('formatDelta: -1204 → "-1.204"', () => {
  eq(formatDelta(-1204), '-1.204', 'negativo');
});

test('formatDelta: 0 → "±0.000"', () => {
  eq(formatDelta(0), '±0.000', 'cero');
});

test('formatDelta: 1 → "+0.001" y -1 → "-0.001"', () => {
  eq(formatDelta(1), '+0.001', 'un milisegundo');
  eq(formatDelta(-1), '-0.001', 'menos un milisegundo');
});

// ---------- laptime.js: lapTimeFromParts (dos campos) ----------

test('lapTimeFromParts: 2 y 51.512 → 171512', () => {
  eq(lapTimeFromParts('2', '51.512'), 171512, '2 y 51.512');
});

test('lapTimeFromParts: minutos vacíos valen 0', () => {
  eq(lapTimeFromParts('', '51.512'), 51512, 'vacío');
});

test('lapTimeFromParts: espacios alrededor → 171512', () => {
  eq(lapTimeFromParts(' 2 ', ' 51.512 '), 171512, 'con espacios');
});

test('lapTimeFromParts: segundos sin decimales (2 y 51) → 171000', () => {
  eq(lapTimeFromParts('2', '51'), 171000, 'sin decimales');
});

test('lapTimeFromParts: una y dos decimales', () => {
  eq(lapTimeFromParts('2', '21.4'), 141400, 'una decimal');
  eq(lapTimeFromParts('2', '21.45'), 141450, 'dos decimales');
});

test('lapTimeFromParts: coma decimal (2 y 51,512) → 171512', () => {
  eq(lapTimeFromParts('2', '51,512'), 171512, 'coma');
});

test('lapTimeFromParts: límite bajo (0 y 30) → 30000', () => {
  eq(lapTimeFromParts('0', '30'), 30000, 'límite bajo');
});

test('lapTimeFromParts: límite alto (9 y 59.999) → 599999', () => {
  eq(lapTimeFromParts('9', '59.999'), 599999, 'límite alto');
});

test('lapTimeFromParts: por debajo del rango → null', () => {
  eq(lapTimeFromParts('0', '29.999'), null, 'bajo el mínimo');
  eq(lapTimeFromParts('', '29'), null, 'sin minutos');
});

test('lapTimeFromParts: minutos de dos dígitos → null', () => {
  eq(lapTimeFromParts('10', '5'), null, 'cadena de dos dígitos');
  eq(lapTimeFromParts(10, '5'), null, 'número 10');
});

test('lapTimeFromParts: segundos 60 → null', () => {
  eq(lapTimeFromParts('2', '60'), null, '60');
  eq(lapTimeFromParts('2', '60.5'), null, '60.5');
});

test('lapTimeFromParts: cuatro decimales → null', () => {
  eq(lapTimeFromParts('2', '51.5124'), null, 'cuatro decimales');
});

test('lapTimeFromParts: basura → null', () => {
  eq(lapTimeFromParts('a', '51.512'), null, 'min basura');
  eq(lapTimeFromParts('2', 'abc'), null, 'seg basura');
  eq(lapTimeFromParts('2:', '51.512'), null, 'min con dos puntos');
  eq(lapTimeFromParts('-1', '51.512'), null, 'min negativo');
});

test('lapTimeFromParts: <script>alert(1)</script> → null', () => {
  eq(lapTimeFromParts('<script>alert(1)</script>', '51.512'), null, 'script en min');
  eq(lapTimeFromParts('2', '<script>alert(1)</script>'), null, 'script en seg');
});

test('lapTimeFromParts: vacíos y tipos que no son → null', () => {
  eq(lapTimeFromParts('2', ''), null, 'seg vacío');
  eq(lapTimeFromParts(null, '51.512'), null, 'min null');
  eq(lapTimeFromParts('2', null), null, 'seg null');
  eq(lapTimeFromParts(undefined, undefined), null, 'undefined');
});

test('lapTimeFromParts: también acepta números enteros (2 y 51) → 171000', () => {
  eq(lapTimeFromParts(2, 51), 171000, 'números');
});

// ---------- laptime.js: splitLapTimeFields (pegar un tiempo completo) ----------

test('splitLapTimeFields: "2:18.452" se reparte entre los dos campos', () => {
  eq(splitLapTimeFields('2:18.452').min, '2', 'min');
  eq(splitLapTimeFields('2:18.452').seg, '18.452', 'seg');
});

test('splitLapTimeFields: coma decimal y sin decimales', () => {
  eq(splitLapTimeFields('2:18,452').seg, '18.452', 'coma');
  eq(splitLapTimeFields('0:30').min, '0', 'min 0');
  eq(splitLapTimeFields('0:30').seg, '30', 'seg sin decimales');
});

test('splitLapTimeFields: espacios alrededor → válido', () => {
  eq(splitLapTimeFields('  1:42.350  ').min, '1', 'min con espacios');
});

test('splitLapTimeFields: sin minutos no se reparte', () => {
  eq(splitLapTimeFields('18.452'), null, 'solo segundos');
  eq(splitLapTimeFields('2'), null, 'un dígito suelto');
});

test('splitLapTimeFields: minutos de dos dígitos → null', () => {
  eq(splitLapTimeFields('10:00.000'), null, '10 minutos');
  eq(splitLapTimeFields('12:34'), null, '12 minutos');
});

test('splitLapTimeFields: segundos de 60 o basura → null', () => {
  eq(splitLapTimeFields('2:60.000'), null, 'segundos 60');
  eq(splitLapTimeFields('2:1.2345'), null, 'cuatro decimales');
  eq(splitLapTimeFields('abc:def'), null, 'basura');
  eq(splitLapTimeFields('<script>2:18</script>'), null, 'script');
  eq(splitLapTimeFields(''), null, 'vacío');
  eq(splitLapTimeFields(null), null, 'null');
});

// ---------- dom.js ----------

test('dom: href javascript: lanza error', () => {
  lanza(() => h('a', { href: 'javascript:alert(1)' }), 'href javascript');
  lanza(() => h('script', {}, 'alert(1)'), 'etiqueta script');
  lanza(() => h('iframe'), 'etiqueta iframe');
  lanza(() => h('style'), 'etiqueta style');
  lanza(() => s('foreignObject'), 'etiqueta SVG foreignObject');
  lanza(() => s('script'), 'etiqueta SVG script');
  lanza(() => h('th', { scope: 'colgroup x' }), 'scope inválido');
  eq(h('th', { scope: 'col' }).getAttribute('scope'), 'col', 'scope col');
});

test('dom: href con mayúsculas JavaScript: lanza error', () => {
  lanza(() => h('a', { href: 'JavaScript:alert(1)' }), 'href JavaScript');
});

test('dom: href absoluto externo lanza error', () => {
  lanza(() => h('a', { href: 'https://example.com/' }), 'href externo');
});

test('dom: href con protocolo data: lanza error', () => {
  lanza(() => h('a', { href: 'data:text/html,x' }), 'href data');
});

test('dom: style lanza error', () => {
  lanza(() => h('div', { style: 'color: red' }), 'style');
});

test('dom: onclick lanza error', () => {
  lanza(() => h('div', { onclick: 'x' }), 'onclick');
});

test('dom: ONCLICK en mayúsculas lanza error', () => {
  lanza(() => h('div', { ONCLICK: 'x' }), 'ONCLICK');
});

test('dom: atributo desconocido lanza error', () => {
  lanza(() => h('div', { desconocido: '1' }), 'desconocido');
});

test('dom: href relativo con id se acepta', () => {
  const a = h('a', { href: 'circuito.html?id=spa' }, 'Spa');
  ok(a instanceof HTMLAnchorElement, 'es un anchor');
  eq(a.getAttribute('href'), 'circuito.html?id=spa', 'href');
});

test('dom: href con ancla se acepta', () => {
  const a = h('a', { href: 'coches.html#seccion' });
  eq(a.getAttribute('href'), 'coches.html#seccion', 'ancla');
});

test('dom: href "#contenido" se acepta', () => {
  const a = h('a', { href: '#contenido' });
  eq(a.getAttribute('href'), '#contenido', 'solo ancla');
});

test('dom: checked true pone el atributo y false lo omite', () => {
  const c1 = h('input', { type: 'checkbox', checked: true });
  ok(c1.hasAttribute('checked'), 'checked con true');
  const c2 = h('input', { type: 'checkbox', checked: false });
  ok(!c2.hasAttribute('checked'), 'checked con false');
});

test('dom: required true lo pone', () => {
  const i = h('input', { type: 'text', required: true });
  ok(i.hasAttribute('required'), 'required');
});

test('dom: hijos null y false se ignoran', () => {
  const p = h('p', {}, 'a', null, false, undefined, 'b');
  eq(p.textContent, 'ab', 'textos');
});

test('dom: hijos anidados', () => {
  const div = h('div', {}, h('span', {}, 'x'));
  ok(div.querySelector('span') !== null, 'span dentro');
});

test('dom: s() crea elementos SVG con namespace', () => {
  const r = s('rect', { x: '0', y: '0', width: '10', height: '5' });
  eq(r.namespaceURI, 'http://www.w3.org/2000/svg', 'namespace');
});

test('dom: s() con fill (fuera de la lista) lanza error', () => {
  lanza(() => s('rect', { fill: 'red' }), 'fill');
});

test('dom: s() con path válido', () => {
  const p = s('path', { class: 'racing-line', d: 'M 0 0 L 10 10' });
  eq(p.getAttribute('d'), 'M 0 0 L 10 10', 'd');
});

test('dom: s() con aria-label y data-*', () => {
  const g = s('g', { class: 'corner-marker', role: 'button', tabindex: '0', 'aria-label': 'Curva 1, Named', 'data-intensity': 'heavy' });
  eq(g.getAttribute('aria-label'), 'Curva 1, Named', 'aria-label');
  eq(g.getAttribute('data-intensity'), 'heavy', 'data-intensity');
});

test('dom: s() acepta font-size solo con número positivo finito', () => {
  const t = s('text', { 'font-size': '13' });
  eq(t.getAttribute('font-size'), '13', 'font-size 13');
  const t2 = s('text', { 'font-size': 13.5 });
  eq(t2.getAttribute('font-size'), '13.5', 'font-size numérica');
});

test('dom: s() rechaza font-size no numérica, cero, negativa o infinita', () => {
  for (const mal of ['13em', 'calc(1px)', '-3', '0', '', 'NaN', 'Infinity', 'abc']) {
    lanza(() => s('text', { 'font-size': mal }), `font-size "${mal}"`);
  }
});

test('dom: h() rechaza font-size (solo se permite en SVG)', () => {
  lanza(() => h('p', { 'font-size': '13' }), 'font-size en HTML');
});

test('dom: clear() vacía el elemento', () => {
  const d = h('div', {}, 'texto', h('span', {}, 'x'));
  clear(d);
  eq(d.childNodes.length, 0, 'hijos');
});

test('dom: select con option se construye y sigue rechazando style y on*', () => {
  const sel = h('select', { id: 'prueba-select', 'aria-label': 'Circuito' },
    h('option', { value: 'spa' }, 'Spa'),
    h('option', { value: 'monza' }, 'Monza'));
  ok(sel instanceof HTMLSelectElement, 'es un select');
  eq(sel.options.length, 2, 'dos opciones');
  eq(sel.options[1].value, 'monza', 'valor de la opción');
  eq(sel.options[0].textContent, 'Spa', 'texto de la opción');
  eq(sel.getAttribute('aria-label'), 'Circuito', 'aria-label');
  lanza(() => h('select', { style: 'color: red' }), 'style en select');
  lanza(() => h('select', { onchange: 'x' }), 'on* en select');
  lanza(() => h('option', { style: 'color: red' }, 'x'), 'style en option');
  lanza(() => h('option', { onclick: 'x' }, 'x'), 'on* en option');
});

// ---------- corner-label.js ----------

test('etiquetaCurva: «Curva 1» se deja tal cual (óvalos)', () => {
  eq(etiquetaCurva({ number: '1', name: 'Curva 1' }), 'Curva 1', 'no repite el número');
});

test('etiquetaCurva: «Curvas 1 y 2» se deja tal cual', () => {
  eq(etiquetaCurva({ number: '1-2', name: 'Curvas 1 y 2' }), 'Curvas 1 y 2', 'zona doble');
  eq(etiquetaCurva({ number: '1-2', name: 'Curvas 1 y 2 (First Curve)' }),
    'Curvas 1 y 2 (First Curve)', 'con apodo');
});

test('etiquetaCurva: «Curva Grande» y «Curva do Sol» sí llevan el número (ux-13, N-1)', () => {
  eq(etiquetaCurva({ number: '3', name: 'Curva Grande' }), 'Curva 3: Curva Grande', 'nombre propio');
  eq(etiquetaCurva({ number: '3', name: 'Curva do Sol' }), 'Curva 3: Curva do Sol', 'nombre propio en portugués');
});

test('etiquetaCurva: nombre vacío usa solo el número', () => {
  eq(etiquetaCurva({ number: '7', name: '' }), 'Curva 7', 'sin nombre');
  eq(etiquetaCurva({ number: 7, name: '   ' }), 'Curva 7', 'solo espacios y número numérico');
});

test('etiquetaCurva: número vacío usa solo el nombre', () => {
  eq(etiquetaCurva({ number: '', name: 'La Source' }), 'La Source', 'sin número');
  eq(etiquetaCurva({ name: 'La Source' }), 'La Source', 'sin la clave number');
});

test('etiquetaCurva: sin nombre ni número devuelve cadena vacía', () => {
  eq(etiquetaCurva({ number: '', name: '' }), '', 'los dos vacíos');
  eq(etiquetaCurva(null), '', 'sin curva');
  eq(etiquetaCurva('Curva 1'), '', 'un valor que no es objeto');
});

test('sufijoCurvas: circuitos normales, plural y singular', () => {
  eq(sufijoCurvas(12, 'Circuito'), ' curvas en la guía', 'plural con espacio inicial');
  eq(sufijoCurvas(1, 'Club'), ' curva en la guía', 'singular');
});

test('sufijoCurvas: óvalos y tri-óvalos hablan de zonas de curva', () => {
  eq(sufijoCurvas(3, 'Óvalo'), ' zonas de curva en la guía', 'óvalo');
  eq(sufijoCurvas(3, 'Tri-óvalo'), ' zonas de curva en la guía', 'tri-óvalo');
  eq(sufijoCurvas(1, 'ovalo'), ' zona de curva en la guía', 'minúsculas y singular');
});

test('sufijoCurvas: cantidad inválida cae al plural y sin layout no es óvalo', () => {
  eq(sufijoCurvas(0, 'Circuito'), ' curvas en la guía', 'cero');
  eq(sufijoCurvas('x', 'Circuito'), ' curvas en la guía', 'no numérico');
  eq(sufijoCurvas(3, null), ' curvas en la guía', 'sin layout');
});

// ---------- data.js / track-geometry.js: fixtures ----------

// Perímetro del polígono cerrado (cierre implícito).
function perimetro(pts) {
  let suma = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    suma += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return suma;
}

// Óvalo tipo estadio: dos rectas horizontales y dos semicírculos, recorrido
// en sentido horario de pantalla (y hacia abajo, área con signo positiva):
// primero la recta superior hacia el este.
function puntosOvalo(cx, cy, recta, radio, paso) {
  const pts = [];
  const nx = Math.max(2, Math.round(recta / paso));
  for (let i = 0; i < nx; i++) {
    pts.push([cx - recta / 2 + (recta * i) / nx, cy - radio]);
  }
  const na = Math.max(4, Math.round((Math.PI * radio) / paso));
  for (let i = 0; i < na; i++) {
    const phi = -Math.PI / 2 + (Math.PI * i) / na;
    pts.push([cx + recta / 2 + radio * Math.cos(phi), cy + radio * Math.sin(phi)]);
  }
  for (let i = 0; i < nx; i++) {
    pts.push([cx + recta / 2 - (recta * i) / nx, cy + radio]);
  }
  for (let i = 0; i < na; i++) {
    const phi = Math.PI / 2 + (Math.PI * i) / na;
    pts.push([cx - recta / 2 + radio * Math.cos(phi), cy + radio * Math.sin(phi)]);
  }
  return pts;
}

// Circuito sintético v2 sobre cualquier polígono de más de 300 m (el mínimo
// del contrato para los óvalos cortos): las curvas van por fracciones de
// vuelta, ordenadas y sin envolver s=0.
function circuitoConPuntos(pts) {
  const P = perimetro(pts);
  const lengthM = Math.round(P * 10) / 10;
  const f = (x) => Math.round(x * P * 10) / 10;
  const circuito = {
    id: 'ovalo',
    name: 'Óvalo de prueba',
    layout: 'Club',
    country: 'España',
    lengthKm: lengthM / 1000,
    direction: 'cw',
    geometry: {
      originLat: 40,
      originLon: -3,
      widthM: 12,
      lengthM,
      points: pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10])
    },
    startFinishS: 0,
    summary: 'Óvalo sintético para los tests.',
    generalTips: ['Consejo general uno.'],
    corners: [
      {
        id: 't1',
        number: '1',
        name: 'Kink de la recta',
        side: 'right',
        type: 'kink',
        sStart: f(0.02),
        sApex: f(0.06),
        sEnd: f(0.1),
        gear: 4,
        speedKmh: 180,
        brake: { intensity: 'light', sFrom: f(0.04), sTo: f(0.06), marker: 'Al final de la recta' },
        apex: 'Vértice corto.',
        exit: 'Deja correr el coche.',
        push: 'Poco que apurar.',
        mistakes: 'Entrar pasado.',
        kerbs: 'Piano exterior.'
      },
      {
        id: 't2',
        number: '2',
        name: 'Curva del este',
        side: 'right',
        type: 'medium',
        sStart: f(0.27),
        sApex: f(0.38),
        sEnd: f(0.49),
        gear: 3,
        speedKmh: 120,
        brake: { intensity: 'heavy', sFrom: f(0.31), sTo: f(0.38), marker: 'Cartel de 100 m' },
        apex: 'Toca el vértice pronto.',
        exit: 'Acelera pronto.',
        push: 'Salida larga.',
        mistakes: 'Frenar tarde.',
        kerbs: 'Piano interior al vértice.'
      },
      {
        id: 't3',
        number: '3',
        name: 'Curva del oeste',
        side: 'right',
        type: 'slow',
        sStart: f(0.78),
        sApex: f(0.88),
        sEnd: f(0.97),
        gear: 2,
        speedKmh: 70,
        brake: { intensity: 'none', sFrom: 0, sTo: 0, marker: '' },
        apex: 'Segunda marcha.',
        exit: 'Gas suave.',
        push: 'No hay trampa.',
        mistakes: 'Revolucionar en vano.',
        kerbs: 'Sin piano.'
      }
    ],
    racingLine: { stepM: 10, offsets: [] },
    zones: [
      { type: 'throttle', sFrom: f(0.1), sTo: f(0.24), intensity: 'strong' },
      { type: 'relief', sFrom: f(0.49), sTo: f(0.55), intensity: 'mild' }
    ]
  };
  const muestras = Math.ceil(lengthM / 10);
  for (let i = 0; i < muestras; i++) circuito.racingLine.offsets.push(0);
  return circuito;
}

function environ(circuito) {
  return {
    version: 2,
    attribution: '© colaboradores de OpenStreetMap',
    circuits: [circuito]
  };
}

function circuitosV2Ok() {
  return environ(circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5)));
}

// Óvalo tipo estadio de perímetro aproximado: rectas y dos semicírculos de
// radio fijo. Para 350 m salen 70 puntos y una vuelta de ~349,8 m, el caso de
// un óvalo corto (Slinger ronda los 0,4 km).
function ovaloDePerimetro(objetivo) {
  const radio = 30;
  const recta = objetivo / 2 - Math.PI * radio;
  return puntosOvalo(0, 0, recta, radio, 5);
}

// Circuito circular mínimo para buildTrack (sin los campos de texto, que no
// usa la geometría): offsets fijos en la trazada.
function puntosCirculo(cx, cy, radio, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([cx + radio * Math.cos(t), cy + radio * Math.sin(t)]);
  }
  return pts;
}

function circuitoCircular(radio, widthM, n, offsetFijo) {
  const pts = puntosCirculo(0, 0, radio, n);
  const lengthM = Math.round(perimetro(pts) * 100) / 100;
  const stepM = 5;
  const offsets = new Array(Math.ceil(lengthM / stepM)).fill(offsetFijo);
  return {
    geometry: { widthM, lengthM, points: pts },
    startFinishS: 0,
    racingLine: { stepM, offsets }
  };
}

function cocheOk() {
  return {
    id: 'mx5',
    name: 'Global MX-5 Cup',
    category: 'sports',
    license: 'R',
    drivetrain: 'RWD',
    powerHp: 181,
    weightKg: 1065,
    aero: 'low',
    abs: false,
    tc: false,
    summary: 'Coche de pruebas para los tests.',
    traits: ['Ligero', 'Sin ayudas'],
    tips: {
      driving: ['Consejo de conducción.'],
      braking: ['Consejo de frenada.'],
      tyres: ['Consejo de neumáticos.'],
      setup: ['Consejo de setup.'],
      fuel: ['Consejo de combustible.']
    }
  };
}

function cochesOk() {
  return { version: 1, cars: [cocheOk()] };
}

// Coche v2: el mismo de la v1 con la silueta obligatoria.
function cocheV2Ok() {
  const coche = cocheOk();
  coche.silhouette = 'roadster';
  return coche;
}

function indiceCochesOk() {
  const c = cocheV2Ok();
  return {
    version: 2,
    cars: [{
      id: c.id,
      name: c.name,
      category: c.category,
      license: c.license,
      drivetrain: c.drivetrain,
      powerHp: c.powerHp,
      weightKg: c.weightKg,
      aero: c.aero,
      abs: c.abs,
      tc: c.tc,
      summary: c.summary,
      silhouette: c.silhouette,
      file: `data/cars/${c.id}.json`
    }]
  };
}

function ficheroCocheOk() {
  return { version: 1, car: cocheV2Ok() };
}

function celdaOk(median, p25, n) {
  return { median, p25, n };
}

function referenciaOk() {
  return {
    version: 1,
    source: 'estimate',
    generated: '2026-12-03',
    season: null,
    note: 'Estimaciones de prueba.',
    entries: [
      {
        circuit: 'test',
        car: 'mx5',
        byLicense: { R: celdaOk(171500, 169800, 0) },
        byDivision: { '1': celdaOk(165000, 164000, 0) }
      }
    ]
  };
}

// ---------- data.js: validateCircuits (versión 2) ----------

test('data v2: un circuito sintético válido pasa', () => {
  const data = validateCircuits(circuitosV2Ok());
  eq(data.circuits.length, 1, 'un circuito');
  eq(data.circuits[0].geometry.points.length, 156, '156 puntos de óvalo');
});

test('data v2: un circuito con 2 curvas pasa (mínimo del contrato, óvalos)', () => {
  const dosCurvas = circuitosV2Ok();
  dosCurvas.circuits[0].corners.splice(1, 1);
  const data = validateCircuits(dosCurvas);
  eq(data.circuits[0].corners.length, 2, 'dos curvas');

  // El índice v3 también acepta dos curvas documentadas.
  const indice = validateCircuitIndex({
    version: 3,
    circuits: [{
      id: data.circuits[0].id,
      name: data.circuits[0].name,
      country: data.circuits[0].country,
      layout: data.circuits[0].layout,
      lengthKm: data.circuits[0].lengthKm,
      turns: 2,
      direction: data.circuits[0].direction,
      file: `circuits/${data.circuits[0].id}.json`
    }]
  });
  eq(indice.circuits[0].turns, 2, 'dos curvas en el índice');
});

test('data v2: un circuito con 1 curva lanza', () => {
  const unaCurva = circuitosV2Ok();
  unaCurva.circuits[0].corners.splice(1, 2);
  const err = lanza(() => validateCircuits(unaCurva), 'una sola curva');
  ok(err instanceof DataError, 'es DataError');
  ok(err.message.includes('entre 2 y 25'), 'el mensaje pide entre 2 y 25 curvas');
});

test('data v2: un óvalo corto de 350 m pasa (mínimo lengthM de 300 m)', () => {
  // Slinger y otros óvalos cortos no llegan a 500 m. El mínimo del contrato
  // es 300 m: un circuito de ~350 m con sus tres curvas tiene que validar.
  const data = environ(circuitoConPuntos(ovaloDePerimetro(350)));
  const validado = validateCircuits(data);
  const circuito = validado.circuits[0];
  ok(circuito.geometry.lengthM >= 300 && circuito.geometry.lengthM < 500,
    `la vuelta mide ${circuito.geometry.lengthM} m (entre 300 y 500)`);
  eq(circuito.corners.length, 3, 'las tres curvas del fixture');
  eq(circuito.lengthKm, circuito.geometry.lengthM / 1000, 'lengthKm cuadra con lengthM');
  // El índice v3 solo exige lengthKm > 0 (y ≤ 100): 0,35 km pasa.
  const indice = validateCircuitIndex({
    version: 3,
    circuits: [{
      id: circuito.id,
      name: circuito.name,
      country: circuito.country,
      layout: circuito.layout,
      lengthKm: circuito.lengthKm,
      turns: circuito.corners.length,
      direction: circuito.direction,
      file: `circuits/${circuito.id}.json`
    }]
  });
  eq(indice.circuits[0].lengthKm, circuito.lengthKm, 'el índice acepta 0,35 km');
});

test('data v2: un óvalo de 250 m se rechaza por lengthM', () => {
  const mal = environ(circuitoConPuntos(ovaloDePerimetro(250)));
  const err = lanza(() => validateCircuits(mal), 'óvalo de 250 m');
  ok(err instanceof DataError, 'es DataError');
  ok(err.message.includes('lengthM'), 'el mensaje nombra lengthM');
});

test('data v2: version 1 ya no se acepta', () => {
  const mal = circuitosV2Ok();
  mal.version = 1;
  const err = lanza(() => validateCircuits(mal), 'version 1');
  ok(err instanceof DataError, 'es DataError');
});

test('data v2: attribution alterada lanza', () => {
  for (const texto of ['© colaboradores de OpenStreetMap.', 'OpenStreetMap', '© colaboradores de OpenStreetMap ']) {
    const mal = circuitosV2Ok();
    mal.attribution = texto;
    lanza(() => validateCircuits(mal), `attribution "${texto}"`);
  }
});

test('data v2: menos de 60 puntos lanza', () => {
  const mal = environ(circuitoConPuntos(puntosOvalo(0, 0, 300, 60, 20)));
  lanza(() => validateCircuits(mal), '48 puntos');
});

test('data v2: más de 1200 puntos lanza', () => {
  const mal = environ(circuitoConPuntos(puntosOvalo(0, 0, 600, 80, 1.3)));
  lanza(() => validateCircuits(mal), '1310 puntos');
});

test('data v2: primer punto igual al último lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].geometry.points.push(mal.circuits[0].geometry.points[0]);
  lanza(() => validateCircuits(mal), 'cerrado por accidente');
});

test('data v2: sStart ≥ sApex lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners[1].sStart = mal.circuits[0].corners[1].sApex;
  lanza(() => validateCircuits(mal), 'sStart igual al ápice');
});

test('data v2: curvas desordenadas por sApex lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners.reverse();
  lanza(() => validateCircuits(mal), 'sApex desordenado');
});

test('data v2: brake.sTo a más de 1 m del ápice lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners[1].brake.sTo = mal.circuits[0].corners[1].sApex + 5;
  lanza(() => validateCircuits(mal), 'sTo lejos');
});

test('data v2: offsets fuera de [-1, 1] lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].racingLine.offsets[3] = 1.5;
  lanza(() => validateCircuits(mal), 'offset 1.5');
});

test('data v2: número de offsets que no cuadra lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].racingLine.offsets.push(0);
  lanza(() => validateCircuits(mal), 'una muestra de más');
});

test('data v2: dirección incompatible con el área lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].direction = 'ccw';
  lanza(() => validateCircuits(mal), 'ccw con área positiva');
});

test('data v2: side desconocido lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners[0].side = 'straight';
  lanza(() => validateCircuits(mal), 'side');
});

test('data v2: widthM fuera de rango lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].geometry.widthM = 4;
  lanza(() => validateCircuits(mal), 'widthM 4');
});

test('data v2: lengthM que no cuadra con lengthKm lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].geometry.lengthM += 100;
  lanza(() => validateCircuits(mal), 'lengthM +100');
});

// Geometría sin estirar (decisión del 06-12-2026): geometry.lengthM es la
// longitud real del anillo de OSM y lengthKm la oficial, así que el margen es
// el mayor de 50 m o el 8 % de la oficial.
test('data v2: la geometría puede diferir un 5 % de lengthKm', () => {
  const data = environ(circuitoConPuntos(puntosOvalo(0, 0, 900, 60, 5)));
  data.circuits[0].lengthKm = Math.round(data.circuits[0].geometry.lengthM / 1.05) / 1000;
  const validado = validateCircuits(data);
  const circuito = validado.circuits[0];
  const oficialM = circuito.lengthKm * 1000;
  const dif = Math.abs(circuito.geometry.lengthM - oficialM);
  ok(dif > 50, `la diferencia (${Math.round(dif)} m) pasa de los 50 m fijos`);
  ok(dif <= oficialM * 0.08, `y cabe en el 8 % de ${Math.round(oficialM)} m`);
});

test('data v2: un 9 % de diferencia entre geometría y lengthKm lanza', () => {
  const mal = environ(circuitoConPuntos(puntosOvalo(0, 0, 900, 60, 5)));
  mal.circuits[0].lengthKm = Math.round(mal.circuits[0].geometry.lengthM / 1.09) / 1000;
  const err = lanza(() => validateCircuits(mal), 'un 9 % de diferencia');
  ok(err instanceof DataError, 'es DataError');
  ok(err.message.includes('margen'), 'el mensaje nombra el margen');
});

test('data v2: 40 m de diferencia en un óvalo corto pasan', () => {
  const data = environ(circuitoConPuntos(ovaloDePerimetro(350)));
  data.circuits[0].lengthKm = Math.round(data.circuits[0].geometry.lengthM + 40) / 1000;
  const validado = validateCircuits(data);
  const circuito = validado.circuits[0];
  const dif = Math.abs(circuito.geometry.lengthM - circuito.lengthKm * 1000);
  ok(dif > 39 && dif < 41, `la diferencia ronda los 40 m (${dif.toFixed(1)} m)`);
});

test('data v2: startFinishS en s = lengthM lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].startFinishS = mal.circuits[0].geometry.lengthM;
  lanza(() => validateCircuits(mal), 'meta fuera de pista');
});

test('data v2: brake "none" con sFrom lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners[2].brake.sFrom = 10;
  lanza(() => validateCircuits(mal), 'none con sFrom');
});

test('data v2: zona más corta de 5 m lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].zones[1].sTo = mal.circuits[0].zones[1].sFrom + 2;
  lanza(() => validateCircuits(mal), 'zona de 2 m');
});

test('data v2: summary con HTML lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].summary = 'Mira <script>alert(1)</script> esto';
  lanza(() => validateCircuits(mal), 'summary con script');
});

test('data v2: tip de más de 280 lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].generalTips[0] = 'y'.repeat(281);
  lanza(() => validateCircuits(mal), 'tip largo');
});

test('data v2: number de complejo ("1-2", "8-8a", "10-12") pasa', () => {
  for (const n of ['1-2', '8-8a', '10-12']) {
    const bien = circuitosV2Ok();
    bien.circuits[0].corners[0].number = n;
    validateCircuits(bien);
  }
});

test('data v2: number de tres cifras lanza', () => {
  const mal = circuitosV2Ok();
  mal.circuits[0].corners[0].number = '100';
  lanza(() => validateCircuits(mal), 'number de tres cifras');
});

test('data v2: id de circuito repetido lanza', () => {
  const mal = environ(circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5)));
  mal.circuits.push(mal.circuits[0]);
  lanza(() => validateCircuits(mal), 'id repetido');
});

test('data: el limite de 2 MB se mide en bytes UTF-8', () => {
  eq(byteLength(''), 0, 'vacio');
  eq(byteLength('curva 10'), 8, 'ascii puro');
  eq(byteLength('ñ'), 2, 'la eñe son 2 bytes');
  const euros = '€'.repeat(1000);
  eq(euros.length, 1000, 'mil caracteres');
  eq(byteLength(euros), 3000, 'mil caracteres pesan 3000 bytes');
  ok(byteLength(euros) > euros.length, 'multibyte pesa mas que sus caracteres');
  eq(byteLength(null), 0, 'null');
  eq(byteLength(123), 0, 'numero');
});

// ---------- data.js: índice de circuitos (versión 3, un fichero por circuito) ----------

// Índice sintético a partir del circuito de prueba: las ocho claves del
// contrato, con file = "circuits/<id>.json".
function indiceOk() {
  const data = circuitosV2Ok();
  return {
    version: 3,
    circuits: data.circuits.map((c) => ({
      id: c.id,
      name: c.name,
      country: c.country,
      layout: c.layout,
      lengthKm: c.lengthKm,
      turns: c.corners.length,
      direction: c.direction,
      file: `circuits/${c.id}.json`
    }))
  };
}

test('índice v3: un índice válido pasa', () => {
  const indice = validateCircuitIndex(indiceOk());
  eq(indice.circuits.length, 1, 'una entrada');
  eq(indice.circuits[0].turns, 3, 'tres curvas');
  eq(indice.circuits[0].file, 'circuits/ovalo.json', 'ruta del fichero');
});

test('índice v3: file con otra ruta lanza', () => {
  const rutas = [
    '../x',
    '../circuits/ovalo.json',
    'circuits/otro.json',
    'circuits/../ovalo.json',
    '/circuits/ovalo.json',
    'data/circuits/ovalo.json',
    'circuits/ovalo.JSON',
    'circuits/ovalo.json ',
    ' circuits/ovalo.json',
    'circuits//ovalo.json',
    'circuits/ovalo.json?x=1'
  ];
  for (const file of rutas) {
    const mal = indiceOk();
    mal.circuits[0].file = file;
    lanza(() => validateCircuitIndex(mal), `file "${file}"`);
  }
});

test('índice v3: id fuera de ^[a-z0-9-]{1,32}$ lanza', () => {
  for (const id of ['Ovalo', 'ovalo_1', 'ovalo/../x', '../ovalo', 'ovalo 1', '', 'a'.repeat(33), 7]) {
    const mal = indiceOk();
    mal.circuits[0].id = id;
    lanza(() => validateCircuitIndex(mal), `id ${JSON.stringify(id)}`);
  }
});

test('índice v3: ids repetidos lanzan', () => {
  const mal = indiceOk();
  mal.circuits.push({ ...mal.circuits[0] });
  lanza(() => validateCircuitIndex(mal), 'id repetido');
});

test('índice v3: una clave de más o de menos lanza', () => {
  const conExtra = indiceOk();
  conExtra.circuits[0].summary = 'texto que no toca en el índice';
  lanza(() => validateCircuitIndex(conExtra), 'clave de más');
  const conMenos = indiceOk();
  delete conMenos.circuits[0].turns;
  lanza(() => validateCircuitIndex(conMenos), 'clave de menos');
  const sobreExtra = indiceOk();
  sobreExtra.attribution = '© colaboradores de OpenStreetMap';
  lanza(() => validateCircuitIndex(sobreExtra), 'clave de más en el sobre');
});

test('índice v3: version 2, 1 o texto lanzan', () => {
  for (const version of [2, 1, '3', null]) {
    const mal = indiceOk();
    mal.version = version;
    lanza(() => validateCircuitIndex(mal), `version ${JSON.stringify(version)}`);
  }
});

test('índice v3: turns, lengthKm y direction fuera de rango lanzan', () => {
  const cases = [
    ['turns', 1], ['turns', 26], ['turns', '3'], ['turns', 3.5],
    ['lengthKm', 0], ['lengthKm', -1], ['lengthKm', 101], ['lengthKm', '7'],
    ['direction', 'up']
  ];
  for (const [clave, valor] of cases) {
    const mal = indiceOk();
    mal.circuits[0][clave] = valor;
    lanza(() => validateCircuitIndex(mal), `${clave} ${JSON.stringify(valor)}`);
  }
});

test('índice v3: textos con HTML, control o demasiado largos lanzan', () => {
  const conHtml = indiceOk();
  conHtml.circuits[0].name = 'Óvalo <script>alert(1)</script>';
  lanza(() => validateCircuitIndex(conHtml), 'name con script');
  const conControl = indiceOk();
  conControl.circuits[0].country = 'España\u0000';
  lanza(() => validateCircuitIndex(conControl), 'country con NUL');
  const largoTxt = indiceOk();
  largoTxt.circuits[0].layout = 'x'.repeat(121);
  lanza(() => validateCircuitIndex(largoTxt), 'layout de 121');
});

test('índice v3: aliases válidos pasan y el campo es opcional', () => {
  const conAliases = indiceOk();
  conAliases.circuits[0].aliases = ['Óvalo', 'Circuito de prueba', 'COTA', 'Anillo'];
  const validado = validateCircuitIndex(conAliases);
  eq(validado.circuits[0].aliases.length, 4, 'cuatro alias');
  const vacio = indiceOk();
  vacio.circuits[0].aliases = [];
  validateCircuitIndex(vacio);
  const sinAliases = indiceOk();
  ok(!('aliases' in sinAliases.circuits[0]), 'el fixture no lleva aliases');
  validateCircuitIndex(sinAliases);
});

test('índice v3: aliases mal formados lanzan', () => {
  const valores = [
    ['no es lista', 'Óvalo'],
    ['null', null],
    ['más de cuatro', ['a', 'b', 'c', 'd', 'e']],
    ['vacío', ['']],
    ['demasiado largo', ['x'.repeat(41)]],
    ['con marca', ['[[Óvalo|ovalo]]']],
    ['con corchete suelto', ['Óvalo ]]']],
    ['con barra', ['Óvalo | Circuito']],
    ['con HTML', ['<b>Óvalo</b>']],
    ['con control', ['Óvalo\u0000']],
    ['no es texto', [7]]
  ];
  for (const [nombre, valor] of valores) {
    const mal = indiceOk();
    mal.circuits[0].aliases = valor;
    lanza(() => validateCircuitIndex(mal), `aliases ${nombre}`);
  }
  const repetido = indiceOk();
  repetido.circuits[0].aliases = ['Óvalo', 'Óvalo'];
  lanza(() => validateCircuitIndex(repetido), 'alias repetido');
});

test('índice v3: una clave de más junto a aliases sigue lanzando', () => {
  const mal = indiceOk();
  mal.circuits[0].aliases = ['Óvalo'];
  mal.circuits[0].summary = 'texto que no toca en el índice';
  lanza(() => validateCircuitIndex(mal), 'clave de más con aliases');
});

test('validateCircuit: una entrada v2 suelta pasa y una inválida lanza', () => {
  const circuito = circuitosV2Ok().circuits[0];
  const validado = validateCircuit(circuito);
  eq(validado.id, 'ovalo', 'el id');
  eq(validado.corners.length, 3, 'las curvas');
  const mal = circuitosV2Ok().circuits[0];
  mal.id = 'Ovalo';
  lanza(() => validateCircuit(mal), 'id con mayúscula');
});

test('validateCircuit: el sobre v2 completo no es un circuito suelto', () => {
  lanza(() => validateCircuit(circuitosV2Ok()), 'el sobre entero');
});

// ---------- data.js: guía por clase de coche (CONTRATO §1) ----------
// Bloque opcional: si algo no cuadra se descarta entero (classes y todos los
// byClass) y el circuito sigue siendo válido con sus valores base.

function circuitoConClases() {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.classes = [
    { id: 'gt3', label: 'GT3', series: ['GT World Challenge'], car: 'BMW M4 GT3' },
    { id: 'gt4', label: 'GT4', series: [], car: 'Porsche 718 Cayman GT4' }
  ];
  c.corners[0].byClass = {
    gt3: {
      gear: 5,
      speedKmh: 210,
      brake: { intensity: 'heavy', marker: 'Cartel de 100 m' },
      line: 'Entra abierto y toca el vértice tarde.'
    },
    gt4: { speedKmh: 190 }
  };
  return data;
}

test('data v2: la lista cerrada de clases es la del contrato', () => {
  eq(CLASS_IDS.length, 31, '31 clases');
  const esperadas = [
    'gt3', 'gt4', 'tcr', 'porsche-cup', 'mx5', 'gr86', 'f4', 'formula-vee',
    'ff1600', 'usf2000-pro', 'f3-fr', 'super-formula', 'indycar', 'f1', 'lmp2',
    'lmp3-radical', 'gtp', 'supercars', 'cup-nextgen', 'xfinity', 'trucks',
    'arca', 'late-model', 'modified', 'street-stock', 'legends', 'sprint-car',
    'dirt-late-model', 'dirt-modified', 'rallycross', 'offroad'
  ];
  for (const id of esperadas) ok(CLASS_IDS.includes(id), `clase ${id}`);
});

test('data v2: classes y byClass válidos se conservan', () => {
  const data = validateCircuits(circuitoConClases());
  const c = data.circuits[0];
  eq(c.classes.length, 2, 'dos clases');
  eq(c.classes[0].id, 'gt3', 'la primera es la de referencia');
  eq(c.corners[0].byClass.gt3.gear, 5, 'marcha de GT3');
  eq(c.corners[0].byClass.gt3.brake.marker, 'Cartel de 100 m', 'referencia de frenada');
  eq(c.corners[0].byClass.gt4.speedKmh, 190, 'velocidad de GT4');
});

test('data v2: classes también vale en validateCircuit (fichero suelto)', () => {
  const circuito = circuitoConClases().circuits[0];
  const validado = validateCircuit(circuito);
  eq(validado.classes.length, 2, 'dos clases');
  eq(validado.corners[0].byClass.gt3.gear, 5, 'byClass conservado');
});

test('data v2: una clase fuera de la lista cerrada descarta el bloque entero', () => {
  const data = circuitoConClases();
  data.circuits[0].classes[1].id = 'lmp';
  const c = validateCircuits(data).circuits[0];
  ok(!('classes' in c), 'sin classes');
  ok(!('byClass' in c.corners[0]), 'sin byClass en la curva que lo tenía');
  eq(c.corners.length, 3, 'el circuito sigue entero');
  eq(c.corners[0].gear, 4, 'los valores base se conservan');
});

test('data v2: un byClass con una clase no declarada descarta el bloque entero', () => {
  const data = circuitoConClases();
  data.circuits[0].corners[1].byClass = { f1: { gear: 7 } };
  const c = validateCircuits(data).circuits[0];
  ok(!('classes' in c), 'sin classes');
  ok(!('byClass' in c.corners[0]), 'sin byClass en la primera curva');
  ok(!('byClass' in c.corners[1]), 'sin byClass en la segunda');
});

test('data v2: byClass sin classes se descarta', () => {
  const data = circuitosV2Ok();
  data.circuits[0].corners[1].byClass = { gt3: { gear: 4 } };
  const c = validateCircuits(data).circuits[0];
  ok(!('byClass' in c.corners[1]), 'sin byClass');
  eq(c.corners.length, 3, 'el circuito sigue entero');
});

test('data v2: byClass con valores fuera de rango descarta el bloque entero', () => {
  const casos = [
    ['gear 8', (c) => { c.corners[0].byClass.gt3.gear = 8; }],
    ['speedKmh 19', (c) => { c.corners[0].byClass.gt3.speedKmh = 19; }],
    ['speedKmh 401', (c) => { c.corners[0].byClass.gt3.speedKmh = 401; }],
    ['intensidad desconocida', (c) => { c.corners[0].byClass.gt3.brake.intensity = 'fuerte'; }],
    ['line de 201', (c) => { c.corners[0].byClass.gt3.line = 'x'.repeat(201); }],
    ['marker de 161', (c) => { c.corners[0].byClass.gt3.brake.marker = 'x'.repeat(161); }],
    ['clave extra en byClass', (c) => { c.corners[0].byClass.gt3.aero = 'high'; }],
    ['clave extra en brake', (c) => { c.corners[0].byClass.gt3.brake.sFrom = 10; }],
    ['clave extra en la clase', (c) => { c.classes[0].extra = true; }],
    ['line con "<"', (c) => { c.corners[0].byClass.gt3.line = 'Curva < 50 m'; }]
  ];
  for (const [nombre, romper] of casos) {
    const data = circuitoConClases();
    romper(data.circuits[0]);
    const c = validateCircuits(data).circuits[0];
    ok(!('classes' in c), `${nombre}: sin classes`);
    ok(!('byClass' in c.corners[0]), `${nombre}: sin byClass`);
  }
});

test('data v2: classes mal formadas descartan el bloque entero', () => {
  const casos = [
    ['lista vacía', (c) => { c.classes = []; }],
    ['seis clases', (c) => {
      c.classes = [];
      for (const id of ['gt3', 'gt4', 'tcr', 'mx5', 'gr86', 'f4']) {
        c.classes.push({ id, label: id });
      }
    }],
    ['id repetido', (c) => { c.classes[1].id = 'gt3'; }],
    ['label de 25', (c) => { c.classes[0].label = 'x'.repeat(25); }],
    ['label con HTML', (c) => { c.classes[0].label = '<b>GT3</b>'; }],
    ['label con "<"', (c) => { c.classes[0].label = 'GT3 < 4'; }],
    ['series de 5', (c) => { c.classes[0].series = ['a', 'b', 'c', 'd', 'e']; }],
    ['serie de 61', (c) => { c.classes[0].series = ['x'.repeat(61)]; }],
    ['sin series', (c) => { delete c.classes[0].series; }],
    ['sin car', (c) => { delete c.classes[0].car; }],
    ['car de 61', (c) => { c.classes[0].car = 'x'.repeat(61); }]
  ];
  for (const [nombre, romper] of casos) {
    const data = circuitoConClases();
    romper(data.circuits[0]);
    const c = validateCircuits(data).circuits[0];
    ok(!('classes' in c), `${nombre}: sin classes`);
    ok(!('byClass' in c.corners[0]), `${nombre}: sin byClass`);
  }
});

test('data v2: byClass con marcas de glosario válidas pasa', () => {
  const g = glosarioSintetico();
  const data = circuitoConClases();
  data.circuits[0].corners[0].byClass.gt3.line = 'Toca el vértice con [[trail-braking|trail-braking]].';
  const c = validateCircuits(data, g).circuits[0];
  eq(c.classes.length, 2, 'el bloque se conserva');
  ok(c.corners[0].byClass.gt3.line.includes('[['), 'la marca sigue en el dato');
});

test('data v2: una marca de glosario desconocida en byClass descarta el bloque', () => {
  const g = glosarioSintetico();
  const data = circuitoConClases();
  data.circuits[0].corners[0].byClass.gt3.line = 'Toca el vértice [[tarde|no-existe]].';
  const c = validateCircuits(data, g).circuits[0];
  ok(!('classes' in c), 'sin classes');
  ok(!('byClass' in c.corners[0]), 'sin byClass');
  eq(c.corners.length, 3, 'el circuito sigue entero');
});

// ---------- circuito.js: datos por clase (función pura) ----------
// La ficha comparte este cálculo con los tests: el primer elemento de classes
// es la clase de referencia y los valores base de las curvas son los suyos.

const CLASES_PRUEBA = [
  { id: 'gt3', label: 'GT3', series: [], car: 'BMW M4 GT3' },
  { id: 'gt4', label: 'GT4', series: [], car: 'Porsche 718 Cayman GT4' },
  { id: 'f4', label: 'F4', series: [], car: 'Tatuus F4' },
  { id: 'f1', label: 'F1', series: [], car: 'Fórmula 1' },
  { id: 'mx5', label: 'MX-5', series: [], car: 'Mazda MX-5' }
];

function curvaConGuias() {
  return {
    gear: 4,
    speedKmh: 180,
    brake: { intensity: 'light', sFrom: 10, sTo: 20, marker: 'Al final de la recta' },
    byClass: {
      gt4: { speedKmh: 190 },
      f4: { gear: 3, speedKmh: 150, brake: { intensity: 'none' }, line: 'Entra abierto.' },
      f1: {
        gear: 7,
        speedKmh: 280,
        brake: { intensity: 'heavy', marker: 'Cartel de 100 m' },
        line: 'Toca el vértice tarde.'
      }
    }
  };
}

test('circuito: sin datos de la clase se usan los base y se avisa', () => {
  const datos = datosDeCurva(curvaConGuias(), 'mx5', CLASES_PRUEBA);
  eq(datos.estado, 'base', 'estado');
  eq(datos.clase.label, 'MX-5', 'clase elegida');
  eq(datos.referencia.label, 'GT3', 'clase de referencia');
  eq(datos.gear.valor, 4, 'marcha');
  eq(datos.gear.origen, 'base', 'origen de la marcha');
  eq(datos.speedKmh.valor, 180, 'velocidad');
  eq(datos.speedKmh.origen, 'base', 'origen de la velocidad');
  eq(datos.brake.intensity, 'light', 'intensidad');
  eq(datos.brake.origen, 'base', 'origen de la intensidad');
  eq(datos.brake.marker, 'Al final de la recta', 'referencia de frenada');
  eq(datos.brake.origenMarker, 'base', 'origen de la referencia');
  eq(datos.line, null, 'sin línea de clase');
  eq(datos.aviso,
    'Sin datos de MX-5 en esta curva: se muestran los de GT3, la clase de referencia.',
    'aviso con las dos clases');
});

test('circuito: datos parciales marcan los campos que vienen de la referencia', () => {
  const datos = datosDeCurva(curvaConGuias(), 'gt4', CLASES_PRUEBA);
  eq(datos.estado, 'parcial', 'estado');
  eq(datos.speedKmh.valor, 190, 'velocidad de la clase');
  eq(datos.speedKmh.origen, 'clase', 'origen de la velocidad');
  eq(datos.gear.valor, 4, 'marcha base');
  eq(datos.gear.origen, 'base', 'origen de la marcha');
  eq(datos.brake.origen, 'base', 'origen de la frenada');
  eq(datos.brake.origenMarker, 'base', 'origen de la referencia');
  eq(datos.aviso, null, 'sin aviso global: la clase sí tiene datos');
});

test('circuito: la frenada sin marker no hereda la referencia de otra clase', () => {
  const datos = datosDeCurva(curvaConGuias(), 'f4', CLASES_PRUEBA);
  eq(datos.estado, 'parcial', 'estado');
  eq(datos.gear.valor, 3, 'marcha de la clase');
  eq(datos.gear.origen, 'clase', 'origen de la marcha');
  eq(datos.brake.intensity, 'none', 'intensidad de la clase');
  eq(datos.brake.origen, 'clase', 'origen de la intensidad');
  eq(datos.brake.marker, '', 'sin marker heredado');
  eq(datos.brake.origenMarker, 'ninguno', 'sin referencia de frenada');
  eq(datos.line.texto, 'Entra abierto.', 'línea de la clase');
});

test('circuito: con todos los datos de la clase no se usa ningún base', () => {
  const datos = datosDeCurva(curvaConGuias(), 'f1', CLASES_PRUEBA);
  eq(datos.estado, 'clase', 'estado');
  eq(datos.gear.valor, 7, 'marcha');
  eq(datos.gear.origen, 'clase', 'origen de la marcha');
  eq(datos.speedKmh.valor, 280, 'velocidad');
  eq(datos.speedKmh.origen, 'clase', 'origen de la velocidad');
  eq(datos.brake.intensity, 'heavy', 'intensidad');
  eq(datos.brake.origen, 'clase', 'origen de la intensidad');
  eq(datos.brake.marker, 'Cartel de 100 m', 'referencia de frenada');
  eq(datos.brake.origenMarker, 'clase', 'origen de la referencia');
  eq(datos.line.texto, 'Toca el vértice tarde.', 'línea de la clase');
  eq(datos.aviso, null, 'sin aviso');
});

test('circuito: la clase de referencia no avisa de que faltan sus datos', () => {
  const datos = datosDeCurva(curvaConGuias(), 'gt3', CLASES_PRUEBA);
  eq(datos.estado, 'base', 'estado');
  eq(datos.aviso, null, 'sin aviso para la referencia');
  const sinClase = datosDeCurva(curvaConGuias(), '', CLASES_PRUEBA);
  eq(sinClase.estado, 'base', 'sin clase elegida');
  eq(sinClase.clase, null, 'sin datos de clase');
  eq(sinClase.gear.valor, 4, 'marcha base');
});

// ---------- data.js: validateCars ----------

test('data: coches válidos pasan', () => {
  validateCars(cochesOk());
});

test('data: categoría desconocida lanza', () => {
  const mal = cochesOk();
  mal.cars[0].category = 'lmp';
  lanza(() => validateCars(mal), 'categoría');
});

test('data: licencia P en coche lanza (máximo A)', () => {
  const mal = cochesOk();
  mal.cars[0].license = 'P';
  lanza(() => validateCars(mal), 'licencia P');
});

test('data: abs que no es booleano lanza', () => {
  const mal = cochesOk();
  mal.cars[0].abs = 'sí';
  lanza(() => validateCars(mal), 'abs string');
});

test('data: grupo de tips vacío lanza', () => {
  const mal = cochesOk();
  mal.cars[0].tips.setup = [];
  lanza(() => validateCars(mal), 'tips vacíos');
});

test('data: grupo de tips desconocido lanza', () => {
  const mal = cochesOk();
  mal.cars[0].tips.otro = ['x'];
  lanza(() => validateCars(mal), 'grupo desconocido');
});

test('data: potencia negativa lanza', () => {
  const mal = cochesOk();
  mal.cars[0].powerHp = -50;
  lanza(() => validateCars(mal), 'potencia negativa');
});

test('data: la v1 deduce la silueta de cada coche', () => {
  const data = validateCars(cochesOk());
  eq(data.cars[0].silhouette, 'roadster', 'sports → roadster');
  for (const [categoria, silueta] of [
    ['gt4', 'gt'], ['gt3', 'gt'], ['gte', 'gt'], ['formula', 'formula']
  ]) {
    const coches = cochesOk();
    coches.cars[0].category = categoria;
    eq(validateCars(coches).cars[0].silhouette, silueta, `${categoria} → ${silueta}`);
  }
});

test('data: la v1 acepta una silueta explícita y rechaza una mala', () => {
  const bien = cochesOk();
  bien.cars[0].category = 'touring';
  bien.cars[0].silhouette = 'saloon';
  eq(validateCars(bien).cars[0].silhouette, 'saloon', 'silueta explícita');
  const mal = cochesOk();
  mal.cars[0].silhouette = 'avion';
  lanza(() => validateCars(mal), 'silueta desconocida');
});

test('data: la v1 rechaza una categoría sin silueta deducible', () => {
  const mal = cochesOk();
  mal.cars[0].category = 'touring';
  lanza(() => validateCars(mal), 'touring sin silueta');
});

test('data: CAR_CATEGORIES y CAR_SILHOUETTES tienen los valores del contrato', () => {
  eq(CAR_CATEGORIES.length, 11, 'once categorías');
  for (const categoria of ['sports', 'touring', 'gt4', 'gt3', 'gte', 'prototype', 'formula', 'oval', 'dirt', 'rallycross', 'offroad']) {
    ok(CAR_CATEGORIES.includes(categoria), `categoría ${categoria}`);
  }
  eq(CAR_SILHOUETTES.length, 10, 'diez siluetas');
  for (const silueta of ['roadster', 'hatch', 'saloon', 'gt', 'prototype', 'formula', 'stockcar', 'pickup', 'sprint', 'modified']) {
    ok(CAR_SILHOUETTES.includes(silueta), `silueta ${silueta}`);
  }
});

// ---------- data.js: índice de coches (v2) y fichero de cada coche ----------

test('índice de coches v2: un índice válido pasa', () => {
  const indice = validateCarIndex(indiceCochesOk());
  eq(indice.cars.length, 1, 'una entrada');
  eq(indice.cars[0].id, 'mx5', 'id');
  eq(indice.cars[0].file, 'data/cars/mx5.json', 'ruta del fichero');
});

test('índice de coches v2: traits o tips en la entrada lanzan', () => {
  const conTraits = indiceCochesOk();
  conTraits.cars[0].traits = ['x'];
  const err = lanza(() => validateCarIndex(conTraits), 'traits en el índice');
  ok(err instanceof DataError, 'es DataError');
  const conTips = indiceCochesOk();
  conTips.cars[0].tips = { driving: ['x'] };
  lanza(() => validateCarIndex(conTips), 'tips en el índice');
  const sinCampo = indiceCochesOk();
  delete sinCampo.cars[0].silhouette;
  lanza(() => validateCarIndex(sinCampo), 'sin silueta');
});

test('índice de coches v2: file con otra ruta lanza', () => {
  for (const file of [
    'cars/mx5.json',
    'data/cars/otro.json',
    'data/cars/../mx5.json',
    '/data/cars/mx5.json',
    'data//cars/mx5.json',
    'data/cars/mx5.JSON',
    'data/cars/mx5.json ',
    ' data/cars/mx5.json',
    'data/cars/mx5.json?x=1'
  ]) {
    const mal = indiceCochesOk();
    mal.cars[0].file = file;
    lanza(() => validateCarIndex(mal), `file "${file}"`);
  }
});

test('índice de coches v2: ids repetidos, versión o silueta mala lanzan', () => {
  const repetido = indiceCochesOk();
  repetido.cars.push({ ...repetido.cars[0] });
  lanza(() => validateCarIndex(repetido), 'id repetido');
  for (const version of [1, 3, '2', null]) {
    const mal = indiceCochesOk();
    mal.version = version;
    lanza(() => validateCarIndex(mal), `version ${JSON.stringify(version)}`);
  }
  const siluetaMala = indiceCochesOk();
  siluetaMala.cars[0].silhouette = 'avion';
  lanza(() => validateCarIndex(siluetaMala), 'silueta desconocida');
});

test('índice de coches v2: una categoría nueva válida pasa', () => {
  const indice = indiceCochesOk();
  indice.cars[0].category = 'touring';
  indice.cars[0].silhouette = 'saloon';
  const validado = validateCarIndex(indice);
  eq(validado.cars[0].category, 'touring', 'touring');
});

test('fichero de coche v2: un coche completo pasa', () => {
  const fichero = validateCarFile(ficheroCocheOk(), 'mx5');
  eq(fichero.car.id, 'mx5', 'id del coche');
  eq(fichero.car.silhouette, 'roadster', 'silueta');
});

test('fichero de coche v2: un id distinto lanza', () => {
  const err = lanza(() => validateCarFile(ficheroCocheOk(), 'otro'), 'id distinto');
  ok(err instanceof DataError, 'es DataError');
  ok(err.message.includes('"mx5"') && err.message.includes('"otro"'), 'el mensaje nombra los dos ids');
});

test('fichero de coche v2: una clave de más o sin silueta lanza', () => {
  const conExtra = ficheroCocheOk();
  conExtra.extra = true;
  lanza(() => validateCarFile(conExtra, 'mx5'), 'clave de más en el sobre');
  const sinSilueta = ficheroCocheOk();
  delete sinSilueta.car.silhouette;
  lanza(() => validateCarFile(sinSilueta, 'mx5'), 'sin silueta');
  const grupoMalo = ficheroCocheOk();
  grupoMalo.car.tips.otro = ['x'];
  lanza(() => validateCarFile(grupoMalo, 'mx5'), 'grupo de tips desconocido');
});

test('fichero de coche v2: el objeto car lleva exactamente las claves del contrato', () => {
  // B-4 de la revisión de seguridad 8: las claves son las de la v1 más
  // silhouette, ni una más ni una menos.
  const conExtra = ficheroCocheOk();
  conExtra.car.color = 'rojo';
  const err = lanza(() => validateCarFile(conExtra, 'mx5'), 'clave de más dentro de car');
  ok(err instanceof DataError, 'es DataError');
  for (const clave of ['id', 'name', 'category', 'license', 'drivetrain', 'powerHp',
    'weightKg', 'aero', 'abs', 'tc', 'summary', 'traits', 'tips', 'silhouette']) {
    const sinClave = ficheroCocheOk();
    delete sinClave.car[clave];
    lanza(() => validateCarFile(sinClave, 'mx5'), `sin ${clave}`);
  }
  validateCarFile(ficheroCocheOk(), 'mx5');
});

test('fichero de coche v2: una silueta mala o una categoría nueva válida', () => {
  const mala = ficheroCocheOk();
  mala.car.silhouette = 'avion';
  lanza(() => validateCarFile(mala, 'mx5'), 'silueta desconocida');
  const nueva = ficheroCocheOk();
  nueva.car.category = 'prototype';
  nueva.car.silhouette = 'prototype';
  eq(validateCarFile(nueva, 'mx5').car.category, 'prototype', 'prototipo');
});

// ---------- data.js: validateReference ----------

test('data: referencia válida pasa', () => {
  validateReference(referenciaOk());
});

test('data: source desconocido lanza', () => {
  const mal = referenciaOk();
  mal.source = 'otro';
  lanza(() => validateReference(mal), 'source');
});

test('data: generated con mes 13 lanza', () => {
  const mal = referenciaOk();
  mal.generated = '2026-13-01';
  lanza(() => validateReference(mal), 'mes 13');
});

test('data: season inválida lanza', () => {
  const mal = referenciaOk();
  mal.season = '2026S9';
  lanza(() => validateReference(mal), 'season');
});

test('data: licencia desconocida lanza', () => {
  const mal = referenciaOk();
  mal.entries[0].byLicense.X = celdaOk(170000, 169000, 0);
  lanza(() => validateReference(mal), 'licencia X');
});

test('data: división 11 lanza', () => {
  const mal = referenciaOk();
  mal.entries[0].byDivision['11'] = celdaOk(170000, 169000, 0);
  lanza(() => validateReference(mal), 'división 11');
});

test('data: p25 mayor que la mediana lanza', () => {
  const mal = referenciaOk();
  mal.entries[0].byLicense.R = celdaOk(170000, 175000, 0);
  lanza(() => validateReference(mal), 'p25 mayor');
});

test('data: mediana fuera de rango lanza', () => {
  const mal = referenciaOk();
  mal.entries[0].byLicense.R = celdaOk(100, 90, 0);
  lanza(() => validateReference(mal), 'mediana baja');
});

test('data: par circuito×coche repetido lanza', () => {
  const mal = referenciaOk();
  mal.entries.push(mal.entries[0]);
  lanza(() => validateReference(mal), 'par repetido');
});

test('data: nota con Markdown lanza', () => {
  const mal = referenciaOk();
  mal.note = 'Texto **con markdown**';
  lanza(() => validateReference(mal), 'nota con markdown');
});

// ---------- data.js: validateGlossary y marcas de glosario ----------

// Glosario sintético: 22 términos generados (el mínimo del contrato son 20)
// más dos con ids que usan las pruebas de marcas. Va ordenado por "term"
// según localeCompare('es').
function glosarioSintetico() {
  const terms = [];
  for (let i = 0; i < 22; i++) {
    const dos = String(i).padStart(2, '0');
    terms.push({
      id: `termino-${dos}`,
      term: `Término ${dos}`,
      short: `Definición corta del término ${dos}, en una sola frase.`,
      long: i % 2 === 0 ? [`Primer párrafo largo del término ${dos}.`] : [],
      see: i > 0 ? [`termino-${String(i - 1).padStart(2, '0')}`] : []
    });
  }
  terms.push({
    id: 'trail-braking',
    term: 'Trail braking',
    short: 'Frenar manteniendo algo de giro para cargar el eje delantero.',
    long: [],
    see: ['termino-21']
  });
  terms.push({
    id: 'trazada',
    term: 'Trazada',
    short: 'El camino que sigue el coche por la pista.',
    long: ['Párrafo largo de trazada.'],
    see: []
  });
  return { version: 1, terms };
}

test('glosario: el sintético válido pasa', () => {
  const g = validateGlossary(glosarioSintetico());
  eq(g.terms.length, 24, '24 términos');
});

test('glosario: version 2 lanza', () => {
  const mal = glosarioSintetico();
  mal.version = 2;
  lanza(() => validateGlossary(mal), 'version 2');
});

test('glosario: menos de 20 términos lanza', () => {
  const mal = glosarioSintetico();
  mal.terms = mal.terms.slice(0, 19);
  lanza(() => validateGlossary(mal), '19 términos');
});

test('glosario: id repetido lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].id = mal.terms[4].id;
  lanza(() => validateGlossary(mal), 'id repetido');
});

test('glosario: id con mayúsculas lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].id = 'Termino';
  lanza(() => validateGlossary(mal), 'id con mayúsculas');
});

test('glosario: term de más de 60 lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].term = 'x'.repeat(61);
  lanza(() => validateGlossary(mal), 'term largo');
});

test('glosario: short de más de 200 lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].short = 'x'.repeat(201);
  lanza(() => validateGlossary(mal), 'short largo');
});

test('glosario: long con 5 párrafos o párrafo de más de 400 lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[0].long = ['a', 'b', 'c', 'd', 'e'];
  lanza(() => validateGlossary(mal), '5 párrafos');
  const mal2 = glosarioSintetico();
  mal2.terms[0].long = ['x'.repeat(401)];
  lanza(() => validateGlossary(mal2), 'párrafo largo');
});

test('glosario: see con más de 6 ids lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].see = ['termino-00', 'termino-01', 'termino-02', 'termino-03', 'termino-04', 'termino-06', 'termino-07'];
  lanza(() => validateGlossary(mal), '7 sees');
});

test('glosario: see que apunta a un término que no existe lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].see = ['no-existe'];
  lanza(() => validateGlossary(mal), 'see desconocido');
});

test('glosario: términos desordenados lanza', () => {
  const mal = glosarioSintetico();
  const primero = mal.terms[0];
  mal.terms[0] = mal.terms[1];
  mal.terms[1] = primero;
  lanza(() => validateGlossary(mal), 'desordenados');
});

test('glosario: un término con marca [[ ]] lanza', () => {
  const mal = glosarioSintetico();
  mal.terms[5].short = 'Definición con [[marca|trazada]] dentro.';
  lanza(() => validateGlossary(mal), 'marca en el glosario');
});

test('glosario: long y see ausentes cuentan como listas vacías', () => {
  // data/glossary.json omite "long" en los términos sin detalle extra:
  // el contrato los define como listas de 0 a N, así que pasan.
  const glos = glosarioSintetico();
  delete glos.terms[3].long;
  delete glos.terms[3].see;
  const g = validateGlossary(glos);
  eq(g.terms.length, 24, 'pasa con 24 términos');
});

test('marcas: una marca válida pasa la validación con el glosario', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Frena con [[frenada degresiva|trail-braking]] antes del vértice.';
  data.circuits[0].generalTips[0] = 'Cuida la [[trazada|trazada]] de entrada.';
  validateCircuits(data, g);
  const coches = cochesOk();
  coches.cars[0].summary = 'Coche que perdona el [[trail-braking|trail-braking]].';
  validateCars(coches, g);
});

test('marcas: el límite de longitud cuenta solo el texto visible', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  // En bruto mide 124; visible, 112: debe pasar el límite de 120.
  data.circuits[0].summary = 'x'.repeat(110) + ' [[m|trazada]]';
  validateCircuits(data, g);
});

test('marcas: id que no está en el glosario lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Con [[subviraje|subviraje]] en las lentas.';
  const err = lanza(() => validateCircuits(data, g), 'id desconocido');
  ok(err instanceof DataError, 'es DataError');
});

test('marcas: "[[" suelto lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Frena [[ sin cerrar la marca.';
  lanza(() => validateCircuits(data, g), 'corchete suelto');
});

test('marcas: "|" fuera de marca lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Recta | boxes y curva.';
  lanza(() => validateCircuits(data, g), 'pipe suelto');
});

test('marcas: HTML dentro del texto visible lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].corners[0].apex = 'Mira <script>alert(1)</script> este vértice.';
  lanza(() => validateCircuits(data, g), 'script en el vértice');
});

// B-4 de la revisión de seguridad 6: el marcado sin «>» también se rechaza.

test('marcas: una etiqueta sin cerrar también lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].corners[0].apex = 'Mira <img src=x onerror=alert(1) este vértice.';
  lanza(() => validateCircuits(data, g), 'img sin cerrar');
  const coches = cochesOk();
  coches.cars[0].summary = 'Coche con <b fuerte en la entrada.';
  lanza(() => validateCars(coches, g), 'b sin cerrar');
});

test('marcas: un «<» suelto en texto plano sigue valiendo', () => {
  // Solo se rechaza el marcado: comparar distancias con «<» es texto normal.
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Curva < 50 m y [[trazada|trazada]] limpia.';
  validateCircuits(data, g);
});

// brake.marker también admite marcas de glosario (M-2 de la revisión 3).

test('marcas: brake.marker con una marca válida pasa', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].corners[0].brake.marker = 'Frena al cruzar la [[trazada|trazada]] de la derecha.';
  validateCircuits(data, g);
});

test('marcas: brake.marker con un id que no está en el glosario lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].corners[0].brake.marker = 'Frena en la [[curva lenta|no-existe]] de la izquierda.';
  const err = lanza(() => validateCircuits(data, g), 'marker id desconocido');
  ok(err instanceof DataError, 'es DataError');
});

test('marcas: brake.marker supera los 120 visibles lanza', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  // En bruto mide 133; visible, 121: supera el límite de 120.
  data.circuits[0].corners[0].brake.marker = 'x'.repeat(119) + ' [[m|trazada]]';
  lanza(() => validateCircuits(data, g), 'marker de más de 120 visibles');
});

// Nada de caracteres de control (C0 y DEL) en los textos: la observación
// de la revisión 3, cerrada tanto en reqString como en reqMarkedText.

test('textos: reqString rechaza los caracteres de control', () => {
  const data = circuitosV2Ok();
  data.circuits[0].name = 'Circuito\u0000de prueba';
  lanza(() => validateCircuits(data), 'name con NUL');
  const data2 = circuitosV2Ok();
  data2.circuits[0].country = 'País\u007f';
  lanza(() => validateCircuits(data2), 'country con DEL');
  const glos = glosarioSintetico();
  glos.terms[5].short = 'Definición con\rtorno de carro.';
  lanza(() => validateGlossary(glos), 'short con CR');
});

test('textos: reqMarkedText rechaza los caracteres de control', () => {
  const g = glosarioSintetico();
  const data = circuitosV2Ok();
  data.circuits[0].summary = 'Resumen con un tabulador\tdentro.';
  lanza(() => validateCircuits(data, g), 'summary con tabulador');
  const data2 = circuitosV2Ok();
  data2.circuits[0].corners[0].apex = 'Vértice con la marca [[\u0001mal|trazada]].';
  lanza(() => validateCircuits(data2, g), 'control dentro de la marca');
});

// ---------- data.js: crossing (MAPA-V2 A5) ----------

test('crossing: {sOver, sUnder} válidos pasan', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.crossing = { sOver: c.geometry.lengthM * 0.25, sUnder: c.geometry.lengthM * 0.75 };
  validateCircuits(data);
});

test('crossing: con cruce no se comprueba el sentido del área', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.direction = 'ccw'; // área positiva: sin cruce lanzaría
  c.crossing = { sOver: c.geometry.lengthM * 0.25, sUnder: c.geometry.lengthM * 0.75 };
  validateCircuits(data);
});

test('crossing: sOver fuera de [0, lengthM) lanza', () => {
  for (const malValor of [circuitosV2Ok().circuits[0].geometry.lengthM, -5]) {
    const data = circuitosV2Ok();
    data.circuits[0].crossing = { sOver: malValor, sUnder: 10 };
    lanza(() => validateCircuits(data), `sOver ${malValor}`);
  }
});

test('crossing: objeto incompleto o de tipo equivocado lanza', () => {
  const data = circuitosV2Ok();
  data.circuits[0].crossing = { sOver: 10 };
  lanza(() => validateCircuits(data), 'sin sUnder');
  const data2 = circuitosV2Ok();
  data2.circuits[0].crossing = 5;
  lanza(() => validateCircuits(data2), 'crossing número');
  const data3 = circuitosV2Ok();
  data3.circuits[0].crossing = { sOver: 'diez', sUnder: 10 };
  lanza(() => validateCircuits(data3), 'sOver texto');
});

// ---------- data.js: elevation (MAPA-V2 A6) ----------

// Desnivel estimado de 5 puntos repartidos por la vuelta, con el primer
// s en la meta y el resto creciendo por debajo de lengthM.
function elevacionOk(lengthM) {
  const points = [];
  for (let i = 0; i < 5; i++) {
    points.push({ s: Math.round((lengthM * i) / 5), z: i % 2 === 0 ? 12 : -8 });
  }
  return { estimate: true, points };
}

test('elevation: {estimate: true, points} válido pasa (z en los límites)', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[1].z = -300;
  c.elevation.points[2].z = 300;
  validateCircuits(data);
});

test('elevation: null pasa', () => {
  const data = circuitosV2Ok();
  data.circuits[0].elevation = null;
  validateCircuits(data);
});

test('elevation: campo ausente pasa (se trata como null)', () => {
  const data = circuitosV2Ok();
  ok(!('elevation' in data.circuits[0]), 'el fixture no lleva elevation');
  validateCircuits(data);
});

test('elevation: estimate false lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.estimate = false;
  lanza(() => validateCircuits(data), 'estimate false');
});

test('elevation: menos de 4 puntos lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points = c.elevation.points.slice(0, 3);
  lanza(() => validateCircuits(data), '3 puntos');
});

test('elevation: s desordenado lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[1].s = c.elevation.points[2].s;
  lanza(() => validateCircuits(data), 's repetido');
});

test('elevation: primer s distinto de 0 lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[0].s = 10;
  lanza(() => validateCircuits(data), 'primer s en 10');
});

test('elevation: s = lengthM lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[4].s = c.geometry.lengthM;
  lanza(() => validateCircuits(data), 'último s en lengthM exacto');
});

test('elevation: z = 301 lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[3].z = 301;
  lanza(() => validateCircuits(data), 'z 301');
});

test('elevation: NaN en s o en z lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.points[2].s = NaN;
  lanza(() => validateCircuits(data), 's NaN');
  const data2 = circuitosV2Ok();
  const c2 = data2.circuits[0];
  c2.elevation = elevacionOk(c2.geometry.lengthM);
  c2.elevation.points[2].z = NaN;
  lanza(() => validateCircuits(data2), 'z NaN');
});

test('elevation: una clave extra lanza', () => {
  const data = circuitosV2Ok();
  const c = data.circuits[0];
  c.elevation = elevacionOk(c.geometry.lengthM);
  c.elevation.source = 'lidar';
  lanza(() => validateCircuits(data), 'clave extra en elevation');
  const data2 = circuitosV2Ok();
  const c2 = data2.circuits[0];
  c2.elevation = elevacionOk(c2.geometry.lengthM);
  c2.elevation.points[1].pendiente = 3;
  lanza(() => validateCircuits(data2), 'clave extra en un punto');
});

test('elevation: tipo equivocado (número o lista) lanza', () => {
  const data = circuitosV2Ok();
  data.circuits[0].elevation = 5;
  lanza(() => validateCircuits(data), 'elevation número');
  const data2 = circuitosV2Ok();
  data2.circuits[0].elevation = [];
  lanza(() => validateCircuits(data2), 'elevation lista');
});

// ---------- glossary.js: richText ----------

test('richText: marca válida → texto y un enlace al glosario', () => {
  const g = glosarioSintetico();
  const frag = richText('Frena con [[frenada degresiva|trail-braking]] y sigue.', g);
  eq(frag.childNodes.length, 3, 'tres nodos');
  ok(frag.childNodes[0] instanceof Text, 'el primero es texto');
  ok(frag.childNodes[0].data === 'Frena con ', 'texto antes de la marca');
  const a = frag.childNodes[1];
  ok(a instanceof HTMLAnchorElement, 'el segundo es un enlace');
  eq(a.className, 'term-link', 'clase term-link');
  eq(a.getAttribute('href'), 'glosario.html#trail-braking', 'href al término');
  eq(a.textContent, 'frenada degresiva', 'texto visible de la marca');
  ok(frag.childNodes[2] instanceof Text, 'el tercero es texto');
  eq(frag.childNodes[2].data, ' y sigue.', 'texto después de la marca');
});

test('richText: sin marcas queda en un solo nodo de texto', () => {
  const frag = richText('Consejo sin términos enlazados.', glosarioSintetico());
  eq(frag.childNodes.length, 1, 'un nodo');
  ok(frag.childNodes[0] instanceof Text, 'de texto');
  eq(frag.childNodes[0].data, 'Consejo sin términos enlazados.', 'texto intacto');
});

test('richText: solo crea nodos de texto y enlaces', () => {
  const g = glosarioSintetico();
  const frag = richText('[[A|trail-braking]], [[B|trazada]] y [[C|trail-braking]].', g);
  for (const nodo of frag.childNodes) {
    ok(nodo instanceof Text || nodo instanceof HTMLAnchorElement,
      `el nodo ${nodo.nodeName} es texto o enlace`);
  }
  const enlaces = Array.from(frag.childNodes).filter((n) => n instanceof HTMLAnchorElement);
  eq(enlaces.length, 3, 'tres enlaces');
});

test('richText: id que no está en el glosario degrada a texto visible', () => {
  const frag = richText('Con [[subviraje|subviraje]] en las lentas.', glosarioSintetico());
  eq(frag.textContent, 'Con subviraje en las lentas.', 'solo el texto visible');
  for (const nodo of frag.childNodes) {
    ok(nodo instanceof Text, 'nada de enlaces ni etiquetas');
  }
  ok(!frag.textContent.includes('[['), 'sin corchetes sueltos');
});

test('richText: glosario null también degrada la marca', () => {
  const frag = richText('Con [[frenada|trail-braking]] a la vez.', null);
  eq(frag.textContent, 'Con frenada a la vez.', 'texto visible');
  eq(frag.childNodes.length, 3, 'sin crear enlaces');
});

test('richText: texto con <script> queda en un nodo de texto', () => {
  const frag = richText('Mira <script>alert(1)</script> esto.', glosarioSintetico());
  eq(frag.childNodes.length, 1, 'un nodo');
  ok(frag.childNodes[0] instanceof Text, 'solo texto: no se interpreta');
});

test('richText: entrada que no es texto devuelve un fragmento vacío', () => {
  eq(richText(null, glosarioSintetico()).childNodes.length, 0, 'null');
  eq(richText(undefined, null).childNodes.length, 0, 'undefined');
  eq(richText('', glosarioSintetico()).childNodes.length, 0, 'vacío');
  eq(richText(42, glosarioSintetico()).childNodes.length, 0, 'número');
});

// ---------- ui.js: idFromHash (enlace profundo del glosario) ----------

test('ui: idFromHash acepta un id de la lista blanca', () => {
  eq(ui.idFromHash('#trail-braking', ['trail-braking', 'abs']), 'trail-braking', 'id válido');
  eq(ui.idFromHash('#abs', ['trail-braking', 'abs']), 'abs', 'segundo id');
});

test('ui: idFromHash rechaza todo lo que no sea un id de la lista', () => {
  const ids = ['trail-braking', 'abs'];
  eq(ui.idFromHash('#no-existe', ids), null, 'fuera de la lista');
  eq(ui.idFromHash('#', ids), null, 'solo almohadilla');
  eq(ui.idFromHash('', ids), null, 'vacío');
  eq(ui.idFromHash('trail-braking', ids), null, 'sin almohadilla');
  eq(ui.idFromHash('#Trail-Braking', ids), null, 'mayúsculas');
  eq(ui.idFromHash('#<script>alert(1)</script>', ids), null, 'html inyectado');
  eq(ui.idFromHash('#' + 'a'.repeat(33), ids), null, 'más de 32 caracteres');
  eq(ui.idFromHash('#trail-braking', null), null, 'sin lista blanca');
  eq(ui.idFromHash(null, ids), null, 'hash null');
  eq(ui.idFromHash(42, ids), null, 'hash número');
});

// ---------- ui.js: nombre de view-transition (morph tarjeta → cabecera) ----------

test('ui: nombreTransicion deriva el nombre del id ya validado', () => {
  eq(ui.nombreTransicion('spa'), 'card-spa', 'circuito');
  eq(ui.nombreTransicion('mx5'), 'card-mx5', 'coche');
  eq(ui.nombreTransicion('m4-gt3'), 'card-m4-gt3', 'id con guion');
  eq(ui.nombreTransicion('1a'), 'card-1a', 'id que empieza por dígito');
  eq(ui.nombreTransicion('a'.repeat(32)), `card-${'a'.repeat(32)}`, '32 caracteres, el máximo');
});

test('ui: nombreTransicion rechaza lo que no es un id válido', () => {
  eq(ui.nombreTransicion(''), '', 'cadena vacía');
  eq(ui.nombreTransicion('Spa'), '', 'mayúsculas');
  eq(ui.nombreTransicion('spa spa'), '', 'espacio');
  eq(ui.nombreTransicion('a'.repeat(33)), '', 'más de 32 caracteres');
  eq(ui.nombreTransicion(null), '', 'null');
  eq(ui.nombreTransicion(42), '', 'número');
});

// ---------- ui.js: atajo de Mis tiempos a las referencias (M-6) ----------

test('ui: hrefReferencias solo construye el enlace con un id del índice', () => {
  const ids = ['spa', 'monza'];
  eq(ui.hrefReferencias('spa', ids), 'circuito.html?id=spa#comparar', 'id válido');
  eq(ui.hrefReferencias('monza', ids), 'circuito.html?id=monza#comparar', 'otro id');
  eq(ui.hrefReferencias('no-existe', ids), null, 'fuera de la lista blanca');
  eq(ui.hrefReferencias('Spa', ['Spa']), null, 'mayúsculas: no vale');
  eq(ui.hrefReferencias('../spa', ['../spa']), null, 'ruta manipulada');
  eq(ui.hrefReferencias('spa spa', ['spa spa']), null, 'espacio');
  eq(ui.hrefReferencias('', ['']), null, 'vacío');
  eq(ui.hrefReferencias(null, ids), null, 'null');
  eq(ui.hrefReferencias('spa', null), null, 'sin lista');
  eq(ui.hrefReferencias('spa', 'spa'), null, 'lista que no es un array');
});

test('ui: elegirCocheInicial prioriza ?car=, luego tu mejor vuelta', () => {
  const ids = ['mx5', 'm4-gt3'];
  eq(ui.elegirCocheInicial(ids, 'm4-gt3', 'mx5'), 'm4-gt3', 'el parámetro manda');
  eq(ui.elegirCocheInicial(ids, 'no-existe', 'mx5'), 'mx5', 'parámetro fuera: tu mejor vuelta');
  eq(ui.elegirCocheInicial(ids, null, 'no-existe'), 'mx5', 'sin pistas: el primero');
  eq(ui.elegirCocheInicial(ids, '', ''), 'mx5', 'valores vacíos: el primero');
  eq(ui.elegirCocheInicial([], 'mx5', 'm4-gt3'), '', 'lista vacía');
  eq(ui.elegirCocheInicial(null, 'mx5', 'm4-gt3'), '', 'sin lista');
});

// ---------- concordancia del resumen ----------

test('tests: el resumen concuerda el plural', () => {
  eq(resumenPruebas(185, 0), '185 pruebas, todo correcto.', 'sin fallos');
  eq(resumenPruebas(185, 1), '185 pruebas, 1 fallo.', 'un fallo');
  eq(resumenPruebas(187, 3), '187 pruebas, 3 fallos.', 'varios fallos');
  eq(resumenPruebas(1, 1), '1 prueba, 1 fallo.', 'una sola prueba');
});

test('tests: el aviso de fallos concuerda el plural', () => {
  eq(avisoFallos(1), 'Hay 1 prueba fallando. Revisa la lista.', 'un fallo');
  eq(avisoFallos(4), 'Hay 4 pruebas fallando. Revisa la lista.', 'varios fallos');
});

// ---------- storage.js (con respaldo y restauración) ----------

const CLAVE = 'irapp:v1';
let respaldo = null;
try {
  respaldo = window.localStorage.getItem(CLAVE);
} catch {
  respaldo = null;
}
try {
  window.localStorage.removeItem(CLAVE);
} catch {
  /* sin almacenamiento: los tests de storage fallarán sin romper la página */
}

test('storage: por defecto, sin alias y sin vueltas', () => {
  const data = loadUserData();
  eq(data.alias, '', 'alias vacío');
  eq(data.laps.length, 0, 'sin vueltas');
});

test('storage: guardar y leer el alias', () => {
  const res = setAlias('  Piloto de prueba  ');
  ok(res.ok, 'setAlias ok');
  eq(loadUserData().alias, 'Piloto de prueba', 'alias recortado');
});

test('storage: alias de más de 32 caracteres rechazado', () => {
  const res = setAlias('x'.repeat(33));
  ok(!res.ok, 'rechazado');
});

test('storage: addLap valida el circuito', () => {
  const res = addLap({ circuit: '', car: 'mx5', ms: 100000, date: '2026-12-03', note: '' });
  ok(!res.ok, 'circuito vacío rechazado');
});

test('storage: addLap valida el tiempo', () => {
  const res = addLap({ circuit: 'test', car: 'mx5', ms: 1000, date: '2026-12-03', note: '' });
  ok(!res.ok, 'tiempo fuera de rango');
});

test('storage: addLap valida la fecha', () => {
  const res = addLap({ circuit: 'test', car: 'mx5', ms: 100000, date: '03-12-2026', note: '' });
  ok(!res.ok, 'fecha inválida');
});

test('storage: guardar, mejor vuelta y lapsFor', () => {
  const r1 = addLap({ circuit: 'test', car: 'mx5', ms: 105000, date: '2026-12-01', note: 'uno' });
  const r2 = addLap({ circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-02', note: 'dos' });
  ok(r1.ok && r2.ok, 'las dos vueltas se guardan');
  ok(typeof r1.lap.id === 'string' && r1.lap.id.length > 10, 'id generado');
  const mejor = bestLap('test', 'mx5');
  eq(mejor.ms, 100000, 'la mejor es la más rápida');
  const vueltas = lapsFor('test');
  eq(vueltas.length, 2, 'dos vueltas');
  eq(vueltas[0].ms, 100000, 'ordenadas por tiempo');
});

test('storage: deleteLap borra la vuelta', () => {
  const mejor = bestLap('test', 'mx5');
  ok(deleteLap(mejor.id), 'borrada');
  eq(lapsFor('test').length, 1, 'queda una');
});

test('storage: datos corruptos devuelven los valores por defecto', () => {
  try {
    window.localStorage.setItem(CLAVE, '{esto no es json');
  } catch {
    return;
  }
  const data = loadUserData();
  eq(data.alias, '', 'alias por defecto');
  eq(data.laps.length, 0, 'vueltas por defecto');
});

test('storage: envoltorio con versión incorrecta devuelve defectos', () => {
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({ v: 99, alias: 'x', laps: [{}] }));
  } catch {
    return;
  }
  const data = loadUserData();
  eq(data.alias, '', 'alias por defecto');
  eq(data.laps.length, 0, 'vueltas por defecto');
});

test('storage: vueltas sueltas inválidas se descartan', () => {
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({
      v: 1,
      alias: 'ok',
      laps: [
        { id: '123e4567-e89b-42d3-a456-426614174000', circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'bien' },
        { id: 'b', circuit: 'test', car: 'mx5', ms: 'rápido', date: '2026-12-03', note: 'mal' },
        { id: 123, circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'también mal' }
      ]
    }));
  } catch {
    return;
  }
  const data = loadUserData();
  eq(data.laps.length, 1, 'solo la vuelta válida');
});

test('storage: el id de cada vuelta debe ser un UUID', () => {
  const uuid = '123e4567-e89b-42d3-a456-426614174000';
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({
      v: 1,
      alias: 'ok',
      laps: [
        { id: uuid, circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'uuid de verdad' },
        { id: 'casi-uuid', circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'no es uuid' },
        { id: '123e4567-e89b-12d3-a456-426614174000', circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'version 1' },
        { id: '123E4567-E89B-42D3-A456-426614174000', circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'mayúsculas' },
        { id: '123e4567e89b42d3a45642661417400g', circuit: 'test', car: 'mx5', ms: 100000, date: '2026-12-03', note: 'sin guiones' }
      ]
    }));
  } catch {
    return;
  }
  const data = loadUserData();
  eq(data.laps.length, 1, 'solo la vuelta con uuid');
  eq(data.laps[0].id, uuid, 'se conserva el uuid');
});

test('storage: addLap genera un id uuid que sobrevive al releer', () => {
  clearAll();
  const r = addLap({ circuit: 'test', car: 'mx5', ms: 95000, date: '2026-12-03', note: 'ida y vuelta' });
  ok(r.ok, 'guardada');
  const data = loadUserData();
  eq(data.laps.length, 1, 'releida');
  eq(data.laps[0].id, r.lap.id, 'mismo id');
});

test('storage: clearAll deja el almacenamiento vacío', () => {
  clearAll();
  eq(loadUserData().laps.length, 0, 'sin vueltas');
});

test('storage: la clase de coche elegida se guarda y se valida', () => {
  clearAll();
  eq(getClaseCircuito(), '', 'sin clase al principio');
  const bien = setClaseCircuito('gt3');
  ok(bien.ok, 'gt3 se guarda');
  eq(getClaseCircuito(), 'gt3', 'se lee');
  const malo = setClaseCircuito('lmp');
  ok(!malo.ok, 'una clase fuera de la lista se rechaza');
  eq(getClaseCircuito(), 'gt3', 'la buena no se pisa');
  eq(setClaseCircuito(7).ok, false, 'un número no es una clase');
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({
      v: 1, alias: '', laps: [], claseCircuito: 'no-existe'
    }));
  } catch {
    return;
  }
  eq(getClaseCircuito(), '', 'una clase corrupta se descarta');
  window.localStorage.setItem(CLAVE, JSON.stringify({
    v: 1, alias: '', laps: [], claseCircuito: 'gt4'
  }));
  eq(getClaseCircuito(), 'gt4', 'una clase válida se conserva');
  clearAll();
});

// Restaurar los datos del usuario.
try {
  if (respaldo === null) window.localStorage.removeItem(CLAVE);
  else window.localStorage.setItem(CLAVE, respaldo);
} catch {
  /* nada más que hacer */
}

// ---------- compare.js ----------

const entradaRef = {
  byLicense: {
    P: { median: 160000, p25: 159000, n: 0 },
    B: { median: 169000, p25: 168000, n: 0 },
    R: { median: 171500, p25: 169800, n: 0 }
  },
  byDivision: {
    '1': { median: 165000, p25: 164000, n: 0 },
    '5': { median: 170000, p25: 169000, n: 0 }
  }
};

test('compare: nivel con vuelta entre B y R', () => {
  const cmp = compareLap(170000, entradaRef);
  eq(cmp.level.license, 'R', 'licencia R');
  eq(cmp.level.division, '5', 'división 5');
});

test('compare: más rápido que todos da P y división 1', () => {
  const cmp = compareLap(150000, entradaRef);
  eq(cmp.level.license, 'P', 'licencia P');
  eq(cmp.level.division, '1', 'división 1');
});

test('compare: más lento que todo da level null', () => {
  const cmp = compareLap(200000, entradaRef);
  eq(cmp.level, null, 'sin nivel');
});

test('compare: delta contra la mediana', () => {
  const cmp = compareLap(170000, entradaRef);
  const filaR = cmp.byLicense.find((r) => r.key === 'R');
  eq(filaR.delta, -1500, 'delta R');
  const filaB = cmp.byLicense.find((r) => r.key === 'B');
  eq(filaB.delta, 1000, 'delta B');
});

test('compare: sin entrada devuelve listas vacías', () => {
  const cmp = compareLap(170000, null);
  eq(cmp.byLicense.length, 0, 'sin licencias');
  eq(cmp.level, null, 'sin nivel');
});

// ---------- track-geometry.js ----------

test('geometría: cleanCenterline quita duplicados y tramos de menos de 1 m', () => {
  const limpios = cleanCenterline([[0, 0], [0, 0], [1, 0], [1.5, 0], [10, 0], [10, 5]]);
  eq(limpios.length, 4, 'puntos');
  eq(limpios[1][0], 1, 'el punto a 1 m exacto se conserva');
  eq(limpios[2][0], 10, 'el punto a 0,5 m se salta');
});

test('geometría: cleanCenterline abre el cierre accidental', () => {
  const limpios = cleanCenterline([[0, 0], [5, 0], [5, 5], [0.5, 0]]);
  eq(limpios.length, 3, 'sin el último, que repetía al primero');
});

test('geometría: chaikin mantiene el cierre y no sale del bbox', () => {
  const suaves = chaikin([[0, 0], [10, 0], [10, 10], [0, 10]], 2);
  eq(suaves.length, 16, 'dos pasos duplican dos veces');
  for (const p of suaves) {
    ok(p[0] >= -1e-6 && p[0] <= 10 + 1e-6, 'x dentro del bbox + 1e-6');
    ok(p[1] >= -1e-6 && p[1] <= 10 + 1e-6, 'y dentro del bbox + 1e-6');
  }
  // Sigue siendo un anillo: sin puntos repetidos consecutivos (cierre implícito).
  for (let i = 0; i < suaves.length; i++) {
    const a = suaves[i];
    const b = suaves[(i + 1) % suaves.length];
    ok(Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9, 'sin puntos repetidos');
  }
});

test('geometría: resampleByDistance espacia uniforme y conserva la longitud', () => {
  const ovalo = puntosOvalo(0, 0, 200, 60, 5);
  const { pts, s, lengthM } = resampleByDistance(ovalo, 4);
  ok(lengthM > 700 && lengthM < 850, `longitud razonable (${lengthM.toFixed(1)} m)`);
  const paso = s[1];
  for (let i = 1; i < s.length; i++) {
    ok(Math.abs(s[i] - i * paso) < 1e-6, `espaciado uniforme en s[${i}]`);
  }
  ok(Math.abs(perimetro(pts) - lengthM) / lengthM <= 0.01, 'longitud dentro del ±1 %');
  eq(pts[0][0], ovalo[0][0], 'arranca en points[0]');
  eq(pts[0][1], ovalo[0][1], 'arranca en points[0]');
});

test('geometría: leftNormals sobre un círculo apuntan todas hacia fuera', () => {
  const centro = [100, 100];
  const pts = puntosCirculo(100, 100, 50, 40);
  const nrms = leftNormals(pts);
  for (let i = 0; i < pts.length; i++) {
    const radialX = pts[i][0] - centro[0];
    const radialY = pts[i][1] - centro[1];
    ok(nrms[i][0] * radialX + nrms[i][1] * radialY > 0, `la normal ${i} mira hacia fuera`);
  }
});

test('geometría: offsetMax recorta en horquilla y vale widthM/2 en recta', () => {
  // Horquilla de radio 6 m con pista de 12: el límite baja de 6 m.
  const horquilla = puntosCirculo(0, 0, 6, 10);
  const limites = offsetMax(horquilla, leftNormals(horquilla), 12);
  for (let i = 0; i < limites.length; i++) {
    ok(limites[i] > 0 && limites[i] < 6, `límite ${i} por debajo de widthM/2`);
  }
  // En recta (bucle degenerado: solo el interior estricto, sin la costura
  // de envoltura de los extremos, que sí se recorta con Δφ = π).
  const recta = [];
  for (let i = 0; i < 8; i++) recta.push([i * 10, 0]);
  const limitesRecta = offsetMax(recta, leftNormals(recta), 12);
  for (let i = 2; i <= 5; i++) {
    eq(limitesRecta[i], 6, `en recta el límite ${i} vale widthM/2`);
  }
});

test('geometría: offsetPoints en recta da bordes paralelos a ±widthM/2', () => {
  const recta = [];
  for (let i = 0; i < 10; i++) recta.push([i * 10, 0]);
  const nrms = leftNormals(recta);
  const izq = offsetPoints(recta, nrms, new Array(10).fill(6));
  const der = offsetPoints(recta, nrms, new Array(10).fill(-6));
  for (let i = 1; i < 9; i++) {
    eq(izq[i][1], -6, 'borde izquierdo a +6 al norte del eje');
    eq(der[i][1], 6, 'borde derecho a 6 al sur del eje');
    eq(izq[i][0], recta[i][0], 'sin deriva longitudinal');
  }
});

test('geometría: fitTransform encaja todo con escala uniforme', () => {
  const ovalo = puntosOvalo(0, 0, 200, 60, 5);
  const W = 800;
  const H = 600;
  const pad = 34;
  const vista = fitTransform(ovalo, [1, 0], W, H, pad);
  ok(vista.scale > 0, 'escala positiva');
  for (const p of ovalo) {
    const q = toScreen(vista, p[0], p[1]);
    ok(q[0] >= pad - 1e-6 && q[0] <= W - pad + 1e-6, 'x en [pad, W−pad]');
    ok(q[1] >= pad - 1e-6 && q[1] <= H - pad + 1e-6, 'y en [pad, H−pad]');
  }
  const o = toScreen(vista, 0, 0);
  const ex = toScreen(vista, 10, 0);
  const ey = toScreen(vista, 0, 10);
  const sx = Math.hypot(ex[0] - o[0], ex[1] - o[1]) / 10;
  const sy = Math.hypot(ey[0] - o[0], ey[1] - o[1]) / 10;
  ok(Math.abs(sx - sy) < 1e-9, 'escala uniforme (sx = sy)');
  ok(Math.abs(sx - vista.scale) < 1e-9, 'la escala medida es la del encaje');
});

// Suzuka es un ocho muy ancho: en la figura 4:3 la escala la limita el ancho y
// sobran dos bandas vacías arriba y abajo. Tienen que medir lo mismo: el
// encaje centra el bbox girado en los dos ejes, también cuando la tangente de
// meta obliga a girar π (vista espejada).
test('geometría: fitTransform centra un bbox ancho en un recuadro alto', () => {
  const medioAncho = 800; // bbox de 1600 × 120 m
  const medioAlto = 60;
  const puntos = [
    [-medioAncho, -medioAlto],
    [medioAncho, -medioAlto],
    [medioAncho, medioAlto],
    [-medioAncho, medioAlto]
  ];
  const W = 420;
  const H = 900;
  const pad = 48;
  const vista = fitTransform(puntos, [1, 0], W, H, pad);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of puntos) {
    const q = toScreen(vista, p[0], p[1]);
    if (q[0] < minX) minX = q[0];
    if (q[0] > maxX) maxX = q[0];
    if (q[1] < minY) minY = q[1];
    if (q[1] > maxY) maxY = q[1];
  }
  // La escala la limita el ancho: se llena el ancho útil y el margen lateral
  // es exactamente pad.
  ok(Math.abs(minX - pad) < 1e-6 && Math.abs((W - maxX) - pad) < 1e-6,
    'márgenes laterales iguales a pad');
  ok(Math.abs((maxX - minX) - (W - 2 * pad)) < 1e-6, 'llena el ancho útil');
  // En vertical sobran bandas: el centro del bbox cae en H/2 y los dos
  // márgenes (arriba y abajo) son iguales, no uno el doble del otro.
  ok(Math.abs((minY + maxY) / 2 - H / 2) < 1e-9,
    `centro vertical en H/2 (${(minY + maxY) / 2} contra ${H / 2})`);
  ok(Math.abs(minY - (H - maxY)) < 1e-9,
    `margen arriba (${minY}) igual al de abajo (${H - maxY})`);
  ok(minY > pad + 1, `banda vacía arriba (${minY} px) y abajo (${H - maxY} px)`);
  // Giro de π por la tangente de meta: el centrado no cambia.
  const girada = fitTransform(puntos, [-1, 0], W, H, pad);
  let minYgirada = Infinity;
  let maxYgirada = -Infinity;
  for (const p of puntos) {
    const q = toScreen(girada, p[0], p[1]);
    if (q[1] < minYgirada) minYgirada = q[1];
    if (q[1] > maxYgirada) maxYgirada = q[1];
  }
  ok(Math.abs(minYgirada - (H - maxYgirada)) < 1e-9,
    'también centrado con la vista girada π');
});

test('geometría: buildTrack compone el Track completo', () => {
  const track = buildTrack(circuitoCircular(60, 12, 94, 0));
  eq(track.RS, 4, 'RS');
  eq(track.widthM, 12, 'widthM');
  ok(track.lengthM > 370 && track.lengthM < 385, 'lengthM canónico');
  eq(track.pts.length, track.left.length, 'borde izquierdo del mismo tamaño');
  eq(track.pts.length, track.right.length, 'borde derecho del mismo tamaño');
  eq(track.pts.length, track.s.length, 's del mismo tamaño');
  ok(Array.isArray(track.linePts) && track.linePts.length > 0, 'trazada muestreada');
  eq(track.startFinishS, 0, 'meta en s=0');
});

test('geometría: pointAtS(0) es points[0] y s envuelve', () => {
  const track = buildTrack(circuitoCircular(60, 12, 94, 0));
  const p0 = pointAtS(track, 0);
  eq(p0[0], track.pts[0][0], 'x');
  eq(p0[1], track.pts[0][1], 'y');
  const pVuelta = pointAtS(track, track.lengthM + 1);
  const p1 = pointAtS(track, 1);
  ok(Math.abs(pVuelta[0] - p1[0]) < 1e-9 && Math.abs(pVuelta[1] - p1[1]) < 1e-9, 's envuelve');
});

test('geometría: edgePointAtS toca los dos bordes', () => {
  const track = buildTrack(circuitoCircular(60, 12, 94, 0));
  for (let s = 0; s < track.lengthM; s += 13) {
    const pc = pointAtS(track, s);
    const pl = edgePointAtS(track, s, 'left');
    const pr = edgePointAtS(track, s, 'right');
    const dl = Math.hypot(pl[0] - pc[0], pl[1] - pc[1]);
    const dr = Math.hypot(pr[0] - pc[0], pr[1] - pc[1]);
    ok(Math.abs(dl - 6) < 0.2, 'borde izquierdo a widthM/2');
    ok(Math.abs(dr - 6) < 0.2, 'borde derecho a widthM/2');
  }
});

test('geometría: linePointAtS con offset ±1 va al borde sin pasarse', () => {
  // Desde prueba-5 la trazada comparte rejilla y fase con el eje (una
  // muestra por vértice pts[j], en s = j·lengthM/n). Entre muestras,
  // punto del eje y punto de la trazada son la misma combinación convexa
  // de dos vértices que solo difieren en el offset lateral:
  // P_a − P_l = (1−u)·off_j·N_j + u·off_{j+1}·N_{j+1}, con |off| ≤ mitad
  // (clamp anti-pliegues incluido) y normales unitarias, así que la
  // distancia nunca pasa de mitad por convexidad, en cualquier anillo.
  // Con ±1 sin clamp, los vértices de la trazada SON los del borde
  // (left/right). El margen de 0,001 m solo cubre el ruido de coma flotante
  // y la microirregularidad del anillo: un desbordamiento real (offset
  // mal escalado, clamp roto) sería de metros, no de milímetros, y una
  // trazada caída al eje la caza el mínimo (d ≥ 5,5).
  for (const offsetFijo of [1, -1]) {
    const track = buildTrack(circuitoCircular(60, 12, 94, offsetFijo));
    const mitad = track.widthM / 2;
    const limite = mitad + 0.001;
    let maxD = 0;
    let minD = Infinity;
    for (let s = 0; s < track.lengthM; s += 0.25) {
      const pl = linePointAtS(track, s);
      const pc = pointAtS(track, s);
      const d = Math.hypot(pl[0] - pc[0], pl[1] - pc[1]);
      if (d > maxD) maxD = d;
      if (d < minD) minD = d;
    }
    const signo = offsetFijo === 1 ? '+1' : '-1';
    ok(maxD <= limite,
      `offset ${signo}: distancia al eje ≤ widthM/2 (máx ${maxD.toFixed(3)} m, límite ${limite.toFixed(3)} m)`);
    ok(minD >= 5.5,
      `offset ${signo}: pegado al borde (mín ${minD.toFixed(3)} m, máx ${maxD.toFixed(3)} m)`);
  }
});

test('geometría: linePointAtS con clamp en horquilla no pasa de widthM/2', () => {
  const track = buildTrack(circuitoCircular(6, 12, 37, 1));
  ok(track.offsetMax[0] < 6, 'el límite anti-pliegues está activo');
  let maxDist = 0;
  for (let s = 0; s < track.lengthM; s += 0.5) {
    const pl = linePointAtS(track, s);
    const pc = pointAtS(track, s);
    maxDist = Math.max(maxDist, Math.hypot(pl[0] - pc[0], pl[1] - pc[1]));
  }
  ok(maxDist <= 6 + 1e-6, 'como mucho widthM/2 + ε');
  ok(maxDist < 5.9, 'y algo menos: el clamp recoge el pliegue');
});

// ---------- track-canvas.js / track-map.js: pintado, puente y vista previa ----------
// El canvas no está en la lista blanca de dom.js (los canvas los pone el
// HTML), así que estos tests lo crean con createElement.

function modeloDePintado(circuito, crossing) {
  const track = buildTrack(circuito);
  return {
    ...track,
    corners: circuito.corners,
    zones: Array.isArray(circuito.zones) ? circuito.zones : [],
    crossing
  };
}

function pintarYCuentar(model, view, W, H) {
  const cnv = document.createElement('canvas');
  cnv.width = W;
  cnv.height = H;
  const ctx = cnv.getContext('2d');
  if (ctx === null) return -1; // sin Canvas 2D: el test se salta abajo
  paintBase(ctx, model, view, { 'racing-line': true, 'brake-zones': true }, readPalette(), null);
  let pintados = 0;
  const datos = ctx.getImageData(0, 0, W, H).data;
  for (let i = 3; i < datos.length; i += 4) {
    if (datos[i] !== 0) pintados++;
  }
  return pintados;
}

test('mapa: el puente (A5) se pinta encima y añade píxeles de sombra y borde', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const todos = [];
  for (const arr of [track.pts, track.left, track.right]) {
    for (const p of arr) todos.push(p);
  }
  const W = 320;
  const H = 240;
  const view = fitTransform(todos, [1, 0], W, H, 34);

  const sinPuente = pintarYCuentar(modeloDePintado(circuito, null), view, W, H);
  const conPuente = pintarYCuentar(
    modeloDePintado(circuito, { sOver: track.lengthM * 0.25, sUnder: track.lengthM * 0.75 }),
    view, W, H);
  if (sinPuente < 0 || conPuente < 0) return; // navegador sin Canvas 2D
  ok(sinPuente > 500, `la base pinta la pista (${sinPuente} px con alfa)`);
  ok(conPuente > sinPuente, `el puente añade sombra y borde (${conPuente} > ${sinPuente})`);
});

test('mapa: un crossing que no es objeto no rompe el pintado', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const todos = [];
  for (const arr of [track.pts, track.left, track.right]) {
    for (const p of arr) todos.push(p);
  }
  const W = 320;
  const H = 240;
  const view = fitTransform(todos, [1, 0], W, H, 34);
  const pintados = pintarYCuentar(modeloDePintado(circuito, 5), view, W, H);
  if (pintados < 0) return;
  ok(pintados > 500, 'pinta la pista igual y no lanza');
});

// Una zona gigante de gas no se pinta como banda (las bandas se quitaron el
// 04-12-2026) ni colorea ya la trazada (decisión del 04-12-2026: el gas a
// fondo se queda blanco). Se comprueba que no dispara el número de trazos
// aunque cubra los ~30 km del circuito máximo.
test('mapa: una zona de gas gigante no añade trazos a la trazada', () => {
  // Circuito circular de ~30 km: el máximo que admite la validación.
  const circuito = circuitoCircular(4775, 12, 720, 0);
  const track = buildTrack(circuito);
  ok(track.lengthM > 29000 && track.lengthM < 31000, `circuito de ~30 km (${Math.round(track.lengthM)} m)`);
  const todos = [];
  for (const arr of [track.pts, track.left, track.right]) {
    for (const p of arr) todos.push(p);
  }
  const W = 320;
  const H = 240;
  const view = fitTransform(todos, [1, 0], W, H, 34);
  const cnv = document.createElement('canvas');
  cnv.width = W;
  cnv.height = H;
  const ctx = cnv.getContext('2d');
  if (ctx === null) return; // sin Canvas 2D: el test se salta
  let trazos = 0;
  const strokeOriginal = ctx.stroke;
  ctx.stroke = function (...args) {
    trazos += 1;
    return strokeOriginal.apply(ctx, args);
  };
  const model = {
    ...track,
    corners: [],
    zones: [{ type: 'throttle', intensity: 'strong', sFrom: 10, sTo: track.lengthM - 10 }],
    crossing: null
  };
  paintBase(ctx, model, view, { 'racing-line': true, 'brake-zones': true }, readPalette(), null);
  // Rejilla, base de la trazada y la meta: el gas a fondo ya no añade trazo.
  ok(trazos <= 8, `sin bandas por zona: ${trazos} trazos en total`);
});

// La trazada es la capa de datos del mapa: base blanca y encima cada tramo
// con su color y su forma. Se capturan los trazos de paintBase y se buscan
// por grosor, color y patrón de guiones. Los guiones escalan con el grosor y
// tienen un mínimo en píxeles de pantalla (UX A2): 2,5 px para el tramo corto
// de «solo levantar» y 3 px para el resto.

// Canvas de 320 × 240 (L = 240). El asfalto queda en su mínimo (12 px) y la
// trazada mide 5,4 px; el factor de guiones es 5,4 / 4 = 1,35.
// `vista` es opcional: los tests de color usan una escala diminuta para no
// dibujar una pista enorme; el de la frenada corta usa el encaje real.
function guionTrazada(valor, factor) {
  return Math.max(valor < 3 ? 2.5 : 3, valor * factor);
}

function trazosDeTrazada(model, capas, vista) {
  const W = 320;
  const H = 240;
  const cnv = document.createElement('canvas');
  cnv.width = W;
  cnv.height = H;
  const ctx = cnv.getContext('2d');
  if (ctx === null) return null; // sin Canvas 2D: el test se salta
  const paleta = readPalette();
  const view = vista || { scale: 0.0001, angle: 0, dx: W / 2, dy: H / 2, z: 1 };
  const trazos = [];
  let ultimoDash = [];
  const setDashOriginal = ctx.setLineDash;
  ctx.setLineDash = function (segmentos) {
    ultimoDash = Array.isArray(segmentos) ? segmentos.slice() : [];
    setDashOriginal.call(ctx, segmentos);
  };
  const strokeOriginal = ctx.stroke;
  ctx.stroke = function (...args) {
    trazos.push({
      ancho: this.lineWidth,
      dash: ultimoDash.slice(),
      estilo: this.strokeStyle,
      cap: this.lineCap
    });
    return strokeOriginal.apply(ctx, args);
  };
  paintBase(ctx, model, view, capas, paleta, null);
  // Normaliza los colores y el grosor por la misma vía que el canvas: el
  // navegador puede devolver «rgba(...)» o «rgb(...)» para el mismo token y
  // guardar el grosor redondeado (float32), que no coincide exacto con el
  // double de la fórmula. Comparar contra el valor normalizado evita falsos
  // negativos en los contadores por grosor.
  const sonda = document.createElement('canvas').getContext('2d');
  const colorToken = (nombre) => {
    if (!sonda) return rgba(paleta[nombre], 1);
    sonda.strokeStyle = rgba(paleta[nombre], 1);
    return sonda.strokeStyle;
  };
  const anchoToken = (valor) => {
    if (!sonda) return valor;
    sonda.lineWidth = valor;
    return sonda.lineWidth;
  };
  return { trazos, paleta, colorToken, anchoToken };
}

test('mapa: la trazada se colorea por tramos sobre una base blanca', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const base = circuito.corners[1];
  const desde = base.brake.sFrom;
  const hasta = base.brake.sTo;
  const model = {
    ...track,
    corners: [{
      ...base,
      brake: { intensity: 'light', sFrom: desde, sTo: hasta, marker: '' }
    }],
    zones: [{ type: 'relief', intensity: 'medium', sFrom: hasta + 40, sTo: hasta + 120 }],
    crossing: null
  };
  const captura = trazosDeTrazada(model, { 'racing-line': true, 'brake-zones': true });
  if (!captura) return;
  const anchoBase = grosorTrazada(12);
  const ancho = captura.anchoToken(anchoBase);
  const lineas = captura.trazos.filter((t) => Math.abs(t.ancho - ancho) < 1e-9);
  const factor = anchoBase / 4;
  const color = captura.colorToken;
  const blanca = lineas.filter((t) => t.estilo === color('line'));
  const ligera = lineas.filter((t) => t.estilo === color('brakeLight')
    && t.dash.length === 2
    && Math.abs(t.dash[0] - guionTrazada(12, factor)) < 1e-9
    && Math.abs(t.dash[1] - guionTrazada(5, factor)) < 1e-9);
  const alivio = lineas.filter((t) => t.estilo === color('relief')
    && t.dash.length === 2
    && Math.abs(t.dash[0] - guionTrazada(6, factor)) < 1e-9
    && Math.abs(t.dash[1] - guionTrazada(4, factor)) < 1e-9);
  ok(blanca.length >= 1, `la base blanca se pinta (${blanca.length} trazos)`);
  ok(ligera.length === 1, `la frenada ligera va en amarillo a trazos escalados 12/5 (${ligera.length})`);
  ok(alivio.length === 1, `el alivio va en verde a trazos escalados 6/4 (${alivio.length})`);
});

test('mapa: sin colorear, la trazada se queda toda blanca', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const base = circuito.corners[1];
  const model = {
    ...track,
    corners: [{
      ...base,
      brake: { intensity: 'heavy', sFrom: base.brake.sFrom, sTo: base.brake.sTo, marker: '' }
    }],
    zones: [],
    crossing: null
  };
  const captura = trazosDeTrazada(model, { 'racing-line': true, 'brake-zones': false });
  if (!captura) return;
  const ancho = captura.anchoToken(grosorTrazada(12));
  const lineas = captura.trazos.filter((t) => Math.abs(t.ancho - ancho) < 1e-9);
  ok(lineas.length === 1, `solo la base (${lineas.length} trazos)`);
  eq(lineas[0].estilo, captura.colorToken('line'), 'la base es --map-line');
  eq(lineas[0].dash.length, 0, 'continua');
});

test('mapa: el gas a fondo no se colorea y se queda como el tramo sin zona', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const base = circuito.corners[1];
  const model = {
    ...track,
    corners: [{
      ...base,
      brake: { intensity: 'none', sFrom: 0, sTo: 0, marker: '' }
    }],
    zones: [{ type: 'throttle', intensity: 'strong', sFrom: 10, sTo: track.lengthM - 10 }],
    crossing: null
  };
  const captura = trazosDeTrazada(model, { 'racing-line': true, 'brake-zones': true });
  if (!captura) return;
  const ancho = captura.anchoToken(grosorTrazada(12));
  const lineas = captura.trazos.filter((t) => Math.abs(t.ancho - ancho) < 1e-9);
  ok(lineas.length === 1, `solo la base blanca (${lineas.length} trazos)`);
  eq(lineas[0].estilo, captura.colorToken('line'), 'la base es --map-line');
});

test('mapa: cada estado de la trazada tiene su color y su forma', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const franja = (intensidad, a, b) => ({
    id: intensidad,
    brake: { intensity: intensidad, sFrom: a, sTo: b, marker: '' }
  });
  const model = {
    ...track,
    corners: [
      franja('heavy', 0, 50),
      franja('medium', 60, 110),
      franja('light', 120, 170),
      franja('lift', 180, 230)
    ],
    zones: [
      { type: 'throttle', intensity: 'strong', sFrom: 240, sTo: 290 },
      { type: 'relief', intensity: 'mild', sFrom: 300, sTo: 350 }
    ],
    crossing: null
  };
  const captura = trazosDeTrazada(model, { 'racing-line': true, 'brake-zones': true });
  if (!captura) return;
  const anchoBase = grosorTrazada(12);
  const ancho = captura.anchoToken(anchoBase);
  const factor = anchoBase / 4;
  const lineas = captura.trazos.filter((t) => Math.abs(t.ancho - ancho) < 1e-9);
  const color = captura.colorToken;
  const cuenta = (nombre, dash) => lineas.filter((t) => t.estilo === color(nombre)
    && t.dash.length === dash.length
    && dash.every((v, i) => Math.abs(t.dash[i] - v) < 1e-9)).length;
  ok(cuenta('brakeHard', []) >= 1, 'frenada fuerte: sólida --map-brake-hard');
  ok(cuenta('brakeMid', []) >= 1, 'frenada media: sólida --map-brake-mid');
  eq(cuenta('brakeLight', [guionTrazada(12, factor), guionTrazada(5, factor)]), 1,
    'frenada ligera: 12/5 en --map-brake-light');
  eq(cuenta('lift', [guionTrazada(1, factor), guionTrazada(5, factor)]), 1,
    'solo levantar: puntos 1/5 con mínimo de 2,5 px');
  const levantar = lineas.filter((t) => t.estilo === color('lift')
    && t.dash.length === 2
    && Math.abs(t.dash[0] - guionTrazada(1, factor)) < 1e-9
    && Math.abs(t.dash[1] - guionTrazada(5, factor)) < 1e-9);
  ok(levantar.length === 1 && levantar[0].cap === 'round',
    'solo levantar se pinta con extremos redondos (puntos)');
  eq(cuenta('gas', []), 0, 'gas a fondo: ya no se colorea');
  eq(cuenta('relief', [guionTrazada(6, factor), guionTrazada(4, factor)]), 1,
    'alivio: 6/4 con mínimo en pantalla');
  ok(lineas.some((t) => t.estilo === color('line')), 'a fondo y sin zona: blanco --map-line');
});

test('mapa: la tabla de estilos de la trazada es pública para la leyenda', () => {
  eq(ESTILO_TRAZADA.lift.dash.join('/'), '1/5', 'solo levantar: 1/5');
  eq(ESTILO_TRAZADA.lift.cap, 'round', 'solo levantar se remata con puntos');
  eq(ESTILO_TRAZADA.brakeLight.color, 'brakeLight', 'frenada ligera: --map-brake-light');
  eq(ESTILO_TRAZADA.brakeLight.dash.join('/'), '12/5', 'frenada ligera: 12/5');
  eq(ESTILO_TRAZADA.relief.dash.join('/'), '6/4', 'alivio: 6/4');
  eq(ESTILO_TRAZADA.brakeHard.dash.length, 0, 'frenada fuerte: continua');
  eq(ESTILO_TRAZADA.brakeMid.dash.length, 0, 'frenada media: continua');
});

test('mapa: los cinco estados de la trazada usan cinco colores distintos', () => {
  const estados = ['brakeHard', 'brakeMid', 'brakeLight', 'lift', 'relief'];
  const claves = estados.map((estado) => ESTILO_TRAZADA[estado].color);
  const tokens = new Set(claves);
  eq(tokens.size, 5, 'cinco tokens de color distintos');
  for (const clave of claves) {
    ok(typeof clave === 'string' && clave.length > 0, `token válido (${clave})`);
  }
  // Con la paleta resuelta (tokens del CSS o sus respaldos en gris) tampoco
  // puede haber dos estados del mismo color.
  const paleta = readPalette();
  const colores = new Set();
  for (const clave of claves) {
    const valor = (paleta[clave] || []).join(',');
    ok(/^\d+,\d+,\d+$/.test(valor), `color resuelto en ${clave}`);
    ok(!colores.has(valor), `el color de ${clave} no se repite`);
    colores.add(valor);
  }
  eq(colores.size, 5, 'cinco colores resueltos distintos');
});

// La leyenda de circuito.html anuncia los seis estados de la trazada, pero un
// circuito sin frenada ligera, sin levantar o sin alivio no los pinta y esas
// entradas sobran (ux-20). estadosDeLeyenda() decide, sin tocar el DOM, qué
// estados aparecen; track-map.js oculta con hidden las entradas que faltan.
test('mapa: estadosDeLeyenda decide qué entradas de la leyenda se ocultan', () => {
  const curva = (intensity) => ({ brake: { intensity } });
  const mezcla = estadosDeLeyenda(
    [curva('heavy'), curva('medium'), curva('none'), curva('lift')],
    [{ type: 'throttle' }, { type: 'relief' }]
  );
  ok(mezcla instanceof Set, 'devuelve un conjunto');
  ok(mezcla.has('brake-heavy'), 'frenada fuerte presente');
  ok(mezcla.has('brake-medium'), 'frenada media presente');
  ok(mezcla.has('lift'), 'solo levantar presente');
  ok(mezcla.has('relief'), 'alivio presente');
  eq(mezcla.has('brake-light'), false, 'sin frenada ligera no hay entrada');
  eq(mezcla.size, 4, 'cuatro estados de cinco');
  // «none» no pinta nada y las zonas de gas tampoco: conjunto vacío.
  const vacio = estadosDeLeyenda([curva('none')], [{ type: 'throttle' }]);
  eq(vacio.size, 0, 'sin frenadas ni alivio: ningún estado');
  // zonas es opcional: sin ella se decide igual.
  eq(estadosDeLeyenda([curva('light')]).has('brake-light'), true, 'sin zones, decide igual');
  // Datos raros: no se puede decidir y la leyenda se queda entera (null).
  eq(estadosDeLeyenda(null, []), null, 'corners que no es lista: no se decide');
  eq(estadosDeLeyenda([], 'x'), null, 'zones que no es lista: no se decide');
  eq(estadosDeLeyenda([{}], []), null, 'curva sin brake: no se decide');
  eq(estadosDeLeyenda([curva('raro')], []), null, 'intensidad desconocida: no se decide');
  eq(estadosDeLeyenda([], [{ type: 'raro' }]), null, 'zona desconocida: no se decide');
});

// En los datos reales una frenada fuerte puede medir muy pocos metros (La
// Source: 6,4 m; Eau Rouge y la última frenada de Spa: 8 y 9 m). Proyectada en
// el mapa queda por debajo del grosor del trazo y, con extremos rectos, se
// pierde contra la base blanca. Se exige que se pinte en rojo y con extremos
// redondos cuando el tramo es más corto que su grosor.
test('mapa: una frenada más corta que el trazo se pinta en rojo y se ve', () => {
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  const track = buildTrack(circuito);
  const todos = [];
  for (const arr of [track.pts, track.left, track.right]) {
    for (const p of arr) todos.push(p);
  }
  const W = 320;
  const H = 240;
  const view = fitTransform(todos, [1, 0], W, H, 34);
  // Una frenada de 2 m en torno a un vértice de la trazada: en pantalla mide
  // una fracción del grosor del trazo, como La Source en Spa.
  const n = track.linePts.length;
  const j = Math.floor(n / 2);
  const sCentro = (j * track.lengthM) / n;
  const model = {
    ...track,
    corners: [{
      id: 't1',
      brake: { intensity: 'heavy', sFrom: sCentro - 1, sTo: sCentro + 1, marker: '' }
    }],
    zones: [],
    crossing: null
  };
  const captura = trazosDeTrazada(model, { 'racing-line': true, 'brake-zones': true }, view);
  if (!captura) return;
  const rojos = captura.trazos.filter((t) => t.estilo === captura.colorToken('brakeHard'));
  ok(rojos.length >= 1, 'la frenada corta se pinta en rojo (--map-brake-hard)');
  ok(rojos.some((t) => t.cap === 'round'), 'con extremos redondos para que no quede en un píxel');
});

test('mapa: readPalette devuelve los doce tokens del HUD con respaldo', () => {
  const paleta = readPalette();
  const claves = ['asphalt', 'edge', 'line', 'brakeHard', 'brakeMid', 'brakeLight',
    'lift', 'relief', 'gas', 'selected', 'car', 'grid'];
  for (const clave of claves) {
    ok(Array.isArray(paleta[clave]) && paleta[clave].length === 3, `token ${clave}`);
    for (const canal of paleta[clave]) {
      ok(Number.isFinite(canal) && canal >= 0 && canal <= 255, `canal válido en ${clave}`);
    }
  }
});

// Cada grosor sale de una fórmula fija sobre el asfalto visible. Aquí se
// comprueban los suelos, los topes y los valores intermedios (con tolerancia
// para los decimales de coma flotante).
function casiIgual(actual, esperado, nombre) {
  ok(Math.abs(actual - esperado) < 1e-9, `${nombre}: esperaba ${esperado}, obtuvo ${actual}`);
}

// El asfalto se pinta como máximo entre el mínimo que marca el lado corto del
// mapa y el ancho real escalado. El mínimo va de 12 a 36 px.
test('mapa: el asfalto escala con el lado corto y nunca baja de 12 px', () => {
  casiIgual(anchoAsfaltoPantalla(12, 0.0001, 340), 15.3, 'escala diminuta con L=340: 15,3 px');
  casiIgual(anchoAsfaltoPantalla(12, 0.5, 340), 15.3, '6 px reales: sube a 15,3');
  casiIgual(anchoAsfaltoPantalla(12, 1, 340), 15.3, '12 px reales: aún manda el mínimo');
  casiIgual(anchoAsfaltoPantalla(12, 1, 700), 31.5, 'con L=700 el mínimo sube a 31,5');
  casiIgual(anchoAsfaltoPantalla(20, 2, 700), 40, 'con zoom manda el ancho real');
  casiIgual(anchoAsfaltoPantalla(12, 1, 2000), 36, 'L grande: tope de 36 px');
  casiIgual(anchoAsfaltoPantalla(0, 1, 340), 15.3, 'sin ancho de datos: mínimo');
  casiIgual(anchoAsfaltoPantalla(12, NaN, 340), 15.3, 'escala no numérica: mínimo');
  casiIgual(anchoAsfaltoPantalla(NaN, 1, 340), 15.3, 'ancho no numérico: mínimo');
  casiIgual(anchoAsfaltoPantalla(-12, 1, 340), 15.3, 'ancho negativo: mínimo');
  casiIgual(anchoAsfaltoPantalla(12, 1), 15.3, 'sin L: mínimo por defecto');
  casiIgual(anchoAsfaltoPantalla(12, 1, NaN), 15.3, 'L no numérico: mínimo por defecto');
});

test('mapa: la trazada es clamp(asfalto × 0,45, 5, 14)', () => {
  casiIgual(grosorTrazada(12), 5.4, 'asfalto mínimo: 5,4 px');
  casiIgual(grosorTrazada(14), 6.3, 'asfalto de 14 px');
  casiIgual(grosorTrazada(19.6), 8.82, 'asfalto de 19,6 px');
  casiIgual(grosorTrazada(31.5), 14, 'asfalto de 31,5 px: tope de 14');
  casiIgual(grosorTrazada(36), 14, 'asfalto máximo: 14 px');
  casiIgual(grosorTrazada(40), 14, 'con zoom no pasa de 14 px');
  casiIgual(grosorTrazada(10), 5, 'asfalto de 10 px: suelo de 5');
  casiIgual(grosorTrazada(8), 5, 'asfalto por debajo del suelo: 5 px');
  casiIgual(grosorTrazada(0), 5.4, 'sin asfalto: el mínimo de 12 px deja 5,4');
  casiIgual(grosorTrazada(NaN), 5.4, 'asfalto no numérico: 5,4 px');
});

// grosoresMapa(L) reúne todas las medidas que salen del lado corto del área
// del mapa: los casos de móvil (340) y de escritorio (500 y 700).
test('mapa: grosoresMapa escala todos los trazos con el lado corto (340, 500 y 700)', () => {
  const pequeno = grosoresMapa(340);
  eq(pequeno.lado, 340, 'L de móvil');
  casiIgual(pequeno.asfalto, 15.3, 'asfalto mínimo de 15,3 px');
  casiIgual(pequeno.factor, 1.275, 'factor 1,275');
  casiIgual(pequeno.trazada, 6.885, 'trazada de 6,885 px');
  casiIgual(pequeno.piano, 1.9125, 'piano de 1,9125 px');
  casiIgual(pequeno.seleccion, 2.55, 'selección de 2,55 px');
  casiIgual(pequeno.puente, 10.2, 'puente de 10,2 px');
  casiIgual(pequeno.meta, 3.1875, 'meta de 3,1875 px');
  casiIgual(pequeno.delta, 5.1, 'delta de 5,1 px');

  const medio = grosoresMapa(500);
  casiIgual(medio.asfalto, 22.5, 'L=500: asfalto de 22,5 px');
  casiIgual(medio.factor, 1.875, 'factor 1,875');
  casiIgual(medio.trazada, 10.125, 'trazada de 10,125 px');
  casiIgual(medio.piano, 2.8125, 'piano de 2,8125 px');
  casiIgual(medio.seleccion, 3.75, 'selección de 3,75 px');
  casiIgual(medio.puente, 15, 'puente de 15 px');
  casiIgual(medio.meta, 4.6875, 'meta de 4,6875 px');
  casiIgual(medio.delta, 7.5, 'delta de 7,5 px');

  const grande = grosoresMapa(700);
  casiIgual(grande.asfalto, 31.5, 'L=700: asfalto de 31,5 px');
  casiIgual(grande.factor, 2.625, 'factor 2,625');
  eq(grande.trazada, 14, 'trazada tope de 14 px');
  casiIgual(grande.piano, 3.9375, 'piano de 3,9375 px');
  casiIgual(grande.seleccion, 5.25, 'selección de 5,25 px');
  casiIgual(grande.puente, 21, 'puente de 21 px');
  casiIgual(grande.meta, 6.5625, 'meta de 6,5625 px');
  casiIgual(grande.delta, 10.5, 'delta de 10,5 px');

  const tope = grosoresMapa(1280);
  eq(tope.asfalto, 36, 'L grande: asfalto tope de 36 px');
  eq(tope.factor, 3, 'factor tope de 3');
  eq(tope.trazada, 14, 'trazada tope de 14 px');
  casiIgual(tope.piano, 4.5, 'piano tope de 4,5 px');
  casiIgual(tope.delta, 12, 'delta tope de 12 px');

  const porDefecto = grosoresMapa(NaN);
  eq(porDefecto.lado, 340, 'L no válido: mínimo por defecto');
  casiIgual(porDefecto.asfalto, 15.3, 'L no válido: asfalto mínimo');
});

test('mapa: orden de pintado con la trazada sobre el asfalto y los pianos', () => {
  const pos = (nombre) => ORDEN_PINTADO.indexOf(nombre);
  eq(pos('asfalto'), 0, 'el asfalto es la base');
  ok(pos('pianos') > pos('asfalto'), 'los pianos van sobre el asfalto');
  ok(pos('trazada') > pos('pianos'), 'la trazada va encima de los pianos');
  ok(pos('meta') > pos('trazada'), 'la meta va encima de la trazada');
  ok(pos('puente') > pos('meta'), 'el puente tapa el tramo de abajo');
  ok(pos('seleccion') > pos('puente'), 'la selección va encima del puente');
  ok(pos('coche') > pos('seleccion'), 'el coche va encima de la selección');
  ok(pos('coche') === ORDEN_PINTADO.length - 1, 'el coche es lo último del canvas');
  eq(pos('zonas'), -1, 'ya no hay capa de zonas');
  eq(pos('frenadas'), -1, 'ya no hay capa de frenadas');
});

test('mapa: vista previa (A4) sin SVG de marcadores y con API vacía', () => {
  const fig = document.getElementById('mapa-preview-test');
  ok(fig instanceof Element, 'la figura de prueba está en tests.html');
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  circuito.crossing = null;
  const api = renderTrackMap(fig, circuito, { preview: true });
  eq(typeof api.select, 'function', 'select existe');
  eq(typeof api.setLayer, 'function', 'setLayer existe');
  eq(typeof api.zoomTo, 'function', 'zoomTo existe');
  eq(typeof api.resetZoom, 'function', 'resetZoom existe');
  api.select('t1'); // no hacen nada, pero no pueden romper
  api.setLayer('racing-line', false);
  api.setLayer('car', false);
  ok(!fig.classList.contains('is-loading'), 'quita is-loading');
  eq(fig.querySelector('.track-overlay'), null, 'sin capa SVG de marcadores');
  const ratio = Number(fig.style.getPropertyValue('--map-ratio'));
  ok(Number.isFinite(ratio) && ratio >= 1.1 && ratio <= 2.2,
    `la figura recibe --map-ratio acotada en [1.1, 2.2] (${ratio})`);
  const base = fig.querySelector('canvas.track-canvas--base');
  ok(base instanceof HTMLCanvasElement, 'canvas base en la figura');
  const rect = fig.getBoundingClientRect();
  if (rect.width > 10 && rect.height > 10) {
    ok(base.width > 10, 'el canvas se redimensiona al tamaño de la figura');
  }
});

// Regresión: pintarCursores guardaba la s del cursor en una variable `s` que
// tapaba la función s() de dom.js y el analizador se quedaba sin cursores
// («No se han podido dibujar las gráficas»). Con la figura ya dimensionada,
// el punto se dibuja; sin tamaño, al menos setCursors no lanza.
test('mapa: setCursors dibuja el cursor sin tapar la s() de dom.js', () => {
  const fig = document.getElementById('mapa-preview-test');
  ok(fig instanceof Element, 'la figura de prueba está en tests.html');
  const circuito = circuitoConPuntos(puntosOvalo(0, 0, 200, 60, 5));
  circuito.crossing = null;
  const api = renderTrackMap(fig, circuito, {});
  const svg = fig.querySelector('.track-overlay');
  ok(svg instanceof Element, 'el mapa completo crea la capa SVG');
  api.setLayer('car', false); // sin animación de fondo durante los tests
  api.setCursors([{ s: 100, estilo: 'ref' }]);
  const grupo = svg.querySelector('.map-cursors');
  ok(grupo instanceof Element, 'existe el grupo de cursores');
  // Con la figura ya dimensionada (el caso normal en tests.html) el cursor se
  // dibuja. Sin layout (por ejemplo, una página oculta) pintarCursores no
  // llega al bucle, pero setCursors ya ha demostrado que no lanza.
  const base = fig.querySelector('canvas.track-canvas--base');
  const rect = base instanceof HTMLCanvasElement ? base.getBoundingClientRect() : null;
  if (rect && rect.width > 200 && rect.height > 200) {
    const punto = grupo.querySelector('.map-cursor--ref');
    ok(punto instanceof Element, 'el cursor se dibuja sobre la trazada');
    ok(punto.querySelector('circle.map-cursor-dot') instanceof Element,
      'el cursor lleva su punto central');
  }
});

test('mapa: ancho de insignia según el texto, con estimación de reserva (A1)', () => {
  eq(anchoInsignia('1', () => 8), 22, 'un dígito sigue pareciendo un círculo');
  eq(anchoInsignia('1', () => 8, 24), 24, 'el mínimo compacto sube a 24 px');
  eq(anchoInsignia('13-14', () => 30), 42, 'medida real + 2×6 de relleno');
  eq(anchoInsignia('3-5', () => 0), 35, 'medida 0: 7,5 px por carácter + 12');
  eq(anchoInsignia('1-2', null), 35, 'sin función de medida: estimación');
  eq(anchoInsignia('10a', () => NaN), 35, 'medida no numérica: estimación');
  eq(anchoInsignia('', () => 10), 22, 'nunca por debajo del mínimo');
});

test('mapa: separación mínima entre insignias contiguas (A1)', () => {
  eq(separacionMinima(22, 22), 30, 'dos círculos: se mantiene el suelo de 30');
  eq(separacionMinima(50, 35), 46.5, 'semiancho A + semiancho B + 4');
  eq(separacionMinima(60, 60), 64, 'las insignias anchas se separan más');
});

test('mapa: el nombre de la insignia se recorta a 22 caracteres con «…»', () => {
  eq(nombreInsignia('La Source'), 'La Source', 'un nombre corto se queda entero');
  eq(nombreInsignia('   Rascasse   '), 'Rascasse', 'sin espacios sobrantes');
  const largo = 'Curva de la horquilla del puerto';
  const recortado = nombreInsignia(largo);
  eq(Array.from(recortado).length, 22, '22 caracteres contando el punto suspensivo');
  ok(recortado.endsWith('…'), 'termina en «…»');
  eq(nombreInsignia(42), '', 'un valor que no es texto se ignora');
  eq(nombreInsignia(''), '', 'sin nombre no hay etiqueta');
});

test('mapa: la insignia de un óvalo no repite «Curva N» junto al número (N-2)', () => {
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const conNombre = colocarEtiquetas(
    [{ id: 'o1', number: '1', name: 'Curva 1', x: 170, y: 105, fuera: [1, 0] }], 800, 520, medir);
  const sinNombre = colocarEtiquetas(
    [{ id: 'o1', number: '1', name: '', x: 170, y: 105, fuera: [1, 0] }], 800, 520, medir);
  eq(conNombre.length, 1, 'una etiqueta');
  eq(conNombre[0].compacto, false, 'con sitio, no hay modo compacto');
  eq(conNombre[0].ancho, sinNombre[0].ancho, 'solo cuenta el número, no «Curva 1»');
  // «Curvas 1 y 2» también se reconoce como nombre ya numerado.
  const doble = colocarEtiquetas(
    [{ id: 'o2', number: '1-2', name: 'Curvas 1 y 2', x: 170, y: 105, fuera: [1, 0] }], 800, 520, medir);
  const soloNumero = colocarEtiquetas(
    [{ id: 'o2', number: '1-2', name: '', x: 170, y: 105, fuera: [1, 0] }], 800, 520, medir);
  eq(doble[0].ancho, soloNumero[0].ancho, 'tampoco repite «Curvas 1 y 2»');
  // Un nombre propio que empieza por «Curva» sí se pinta (ux-13, N-1).
  const propia = colocarEtiquetas(
    [{ id: 'o3', number: '3', name: 'Curva Grande', x: 170, y: 105, fuera: [1, 0] }], 800, 520, medir);
  eq(propia[0].mostrarNombre, true, '«Curva Grande» se sigue viendo');
  ok(propia[0].ancho > soloNumero[0].ancho, '«Curva Grande» se sigue viendo');
});

// 10 curvas apiñadas dentro de 340×210: con la política del 05-12-2026 el
// mapa no puede llenarse de etiquetas con nombre, así que pasa a compacto,
// nunca se solapan ni se salen del mapa y las que se alejan llevan línea guía.
function curvasJuntas() {
  const lista = [];
  for (let i = 1; i <= 10; i++) {
    lista.push({
      id: `c${i}`,
      number: String(i),
      // Nombres sin número: la insignia de un óvalo con «Curva N» muestra
      // solo el número (ux-13, N-2) y aquí se prueba que el nombre cuenta.
      name: `Ese ${i}`,
      x: 148 + (i % 4) * 12,
      y: 95 + Math.floor(i / 4) * 9,
      fuera: i <= 5 ? [1, 0] : [-1, 0]
    });
  }
  return lista;
}

function curvasSolapan(a, b) {
  return a.izquierda < b.izquierda + b.ancho
    && b.izquierda < a.izquierda + a.ancho
    && a.arriba < b.arriba + b.alto
    && b.arriba < a.arriba + a.alto;
}

test('mapa: con sitio, las insignias llevan número y nombre', () => {
  const curvas = [
    { id: 'n1', number: '1', name: 'La Source', x: 120, y: 210, fuera: [1, 0] },
    { id: 'n2', number: '2', name: 'Eau Rouge', x: 400, y: 210, fuera: [1, 0] },
    { id: 'n3', number: '3', name: 'Les Combes', x: 680, y: 210, fuera: [-1, 0] }
  ];
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const colocadas = colocarEtiquetas(curvas, 800, 420, medir);
  eq(colocadas.length, 3, 'todas las curvas tienen etiqueta');
  for (const colocada of colocadas) {
    eq(colocada.compacto, false, `${colocada.id} sin modo compacto`);
    eq(colocada.mostrarNombre, true, `${colocada.id} con nombre`);
    ok(colocada.ancho >= 22 + 4 + 22, `${colocada.id} incluye el nombre`);
    ok(colocada.alto === 22, `${colocada.id} mantiene el alto de la insignia`);
  }
});

test('mapa: las etiquetas apiñadas pasan a compacto, sin solaparse ni salirse', () => {
  const curvas = curvasJuntas();
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const colocadas = colocarEtiquetas(curvas, 340, 210, medir);
  eq(colocadas.length, 10, 'todas las curvas tienen etiqueta');
  for (const colocada of colocadas) {
    eq(colocada.compacto, true, `${colocada.id} en modo compacto`);
    eq(colocada.mostrarNombre, false, `${colocada.id} sin nombre`);
    ok(colocada.ancho <= 30, `${colocada.id} solo ocupa el número`);
    ok(colocada.izquierda >= 0 && colocada.arriba >= 0
      && colocada.izquierda + colocada.ancho <= 340
      && colocada.arriba + colocada.alto <= 210,
    `${colocada.id} no se sale del mapa`);
    ok(colocada.alto === 24, `${colocada.id} mide 24 px de alto`);
  }
  for (let i = 0; i < colocadas.length; i++) {
    for (let j = i + 1; j < colocadas.length; j++) {
      ok(!curvasSolapan(colocadas[i], colocadas[j]),
        `${colocadas[i].id} y ${colocadas[j].id} no se solapan`);
    }
  }
});

test('mapa: las etiquetas desplazadas llevan línea guía hasta su curva', () => {
  // Diez curvas en el mismo punto: a la distancia base solo caben unas pocas
  // direcciones, así que las últimas tienen que alejarse y llevar guía.
  const curvas = [];
  for (let i = 1; i <= 10; i++) {
    curvas.push({
      id: `g${i}`,
      number: String(i),
      name: `Ese ${i}`,
      x: 170,
      y: 105,
      fuera: [0, -1]
    });
  }
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const colocadas = colocarEtiquetas(curvas, 340, 210, medir);
  const porId = new Map(curvas.map((curva) => [curva.id, curva]));
  let conGuia = 0;
  for (const colocada of colocadas) {
    const curva = porId.get(colocada.id);
    if (!colocada.guia) continue;
    conGuia += 1;
    ok(Math.abs(colocada.guia.x1 - curva.x) < 1e-9
      && Math.abs(colocada.guia.y1 - curva.y) < 1e-9,
    `${colocada.id}: la guía empieza en el punto de la curva`);
    const enBordeX = Math.abs(colocada.guia.x2 - colocada.izquierda) < 1e-6
      || Math.abs(colocada.guia.x2 - (colocada.izquierda + colocada.ancho)) < 1e-6;
    const enBordeY = Math.abs(colocada.guia.y2 - colocada.arriba) < 1e-6
      || Math.abs(colocada.guia.y2 - (colocada.arriba + colocada.alto)) < 1e-6;
    ok(enBordeX || enBordeY, `${colocada.id}: la guía termina en el borde de la etiqueta`);
  }
  ok(conGuia > 0, 'las etiquetas que se alejan llevan guía');
});

test('mapa: la colocación es determinista y coloca primero la seleccionada', () => {
  const curvas = curvasJuntas();
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const primera = colocarEtiquetas(curvas, 340, 210, medir);
  const segunda = colocarEtiquetas(curvas, 340, 210, medir);
  eq(primera.length, segunda.length, 'mismo número de etiquetas');
  for (let i = 0; i < primera.length; i++) {
    eq(primera[i].id, segunda[i].id, 'mismo orden de colocación');
    ok(Math.abs(primera[i].izquierda - segunda[i].izquierda) < 1e-9
      && Math.abs(primera[i].arriba - segunda[i].arriba) < 1e-9,
    'misma posición');
  }
  const conSeleccion = colocarEtiquetas(curvas, 340, 210, medir, 'c7');
  eq(conSeleccion[0].id, 'c7', 'la curva seleccionada se coloca primero');
  ok(conSeleccion.length === curvas.length, 'la selección no descarta ninguna etiqueta');
});

test('mapa: el modo compacto entra por ancho y los nombres vuelven con el zoom', () => {
  const curvas = [
    { id: 'm1', number: '1', name: 'Uno', x: 60, y: 70, fuera: [1, 0] },
    { id: 'm2', number: '2', name: 'Dos', x: 330, y: 70, fuera: [-1, 0] },
    { id: 'm3', number: '3', name: 'Tres', x: 195, y: 240, fuera: [1, 0] }
  ];
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const compactas = colocarEtiquetas(curvas, 390, 300, medir);
  eq(compactas.length, 3, 'todas las curvas tienen etiqueta');
  for (const colocada of compactas) {
    eq(colocada.compacto, true, `${colocada.id} en compacto por ancho`);
    eq(colocada.mostrarNombre, false, `${colocada.id} solo con el número`);
    ok(colocada.ancho <= 30, `${colocada.id} no engorda la insignia`);
    eq(colocada.alto, 24, `${colocada.id} mide 24 px de alto`);
  }
  // Con zoom manda el encaje real: como hay sitio, vuelven los nombres
  // (misma regla de solapes y superficie).
  const conZoom = colocarEtiquetas(curvas, 390, 300, medir, null, { escala: 2 });
  for (const colocada of conZoom) {
    eq(colocada.compacto, false, `${colocada.id} sin compacto al acercar`);
    eq(colocada.mostrarNombre, true, `${colocada.id} recupera el nombre`);
    ok(colocada.ancho > 30, `${colocada.id} incluye el nombre`);
  }
});

test('mapa: el compacto no entra en escritorio aunque una etiqueta se desplace (A-2)', () => {
  const medir = (texto) => Array.from(String(texto)).length * 6;
  // 15 curvas repartidas por un mapa de escritorio: con sitio de sobra, una
  // etiqueta que tenga que apartarse no basta para cambiar de modo (ux-14).
  const escritorio = [];
  for (let i = 1; i <= 15; i++) {
    escritorio.push({
      id: `e${i}`,
      number: String(i),
      name: `Nombre ${i}`,
      x: 90 + ((i - 1) % 5) * 240,
      y: 80 + Math.floor((i - 1) / 5) * 200,
      fuera: [i % 2 === 0 ? -1 : 1, 0]
    });
  }
  const enEscritorio = colocarEtiquetas(escritorio, 1200, 600, medir);
  eq(enEscritorio.length, 15, 'escritorio: todas las curvas tienen etiqueta');
  for (const colocada of enEscritorio) {
    eq(colocada.compacto, false, `escritorio: ${colocada.id} no pasa a compacto`);
    eq(colocada.mostrarNombre, true, `escritorio: ${colocada.id} conserva el nombre`);
    eq(colocada.alto, 22, `escritorio: ${colocada.id} mide 22 px de alto`);
  }
  // Las mismas 15 curvas en un mapa de móvil (390 px de ancho, sin zoom).
  const movil = [];
  for (let i = 1; i <= 15; i++) {
    movil.push({
      id: `v${i}`,
      number: String(i),
      name: `Nombre ${i}`,
      x: 30 + ((i - 1) % 5) * 80,
      y: 40 + Math.floor((i - 1) / 5) * 80,
      fuera: [i % 2 === 0 ? -1 : 1, 0]
    });
  }
  const enMovil = colocarEtiquetas(movil, 390, 300, medir);
  eq(enMovil.length, 15, 'móvil: todas las curvas tienen etiqueta');
  for (const colocada of enMovil) {
    eq(colocada.compacto, true, `móvil: ${colocada.id} pasa a compacto por ancho`);
    eq(colocada.mostrarNombre, false, `móvil: ${colocada.id} solo con el número`);
  }
});

test('mapa: si las insignias con nombre ocupan más del 30 % del área, el mapa pasa a compacto', () => {
  const curvas = [];
  for (let i = 1; i <= 15; i++) {
    curvas.push({
      id: `p${i}`,
      number: String(i),
      name: `Trazado amplio numero ${i}`,
      x: 60 + ((i - 1) % 5) * 140,
      y: 50 + Math.floor((i - 1) / 5) * 50,
      fuera: [1, 0]
    });
  }
  const medir = (texto) => Array.from(String(texto)).length * 6;
  // 700 px de ancho pasa el umbral de 640: el compacto solo puede entrar por
  // la superficie de las insignias con nombre (más del 30 % del área).
  const colocadas = colocarEtiquetas(curvas, 700, 200, medir);
  eq(colocadas.length, 15, 'todas las curvas tienen etiqueta');
  for (const colocada of colocadas) {
    eq(colocada.compacto, true, `${colocada.id} en compacto por superficie`);
    eq(colocada.mostrarNombre, false, `${colocada.id} solo con el número`);
  }
});

test('mapa: la curva seleccionada conserva su nombre en modo compacto', () => {
  const curvas = [
    { id: 'k1', number: '1', name: 'Uno', x: 60, y: 70, fuera: [1, 0] },
    { id: 'k2', number: '2', name: 'Dos', x: 330, y: 70, fuera: [-1, 0] },
    { id: 'k3', number: '3', name: 'Tres', x: 195, y: 240, fuera: [1, 0] }
  ];
  const medir = (texto) => Array.from(String(texto)).length * 6;
  const colocadas = colocarEtiquetas(curvas, 390, 300, medir, 'k2');
  eq(colocadas[0].id, 'k2', 'la seleccionada se coloca primero');
  eq(colocadas[0].compacto, true, 'sigue en modo compacto');
  eq(colocadas[0].mostrarNombre, true, 'la seleccionada conserva el nombre');
  eq(colocadas[0].nombre, 'Dos', 'el nombre visible es el suyo');
  eq(colocadas[0].anchoNumero, 24,
    'la zona del número mide 24 px también en la seleccionada (B-1)');
  ok(colocadas[0].ancho > colocadas[1].ancho,
    'su insignia es más ancha que la de solo número');
  for (const colocada of colocadas.slice(1)) {
    eq(colocada.mostrarNombre, false, `${colocada.id} sigue solo con el número`);
    eq(colocada.anchoNumero, 24, `${colocada.id} también usa la zona de 24 px`);
  }
});

test('mapa: sin curvas válidas la colocación devuelve una lista vacía', () => {
  eq(colocarEtiquetas(null, 340, 210, () => 0).length, 0, 'sin lista');
  eq(colocarEtiquetas([], 340, 210, () => 0).length, 0, 'lista vacía');
  eq(colocarEtiquetas([{ id: 'x', number: '1', name: 'X', x: NaN, y: 3 }], 340, 210, () => 0).length,
    0, 'punto no numérico');
});

test('mapa: el toque elige la curva más cercana, no la posterior del DOM (M2)', () => {
  const marcadores = [
    { id: 't1', x: 10, y: 10 },
    { id: 't2', x: 34, y: 10 },
    { id: 't3', x: 200, y: 200 }
  ];
  eq(curvaMasCercana([12, 12], marcadores, 30), 't1', 'la más cercana');
  eq(curvaMasCercana([32, 12], marcadores, 30), 't2', 'gana la vecina, no la primera');
  eq(curvaMasCercana([120, 120], marcadores, 30), null, 'fuera del umbral');
  eq(curvaMasCercana([40, 10], marcadores, 5), null, 'con un umbral más corto');
  eq(curvaMasCercana([10, 10], null, 30), null, 'sin marcadores no lanza');
  eq(curvaMasCercana(['x', 1], marcadores, 30), null, 'punto inválido');
});

test('mapa: el toque dentro de una insignia elige esa curva antes que la más cercana (B-3)', () => {
  const insignias = [
    { id: 'a', izquierda: 10, arriba: 20, ancho: 30, alto: 24 },
    { id: 'b', izquierda: 60, arriba: 20, ancho: 120, alto: 24 }
  ];
  eq(insigniaEnPunto([15, 25], insignias), 'a', 'dentro de la primera');
  eq(insigniaEnPunto([40, 44], insignias), 'a', 'en la esquina opuesta de la primera');
  eq(insigniaEnPunto([60, 20], insignias), 'b', 'en la esquina de la segunda');
  eq(insigniaEnPunto([180, 44], insignias), 'b', 'en el borde opuesto de la segunda');
  eq(insigniaEnPunto([55, 30], insignias), null, 'entre dos insignias no elige');
  eq(insigniaEnPunto([10, 10], insignias), null, 'fuera por arriba');
  eq(insigniaEnPunto(['x', 1], insignias), null, 'punto inválido');
  eq(insigniaEnPunto([15, 25], null), null, 'sin insignias no lanza');
  eq(insigniaEnPunto([15, 25], [{ id: 'r', izquierda: 0, arriba: 0, ancho: 0, alto: 10 }]),
    null, 'un rectángulo sin ancho se ignora');
  // Si dos insignias se solapan, gana la última pintada, que es la de encima.
  const solapadas = [
    { id: 'fondo', izquierda: 0, arriba: 0, ancho: 100, alto: 24 },
    { id: 'encima', izquierda: 50, arriba: 0, ancho: 100, alto: 24 }
  ];
  eq(insigniaEnPunto([70, 10], solapadas), 'encima', 'gana la insignia de encima');
  eq(insigniaEnPunto([20, 10], solapadas), 'fondo', 'fuera del solape, la de fondo');
});

// ---------- track-canvas.js: revelado progresivo de la trazada ----------

test('mapa: fraccionDibujo va de 0 a 1 con una curva suave', () => {
  eq(fraccionDibujo(0, 1200), 0, 'al empezar, 0');
  eq(fraccionDibujo(300, 1200), 0.4375, 'easeOutQuad a un cuarto del tiempo');
  eq(fraccionDibujo(600, 1200), 0.75, 'a mitad de tiempo, 0.75');
  eq(fraccionDibujo(1200, 1200), 1, 'al cumplir la duración, 1');
  eq(fraccionDibujo(5000, 1200), 1, 'pasado el tiempo, se queda en 1');
  eq(fraccionDibujo(-40, 1200), 0, 'tiempo negativo, 0');
});

test('mapa: fraccionDibujo nunca retrocede y tolera duraciones raras', () => {
  let anterior = -1;
  for (const t of [0, 60, 150, 300, 600, 900, 1200, 1500]) {
    const f = fraccionDibujo(t, 1200);
    ok(f >= anterior, `no retrocede en ${t} ms (${f})`);
    ok(f >= 0 && f <= 1, `acotada en ${t} ms (${f})`);
    anterior = f;
  }
  eq(fraccionDibujo(600, 0), 0.75, 'duración 0 usa la de por defecto');
  eq(fraccionDibujo(600, -5), 0.75, 'duración negativa usa la de por defecto');
  eq(fraccionDibujo(600), 0.75, 'sin duración usa 1,2 s');
  eq(fraccionDibujo(NaN, 1200), 0, 'tiempo no numérico, 0');
  eq(fraccionDibujo(600, NaN), 0.75, 'duración no numérica usa la de por defecto');
});

// ---------- track-map.js: proporción de la figura (--map-ratio) ----------

// Las cuatro esquinas de un rectángulo centrado en el origen: el bbox girado
// por la PCA es el propio rectángulo con su eje largo horizontal.
function esquinas(medioAncho, medioAlto) {
  return [
    [-medioAncho, -medioAlto],
    [medioAncho, -medioAlto],
    [medioAncho, medioAlto],
    [-medioAncho, medioAlto]
  ];
}

test('mapa: un trazado ancho da la proporción máxima (2.2)', () => {
  eq(proporcionMapa(esquinas(800, 60), 48), 2.2, 'bbox de 1600 × 120 con margen');
  eq(proporcionMapa(esquinas(800, 60)), 2.2, 'sin margen, también acotado');
});

test('mapa: un trazado cuadrado da la proporción mínima (1.1)', () => {
  eq(proporcionMapa(esquinas(100, 100), 48), 1.1, 'bbox cuadrado');
  eq(proporcionMapa(puntosCirculo(0, 0, 100, 24), 48), 1.1, 'un círculo');
});

test('mapa: un trazado normal da la proporción exacta con el margen del encaje', () => {
  // 400 × 250 de bbox más 48 px por cada lado: (400 + 96) / (250 + 96).
  eq(proporcionMapa(esquinas(200, 125), 48), 496 / 346, 'relación 400:250');
  eq(proporcionMapa(esquinas(200, 125)), 1.6, 'sin margen: 400 / 250');
});

test('mapa: la proporción tumba el eje largo a horizontal (como el encaje)', () => {
  // 200 de ancho × 400 de alto: la PCA lo gira 90° y la figura queda ancha.
  const r = proporcionMapa(esquinas(100, 200), 0);
  ok(Math.abs(r - 2) < 1e-9, `relación 2:1 tras girar (${r})`);
});

test('mapa: sin puntos válidos la proporción es 1 (sin información)', () => {
  eq(proporcionMapa(null, 48), 1, 'null');
  eq(proporcionMapa([], 48), 1, 'lista vacía');
  eq(proporcionMapa([[1, 2]], 48), 1, 'un solo punto');
  eq(proporcionMapa([['x', 1], [2, 3]], 48), 1, 'coordenadas no numéricas');
});

// ---------- track-map.js: vista con zoom ----------

test('mapa: limitarVista acota z y no deja la pista fuera del todo', () => {
  eq(limitarVista({ z: 0.2, ox: 0, oy: 0 }, 800, 600).z, 1, 'z por debajo: sube a 1');
  eq(limitarVista({ z: 99, ox: 0, oy: 0 }, 800, 600).z, 8, 'z por encima: baja a 8');
  const fuera = limitarVista({ z: 2, ox: 1e9, oy: -1e9 }, 800, 600);
  eq(fuera.ox, 1000, 'ox: z·W/2 + W/4 (deja un cuarto visible)');
  eq(fuera.oy, -750, 'oy: z·H/2 + H/4');
  const tope = limitarVista({ z: 8, ox: -1e9, oy: 1e9 }, 800, 600);
  eq(tope.ox, -3400, 'ox al tope de z=8');
  eq(tope.oy, 2550, 'oy al tope de z=8');
  const malo = limitarVista(null, 800, 600);
  eq(malo.z, 1, 'sin vista: z = 1');
  eq(malo.ox, 0, 'sin vista: sin desplazamiento');
  eq(malo.oy, 0, 'sin vista: sin desplazamiento');
  const raro = limitarVista({ z: 'x', ox: 'x', oy: 'x' }, 0, 0);
  ok(Number.isFinite(raro.z) && Number.isFinite(raro.ox) && Number.isFinite(raro.oy),
    'valores no numéricos no rompen la vista');
});

// Puntos del encaje sin zoom con su s: { s, x, y }. El tramo 200..400 ocupa
// 160 px de ancho y 10 de alto; con margen 40, el zoom máximo por ancho es
// 720 / 160 = 4,5 (el alto no limita).
const PUNTOS_ZOOM = (() => {
  const lista = [];
  for (let i = 0; i <= 100; i++) {
    lista.push({ s: i * 10, x: i * 8, y: 100 + (i % 2 === 0 ? 0 : 10) });
  }
  return lista;
})();

test('mapa: vistaParaRango encuadra el tramo de una curva con margen', () => {
  const v = vistaParaRango(PUNTOS_ZOOM, 200, 400, 800, 600, 40);
  casiIgual(v.z, 4.5, 'zoom por el ancho del tramo con margen');
  casiIgual(v.ox, 720, 'centro del tramo en el centro del canvas');
  casiIgual(v.oy, 877.5, 'centro vertical del tramo');
});

test('mapa: vistaParaRango respeta los topes y los datos raros', () => {
  const pequeno = vistaParaRango(PUNTOS_ZOOM, 0, 10, 800, 600, 40);
  eq(pequeno.z, 8, 'un tramo diminuto se queda en el zoom máximo');
  const vacio = vistaParaRango(PUNTOS_ZOOM, 5000, 6000, 800, 600, 40);
  eq(vacio.z, 1, 'sin puntos en el rango: vista entera');
  eq(vacio.ox, 0, 'sin puntos: sin desplazamiento');
  const raro = vistaParaRango(null, 0, 100, 800, 600, 40);
  eq(raro.z, 1, 'sin lista: vista entera');
  eq(vistaParaRango(PUNTOS_ZOOM, 400, 200, 800, 600, 40).z, 1, 'rango invertido: vista entera');
  eq(vistaParaRango(PUNTOS_ZOOM, NaN, 200, 800, 600, 40).z, 1, 'rango no numérico: vista entera');
});

test('mapa: vistaParaRango admite puntos [x, y, s]', () => {
  const lista = [[160, 100, 200], [320, 110, 400]];
  const v = vistaParaRango(lista, 200, 400, 800, 600, 40);
  casiIgual(v.z, 4.5, 'mismo encaje que con objetos {s, x, y}');
  casiIgual(v.ox, 720, 'mismo desplazamiento horizontal');
});

// ---------- data.js: carga del índice y del fichero de cada circuito ----------
// Estas pruebas no salen a la red: se sustituye fetch por un doble que sirve
// los JSON de prueba y apunta qué rutas se han pedido.

const pruebasAsync = [];

function testAsync(nombre, fn) {
  pruebasAsync.push({ nombre, fn });
}

async function rechaza(fn, nombre) {
  let error = null;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  if (!error) throw new Error(`${nombre}: debía lanzar un error`);
  return error;
}

// Respuesta mínima con la forma que espera js/data.js (ok, status, headers y
// text): content-type JSON y content-length de verdad.
function respuestaJson(valor) {
  const texto = JSON.stringify(valor);
  return {
    ok: true,
    status: 200,
    headers: {
      get(nombre) {
        const clave = String(nombre).toLowerCase();
        if (clave === 'content-type') return 'application/json';
        if (clave === 'content-length') return String(byteLength(texto));
        return null;
      }
    },
    text() {
      return Promise.resolve(texto);
    }
  };
}

function respuesta404() {
  return {
    ok: false,
    status: 404,
    headers: {
      get() {
        return 'application/json';
      }
    },
    text() {
      return Promise.resolve('{}');
    }
  };
}

// Ejecuta «fn» con un fetch falso que sirve «rutas» (objeto ruta → JSON) y
// devuelve 404 para lo demás. A «fn» le llega la lista de rutas pedidas.
async function conFetchFalso(rutas, fn) {
  const original = globalThis.fetch;
  const pedidas = [];
  globalThis.fetch = (url) => {
    const clave = String(url);
    pedidas.push(clave);
    if (Object.prototype.hasOwnProperty.call(rutas, clave)) {
      return Promise.resolve(respuestaJson(rutas[clave]));
    }
    return Promise.resolve(respuesta404());
  };
  try {
    return await fn(pedidas);
  } finally {
    globalThis.fetch = original;
  }
}

testAsync('carga v3: el índice y un circuito se piden y validan', async () => {
  clearDataCache();
  const circuito = circuitosV2Ok().circuits[0];
  await conFetchFalso(
    { 'data/circuits.json': indiceOk(), 'data/circuits/ovalo.json': circuito },
    async (pedidas) => {
      const indice = await loadCircuitIndex();
      eq(indice.version, 3, 'versión del índice');
      eq(indice.circuits.length, 1, 'una entrada');
      eq(indice.circuits[0].turns, 3, 'curvas del índice');
      const devuelto = await loadCircuit('ovalo');
      eq(devuelto.id, 'ovalo', 'id del circuito');
      eq(devuelto.corners.length, 3, 'curvas del circuito');
      eq(pedidas.filter((p) => p === 'data/circuits/ovalo.json').length, 1,
        'el fichero del circuito se pide una sola vez');
      eq(pedidas[0], 'data/circuits.json', 'lo primero es el índice');
    });
});

testAsync('carga v3: un id fuera del índice no pide ningún fichero', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/circuits.json': indiceOk() }, async (pedidas) => {
    const err = await rechaza(() => loadCircuit('no-existe'), 'id fuera del índice');
    ok(err instanceof DataError, 'es DataError');
    eq(pedidas.length, 1, 'solo se pide el índice');
  });
});

testAsync('carga v3: un fichero con otro id se rechaza', async () => {
  clearDataCache();
  const otro = circuitosV2Ok().circuits[0];
  otro.id = 'otro';
  await conFetchFalso(
    { 'data/circuits.json': indiceOk(), 'data/circuits/ovalo.json': otro },
    async () => {
      const err = await rechaza(() => loadCircuit('ovalo'), 'id del fichero distinto');
      ok(err instanceof DataError, 'es DataError');
      ok(err.message.includes('"otro"'), 'el mensaje dice qué id trae el fichero');
    });
});

testAsync('carga v3: loadCircuits junta los ficheros del índice', async () => {
  clearDataCache();
  const circuito = circuitosV2Ok().circuits[0];
  await conFetchFalso(
    { 'data/circuits.json': indiceOk(), 'data/circuits/ovalo.json': circuito },
    async () => {
      const doc = await loadCircuits();
      eq(doc.version, 3, 'versión');
      eq(doc.circuits.length, 1, 'un circuito');
      eq(doc.circuits[0].id, 'ovalo', 'id del circuito');
    });
});

testAsync('carga v3: un índice con file manipulado se rechaza sin pedir circuitos', async () => {
  clearDataCache();
  const mal = indiceOk();
  mal.circuits[0].file = 'circuits/../ovalo.json';
  await conFetchFalso({ 'data/circuits.json': mal }, async (pedidas) => {
    const err = await rechaza(() => loadCircuitIndex(), 'file manipulado');
    ok(err instanceof DataError, 'es DataError');
    eq(pedidas.length, 1, 'solo se pide el índice');
  });
});

testAsync('carga v3: si falta el fichero del circuito, el error lo nombra', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/circuits.json': indiceOk() }, async () => {
    const err = await rechaza(() => loadCircuit('ovalo'), 'fichero ausente');
    ok(err instanceof DataError, 'es DataError');
    ok(err.message.includes('data/circuits/ovalo.json'), 'el mensaje nombra el fichero');
  });
});

testAsync('carga v2: el circuits.json de hoy sigue funcionando', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/circuits.json': circuitosV2Ok() }, async (pedidas) => {
    const indice = await loadCircuitIndex();
    eq(indice.circuits[0].turns, 3, 'turns sale de corners');
    eq(indice.circuits[0].file, 'circuits/ovalo.json', 'file por convenio del id');
    const circuito = await loadCircuit('ovalo');
    eq(circuito.corners.length, 3, 'circuito completo');
    const doc = await loadCircuits();
    eq(doc.version, 2, 'loadCircuits devuelve el documento v2');
    ok(!pedidas.includes('data/circuits/ovalo.json'), 'v2 no pide ficheros sueltos');
    const err = await rechaza(() => loadCircuit('otro'), 'id fuera del documento v2');
    ok(err instanceof DataError, 'es DataError');
  });
});

// ---------- data.js: carga de coches (v1 completa y v2 con índice) ----------

testAsync('coches v1: loadCars valida y añade la silueta deducida', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/cars.json': cochesOk() }, async (pedidas) => {
    const doc = await loadCars();
    eq(doc.version, 1, 'versión');
    eq(doc.cars.length, 1, 'un coche');
    eq(doc.cars[0].silhouette, 'roadster', 'silueta deducida');
    eq(pedidas[0], 'data/cars.json', 'se pide el documento de coches');
    eq(pedidas.length, 1, 'la v1 no pide ficheros sueltos');
  });
});

testAsync('coches v2: loadCars devuelve el índice validado', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/cars.json': indiceCochesOk() }, async (pedidas) => {
    const doc = await loadCars();
    eq(doc.version, 2, 'versión');
    eq(doc.cars.length, 1, 'una entrada');
    eq(doc.cars[0].file, 'data/cars/mx5.json', 'ruta del fichero');
    eq(pedidas.length, 1, 'solo se pide el índice');
  });
});

testAsync('coches v2: loadCars valida las marcas del summary contra el glosario', async () => {
  clearDataCache();
  const glosario = glosarioSintetico();
  const indice = indiceCochesOk();
  indice.cars[0].summary = 'Coche que perdona el [[trail-braking|trail-braking]].';
  await conFetchFalso({ 'data/cars.json': indice }, async () => {
    const doc = await loadCars(glosario);
    eq(doc.cars.length, 1, 'una entrada');
  });
});

testAsync('coches v2: loadCars rechaza un summary con un id fuera del glosario', async () => {
  clearDataCache();
  const glosario = glosarioSintetico();
  const indice = indiceCochesOk();
  indice.cars[0].summary = 'Coche con [[subviraje|subviraje]] en las lentas.';
  await conFetchFalso({ 'data/cars.json': indice }, async () => {
    const err = await rechaza(() => loadCars(glosario), 'id fuera del glosario');
    ok(err instanceof DataError, 'es DataError');
    ok(err.message.includes('subviraje'), 'el mensaje nombra el id que falla');
  });
});

testAsync('coches v2: sin glosario, loadCars solo valida la sintaxis de las marcas', async () => {
  clearDataCache();
  const indice = indiceCochesOk();
  indice.cars[0].summary = 'Coche con [[subviraje|subviraje]] en las lentas.';
  await conFetchFalso({ 'data/cars.json': indice }, async () => {
    const doc = await loadCars();
    eq(doc.cars.length, 1, 'una entrada');
  });
});

testAsync('coches v2: loadCar pide exactamente data/cars/<id>.json', async () => {
  clearDataCache();
  await conFetchFalso(
    { 'data/cars.json': indiceCochesOk(), 'data/cars/mx5.json': ficheroCocheOk() },
    async (pedidas) => {
      const coche = await loadCar('mx5');
      eq(coche.id, 'mx5', 'id del coche');
      eq(coche.tips.driving.length, 1, 'tips del coche completo');
      eq(pedidas.filter((p) => p === 'data/cars/mx5.json').length, 1,
        'el fichero del coche se pide una sola vez');
      eq(pedidas[0], 'data/cars.json', 'lo primero es el índice');
    });
});

testAsync('coches v2: un id fuera del índice no pide ningún fichero', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/cars.json': indiceCochesOk() }, async (pedidas) => {
    const err = await rechaza(() => loadCar('no-existe'), 'id fuera del índice');
    ok(err instanceof DataError, 'es DataError');
    eq(pedidas.length, 1, 'solo se pide el índice');
  });
});

testAsync('coches v2: un fichero con otro id se rechaza', async () => {
  clearDataCache();
  const otro = ficheroCocheOk();
  otro.car.id = 'otro';
  await conFetchFalso(
    { 'data/cars.json': indiceCochesOk(), 'data/cars/mx5.json': otro },
    async () => {
      const err = await rechaza(() => loadCar('mx5'), 'id del fichero distinto');
      ok(err instanceof DataError, 'es DataError');
      ok(err.message.includes('"otro"'), 'el mensaje dice qué id trae el fichero');
    });
});

testAsync('coches v2: si falta el fichero del coche, el error lo nombra', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/cars.json': indiceCochesOk() }, async () => {
    const err = await rechaza(() => loadCar('mx5'), 'fichero ausente');
    ok(err instanceof DataError, 'es DataError');
    ok(err.message.includes('data/cars/mx5.json'), 'el mensaje nombra el fichero');
  });
});

testAsync('coches v1: loadCar busca el coche en la lista', async () => {
  clearDataCache();
  await conFetchFalso({ 'data/cars.json': cochesOk() }, async (pedidas) => {
    const coche = await loadCar('mx5');
    eq(coche.id, 'mx5', 'id');
    eq(coche.silhouette, 'roadster', 'silueta deducida');
    eq(pedidas.length, 1, 'solo se pide el documento');
    const err = await rechaza(() => loadCar('otro'), 'id fuera de la lista');
    ok(err instanceof DataError, 'es DataError');
  });
});

// N-6 de ux-10 (B-5 de ux-9): si falta un SVG de silueta, el CSS pinta un
// rectángulo gris en cada tarjeta. Esta prueba pide los 10 del contrato al
// mismo origen (CSP connect-src 'self'); no usa el fetch falso de las pruebas
// de carga ni sale de la web.
testAsync('siluetas: los 10 SVG de assets/cars existen y responden', async () => {
  eq(CAR_SILHOUETTES.length, 10, 'diez siluetas en el contrato');
  const fallos = [];
  for (const forma of CAR_SILHOUETTES) {
    const ruta = `assets/cars/${forma}.svg`;
    let respuesta = null;
    try {
      respuesta = await fetch(ruta, { credentials: 'omit' });
    } catch (e) {
      fallos.push(`${ruta} (${e instanceof Error ? e.message : String(e)})`);
      continue;
    }
    if (!respuesta || !respuesta.ok) {
      fallos.push(`${ruta} (${respuesta ? respuesta.status : 'sin respuesta'})`);
    }
  }
  if (fallos.length > 0) {
    throw new Error(`faltan SVG de silueta: ${fallos.join(', ')}`);
  }
});

// ---------- effects.js: funciones puras ----------

test('effects: formatoCuenta deja los enteros sin separador de miles', () => {
  eq(formatoCuenta(0), '0', 'cero');
  eq(formatoCuenta(200), '200', 'doscientas');
  eq(formatoCuenta(1065), '1065', 'mil sesenta y cinco');
});

test('effects: formatoCuenta usa coma decimal y respeta los decimales', () => {
  eq(formatoCuenta(7.004, 3), '7,004', 'tres decimales');
  eq(formatoCuenta(7, 1), '7,0', 'un decimal fijo');
  eq(formatoCuenta(7.06, 1), '7,1', 'redondeo');
});

test('effects: formatoCuenta acota decimales y no muestra negativos', () => {
  eq(formatoCuenta(-3), '0', 'negativo');
  eq(formatoCuenta(NaN), '0', 'NaN');
  eq(formatoCuenta(1, 99), '1,0000', 'decimales acotados a cuatro');
  eq(formatoCuenta(1, -2), '1', 'decimales negativos');
});

test('effects: siguienteGlifo es determinista y de un solo carácter', () => {
  eq(siguienteGlifo(0, 0), siguienteGlifo(0, 0), 'misma entrada, mismo glifo');
  eq(siguienteGlifo(3, 5), siguienteGlifo(3, 5), 'misma pareja');
  const glifo = siguienteGlifo(2, 4);
  eq(typeof glifo, 'string', 'tipo');
  eq(glifo.length, 1, 'un solo carácter');
  ok(!/\s/.test(glifo), 'sin espacios');
  ok(/^[0-9#%&*+\-/<>\[\]{}=]$/.test(glifo), 'glifo HUD permitido');
});

test('effects: siguienteGlifo admite entradas raras sin romperse', () => {
  const glifo = siguienteGlifo(NaN, Infinity);
  eq(glifo.length, 1, 'un carácter');
  ok(!/\s/.test(glifo), 'sin espacios');
});

// ---------- pages/analizador.js: elección de circuito (ux-15) ----------

const SESION_OULTON = {
  trackDisplayName: 'Oulton Park Circuit',
  trackConfig: 'Island Historic',
  trackLengthKm: 3.5309
};
const CIRCUITO_OULTON = {
  id: 'oulton-park',
  name: 'Oulton Park Circuit',
  layout: 'International',
  lengthKm: 4.307
};

test('analizador: la detección automática no monta la guía de otro trazado', () => {
  const decision = decidirGuiaCircuito(SESION_OULTON, CIRCUITO_OULTON, false);
  eq(decision.montar, false, 'no se monta la guía');
  ok(typeof decision.aviso === 'string', 'hay aviso');
  ok(decision.aviso.startsWith('Tu .ibt es de Oulton Park Circuit · Island Historic (3,531 km).'),
    `el aviso nombra el .ibt (${decision.aviso})`);
  ok(decision.aviso.includes('sin guía de curvas para este trazado.'),
    'el aviso explica que no hay guía');
});

test('analizador: la elección manual manda y avisa de la diferencia', () => {
  const decision = decidirGuiaCircuito(SESION_OULTON, CIRCUITO_OULTON, true);
  eq(decision.montar, true, 'se monta la guía pedida');
  eq(decision.aviso,
    'La guía es de Oulton Park Circuit · International (4,307 km) y tu .ibt es de '
    + 'Oulton Park Circuit · Island Historic (3,531 km): el mapa y las curvas pueden no coincidir.',
    'aviso visible de la elección manual');
  eq(decision.aviso, textoAvisoGuiaManual(SESION_OULTON, CIRCUITO_OULTON),
    'mismo texto que la función de aviso');
});

test('analizador: con el mismo trazado se monta sin aviso', () => {
  const sesion = {
    trackDisplayName: 'Charlotte Motor Speedway',
    trackConfig: '2025 Roval',
    trackLengthKm: 3.6157
  };
  const circuito = {
    id: 'charlotte-roval',
    name: 'Charlotte Motor Speedway',
    layout: 'Roval',
    lengthKm: 3.669
  };
  for (const manual of [true, false]) {
    const decision = decidirGuiaCircuito(sesion, circuito, manual);
    eq(decision.montar, true, `se monta (manual: ${manual})`);
    eq(decision.aviso, null, `sin aviso (manual: ${manual})`);
  }
  eq(decidirGuiaCircuito(sesion, null, true).montar, false, 'sin circuito no se monta');
});

test('analizador: la opción del selector distingue el trazado', () => {
  eq(etiquetaCircuito({ name: 'Charlotte Motor Speedway', layout: 'Óvalo' }),
    'Charlotte Motor Speedway (Óvalo)', 'óvalo');
  eq(etiquetaCircuito({ name: 'Charlotte Motor Speedway', layout: 'Roval' }),
    'Charlotte Motor Speedway (Roval)', 'roval');
  eq(etiquetaCircuito({ name: 'Circuit de Spa-Francorchamps', layout: '  ' }),
    'Circuit de Spa-Francorchamps', 'sin trazado no deja paréntesis vacío');
  eq(etiquetaCircuito(null), '', 'sin circuito');
});

// ---------- pintar resultados ----------

// Las pruebas de carga son asíncronas: se esperan antes de pintar para que el
// resumen cuente todas. El módulo usa await de nivel superior a propósito.
for (const prueba of pruebasAsync) {
  try {
    await prueba.fn();
    resultados.push({ nombre: prueba.nombre, ok: true, msg: '' });
  } catch (e) {
    resultados.push({ nombre: prueba.nombre, ok: false, msg: e instanceof Error ? e.message : String(e) });
  }
}

// ---------- pintar resultados y resumen de los cinco módulos ----------

// La página carga cinco módulos de pruebas: tests.js (este), tests-ibt.js,
// tests-analisis.js, tests-match.js y tests-chart.js. Cada uno publica su
// {total, fallos}: los dos últimos con la función que ya exportan, tests-ibt.js
// a través de la lista compartida #resultados (no exporta nada; se propone en
// el informe que exporte una función como los otros dos) y tests-chart.js con
// el evento «tests-resultado». El resumen superior no dice «todo correcto»
// hasta tener los cinco; mientras falte alguno dice «aún en marcha». Solo
// cuando vence el plazo de cada módulo (60 s para tests-ibt.js, que construye
// buffers grandes y publica al final, y 10 s para el resto) se avisa en rojo
// con su nombre.

const MODULOS_PRUEBAS = [
  { id: 'tests', nombre: 'tests.js' },
  { id: 'ibt', nombre: 'tests-ibt.js' },
  { id: 'analisis', nombre: 'tests-analisis.js' },
  { id: 'match', nombre: 'tests-match.js' },
  { id: 'chart', nombre: 'tests-chart.js' }
];
const ESPERA_INFORME_MS = 10000;
const ESPERA_IBT_MS = 60000;
const informes = new Map();
const sinInforme = new Set();
const esperasInforme = new Map();

// Plazo de cada módulo. tests-ibt.js solo publica al terminar todas sus
// pruebas y algunas usan buffers de 260 000 muestras: 10 s se quedaban cortos
// en equipos lentos (problema 2 de prueba-20).
function esperaDeModulo(id) {
  return id === 'ibt' ? ESPERA_IBT_MS : ESPERA_INFORME_MS;
}

function segundosDeEspera(id) {
  return Math.round(esperaDeModulo(id) / 1000);
}

function nombreModulo(id) {
  const modulo = MODULOS_PRUEBAS.find((m) => m.id === id);
  return modulo ? modulo.nombre : String(id);
}

function nombresDe(ids) {
  return ids.map(nombreModulo).join(', ');
}

function idsFaltan() {
  return MODULOS_PRUEBAS
    .filter((m) => !informes.has(m.id) && !sinInforme.has(m.id))
    .map((m) => m.id);
}

function idsSinInforme() {
  return MODULOS_PRUEBAS.filter((m) => sinInforme.has(m.id)).map((m) => m.id);
}

function totalesInformes() {
  let total = 0;
  let fallosTotales = 0;
  for (const informe of informes.values()) {
    total += informe.total;
    fallosTotales += informe.fallos;
  }
  return { total, fallos: fallosTotales };
}

// Escribe el resumen superior: en marcha, parcial con lo que falta o definitivo.
function publicarResumen() {
  if (!resumen) return;
  const { total, fallos: fallosTotales } = totalesInformes();
  const perdidos = idsSinInforme();
  const faltan = idsFaltan();
  if (perdidos.length > 0 || faltan.length > 0) {
    const base = `Recibidas ${total} pruebas de ${informes.size} de ${MODULOS_PRUEBAS.length} módulos`;
    if (perdidos.length > 0 && faltan.length > 0) {
      resumen.textContent = `${base}. Sin resultado de ${nombresDe(perdidos)}; `
        + `aún en marcha: ${nombresDe(faltan)}.`;
    } else if (perdidos.length > 0) {
      resumen.textContent = `${base}. Sin resultado de ${nombresDe(perdidos)}.`;
    } else {
      resumen.textContent = `${base}; aún en marcha: ${nombresDe(faltan)}.`;
    }
    return;
  }
  resumen.textContent = resumenPruebas(total, fallosTotales);
}

// Aviso rojo solo cuando ya está el resultado final o algún módulo no informa
// al vencer su plazo.
function publicarEstado() {
  const perdidos = idsSinInforme();
  const { fallos: fallosTotales } = totalesInformes();
  if (perdidos.length > 0) {
    const plazos = perdidos
      .map((id) => `${nombreModulo(id)}: ${segundosDeEspera(id)} s`)
      .join(', ');
    const aviso = `No hay resultado de ${nombresDe(perdidos)}. `
      + `Revisa que el módulo exista y cargue sin errores (plazo: ${plazos}).`;
    ui.showStatus(fallosTotales > 0 ? `${avisoFallos(fallosTotales)} ${aviso}` : aviso, 'error');
    return;
  }
  if (idsFaltan().length > 0) return; // todavía en marcha: no se toca #estado
  if (fallosTotales > 0) ui.showStatus(avisoFallos(fallosTotales), 'error');
}

// Cancela el plazo de un módulo en cuanto publica su informe.
function cancelarEsperaInforme(id) {
  const temporizador = esperasInforme.get(id);
  if (temporizador) {
    clearTimeout(temporizador);
    esperasInforme.delete(id);
  }
}

// Cada módulo tiene su propio plazo: si al vencer no ha publicado nada, se
// marca como ausente y el resumen deja de decir «aún en marcha» para él.
function programarEsperaInforme(id) {
  cancelarEsperaInforme(id);
  const temporizador = setTimeout(() => {
    esperasInforme.delete(id);
    if (!informes.has(id)) marcarSinInforme(id);
  }, esperaDeModulo(id));
  esperasInforme.set(id, temporizador);
}

// Registra el resultado de un módulo. Si llega después del aviso, el módulo
// deja de contar como ausente.
function registrarInforme(id, total, fallosModulo) {
  if (!MODULOS_PRUEBAS.some((m) => m.id === id)) return;
  const t = Number(total);
  const f = Number(fallosModulo);
  if (!Number.isFinite(t) || !Number.isFinite(f) || t < 0 || f < 0) return;
  informes.set(id, { total: Math.round(t), fallos: Math.round(f) });
  sinInforme.delete(id);
  cancelarEsperaInforme(id);
  publicarResumen();
  publicarEstado();
}

function marcarSinInforme(id) {
  if (!MODULOS_PRUEBAS.some((m) => m.id === id)) return;
  cancelarEsperaInforme(id);
  sinInforme.add(id);
  publicarResumen();
  publicarEstado();
}

// tests-ibt.js pinta en la lista compartida #resultados y no exporta nada: su
// resultado se deduce de los <li> que no son de este módulo. Se observa la
// lista para no depender del orden de evaluación de los scripts.
function informeDesdeLista(listaResultados) {
  let total = 0;
  let fallosModulo = 0;
  for (const item of listaResultados.querySelectorAll('li')) {
    if (item.getAttribute('data-suite') === 'tests') continue;
    total += 1;
    if (item.classList.contains('test-fail')) fallosModulo += 1;
  }
  return { total, fallos: fallosModulo };
}

function vigilarIbt(listaResultados) {
  if (!(listaResultados instanceof Element)) return Promise.resolve(null);
  return new Promise((resolve) => {
    let resuelto = false;
    const revisar = () => {
      const informe = informeDesdeLista(listaResultados);
      if (informe.total <= 0) return;
      registrarInforme('ibt', informe.total, informe.fallos);
      if (!resuelto) {
        resuelto = true;
        resolve(informe);
      }
    };
    revisar();
    if (typeof MutationObserver === 'function') {
      const observador = new MutationObserver(revisar);
      observador.observe(listaResultados, { childList: true });
    }
  });
}

// tests-analisis.js y tests-match.js ya exportan su función de pintado, que
// devuelve {total, fallos}. Se importan aquí para no duplicar la ejecución:
// el módulo se evalúa una sola vez y su propia etiqueta <script> lo reutiliza.
function cargarModulo(id, ruta, nombreFuncion) {
  return import(ruta).then((modulo) => {
    const ejecutar = modulo ? modulo[nombreFuncion] : null;
    if (typeof ejecutar !== 'function') {
      marcarSinInforme(id);
      return null;
    }
    const informe = ejecutar(null, null);
    if (informe && Number.isFinite(informe.total) && Number.isFinite(informe.fallos)) {
      registrarInforme(id, informe.total, informe.fallos);
    } else {
      marcarSinInforme(id);
    }
    return informe;
  }).catch(() => {
    marcarSinInforme(id);
    return null;
  });
}

const lista = document.getElementById('resultados');
const fallos = [];
for (const r of resultados) {
  if (!r.ok) fallos.push(r);
  if (!lista) continue;
  const texto = r.ok ? `${r.nombre}: correcto` : `${r.nombre}: FALLO — ${r.msg}`;
  lista.append(h('li', { class: r.ok ? 'test-ok' : 'test-fail', 'data-suite': 'tests' }, texto));
}
const resumen = document.getElementById('resumen-tests');

// Los avisos que llegaron antes de tener el resumen (tests-chart.js puede
// evaluarse mientras este módulo espera sus pruebas asíncronas) se registran
// ahora. A partir de aquí, cada evento se procesa al momento.
procesarAvisoPruebas = (detalle) => {
  registrarInforme(detalle.modulo, detalle.total, detalle.fallos);
};
for (const aviso of avisosPruebas) procesarAvisoPruebas(aviso);
avisosPruebas.length = 0;

registrarInforme('tests', resultados.length, fallos.length);
const esperas = [
  vigilarIbt(lista),
  cargarModulo('analisis', './tests-analisis.js', 'ejecutarPruebasAnalisis'),
  cargarModulo('match', './tests-match.js', 'ejecutarPruebasMatch')
];
Promise.all(esperas).then(() => {
  publicarResumen();
  publicarEstado();
});

// Plazo de cada módulo que aún no ha publicado: al vencer, si sigue sin
// informe, se marca como ausente (tests-ibt.js tiene 60 s; el resto, 10 s).
for (const modulo of MODULOS_PRUEBAS) {
  if (!informes.has(modulo.id)) programarEsperaInforme(modulo.id);
}
