// analizador.html: lectura de telemetría .ibt en el navegador, encaje en la
// pista de Box Line, gráficas, mapa sincronizado, tabla por curva y resumen
// en localStorage. El fichero no sale nunca del navegador y nada de lo que
// trae se usa para construir rutas: el circuito se elige solo por su id,
// validado contra el índice de data/.

import { h, clear } from '../dom.js';
import {
  loadCircuitIndex, loadCircuit, loadCars, loadReferenceTimes, loadGlossary,
  findEntry, DataError
} from '../data.js';
import {
  readIbt, IbtError, reconocerCircuito, trazadoDistinto, textoAvisoTrazado
} from '../ibt.js';
import {
  bestLap as mejorVuelta,
  deltaByDistance,
  cornerMetrics,
  compareCorners,
  compareWithGuide,
  tipsFor,
  compareWithReference
} from '../lap-analysis.js';
import { matchLap, MATCH_MAX_ERR_M, projectLatLon } from '../track-match.js';
import { renderTrackMap } from '../track-map.js';
import { createTraceChart } from '../trace-chart.js';
import { formatLapTime, formatDelta } from '../laptime.js';
import { addLap } from '../storage.js';
import * as ui from '../ui.js';

// Este módulo también exporta funciones puras que prueba js/tests.js. El
// arranque de la página se limita a analizador.html (tests.html no trae
// #ibt-fichero): así, importarlo desde las pruebas no toca el DOM ni hace
// fetch.
const esPaginaAnalizador = document.getElementById('ibt-fichero') !== null;
if (esPaginaAnalizador) ui.init();

const KEY_ANALISIS = 'irapp:ibt:v1';
const MAX_COMPARAR = 3;
const MAX_ANALISIS = 200;
// Seguridad B-2: lo que viene de localStorage es hostil. No se parsea un texto
// de más de 256 KiB ni se recorre una lista de análisis sin tope.
const MAX_BRUTO_ANALISIS = 256 * 1024;
const MAX_ENTRADAS_ANALISIS = 512;
const MAX_VUELTAS_LISTA = 500;
const RETARDO_LECTURA_MS = 500;
const ID_RE = /^[a-z0-9-]{1,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_MS = 30000;
const MAX_MS = 600000;

// Canales de las gráficas, en el orden de docs/IBT.md (delta, velocidad,
// acelerador, freno, marcha y volante). El volante se queda fuera si el .ibt
// no lo trae; trace-chart decide qué puede pintar con los datos que recibe.
// UX A2: alturas repartidas por canal, pasadas como opción que trace-chart ya
// admite (height, en píxeles CSS). El Δt es el que más se mira y el que más
// alto va; gas, freno y volante ganan área de datos sin perder el título del
// carril, y la marcha se queda compacta.
const CANALES = [
  { id: 'delta', height: 160 },
  { id: 'speed', height: 140 },
  { id: 'throttle', height: 96 },
  { id: 'brake', height: 96 },
  { id: 'gear', height: 68 },
  { id: 'steer', height: 96 }
];

// Alias de los nombres que publica iRacing en TrackName frente a los ids de
// data/circuits.json. Se comparan normalizados (minúsculas, sin acentos y
// sin signos), junto con el nombre del circuito y su propio id.
const ALIAS_CIRCUITOS = {
  spa: ['spa', 'spa francorchamps', 'circuit de spa francorchamps'],
  monza: ['monza', 'autodromo nazionale monza', 'autodromo di monza'],
  silverstone: ['silverstone', 'silverstone circuit', 'silverstone grand prix'],
  'laguna-seca': ['laguna seca', 'weathertech raceway laguna seca', 'mazda raceway laguna seca'],
  suzuka: ['suzuka', 'suzuka circuit', 'suzuka international racing course'],
  'road-atlanta': ['road atlanta', 'michelin raceway road atlanta']
};

// Lo mismo para el coche del piloto (CarScreenName del YAML).
const ALIAS_COCHES = {
  mx5: ['global mazda mx 5 cup', 'mazda mx 5 cup', 'mx 5', 'mx5'],
  gr86: ['toyota gr86', 'gr86'],
  'm4-gt3': ['bmw m4 gt3', 'm4 gt3'],
  gt4: ['porsche 718 cayman gt4 clubsport', 'porsche 718 cayman gt4', '718 gt4'],
  ff1600: ['ray ff1600', 'ff1600']
};

const estado = {
  glosario: null,
  indice: null,
  cars: null,
  refTimes: null,
  errorDatos: null,
  circuito: null,
  circuitoId: null,
  corners: null,
  principal: null,
  otro: null,
  coche: null,
  referencia: null,
  comparar: [],
  vistas: new WeakMap(),
  chart: null,
  mapApi: null,
  modoMapa: null,
  mapaCircuitoId: null,
  mapaGpsLap: null,
  mapaGpsSinDatos: false,
  avisoTrazado: null,
  cursorS: 0,
  orden: { key: 'curva', dir: 1 },
  focoTabla: null,
  filasCurvas: [],
  thColumnas: [],
  seleccionCurva: null,
  elementosVuelta: [],
  ultimoError: null,
  cargandoCircuito: false,
  busy: false
};

// ---------- utilidades ----------

function esObjeto(valor) {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function esNumero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

// Una sola fuente de verdad para la guía de curvas: la usan la tabla, la
// leyenda y el mapa. Sin guía no se pintan insignias ni la leyenda de frenadas;
// con guía, la tabla y las insignias salen del mismo estado.
function hayGuiaCurvas() {
  return estado.circuito !== null && estado.circuitoId !== null;
}

// Texto de fuera (YAML, motivos del lector): fuera caracteres de control y
// recortado; se pinta siempre con textContent.
function limpiarTexto(valor, max) {
  if (typeof valor !== 'string') return '';
  let texto = valor.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  texto = texto.replace(/\s+/g, ' ').trim();
  const tope = Number.isInteger(max) && max > 0 ? max : 120;
  if (texto.length > tope) texto = texto.slice(0, tope).trim();
  return texto;
}

function normaliza(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Preferencia de movimiento reducido del sistema. La usan los desplazamientos
// suaves (UX M3): con ella, scrollIntoView va con behavior 'auto'.
function prefiereMenosMovimiento() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

// Kilómetros con coma decimal y tres decimales, como el resto de la web.
function kmTexto(valor) {
  const km = Number(valor);
  if (!Number.isFinite(km) || km <= 0) return '—';
  return km.toFixed(3).replace('.', ',');
}

// M-1 (ux-15): el nombre solo no distingue los dos Charlotte. Las opciones de
// los selectores de circuito llevan el trazado entre paréntesis. La misma
// regla está en js/pages/mis-tiempos.js: importar esta página desde allí
// arrastraría el lector .ibt y el mapa sin necesidad.
export function etiquetaCircuito(circuito) {
  if (!circuito || typeof circuito !== 'object') return '';
  const nombre = typeof circuito.name === 'string' ? circuito.name : '';
  const layout = typeof circuito.layout === 'string' ? circuito.layout.trim() : '';
  return layout.length > 0 ? `${nombre} (${layout})` : nombre;
}

// Aviso cuando la guía se monta a mano sobre un .ibt de otra longitud: se
// explica qué guía es y qué fichero se está analizando (A-1 de ux-15).
export function textoAvisoGuiaManual(sesion, circuito) {
  const guiaNombre = limpiarTexto(circuito && circuito.name, 120) || 'el circuito de la web';
  const guiaLayout = limpiarTexto(circuito && circuito.layout, 120) || 'sin trazado';
  const sesionNombre = limpiarTexto(sesion && sesion.trackDisplayName, 120)
    || limpiarTexto(sesion && sesion.trackName, 120)
    || 'un circuito sin nombre';
  const sesionConfig = limpiarTexto(sesion && sesion.trackConfig, 120) || 'sin configuración';
  return `La guía es de ${guiaNombre} · ${guiaLayout} (${kmTexto(circuito && circuito.lengthKm)} km) `
    + `y tu .ibt es de ${sesionNombre} · ${sesionConfig} (${kmTexto(sesion && sesion.trackLengthKm)} km): `
    + 'el mapa y las curvas pueden no coincidir.';
}

// A-1 (ux-15): decide si la guía se monta y con qué aviso. La detección
// automática no monta la guía si el trazado no coincide; la elección manual
// manda y monta siempre, con el aviso visible. Función pura para probarla.
export function decidirGuiaCircuito(sesion, circuito, manual) {
  if (!circuito || typeof circuito !== 'object') return { montar: false, aviso: null };
  if (!sesion || !trazadoDistinto(sesion, circuito)) return { montar: true, aviso: null };
  if (manual) return { montar: true, aviso: textoAvisoGuiaManual(sesion, circuito) };
  return { montar: false, aviso: textoAvisoTrazado(sesion, circuito) };
}

function fechaValida(texto) {
  if (typeof texto !== 'string' || !DATE_RE.test(texto)) return false;
  const partes = texto.split('-');
  const mes = Number(partes[1]);
  const dia = Number(partes[2]);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31;
}

// "2026-12-04" → "04/12/2026", sin crear objetos Date.
function fechaLocal(iso) {
  if (!fechaValida(iso)) return '';
  const partes = iso.split('-');
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

// s de los datos (origen en points[0]) a la s del encaje (origen en la meta).
function sLocal(s) {
  const circuito = estado.circuito;
  if (!circuito || !circuito.geometry) return Number(s);
  const L = Number(circuito.geometry.lengthM);
  const meta = Number(circuito.startFinishS) || 0;
  if (!(L > 0)) return Number(s);
  let valor = (Number(s) - meta) % L;
  if (valor < 0) valor += L;
  return valor;
}

function segundosTexto(valor) {
  if (!esNumero(valor)) return '—';
  return `${valor >= 0 ? '+' : ''}${valor.toFixed(3)} s`;
}

function enteroConSigno(valor, unidad) {
  if (!esNumero(valor)) return '—';
  const redondeado = Math.round(valor);
  return `${redondeado > 0 ? '+' : ''}${redondeado} ${unidad}`;
}

function msDeVuelta(lap) {
  if (!lap || !esNumero(lap.timeS) || lap.timeS <= 0) return null;
  const ms = Math.round(lap.timeS * 1000);
  return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
}

// ---------- estado, progreso y avisos ----------

function ponerProgreso(valor, visible) {
  const el = document.getElementById('ibt-progreso');
  if (!el) return;
  const caja = el.closest('.analysis-progress');
  if (caja instanceof HTMLElement) caja.hidden = !visible;
  el.hidden = !visible;
  if (!visible) {
    el.removeAttribute('aria-valuenow');
    el.removeAttribute('aria-valuetext');
    return;
  }
  const pct = Math.max(0, Math.min(100, Math.round(Number(valor) * 100)));
  el.setAttribute('role', 'progressbar');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.setAttribute('aria-valuenow', String(pct));
  el.setAttribute('aria-valuetext', `${pct} % leído`);
  // <progress> nativo: se usa su propiedad value (no es un atributo style).
  if (typeof el.value === 'number' && 'max' in el) {
    el.max = 100;
    el.value = pct;
    return;
  }
  // Barra propia: un único hijo que crece (CSSOM, permitido por la CSP).
  if (el.children.length === 1 && el.firstElementChild instanceof HTMLElement) {
    el.firstElementChild.style.setProperty('inline-size', `${pct}%`);
    return;
  }
  if (el.children.length === 0) el.textContent = `Leyendo el fichero: ${pct} %`;
}

function ocupado(valor) {
  estado.busy = Boolean(valor);
  for (const id of ['ibt-fichero', 'ibt-otro']) {
    const nodo = document.getElementById(id);
    if (nodo instanceof HTMLElement && 'disabled' in nodo) nodo.disabled = estado.busy;
  }
  const selector = document.getElementById('ibt-circuito');
  if (selector instanceof HTMLElement && 'disabled' in selector) selector.disabled = estado.busy;
}

// Mensaje de error visible en #estado (región viva de la página) y, si no hay
// sesión válida o el fallo es de datos, también en el panel de sesión.
function mostrarError(mensaje, { fatal = false } = {}) {
  const texto = typeof mensaje === 'string' && mensaje.length > 0
    ? mensaje
    : 'No se ha podido completar la operación.';
  ui.showStatus(texto, 'error');
  if (fatal || estado.principal === null) {
    estado.ultimoError = texto;
    const cont = document.getElementById('sesion');
    if (cont) {
      clear(cont);
      cont.append(h('p', { class: 'state-error' }, texto));
    }
  }
}

function mensajeDatos(err) {
  if (err instanceof DataError) return `Los datos no son válidos: ${err.message}`;
  return 'No se han podido cargar los datos de circuitos o coches. Recarga la página.';
}

function mensajeIbt(err) {
  if (err instanceof IbtError) return err.message;
  if (err && typeof err.message === 'string' && err.message.length > 0) {
    return `No se ha podido leer el .ibt: ${limpiarTexto(err.message, 160)}`;
  }
  return 'No se ha podido leer el .ibt. Comprueba que el fichero no está dañado.';
}

// seguridad-7 M-2: los avisos que devuelve el lector (campos que faltan,
// vueltas descartadas…) se anuncian en #estado. Se escriben con textContent a
// través de showStatus y no pisan un error que ya esté explicando el problema.
function mostrarAvisosFichero(warnings) {
  if (!Array.isArray(warnings) || warnings.length === 0) return;
  const textos = [];
  for (const aviso of warnings) {
    const limpio = limpiarTexto(aviso, 160);
    if (limpio.length === 0) continue;
    textos.push(limpio);
    if (textos.length >= 5) break;
  }
  if (textos.length === 0) return;
  const el = document.getElementById('estado');
  if (el instanceof HTMLElement && el.classList.contains('state-error')) return;
  const previo = el && typeof el.textContent === 'string' ? el.textContent.trim() : '';
  const prefijo = textos.length === 1 ? 'Aviso del fichero:' : 'Avisos del fichero:';
  const texto = `${prefijo} ${textos.join(' ')}`;
  ui.showStatus(previo.length > 0 ? `${previo} ${texto}` : texto, 'empty');
}

// prueba-16 D3: «Abrir otro .ibt» solo tiene sentido cuando ya hay un primer
// fichero analizado. El HTML lo trae oculto y se enseña al terminar el primero.
function mostrarBotonOtroFichero() {
  const otro = document.getElementById('ibt-otro');
  if (otro instanceof HTMLElement) otro.hidden = false;
}

// ---------- resumen en localStorage (irapp:ibt:v1) ----------

function analisisValido(datos) {
  if (!esObjeto(datos) || datos.v !== 1 || !Array.isArray(datos.analyses)) return null;
  const analyses = [];
  // Se acota antes del bucle: una lista enorme de entradas inválidas no puede
  // hacer recorrer cientos de miles de objetos (B-2).
  const entradas = datos.analyses.length > MAX_ENTRADAS_ANALISIS
    ? datos.analyses.slice(0, MAX_ENTRADAS_ANALISIS)
    : datos.analyses;
  for (const entrada of entradas) {
    if (analyses.length >= MAX_ANALISIS) break;
    if (!esObjeto(entrada)) continue;
    if (typeof entrada.circuit !== 'string' || !ID_RE.test(entrada.circuit)) continue;
    if (typeof entrada.car !== 'string' || !ID_RE.test(entrada.car)) continue;
    if (!Number.isInteger(entrada.ms) || entrada.ms < MIN_MS || entrada.ms > MAX_MS) continue;
    if (!fechaValida(entrada.date)) continue;
    const corners = [];
    if (Array.isArray(entrada.corners)) {
      for (const curva of entrada.corners) {
        if (corners.length >= 25) break;
        if (!esObjeto(curva)) continue;
        if (typeof curva.id !== 'string' || !ID_RE.test(curva.id)) continue;
        if (!Number.isInteger(curva.ms) || curva.ms < 0 || curva.ms > MAX_MS) continue;
        corners.push({ id: curva.id, ms: curva.ms });
      }
    }
    analyses.push({
      circuit: entrada.circuit,
      car: entrada.car,
      ms: entrada.ms,
      date: entrada.date,
      corners
    });
  }
  return { v: 1, analyses };
}

function leerAnalisis() {
  let bruto = null;
  try {
    bruto = window.localStorage.getItem(KEY_ANALISIS);
  } catch {
    bruto = null;
  }
  if (typeof bruto !== 'string' || bruto.length === 0) return { v: 1, analyses: [] };
  // B-2: el texto de localStorage se rechaza entero por tamaño antes de
  // JSON.parse; no se intenta rescatar nada de un valor desproporcionado.
  if (bruto.length > MAX_BRUTO_ANALISIS) return { v: 1, analyses: [] };
  let datos = null;
  try {
    datos = JSON.parse(bruto);
  } catch {
    return { v: 1, analyses: [] };
  }
  return analisisValido(datos) || { v: 1, analyses: [] };
}

function escribirAnalisis(datos) {
  const limpio = analisisValido(datos);
  if (limpio === null) return false;
  try {
    window.localStorage.setItem(KEY_ANALISIS, JSON.stringify(limpio));
    return true;
  } catch {
    return false;
  }
}

function borrarAnalisis() {
  try {
    window.localStorage.removeItem(KEY_ANALISIS);
    return true;
  } catch {
    return false;
  }
}

// ---------- identificación de circuito y coche ----------

// Reconocimiento por capas (alias, nombre visible y palabras del nombre) y
// comprobación del trazado. Si el circuito se reconoce pero la longitud no
// cuadra, se sigue sin guía de curvas y se explica por qué.
function circuitoDeSesion(session) {
  const indice = estado.indice;
  const vacio = { circuito: null, trazadoDistinto: false, aviso: null };
  if (!indice || !Array.isArray(indice.circuits)) return vacio;
  const circuito = reconocerCircuito(session, indice.circuits, ALIAS_CIRCUITOS);
  if (circuito === null) return vacio;
  if (trazadoDistinto(session, circuito)) {
    return {
      circuito,
      trazadoDistinto: true,
      aviso: textoAvisoTrazado(session, circuito)
    };
  }
  return { circuito, trazadoDistinto: false, aviso: null };
}

// Longitud de la vuelta en el eje del .ibt (la última muestra de dist).
function longitudDeVuelta(lap) {
  if (!lap || !lap.dist || typeof lap.dist.length !== 'number') return 0;
  const total = lap.dist.length;
  if (total === 0) return 0;
  const ultimo = Number(lap.dist[total - 1]);
  return Number.isFinite(ultimo) && ultimo > 0 ? ultimo : 0;
}

// Geometría mínima para el mapa cuando no hay guía de curvas: se dibuja la
// línea que recorrió el GPS de la vuelta de referencia, proyectada al plano
// local (equirectangular, en metros, igual que el resto del mapa). No hay
// curvas, ni frenadas, ni meta de iRacing: solo la forma real de la vuelta.
function circuitoGpsDeVuelta(lap) {
  if (!lap || !lap.lat || !lap.lon) return null;
  const lat = lap.lat;
  const lon = lap.lon;
  const total = Math.min(lat.length, lon.length);
  if (!(total >= 8)) return null;

  const valida = (la, lo) => Number.isFinite(la) && Number.isFinite(lo)
    && la >= -90 && la <= 90 && lo >= -180 && lo <= 180 && !(la === 0 && lo === 0);

  let originLat = null;
  let originLon = null;
  for (let i = 0; i < total; i++) {
    const la = Number(lat[i]);
    const lo = Number(lon[i]);
    if (!valida(la, lo)) continue;
    originLat = la;
    originLon = lo;
    break;
  }
  if (originLat === null || originLon === null) return null;

  const origen = { originLat, originLon };
  // Con 2 m de resolución sobra detalle; el mapa no necesita 50 000 puntos.
  const paso = Math.max(1, Math.floor(total / 1500));
  const puntos = [];
  for (let i = 0; i < total; i += paso) {
    const la = Number(lat[i]);
    const lo = Number(lon[i]);
    if (!valida(la, lo)) continue;
    const p = projectLatLon(la, lo, origen);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const previo = puntos[puntos.length - 1];
    if (previo && Math.hypot(p.x - previo[0], p.y - previo[1]) < 1) continue;
    puntos.push([p.x, p.y]);
    if (puntos.length >= 2000) break;
  }
  if (puntos.length < 8) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of puntos) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  if (!(maxX - minX > 20) || !(maxY - minY > 20)) return null;

  const L = longitudDeVuelta(lap);
  if (!(L > 100)) return null;
  return {
    id: 'gps',
    name: 'Tu vuelta por GPS',
    layout: 'sin guía de curvas',
    country: '',
    lengthKm: L / 1000,
    direction: 'cw',
    geometry: { points: puntos, lengthM: L, widthM: 10, originLat, originLon },
    corners: [],
    zones: [],
    startFinishS: 0
  };
}

function cocheDeSesion(session) {
  const cars = estado.cars;
  if (!cars || !Array.isArray(cars.cars)) return null;
  const nombre = normaliza(session && session.carName);
  if (nombre.length < 2) return null;

  const nombresDe = (coche) => {
    const lista = [normaliza(coche.id), normaliza(coche.name)];
    for (const alias of ALIAS_COCHES[coche.id] || []) lista.push(normaliza(alias));
    return lista;
  };

  for (const coche of cars.cars) {
    if (nombresDe(coche).includes(nombre)) return coche;
  }
  for (const coche of cars.cars) {
    const propio = normaliza(coche.name);
    if (propio.length >= 4 && (propio.includes(nombre) || nombre.includes(propio))) return coche;
  }
  return null;
}

// ---------- paneles ----------

function par(term, valor) {
  return h('div', {}, h('dt', {}, term), h('dd', {}, valor));
}

function encajeTexto(vista) {
  if (!vista || !vista.match) return 'sin datos de GPS suficientes para encajar la vuelta';
  const q = vista.match.quality;
  if (!q) return 'sin datos de encaje';
  if (!Number.isFinite(q.medianErrM)) {
    return 'sin muestras de GPS: no se puede medir el error lateral';
  }
  const error = q.medianErrM.toFixed(1).replace('.', ',');
  const porcentaje = Math.round(q.matchedPct);
  return `error lateral medio ${error} m, ${porcentaje} % de muestras encajadas`;
}

// seguridad-7 M-2: pintar el panel no puede tumbar la lectura. Un atributo no
// admitido o un nodo que no se puede crear en renderSesion dejaba la página
// sin selector de circuito y con un error falso; con este cinturón, el fallo
// se queda en un aviso del propio panel y el análisis continúa.
function renderSesion() {
  try {
    pintarSesion();
  } catch {
    const cont = document.getElementById('sesion');
    if (cont && cont.textContent.trim() === '') {
      cont.textContent = 'No se ha podido pintar el resumen de la sesión, pero el análisis sigue disponible.';
    }
  }
}

function pintarSesion() {
  const cont = document.getElementById('sesion');
  if (!cont) return;
  clear(cont);

  if (estado.errorDatos) {
    cont.append(h('p', { class: 'state-error' }, estado.errorDatos));
    return;
  }
  if (estado.principal === null && estado.ultimoError !== null) {
    cont.append(h('p', { class: 'state-error' }, estado.ultimoError));
    return;
  }
  if (estado.busy && estado.principal === null) {
    cont.append(h('p', { class: 'state-loading' }, 'Cargando los datos de circuitos y coches…'));
    return;
  }
  if (estado.principal === null) {
    cont.append(h('p', { class: 'state-empty' },
      'Sube un fichero .ibt de iRacing para analizarlo. Se lee aquí mismo: el fichero no se sube a ningún sitio '
      + 'y no se guarda. Solo se guarda un resumen de tu mejor vuelta en este navegador.'));
    return;
  }

  const sesion = estado.principal.session || {};
  const totalVueltas = estado.principal.laps.length;
  const validas = estado.principal.laps.filter((l) => l.valid).length;
  const pares = [
    par('Circuito del fichero', limpiarTexto(sesion.trackDisplayName, 120)
      || limpiarTexto(sesion.trackName, 120) || 'sin nombre'),
    par('Nombre interno', limpiarTexto(sesion.trackName, 120) || '—'),
    par('Configuración', limpiarTexto(sesion.trackConfig, 120) || '—'),
    par('Longitud declarada', esNumero(sesion.trackLengthKm)
      ? `${sesion.trackLengthKm.toLocaleString('es-ES', { maximumFractionDigits: 3 })} km`
      : '—'),
    par('Coche del piloto', limpiarTexto(sesion.carName, 120) || 'sin nombre'),
    par('Vueltas completas', `${totalVueltas} (${validas} válidas)`),
    par('Muestreo', esNumero(estado.principal.tickRate)
      ? `${estado.principal.tickRate} Hz`
      : '—')
  ];
  cont.append(h('dl', { class: 'detail-grid' }, pares));

  if (estado.coche === null) {
    cont.append(h('p', { class: 'state-empty' },
      'El coche del .ibt no coincide con ninguno de los que tiene la web. Se puede analizar la vuelta, '
      + 'pero no se compara con los tiempos de referencia.'));
  }

  if (!hayGuiaCurvas()) {
    if (estado.avisoTrazado !== null) {
      cont.append(h('p', { class: 'state-error' }, estado.avisoTrazado));
      cont.append(h('p', { class: 'state-empty' },
        'El análisis sigue disponible: vueltas, gráficas por distancia y comparación entre vueltas con el '
        + 'LapDist y el GPS del propio .ibt. Si el trazado de la web sí es el tuyo, elígelo aquí:'));
    } else {
      cont.append(h('p', { class: 'state-empty' },
        'No he reconocido el circuito por el nombre de la sesión. Elige a cuál pertenece:'));
    }
    const selector = h('select', { id: 'ibt-circuito', 'aria-label': 'Circuito del fichero .ibt' },
      h('option', { value: '' }, 'Elige un circuito'),
      (estado.indice ? estado.indice.circuits : [])
        .map((c) => h('option', { value: c.id }, etiquetaCircuito(c))));
    selector.value = estado.circuitoId || '';
    selector.addEventListener('change', () => {
      const id = selector.value;
      if (!ID_RE.test(id)) return;
      // Es una elección manual: manda incluso si la longitud no coincide con
      // la del .ibt (A-1 de ux-15).
      aplicarCircuito(id, null, true);
    });
    cont.append(selector);
  } else {
    // La guía se ha montado a mano sobre un .ibt de otra longitud: el aviso
    // va en el cuerpo, visible, además del anuncio para lectores.
    if (estado.avisoTrazado !== null) {
      cont.append(h('p', { class: 'state-empty' }, estado.avisoTrazado));
    }
    cont.append(h('p', {},
      h('strong', {}, `Circuito de la web: ${estado.circuito.name}`),
      ' · Elige una referencia y hasta tres vueltas para comparar en la lista.'));
  }

  if (estado.otro !== null) {
    cont.append(h('p', { class: 'chip' },
      `Segundo fichero: ${estado.otro.laps.length} vueltas completas`));
  }

  // Fiabilidad del encaje de la referencia elegida. Sin guía de curvas no hay
  // encaje que medir: el mapa y las gráficas usan la distancia del .ibt.
  if (estado.referencia !== null && hayGuiaCurvas()) {
    const vista = vistaDe(estado.referencia);
    const clase = vista && vista.fiable ? 'state-empty' : 'state-error';
    cont.append(h('p', { class: clase },
      `Encaje de la referencia (vuelta ${estado.referencia.lap}): ${encajeTexto(vista)}.`));
  }
}

function etiquetaVuelta(lap) {
  const numero = Number.isInteger(lap.lap) ? String(lap.lap) : '—';
  const ms = msDeVuelta(lap);
  const tiempo = ms === null ? 'sin tiempo' : formatLapTime(ms);
  const validez = lap.valid
    ? 'válida'
    : `no válida${lap.invalidReason ? ` (${limpiarTexto(lap.invalidReason, 40)})` : ''}`;
  const origen = lap._origen === 'otro' ? ' · otro .ibt' : '';
  return `Vuelta ${numero}: ${tiempo}, ${validez}${origen}`;
}

function todasLasVueltas() {
  const lista = [];
  if (estado.principal !== null) {
    for (const lap of estado.principal.laps) lista.push(lap);
  }
  if (estado.otro !== null) {
    for (const lap of estado.otro.laps) lista.push(lap);
  }
  return lista.slice(0, MAX_VUELTAS_LISTA);
}

function elegirPorDefecto() {
  const laps = todasLasVueltas();
  if (laps.length === 0) {
    estado.referencia = null;
    estado.comparar = [];
    return;
  }
  const validas = laps.filter((l) => l.valid && msDeVuelta(l) !== null);
  estado.referencia = mejorVuelta(validas) || laps[0];
  const resto = validas
    .filter((l) => l !== estado.referencia)
    .sort((a, b) => a.timeS - b.timeS)
    .slice(0, MAX_COMPARAR);
  estado.comparar = resto;
}

// UX M1: una entrada de la leyenda de las gráficas. La muestra usa el mismo
// data-lap que las fichas de la lista (ref para la referencia y 1-3 para las
// comparadas), así que hereda su color y su trama. Función pura que prueban
// js/tests-ibt.js. El índice es la posición de la vuelta en las gráficas; a
// partir de la tercera comparada todo cae en la muestra 3.
export function entradaLeyendaVuelta(lap, indice) {
  const posicion = Number.isInteger(indice) && indice > 0 ? Math.min(indice, 3) : 0;
  const numero = lap && Number.isInteger(lap.lap) ? String(lap.lap) : '—';
  const ms = msDeVuelta(lap);
  return {
    dataLap: posicion === 0 ? 'ref' : String(posicion),
    marca: posicion === 0 ? 'R' : String(posicion),
    texto: `Vuelta ${numero} · ${ms === null ? 'sin tiempo' : formatLapTime(ms)}`
  };
}

// UX A3: reparto de la lista de vueltas. A la vista quedan la referencia y las
// comparadas; el resto va al desplegable «Ver las otras N vueltas», con las no
// válidas o sin tiempo al final. Función pura que prueban js/tests-ibt.js.
export function repartirVueltasLista(vueltas, referencia, comparar) {
  const lista = Array.isArray(vueltas) ? vueltas : [];
  const comparadas = Array.isArray(comparar) ? comparar : [];
  const visibles = [];
  const conTiempo = [];
  const sinTiempo = [];
  for (const lap of lista) {
    if (lap === referencia || comparadas.includes(lap)) {
      visibles.push(lap);
      continue;
    }
    if (lap && lap.valid === true && msDeVuelta(lap) !== null) conTiempo.push(lap);
    else sinTiempo.push(lap);
  }
  return { visibles, otras: conTiempo.concat(sinTiempo) };
}

// UX A3: <details> y <summary> no están en la lista blanca de js/dom.js. Se
// intenta con h() (por si la amplían) y, si no, se crean con createElement:
// son etiquetas fijas, sin datos de fuera, y su texto entra con textContent.
// Es el mismo cinturón que ya usa el <dialog> de borrado.
function crearNodoSeguro(tag, attrs) {
  try {
    return h(tag, attrs);
  } catch {
    const el = document.createElement(tag);
    if (attrs && typeof attrs.class === 'string') el.className = attrs.class;
    return el;
  }
}

let grupoVueltas = null;

// El desplegable vive justo después de #vueltas, dentro del bloque de vueltas
// de la sesión: un <details> como hijo directo de la <ul> rompería el modelo
// de contenido de la lista.
function asegurarGrupoVueltas() {
  const cont = document.getElementById('vueltas');
  const padre = cont instanceof HTMLElement ? cont.parentElement : null;
  if (!(cont instanceof HTMLElement) || !(padre instanceof HTMLElement)) return null;
  if (grupoVueltas && grupoVueltas.detalles.isConnected
    && grupoVueltas.detalles.parentElement === padre) {
    return grupoVueltas;
  }
  for (const resto of padre.querySelectorAll('.lap-more')) resto.remove();
  const detalles = crearNodoSeguro('details', { class: 'lap-more' });
  const resumen = crearNodoSeguro('summary');
  const lista = h('ul', {
    class: 'lap-list lap-list--more',
    role: 'list',
    'aria-label': 'Las otras vueltas del fichero'
  });
  detalles.append(resumen, lista);
  if (typeof cont.after === 'function') cont.after(detalles);
  else padre.append(detalles);
  grupoVueltas = { detalles, resumen, lista };
  return grupoVueltas;
}

function crearFichaVuelta(lap, indice) {
  const esReferencia = lap === estado.referencia;
  const estaComparando = estado.comparar.includes(lap);
  const radio = h('input', {
    type: 'radio',
    name: 'ibt-referencia',
    value: String(indice),
    checked: esReferencia,
    'aria-label': `Usar ${etiquetaVuelta(lap)} como referencia`
  });
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    estado.referencia = lap;
    estado.comparar = estado.comparar.filter((l) => l !== lap);
    actualizarAnalisis();
  });
  const casilla = h('input', {
    type: 'checkbox',
    value: String(indice),
    checked: estaComparando,
    disabled: !estaComparando && estado.comparar.length >= MAX_COMPARAR,
    'aria-label': `Comparar ${etiquetaVuelta(lap)}`
  });
  casilla.addEventListener('change', () => {
    if (casilla.checked) {
      if (estado.comparar.length >= MAX_COMPARAR) {
        casilla.checked = false;
        return;
      }
      if (!estado.comparar.includes(lap)) estado.comparar.push(lap);
    } else {
      estado.comparar = estado.comparar.filter((l) => l !== lap);
    }
    actualizarAnalisis();
  });
  const posicion = estado.comparar.indexOf(lap);
  const marcaTexto = esReferencia ? 'R' : posicion >= 0 ? String(posicion + 1) : '·';
  const marca = h('span', {
    class: 'lap-swatch',
    'aria-hidden': 'true',
    'data-lap': esReferencia ? 'ref' : posicion >= 0 ? String(posicion + 1) : 'none'
  }, marcaTexto);
  const tramo = h('li', { class: 'lap-item' },
    marca,
    h('label', { class: 'lap-control' }, radio, ' Referencia'),
    h('label', { class: 'lap-control' }, casilla, ' Comparar'),
    h('span', { class: 'lap-text' }, etiquetaVuelta(lap)));
  estado.elementosVuelta.push({ lap, li: tramo, radio, casilla, marca });
  return tramo;
}

// Coloca cada ficha en la lista visible o en el desplegable sin rehacerla: los
// controles conservan su estado y el foco que tuvieran.
function repartirVueltas() {
  const cont = document.getElementById('vueltas');
  if (!(cont instanceof HTMLElement)) return;
  const laps = todasLasVueltas();
  if (laps.length === 0) return;
  const { visibles, otras } = repartirVueltasLista(laps, estado.referencia, estado.comparar);
  // El desplegable solo se crea cuando hace falta: sin «otras» vueltas no deja
  // un bloque oculto en la página.
  const grupo = otras.length > 0 || grupoVueltas !== null ? asegurarGrupoVueltas() : null;
  const porVuelta = new Map(estado.elementosVuelta.map((elemento) => [elemento.lap, elemento]));
  // Mover un nodo enfocado puede perder el foco en algunos navegadores: se
  // recuerda cuál lo tenía y se le devuelve después del reparto.
  const activo = document.activeElement;
  for (const lap of visibles) {
    const elemento = porVuelta.get(lap);
    if (elemento) cont.append(elemento.li);
  }
  for (const lap of otras) {
    const elemento = porVuelta.get(lap);
    if (elemento) (grupo ? grupo.lista : cont).append(elemento.li);
  }
  if (grupo) {
    const total = otras.length;
    grupo.resumen.textContent = total === 1
      ? 'Ver la otra vuelta'
      : `Ver las otras ${total} vueltas`;
    grupo.detalles.hidden = total === 0;
  }
  if (activo instanceof HTMLElement && activo.isConnected
    && document.activeElement !== activo && typeof activo.focus === 'function') {
    activo.focus({ preventScroll: true });
  }
}

function renderVueltas() {
  // #vueltas ya es el <ul class="lap-list"> del HTML: se rellenan sus <li>
  // sin meter otra lista dentro.
  const cont = document.getElementById('vueltas');
  if (!cont) return;
  clear(cont);
  estado.elementosVuelta = [];
  const laps = todasLasVueltas();
  if (laps.length === 0) {
    cont.append(h('li', { class: 'state-empty' },
      'Todavía no hay vueltas. Sube un .ibt para ver la lista.'));
    if (grupoVueltas) {
      clear(grupoVueltas.lista);
      grupoVueltas.detalles.hidden = true;
    }
    return;
  }
  const grupo = asegurarGrupoVueltas();
  if (grupo) {
    clear(grupo.lista);
    grupo.detalles.hidden = true;
  }
  laps.forEach((lap, indice) => crearFichaVuelta(lap, indice));
  repartirVueltas();
}

function actualizarControlesVuelta() {
  for (const elemento of estado.elementosVuelta) {
    const esReferencia = elemento.lap === estado.referencia;
    const estaComparando = estado.comparar.includes(elemento.lap);
    elemento.radio.checked = esReferencia;
    elemento.casilla.checked = estaComparando;
    elemento.casilla.disabled = !estaComparando && estado.comparar.length >= MAX_COMPARAR;
    if (elemento.marca) {
      const posicion = estado.comparar.indexOf(elemento.lap);
      elemento.marca.textContent = esReferencia ? 'R' : posicion >= 0 ? String(posicion + 1) : '·';
      elemento.marca.setAttribute('data-lap',
        esReferencia ? 'ref' : posicion >= 0 ? String(posicion + 1) : 'none');
    }
  }
  try {
    // La referencia y las comparadas cambian de sitio al elegirlas.
    repartirVueltas();
  } catch {
    // Si el desplegable no se puede montar, las fichas se quedan donde están.
  }
}

// ---------- encaje y vistas ----------

function vistaDe(lap) {
  if (!lap) return null;
  if (estado.vistas.has(lap)) return estado.vistas.get(lap);
  // Sin guía de curvas no hay encaje que hacer: las gráficas, el cursor y el
  // mapa usan la distancia del propio .ibt.
  if (!hayGuiaCurvas()) {
    const vista = { lap, match: null, error: null, fiable: false };
    estado.vistas.set(lap, vista);
    return vista;
  }
  let match = null;
  let error = null;
  try {
    match = matchLap(lap, estado.circuito);
  } catch (err) {
    error = mensajeIbt(err);
  }
  const q = match && match.quality ? match.quality : null;
  // El umbral del contrato es la mediana del error lateral. Sin muestras GPS
  // la mediana es Infinity y el encaje no se da por fiable.
  const fiable = Boolean(q)
    && Number.isFinite(q.medianErrM)
    && q.medianErrM <= MATCH_MAX_ERR_M;
  const vista = { lap, match, error, fiable };
  estado.vistas.set(lap, vista);
  return vista;
}

function vistasSeleccionadas() {
  const lista = [];
  if (estado.referencia !== null) {
    const vista = vistaDe(estado.referencia);
    if (vista) lista.push(vista);
  }
  for (const lap of estado.comparar) {
    const vista = vistaDe(lap);
    if (vista) lista.push(vista);
  }
  return lista;
}

function cornersAnalisis() {
  if (estado.corners !== null) return estado.corners;
  if (!estado.circuito || !Array.isArray(estado.circuito.corners)) {
    estado.corners = [];
    return estado.corners;
  }
  estado.corners = estado.circuito.corners.map((corner) => {
    const brake = corner.brake
      ? { ...corner.brake, sFrom: sLocal(corner.brake.sFrom), sTo: sLocal(corner.brake.sTo) }
      : null;
    return {
      ...corner,
      sStart: sLocal(corner.sStart),
      sApex: sLocal(corner.sApex),
      sEnd: sLocal(corner.sEnd),
      brake
    };
  });
  return estado.corners;
}

function longitudPista() {
  if (!estado.circuito || !estado.circuito.geometry) return 0;
  const L = Number(estado.circuito.geometry.lengthM);
  return esNumero(L) && L > 0 ? L : 0;
}

// ---------- gráficas, cursor y mapa ----------

function conChart(nombre, ...args) {
  if (!estado.chart) return;
  const fn = estado.chart[nombre];
  if (typeof fn !== 'function') return;
  try {
    fn.apply(estado.chart, args);
  } catch {
    // Una gráfica que falla no puede dejar sin tabla ni sin mapa a la página.
  }
}

// UX M3: el zoom de las gráficas necesita un retorno visible. El botón vive
// junto a #trazas (no dentro del role="application") y solo se ve cuando hay
// un tramo ampliado; la tecla 0 sigue funcionando dentro de las gráficas.
let botonZoomGraficas = null;

function actualizarBotonZoomGraficas(visible) {
  if (!(botonZoomGraficas instanceof HTMLElement)) return;
  botonZoomGraficas.hidden = !visible;
}

function crearBotonZoomGraficas(cont) {
  if (botonZoomGraficas && typeof botonZoomGraficas.remove === 'function') {
    botonZoomGraficas.remove();
  }
  botonZoomGraficas = null;
  const boton = h('button', {
    type: 'button',
    class: 'button button--ghost chart-zoom-reset',
    hidden: true
  }, 'Ver toda la vuelta');
  boton.addEventListener('click', () => {
    conChart('resetRange');
    // UX M2: el botón se oculta justo después (ya no hay tramo ampliado); si
    // se ocultara con el foco dentro, este caería en <body> y la siguiente
    // tabulación volvería al principio de la página. El foco pasa antes a la
    // región de las gráficas, que ya es enfocable.
    const trazas = document.getElementById('trazas');
    if (trazas instanceof HTMLElement && typeof trazas.focus === 'function') {
      if (!trazas.hasAttribute('tabindex')) trazas.setAttribute('tabindex', '-1');
      trazas.focus({ preventScroll: true });
    }
    actualizarBotonZoomGraficas(false);
  });
  const padre = cont.parentElement;
  if (padre) padre.insertBefore(boton, cont);
  else cont.append(boton);
  botonZoomGraficas = boton;
}

function crearChart() {
  const cont = document.getElementById('trazas');
  if (!cont) return;
  if (estado.chart && typeof estado.chart.destroy === 'function') {
    try {
      estado.chart.destroy();
    } catch {
      // si ya estaba destruida, seguimos
    }
  }
  if (botonZoomGraficas && typeof botonZoomGraficas.remove === 'function') {
    botonZoomGraficas.remove();
  }
  botonZoomGraficas = null;
  estado.chart = null;
  clear(cont);
  try {
    estado.chart = createTraceChart(cont, {
      channels: CANALES,
      onCursor: (s) => alMoverCursor(s),
      onZoom: (desde, hasta) => alHacerZoom(desde, hasta)
    });
  } catch (err) {
    estado.chart = null;
    ui.showStatus('No se han podido dibujar las gráficas; la tabla y el mapa siguen disponibles.', 'error');
    return;
  }
  crearBotonZoomGraficas(cont);
}

function asegurarChart() {
  if (estado.chart === null) crearChart();
}

// Sustituye los dos canvas por copias vacías: la instancia anterior del mapa
// sigue con sus observadores sobre los canvas viejos (ya fuera del documento)
// y no puede repintar el circuito anterior encima del nuevo. renderTrackMap no
// tiene destroy, así que este es el corte. También quita la capa SVG y oculta
// el zoom mientras no haya mapa.
function desmontarMapa(cont) {
  if (!cont) return null;
  if (estado.mapApi) {
    for (const selector of ['canvas.track-canvas--base', 'canvas.track-canvas--anim']) {
      const viejo = cont.querySelector(selector);
      if (viejo) viejo.replaceWith(viejo.cloneNode(false));
    }
  }
  estado.mapApi = null;
  estado.modoMapa = null;
  estado.mapaCircuitoId = null;
  estado.mapaGpsLap = null;
  estado.mapaGpsSinDatos = false;
  for (const previa of cont.querySelectorAll('.track-overlay')) previa.remove();
  const zoom = cont.querySelector('.map-zoom');
  if (zoom instanceof HTMLElement) zoom.hidden = true;
  return cont;
}

function escribirAvisoMapa(cont, texto) {
  if (!cont) return;
  const aviso = cont.querySelector('.track-map-figure__status');
  if (aviso instanceof HTMLElement) {
    aviso.textContent = texto;
    aviso.hidden = false;
  }
}

function mostrarZoomMapa(cont) {
  if (!cont) return;
  // UX A1: el HTML trae el grupo de zoom oculto mientras no hay mapa; se
  // muestra solo cuando el mapa se ha montado de verdad (el SVG es la última
  // pieza que crea renderTrackMap). Si falla, el aviso queda en la figura.
  const zoom = cont.querySelector('.map-zoom');
  if (zoom instanceof HTMLElement && cont.querySelector('.track-overlay')) zoom.hidden = false;
}

// M-2 (ux-15): sin guía de curvas el mapa es la forma real de la vuelta por
// GPS, sin zonas de frenada. Se ocultan las filas de la leyenda que las
// anuncian (trazada y delta) y se explica bajo el mapa.
const NOTA_MAPA_GPS = 'La línea es la forma real de tu vuelta por GPS; no es la guía de curvas.';
let avisoMapaGps = null;

function actualizarLeyendaMapa() {
  const mapa = document.getElementById('mapa');
  const leyenda = mapa && mapa.parentElement instanceof Element
    ? mapa.parentElement.querySelector('.map-legend')
    : document.querySelector('.map-legend');
  if (!(leyenda instanceof HTMLElement)) return;

  const sinGuia = !hayGuiaCurvas();
  const tituloFrenada = leyenda.querySelector('#leyenda-trazada');
  const filaFrenada = tituloFrenada instanceof Element
    ? tituloFrenada.closest('.map-legend__row')
    : null;
  if (filaFrenada instanceof HTMLElement) filaFrenada.hidden = sinGuia;

  const tituloDelta = leyenda.querySelector('#leyenda-delta');
  const filaDelta = tituloDelta instanceof Element ? tituloDelta.closest('.map-legend__row') : null;
  // UX N-1 (ux-16): sin guía de curvas se oculta también la fila del delta.
  // El mapa GPS no pinta el delta (pintarDeltaMapa solo actúa con guía), así
  // que dejarla visible anunciaba un color que nunca aparece. Con guía se
  // mantiene la lógica de siempre: la fila se muestra.
  if (filaDelta instanceof HTMLElement) filaDelta.hidden = sinGuia;

  if (!(avisoMapaGps instanceof HTMLElement) || !avisoMapaGps.isConnected) {
    const previo = leyenda.querySelector('#mapa-aviso-gps');
    avisoMapaGps = previo instanceof HTMLElement ? previo : null;
  }
  if (avisoMapaGps === null) {
    avisoMapaGps = h('p', { id: 'mapa-aviso-gps', class: 'hint', hidden: true }, NOTA_MAPA_GPS);
    leyenda.append(avisoMapaGps);
  }
  // La nota solo tiene sentido cuando hay un .ibt abierto y el mapa GPS se ha
  // dibujado de verdad (si la vuelta no trae Lat/Lon, ya hay otro aviso).
  const gpsDibujado = sinGuia && estado.modoMapa === 'gps' && estado.principal !== null
    && mapa instanceof Element && mapa.querySelector('.track-overlay') !== null
    && !estado.mapaGpsSinDatos;
  avisoMapaGps.hidden = !gpsDibujado;
}

// Mapa con la guía de curvas. Solo se monta desde un estado con guía y no se
// rehace si ya está montado el mismo circuito: así el zoom y la selección no
// bailan en cada repintado.
function montarMapaCircuito(cont) {
  if (!cont) return;
  if (estado.modoMapa === 'guia' && estado.mapaCircuitoId === estado.circuitoId
    && estado.mapApi !== null) {
    return;
  }
  desmontarMapa(cont);
  estado.modoMapa = 'guia';
  estado.mapaCircuitoId = estado.circuitoId;
  try {
    estado.mapApi = renderTrackMap(cont, estado.circuito, {
      onSelect: (corner) => alSeleccionarCurva(corner),
      onScrub: (s) => alArrastrarMapa(s)
    });
  } catch (err) {
    console.error(err);
    estado.mapApi = null;
    escribirAvisoMapa(cont, 'No se ha podido dibujar el mapa; la tabla y las gráficas siguen disponibles.');
    return;
  }
  mostrarZoomMapa(cont);
}

// Mapa mínimo sin guía de curvas: la forma que dibuja el GPS de la vuelta de
// referencia. No hay insignias ni zonas de frenada; el cursor de las gráficas
// sigue funcionando porque la s es la distancia del propio .ibt.
function montarMapaGps(cont, forzar) {
  if (!cont) return;
  const lap = estado.referencia;
  if (!forzar && estado.modoMapa === 'gps' && estado.mapaGpsLap === lap
    && (estado.mapApi !== null || estado.mapaGpsSinDatos)) {
    return;
  }
  desmontarMapa(cont);
  estado.modoMapa = 'gps';
  estado.mapaGpsLap = lap;
  if (!lap) {
    escribirAvisoMapa(cont, 'El mapa aparecerá cuando abras un .ibt.');
    return;
  }
  const circuitoGps = circuitoGpsDeVuelta(lap);
  if (circuitoGps === null) {
    estado.mapaGpsSinDatos = true;
    escribirAvisoMapa(cont, 'Esta vuelta no trae datos de GPS (Lat/Lon): no se puede dibujar el mapa. '
      + 'Las gráficas y la comparación por distancia siguen disponibles.');
    return;
  }
  try {
    estado.mapApi = renderTrackMap(cont, circuitoGps, {
      onScrub: (s) => alArrastrarMapa(s)
    });
  } catch (err) {
    console.error(err);
    estado.mapApi = null;
    escribirAvisoMapa(cont, 'No se ha podido dibujar el mapa; la tabla y las gráficas siguen disponibles.');
    return;
  }
  mostrarZoomMapa(cont);
}

// El mapa y la tabla salen del mismo estado: o guía (insignias, leyenda de
// frenadas y tabla por curva) o GPS (forma de la vuelta, sin insignias ni
// leyenda de frenadas). Si se pierde la guía, el mapa guía se retira aunque no
// haya una vuelta con la que dibujar el GPS.
function montarMapa() {
  const cont = document.getElementById('mapa');
  if (!cont) return;
  if (hayGuiaCurvas()) {
    montarMapaCircuito(cont);
    return;
  }
  if (estado.modoMapa === 'guia') {
    desmontarMapa(cont);
    escribirAvisoMapa(cont, 'El mapa aparecerá cuando abras un .ibt.');
  }
  if (estado.principal !== null) montarMapaGps(cont, false);
}

// trace-chart exige una distancia no decreciente. El encaje devuelve la
// última muestra de la vuelta en 0 (la meta cerrada), así que ese salto se
// convierte en el final exacto de la vuelta (L) y no se rompe la monotonía.
function distMonotona(serie, L) {
  const total = serie && Number.isInteger(serie.length) ? serie.length : 0;
  const salida = new Float32Array(total);
  let previo = 0;
  const tope = L > 0 ? L : Infinity;
  for (let i = 0; i < total; i++) {
    let valor = Number(serie[i]);
    if (!Number.isFinite(valor)) valor = previo;
    if (valor < previo) {
      valor = previo > tope / 2 && valor < tope / 2 ? tope : previo;
    }
    if (valor < 0) valor = 0;
    salida[i] = valor;
    previo = valor;
  }
  return salida;
}

// Vuelta para lap-analysis: la distancia y el pct pasan a la s encajada de
// nuestra pista (0 en la meta, L al cerrar la vuelta). Así las curvas, las
// ventanas y el tiempo por tramo hablan del mismo eje físico; el pct de
// iRacing solo se usó en matchLap para encajar cada muestra.
function lapParaAnalisis(vista) {
  if (!vista) return null;
  if (vista.analisis) return vista.analisis;
  const lap = vista.lap;
  if (!vista.match) {
    vista.analisis = lap;
    return lap;
  }
  const L = longitudPista();
  if (!(L > 0)) {
    vista.analisis = lap;
    return lap;
  }
  const dist = distMonotona(vista.match.s, L);
  const pct = new Float64Array(dist.length);
  for (let i = 0; i < dist.length; i++) {
    const v = dist[i] / L;
    pct[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  const analisis = { ...lap, dist, pct, s: dist };
  vista.analisis = analisis;
  return analisis;
}

function lapParaGrafica(vista, indice) {
  const lap = vista.lap;
  const analisis = lapParaAnalisis(vista);
  return {
    lap: lap.lap,
    label: etiquetaVuelta(lap),
    name: etiquetaVuelta(lap),
    origin: lap._origen,
    dist: analisis.dist,
    s: analisis.s,
    pct: analisis.pct,
    speed: lap.speed,
    throttle: lap.throttle,
    brake: lap.brake,
    gear: lap.gear,
    steer: lap.steer,
    t: lap.t,
    timeS: lap.timeS,
    valid: lap.valid,
    ref: indice === 0,
    style: indice === 0 ? 'solid' : indice === 1 ? 'dash' : indice === 2 ? 'dot' : 'dashdot',
    color: indice === 0 ? 'ref' : indice === 1 ? 'a' : indice === 2 ? 'b' : 'c'
  };
}

function estiloCursor(indice) {
  if (indice === 0) return 'ref';
  return indice === 1 ? 'a' : indice === 2 ? 'b' : 'c';
}

// Una vuelta sirve para el cursor del mapa si tiene encaje fiable o, cuando
// no hay guía de curvas, si trae su propia distancia del .ibt.
function vistaConDistancia(vista) {
  if (!vista || !vista.lap) return false;
  if (vista.match) return vista.fiable;
  return !hayGuiaCurvas() && longitudDeVuelta(vista.lap) > 0;
}

function pintarCursoresMapa() {
  if (!estado.mapApi) return;
  const lista = [];
  const vistas = vistasSeleccionadas();
  vistas.forEach((vista, indice) => {
    if (!vistaConDistancia(vista)) return;
    lista.push({ s: estado.cursorS, estilo: estiloCursor(indice) });
  });
  estado.mapApi.setCursors(lista);
}

function pintarDeltaMapa() {
  if (!estado.mapApi) return;
  const ref = estado.referencia !== null ? vistaDe(estado.referencia) : null;
  const cmp = estado.comparar.length > 0 ? vistaDe(estado.comparar[0]) : null;
  if (!ref || !cmp || !ref.match || !cmp.match || !ref.fiable || !cmp.fiable) {
    estado.mapApi.setDeltaTrace(null, null);
    return;
  }
  const delta = deltaByDistance(lapParaAnalisis(cmp), lapParaAnalisis(ref));
  const s = lapParaAnalisis(ref).dist;
  if (!s || !delta || delta.length === 0 || s.length !== delta.length) {
    estado.mapApi.setDeltaTrace(null, null);
    return;
  }
  estado.mapApi.setDeltaTrace(s, delta);
}

function alMoverCursor(s) {
  if (!esNumero(s)) return;
  estado.cursorS = s;
  pintarCursoresMapa();
  pintarLectura();
}

// Mientras se mueve el cursor desde el mapa, la gráfica puede desplazar su
// ventana para que la línea siga visible; ese aviso de zoom no debe volver a
// mover el mapa que se está arrastrando.
let sincronizandoMapa = false;
// Al ampliar una curva desde la propia página el tramo lo manda la curva, no
// un gesto de zoom: la tabla acerca el mapa por su cuenta.
let ignorarZoomGraficas = false;

// UX M4: #trazas-lectura (el texto completo) NO es la región viva: al pasar el
// ratón por encima de las gráficas se reescribiría decenas de veces por
// segundo. Los lectores de pantalla oyen un resumen corto en #trazas-anuncio,
// con retardo siempre (también con el puntero suelto): es un debounce, así que
// se anuncia cuando el cursor se detiene.
let temporizadorLectura = 0;
let ultimoResumenLectura = '';

// La región viva del resumen. Se crea a mano con h() (un <p> oculto a la vista)
// junto a la lectura, porque analizador.html solo trae #trazas-lectura.
function regionAnuncioLectura() {
  let region = document.getElementById('trazas-anuncio');
  if (region instanceof HTMLElement) return region;
  const lectura = document.getElementById('trazas-lectura');
  const padre = lectura instanceof HTMLElement ? lectura.parentElement : null;
  region = h('p', {
    id: 'trazas-anuncio',
    class: 'visually-hidden',
    role: 'status',
    'aria-live': 'polite'
  });
  if (padre && lectura instanceof HTMLElement && typeof lectura.after === 'function') {
    lectura.after(region);
  } else if (padre) {
    padre.append(region);
  } else {
    document.body.append(region);
  }
  return region;
}

// Tramo que abarcan las gráficas con las vueltas elegidas (de la primera a la
// última distancia). Sirve para distinguir un zoom de verdad de restablecerlo:
// al restablecer, trace-chart publica el rango completo.
function rangoCompletoGraficas() {
  let minimo = Infinity;
  let maximo = -Infinity;
  for (const vista of vistasSeleccionadas()) {
    const lap = lapParaAnalisis(vista);
    const dist = lap && lap.dist;
    if (!dist || dist.length === 0) continue;
    const primero = Number(dist[0]);
    const ultimo = Number(dist[dist.length - 1]);
    if (Number.isFinite(primero) && primero < minimo) minimo = primero;
    if (Number.isFinite(ultimo) && ultimo > maximo) maximo = ultimo;
  }
  if (!Number.isFinite(minimo) || !Number.isFinite(maximo) || !(maximo > minimo)) {
    const L = longitudPista();
    return { min: 0, max: L > 0 ? L : null };
  }
  return { min: minimo, max: maximo };
}

function alHacerZoom(desde, hasta) {
  // El zoom de las gráficas encuadra el mismo tramo en el mapa. Al restablecer
  // el zoom (el rango completo de la vuelta), el mapa vuelve a la vista entera.
  if (!esNumero(desde) || !esNumero(hasta) || !(hasta > desde)) return;
  const completo = rangoCompletoGraficas();
  const hayRango = completo.max !== null && completo.max > completo.min;
  const esCompleto = !hayRango
    || (desde <= completo.min + 0.5 && hasta >= completo.max - 0.5);
  // M3: el botón de retorno sigue el zoom aunque el mapa no esté disponible o
  // el aviso venga de la propia página (ampliar una curva).
  actualizarBotonZoomGraficas(hayRango && !esCompleto);
  if (!estado.mapApi) return;
  if (sincronizandoMapa || ignorarZoomGraficas) return;
  if (esCompleto) {
    estado.mapApi.resetZoom();
  } else {
    estado.mapApi.zoomTo(desde, hasta);
  }
  pintarCursoresMapa();
}

function alArrastrarMapa(s) {
  if (!esNumero(s)) return;
  estado.cursorS = s;
  // La gráfica puede desplazar su ventana para mantener visible la línea del
  // cursor; ese aviso de zoom no debe mover el mapa que se está arrastrando.
  sincronizandoMapa = true;
  try {
    conChart('setCursor', s);
  } finally {
    sincronizandoMapa = false;
  }
  pintarCursoresMapa();
  pintarLectura();
}

// UX M3: elegir una curva cambia las gráficas y resalta una fila de la tabla;
// si el destino queda fuera de la vista, el piloto no ve nada. Se lleva el
// panel de las gráficas a la vista (sin saltos y con movimiento reducido
// respetado) y se anuncia lo que ha pasado en la región de estado, sin
// repetirlo a la vista.
function llevarGraficasALaVista() {
  const trazas = document.getElementById('trazas');
  if (!(trazas instanceof HTMLElement) || typeof trazas.scrollIntoView !== 'function') return;
  trazas.scrollIntoView({
    block: 'nearest',
    behavior: prefiereMenosMovimiento() ? 'auto' : 'smooth'
  });
}

function anunciarCurvaAmpliada(corner) {
  const numero = esNumero(Number(corner.number)) ? String(Math.round(Number(corner.number))) : '';
  const nombre = limpiarTexto(corner.name, 40);
  const sujeto = numero.length > 0 ? `Curva ${numero}` : (nombre || 'La curva');
  ui.showStatus(`${sujeto} ampliada en las gráficas.`, '', { oculto: true });
}

function alSeleccionarCurva(corner, opciones) {
  if (!corner || !Number.isFinite(Number(corner.sApex))) return;
  estado.seleccionCurva = corner.id;
  ampliarACurva(corner);
  // La tabla pide acercar el mapa. Un marcador del propio mapa no lo hace: la
  // vista se movería bajo el dedo del piloto.
  if (opciones && opciones.acercarMapa && estado.mapApi) {
    const rango = rangoDeCurva(corner);
    estado.mapApi.zoomTo(rango.desde, rango.hasta);
  }
  resaltarFila(corner.id);
  llevarGraficasALaVista();
  anunciarCurvaAmpliada(corner);
}

// Tramo de pista que abarca una curva, con margen. Si la curva ocupa más de
// media vuelta (o los datos no cuadran), se centra en el ápice.
function rangoDeCurva(corner) {
  const L = longitudPista();
  const apex = sLocal(corner.sApex);
  let desde = sLocal(corner.sStart) - 80;
  let hasta = sLocal(corner.sEnd) + 80;
  if (!(hasta > desde) || hasta - desde > L / 2) {
    desde = apex - 200;
    hasta = apex + 200;
  }
  if (L > 0) {
    desde = Math.max(0, desde);
    hasta = Math.min(L, hasta);
  }
  return { apex, desde, hasta };
}

function ampliarACurva(corner) {
  const { apex, desde, hasta } = rangoDeCurva(corner);
  estado.cursorS = apex;
  // El tramo lo manda la curva, no un gesto de zoom: se avisa a la gráfica sin
  // que su onZoom vuelva a encuadrar el mapa (quien lo pida, lo hace aparte).
  ignorarZoomGraficas = true;
  try {
    conChart('setRange', desde, hasta);
    conChart('setCursor', apex);
  } finally {
    ignorarZoomGraficas = false;
  }
  pintarCursoresMapa();
  pintarLectura();
}

// ---------- lectura del cursor ----------

function muestraEnS(vista, s) {
  if (!vista || !vista.lap) return null;
  const lap = lapParaAnalisis(vista);
  const dist = lap && lap.dist;
  if (!dist || dist.length === 0) return null;
  const L = longitudDeVuelta(lap) || longitudPista() || 1;
  let indice = -1;
  let distancia = Infinity;
  for (let i = 0; i < dist.length; i++) {
    const valor = Number(dist[i]);
    if (!Number.isFinite(valor)) continue;
    let d = Math.abs(valor - s);
    if (d > L / 2) d = L - d;
    if (d < distancia) {
      distancia = d;
      indice = i;
    }
  }
  if (indice < 0) return null;
  const canal = (serie) => (serie && indice < serie.length ? Number(serie[indice]) : NaN);
  return {
    t: canal(lap.t),
    speed: canal(lap.speed),
    throttle: canal(lap.throttle),
    brake: canal(lap.brake),
    gear: canal(lap.gear),
    steer: canal(lap.steer)
  };
}

// Texto completo de la lectura del cursor, el que se ve. Ya no se anuncia en
// vivo: la región viva solo lleva el resumen corto de resumenLectura().
function textoLectura() {
  const vistas = vistasSeleccionadas();
  if (vistas.length === 0) {
    return 'Mueve el cursor sobre las gráficas o toca la pista en el mapa para leer los valores.';
  }
  if (vistas[0].match && !vistas[0].fiable) {
    return `El encaje de la referencia no es fiable (${encajeTexto(vistas[0])}). `
      + 'La lectura por distancia de la pista no se puede dar por buena.';
  }
  const s = estado.cursorS;
  const ref = muestraEnS(vistas[0], s);
  const canales = [];
  if (ref !== null) {
    if (Number.isFinite(ref.speed)) canales.push(`${Math.round(ref.speed)} km/h`);
    if (Number.isFinite(ref.throttle)) canales.push(`gas ${Math.round(ref.throttle * 100)} %`);
    if (Number.isFinite(ref.brake)) canales.push(`freno ${Math.round(ref.brake * 100)} %`);
    if (Number.isFinite(ref.gear) && ref.gear >= 0) canales.push(`marcha ${Math.round(ref.gear)}`);
    if (Number.isFinite(ref.steer)) canales.push(`volante ${Math.round(ref.steer * 100) / 100} rad`);
  }
  const partes = [`A ${Math.round(s)} m`];
  if (canales.length > 0) partes.push(canales.join(', '));
  const refT = ref !== null && Number.isFinite(ref.t) ? ref.t : null;
  vistas.forEach((vista, indice) => {
    const muestra = muestraEnS(vista, s);
    const nombre = indice === 0
      ? `Referencia (vuelta ${vista.lap.lap})`
      : `Vuelta ${vista.lap.lap}${vista.lap._origen === 'otro' ? ' (otro .ibt)' : ''}`;
    const ms = msDeVuelta(vista.lap);
    let deltaTexto = '';
    if (muestra !== null && refT !== null && Number.isFinite(muestra.t)) {
      const deltaMs = Math.round((muestra.t - refT) * 1000);
      // UX M4: el signo solo no basta (y el color no se lee en la región
      // viva). Se dice con palabras si en ese punto se gana o se pierde.
      if (deltaMs === 0) deltaTexto = ', sin diferencia';
      else {
        deltaTexto = `, ${deltaMs < 0 ? 'Δt a favor' : 'Δt en contra'} ${formatDelta(deltaMs)}`;
      }
    }
    const tiempo = ms === null ? 'sin tiempo de vuelta' : formatLapTime(ms);
    partes.push(`${nombre}: ${tiempo}${deltaTexto}`);
  });
  return partes.join(' · ');
}

// Resumen corto para la región viva (UX M4): la distancia y el Δt de cada
// vuelta comparada frente a la referencia. Nada de canales, que es lo que
// convertía el anuncio en un párrafo.
function resumenLectura() {
  const vistas = vistasSeleccionadas();
  if (vistas.length === 0) {
    return 'Mueve el cursor sobre las gráficas o toca la pista en el mapa para leer los valores.';
  }
  if (vistas[0].match && !vistas[0].fiable) {
    return 'El encaje de la referencia no es fiable: la lectura por distancia no se puede dar por buena.';
  }
  const s = estado.cursorS;
  const partes = [`A ${Math.round(s)} m`];
  const ref = muestraEnS(vistas[0], s);
  const refT = ref !== null && Number.isFinite(ref.t) ? ref.t : null;
  const deltas = [];
  for (let indice = 1; indice < vistas.length; indice++) {
    const vista = vistas[indice];
    const muestra = muestraEnS(vista, s);
    if (muestra === null || refT === null || !Number.isFinite(muestra.t)) continue;
    const numero = Number.isInteger(vista.lap.lap) ? vista.lap.lap : '—';
    const origen = vista.lap._origen === 'otro' ? ' (otro .ibt)' : '';
    deltas.push(`vuelta ${numero}${origen} ${formatDelta(Math.round((muestra.t - refT) * 1000))} s`);
    if (deltas.length >= MAX_COMPARAR) break;
  }
  if (deltas.length > 0) partes.push(`Δt: ${deltas.join(', ')}`);
  return `${partes.join('. ')}.`;
}

// Programa el anuncio con retardo: cada movimiento reinicia la espera, así que
// solo se anuncia el resumen del sitio donde el cursor se queda quieto. Sin
// vueltas elegidas no hay nada que anunciar (el HTML ya explica qué hacer).
function anunciarLectura() {
  if (vistasSeleccionadas().length === 0) {
    if (temporizadorLectura) {
      clearTimeout(temporizadorLectura);
      temporizadorLectura = 0;
    }
    return;
  }
  const resumen = resumenLectura();
  if (temporizadorLectura) clearTimeout(temporizadorLectura);
  temporizadorLectura = setTimeout(() => {
    temporizadorLectura = 0;
    if (ultimoResumenLectura === resumen) return;
    ultimoResumenLectura = resumen;
    const region = regionAnuncioLectura();
    if (region.textContent !== resumen) region.textContent = resumen;
  }, RETARDO_LECTURA_MS);
}

function pintarLectura() {
  // #trazas-lectura es un <p>: la lectura va como texto (con separadores),
  // no como listas ni párrafos anidados. Sin aria-live: solo se ve.
  const cont = document.getElementById('trazas-lectura');
  if (cont instanceof HTMLElement) {
    if (cont.hasAttribute('aria-live')) cont.removeAttribute('aria-live');
    const texto = textoLectura();
    if (cont.textContent !== texto) cont.textContent = texto;
  }
  anunciarLectura();
}

// ---------- gráficas ----------

// UX M1: leyenda de las gráficas. Una entrada por vuelta pintada (muestra
// .lap-swatch con su color y su trama y «Vuelta 9 · 1:57.230») y las dos del
// delta con las muestras que ya usa el mapa. Si el HTML no trae
// #trazas-leyenda, no pasa nada.
function renderLeyendaTrazas() {
  const cont = document.getElementById('trazas-leyenda');
  if (!(cont instanceof HTMLElement)) return;
  clear(cont);
  const vistas = vistasSeleccionadas();
  const graficable = (vista) => Boolean(vista && vista.lap
    && (vista.match || longitudDeVuelta(vista.lap) > 0));
  if (vistas.length === 0 || !graficable(vistas[0])) return;
  vistas.forEach((vista, indice) => {
    if (!graficable(vista)) return;
    const entrada = entradaLeyendaVuelta(vista.lap, indice);
    cont.append(h('li', { class: 'trace-legend__item' },
      h('span', {
        class: 'lap-swatch',
        'aria-hidden': 'true',
        'data-lap': entrada.dataLap
      }, entrada.marca),
      h('span', { class: 'trace-legend__text' }, entrada.texto)));
  });
  cont.append(
    h('li', { class: 'trace-legend__item' },
      h('span', { class: 'map-legend__sample map-legend__sample--delta-gain', 'aria-hidden': 'true' }),
      h('span', { class: 'trace-legend__text' }, 'Δt a favor')),
    h('li', { class: 'trace-legend__item' },
      h('span', { class: 'map-legend__sample map-legend__sample--delta-loss', 'aria-hidden': 'true' }),
      h('span', { class: 'trace-legend__text' }, 'Δt en contra')));
}

function renderGraficas() {
  const vistas = vistasSeleccionadas();
  // Con guía de curvas manda el encaje por GPS; sin ella, la distancia del
  // propio .ibt (LapDist / LapDistPct) sigue sirviendo para todas las gráficas.
  const graficable = (vista) => Boolean(vista && vista.lap
    && (vista.match || longitudDeVuelta(vista.lap) > 0));
  if (vistas.length === 0 || !graficable(vistas[0])) {
    conChart('setLaps', [], 0);
    actualizarBotonZoomGraficas(false);
    renderLeyendaTrazas();
    // Sin gráficas no hay tramo que encuadrar: el mapa vuelve a la vista entera.
    if (estado.mapApi) estado.mapApi.resetZoom();
    pintarCursoresMapa();
    pintarDeltaMapa();
    pintarLectura();
    return;
  }
  const grafica = [];
  vistas.forEach((vista, indice) => {
    if (graficable(vista)) grafica.push(lapParaGrafica(vista, indice));
  });
  if (grafica.length > 0) {
    conChart('setLaps', grafica, 0);
    conChart('setCorners', cornersAnalisis());
    conChart('setCursor', estado.cursorS);
  } else {
    conChart('setLaps', [], 0);
  }
  renderLeyendaTrazas();
  pintarCursoresMapa();
  pintarDeltaMapa();
  pintarLectura();
}

// ---------- tabla por curva ----------

function filasTabla(referencia, comparada) {
  const corners = cornersAnalisis();
  const L = longitudPista();
  if (!referencia || !comparada || !referencia.match || !comparada.match || !(L > 0)) {
    return null;
  }
  const lapComparada = lapParaAnalisis(comparada);
  const lapReferencia = lapParaAnalisis(referencia);
  const cc = compareCorners(lapComparada, lapReferencia, corners, L);
  const metricas = cornerMetrics(lapComparada, corners, L);
  const guia = compareWithGuide(metricas, corners);
  const fiables = referencia.fiable && comparada.fiable;
  const tips = tipsFor(cc, guia, { lapValid: fiables, refValid: fiables });
  const tipsPorId = new Map(tips.map((fila) => [fila.id, fila.tips]));
  const metricaPorId = new Map(metricas.map((fila) => [fila.id, fila]));
  return corners.map((corner, indice) => {
    const fila = cc.find((c) => c && c.id === corner.id) || {};
    const metrica = metricaPorId.get(corner.id) || {};
    const consejos = tipsPorId.get(corner.id) || [];
    return {
      indice,
      corner,
      brakeDiffM: fila.brakeDiffM,
      minSpeedDiffKmh: fila.minSpeedDiffKmh,
      throttleDiffM: fila.throttleDiffM,
      gearMin: metrica.gearMin,
      lossS: fila.lossS,
      tips: consejos,
      consejo: consejos.map((t) => t.text).join(' '),
      fiables
    };
  });
}

function valorOrden(fila, clave) {
  switch (clave) {
    case 'frenada': return fila.brakeDiffM;
    case 'velocidad': return fila.minSpeedDiffKmh;
    case 'gas': return fila.throttleDiffM;
    case 'marcha': return fila.gearMin;
    case 'perdida': return fila.lossS;
    case 'consejo': return fila.consejo;
    default: return fila.indice;
  }
}

function compararFilas(a, b, clave) {
  if (clave === 'curva') return a.indice - b.indice;
  if (clave === 'consejo') {
    return a.consejo.localeCompare(b.consejo, 'es');
  }
  const va = valorOrden(a, clave);
  const vb = valorOrden(b, clave);
  const na = esNumero(va);
  const nb = esNumero(vb);
  if (!na && !nb) return a.indice - b.indice;
  if (!na) return 1;
  if (!nb) return -1;
  if (va === vb) return a.indice - b.indice;
  return va - vb;
}

function resaltarFila(cornerId) {
  const cont = document.getElementById('tabla-curvas');
  if (!cont) return;
  for (const fila of cont.querySelectorAll('tbody tr')) {
    const id = fila.getAttribute('data-corner-id');
    fila.classList.toggle('is-selected', id === cornerId);
  }
}

// Número real de columnas de la tabla. El aviso de estado vacío ocupa toda la
// fila con un `td` cuyo colspan es exactamente ese número, también si el
// maquetado cambia de columnas.
function columnasTabla(tabla) {
  const fila = tabla.querySelector('thead tr');
  const total = fila instanceof Element ? fila.children.length : 0;
  return total > 0 ? total : 7;
}

// #tabla-curvas es la propia <table> del HTML: se actualiza su caption, su
// cabecera ordenable y el tbody, sin meter una tabla dentro de otra.
function mensajeTabla(texto, clase) {
  const tabla = document.getElementById('tabla-curvas');
  if (!(tabla instanceof HTMLTableElement)) return;
  const tbody = tabla.querySelector('tbody');
  if (!tbody) return;
  const td = h('td', { class: clase }, texto);
  td.setAttribute('colspan', String(columnasTabla(tabla)));
  tbody.replaceChildren(h('tr', {}, td));
}

// UX M3: `aria-sort` solo en la columna ordenada. Se actualiza sobre las
// cabeceras ya creadas, sin rehacerlas.
function actualizarAriaSort() {
  const celdas = Array.isArray(estado.thColumnas) ? estado.thColumnas : [];
  const orden = estado.orden;
  for (const th of celdas) {
    if (!(th instanceof HTMLElement)) continue;
    if (th.getAttribute('data-sort') === orden.key) {
      th.setAttribute('aria-sort', orden.dir > 0 ? 'ascending' : 'descending');
    } else {
      th.removeAttribute('aria-sort');
    }
  }
}

// UX M3: las filas ya creadas se mueven (moveBefore y, si no está, append),
// no se reconstruyen: así se conservan el foco, el estado y las transiciones
// de vista. La fila de aviso (colspan) no entra en el orden y se queda arriba.
function moverFilas() {
  const tabla = document.getElementById('tabla-curvas');
  if (!(tabla instanceof HTMLTableElement)) return;
  const tbody = tabla.querySelector('tbody');
  if (!(tbody instanceof HTMLElement)) return;
  const filas = Array.isArray(estado.filasCurvas) ? estado.filasCurvas : [];
  if (filas.length === 0) return;
  const orden = estado.orden;
  const ordenadas = filas.slice().sort((a, b) => compararFilas(a.datos, b.datos, orden.key) * orden.dir);
  const mover = typeof tbody.moveBefore === 'function'
    ? (nodo) => tbody.moveBefore(nodo, null)
    : (nodo) => tbody.append(nodo);
  for (const item of ordenadas) {
    if (!(item.tr instanceof HTMLElement)) continue;
    try {
      mover(item.tr);
    } catch {
      tbody.append(item.tr);
    }
  }
}

function ordenarPor(columna) {
  if (!columna || typeof columna.key !== 'string') return;
  if (estado.orden.key === columna.key) estado.orden.dir *= -1;
  else estado.orden = { key: columna.key, dir: 1 };
  actualizarAriaSort();
  moverFilas();
  const total = Array.isArray(estado.filasCurvas) ? estado.filasCurvas.length : 0;
  if (total > 0) {
    ui.showStatus(`Ordenado por ${columna.label}, `
      + `${estado.orden.dir > 0 ? 'de menor a mayor' : 'de mayor a menor'}, `
      + `${total} ${total === 1 ? 'curva' : 'curvas'}.`);
  }
}

function renderTabla() {
  const tabla = document.getElementById('tabla-curvas');
  if (!(tabla instanceof HTMLTableElement)) return;
  const caption = tabla.querySelector('caption');
  const theadRow = tabla.querySelector('thead tr');
  const tbody = tabla.querySelector('tbody');
  if (!caption || !theadRow || !tbody) return;
  // Las filas y cabeceras de la tabla anterior dejan de servir en cuanto se
  // vuelve a pintar; se vacían aquí para que los primeros retornos no dejen
  // referencias a nodos fuera del documento.
  estado.filasCurvas = [];
  estado.thColumnas = [];

  if (!hayGuiaCurvas()) {
    estado.focoTabla = null;
    caption.textContent = 'Tabla por curva';
    if (estado.principal === null) {
      mensajeTabla('Abre un fichero .ibt para ver la frenada, la velocidad mínima, el gas, la marcha, '
        + 'la pérdida de tiempo y el consejo de cada curva.', 'state-empty');
    } else {
      mensajeTabla('Sin guía de curvas para este trazado.', 'state-empty');
    }
    return;
  }

  const referencia = estado.referencia !== null ? vistaDe(estado.referencia) : null;
  const comparada = estado.comparar.length > 0 ? vistaDe(estado.comparar[0]) : null;
  if (!referencia || !comparada) {
    estado.focoTabla = null;
    caption.textContent = 'Tabla por curva';
    mensajeTabla('Elige una vuelta de referencia y al menos una para comparar: aquí verás la frenada, '
      + 'la velocidad mínima, el gas, la marcha, la pérdida de tiempo y el consejo de cada curva.', 'state-empty');
    return;
  }
  if (!referencia.match || !comparada.match) {
    estado.focoTabla = null;
    caption.textContent = 'Tabla por curva';
    mensajeTabla('Alguna de las dos vueltas no tiene datos de GPS suficientes para encajarla en la pista. '
      + 'Sin encaje no se puede comparar curva a curva.', 'state-error');
    return;
  }
  const filas = filasTabla(referencia, comparada);
  if (filas === null || filas.length === 0) {
    estado.focoTabla = null;
    caption.textContent = 'Tabla por curva';
    mensajeTabla('Este circuito no tiene curvas con datos para comparar.', 'state-empty');
    return;
  }

  caption.textContent =
    `Vuelta ${comparada.lap.lap} frente a la referencia (vuelta ${referencia.lap.lap}), por curva`;

  const columnas = [
    { key: 'curva', label: 'Curva', clase: '' },
    { key: 'frenada', label: 'Frenada (m)', clase: 'time' },
    { key: 'velocidad', label: 'Vel. mínima', clase: 'time' },
    { key: 'gas', label: 'Gas', clase: 'time' },
    { key: 'marcha', label: 'Marcha', clase: 'pos' },
    { key: 'perdida', label: 'Pérdida (s)', clase: 'delta' },
    { key: 'consejo', label: 'Consejo', clase: '' }
  ];

  // M1: el foco de teclado se conserva al reordenar. Se recuerda la columna
  // del botón que lo tenía (o la última pulsada) y, tras rehacer la cabecera,
  // se enfoca el botón equivalente de la nueva.
  const activoAntes = document.activeElement;
  const focoPrevio = activoAntes instanceof HTMLElement
    && activoAntes.classList.contains('th-sort')
    ? activoAntes.getAttribute('data-sort')
    : null;

  const orden = estado.orden;
  const celdas = columnas.map((col) => {
    const activa = orden.key === col.key;
    // aria-sort solo en la columna ordenada; el resto no lo lleva.
    const th = h('th', {
      scope: 'col',
      class: col.clase || null,
      'data-sort': col.key,
      'aria-sort': activa ? (orden.dir > 0 ? 'ascending' : 'descending') : null
    });
    // M3: aria-description dice que el botón ordena sin cambiar el nombre
    // accesible de la columna (guía sortable-table).
    const boton = h('button', {
      type: 'button',
      class: 'th-sort',
      'data-sort': col.key,
      'aria-description': 'Ordenar'
    }, col.label);
    // M3: se ordenan las filas ya creadas; no se vuelve a pintar la tabla.
    boton.addEventListener('click', () => ordenarPor(col));
    th.append(boton);
    return th;
  });
  theadRow.replaceChildren(...celdas);
  estado.thColumnas = celdas;

  const focoTabla = estado.focoTabla || focoPrevio;
  estado.focoTabla = null;
  if (typeof focoTabla === 'string' && focoTabla.length > 0) {
    const botonFoco = theadRow.querySelector(`button[data-sort="${focoTabla}"]`);
    if (botonFoco instanceof HTMLElement) botonFoco.focus();
  }

  const filasFinales = [];
  const filasCurvas = [];
  if (!referencia.fiable || !comparada.fiable) {
    const q = comparada.fiable ? referencia.match.quality : comparada.match.quality;
    const error = q && Number.isFinite(q.medianErrM) ? `${q.medianErrM.toFixed(1)} m` : 'desconocido';
    const td = h('td', { class: 'state-error' },
      `El encaje no es fiable (error lateral medio ${error}; el límite es ${MATCH_MAX_ERR_M} m). `
      + 'Puede que el .ibt sea de otro trazado del mismo circuito: no se dan consejos por curva.');
    td.setAttribute('colspan', String(columnasTabla(tabla)));
    filasFinales.push(h('tr', {}, td));
  }

  const ordenadas = filas.slice().sort((a, b) => compararFilas(a, b, orden.key) * orden.dir);
  for (const fila of ordenadas) {
    const corner = fila.corner;
    // La fila viene de cornersAnalisis (s ya referida a la meta); el mapa
    // trabaja con el corner original del circuito y sLocal se aplica una vez.
    const original = estado.circuito && Array.isArray(estado.circuito.corners)
      ? estado.circuito.corners.find((c) => c && c.id === corner.id) || corner
      : corner;
    const botonCurva = h('button', {
      type: 'button',
      class: 'corner-link',
      'aria-label': `Ampliar la curva ${corner.number}: ${corner.name}`
    }, `Curva ${corner.number}`);
    botonCurva.addEventListener('click', (ev) => {
      ev.stopPropagation();
      alSeleccionarCurva(original, { acercarMapa: true });
    });
    const celdaPerdida = h('td', {
      class: `delta ${!esNumero(fila.lossS) ? '' : fila.lossS > 0 ? 'delta--slower' : fila.lossS < 0 ? 'delta--faster' : ''}`
    }, segundosTexto(fila.lossS));
    const tr = h('tr', { 'data-corner-id': corner.id },
      h('th', { scope: 'row' }, botonCurva, ` ${corner.name}`),
      h('td', { class: 'time' }, enteroConSigno(fila.brakeDiffM, 'm')),
      h('td', { class: 'time' }, enteroConSigno(fila.minSpeedDiffKmh, 'km/h')),
      h('td', { class: 'time' }, enteroConSigno(fila.throttleDiffM, 'm')),
      h('td', { class: 'pos' }, Number.isFinite(fila.gearMin) ? String(fila.gearMin) : '—'),
      celdaPerdida,
      h('td', { class: 'tips-cell' }, fila.consejo
        || (fila.fiables ? 'Sin consejo: la diferencia no llega al umbral.' : '—')));
    tr.addEventListener('click', () => alSeleccionarCurva(original, { acercarMapa: true }));
    if (corner.id === estado.seleccionCurva) tr.classList.add('is-selected');
    filasFinales.push(tr);
    filasCurvas.push({ tr, datos: fila });
  }
  estado.filasCurvas = filasCurvas;
  tbody.replaceChildren(...filasFinales);
}

// ---------- comparación con los tiempos de referencia ----------

function filaNivel(etiqueta, fila) {
  if (!fila) return null;
  const deltaClase = fila.delta === null
    ? 'delta'
    : fila.delta > 0 ? 'delta delta--slower' : fila.delta < 0 ? 'delta delta--faster' : 'delta';
  return h('tr', { class: fila.current ? 'is-you' : null },
    h('th', { scope: 'row' }, etiqueta),
    h('td', { class: 'time' }, fila.median === null ? '—' : formatLapTime(fila.median)),
    h('td', { class: 'time' }, fila.p25 === null ? '—' : formatLapTime(fila.p25)),
    h('td', { class: deltaClase }, fila.delta === null ? '—' : formatDelta(fila.delta)));
}

function renderNivel() {
  const cont = document.getElementById('comparacion-nivel');
  if (!cont) return;
  clear(cont);
  if (estado.principal === null) {
    cont.append(h('p', { class: 'state-empty' },
      'Cuando cargues un .ibt se compara tu mejor vuelta con la división y la clase.'));
    return;
  }
  const best = mejorVuelta(estado.principal.laps);
  const ms = msDeVuelta(best);
  if (ms === null) {
    cont.append(h('p', { class: 'state-empty' },
      'No hay ninguna vuelta válida con tiempo en el fichero, así que no se puede comparar.'));
    return;
  }
  cont.append(h('p', { class: 'cursor-readout' },
    `Mejor vuelta válida: ${formatLapTime(ms)} (vuelta ${best.lap}).`));

  if (estado.coche === null) {
    cont.append(h('p', { class: 'state-empty' },
      'El coche del .ibt no coincide con ninguno de la web, así que no se comparan los tiempos de referencia. '
      + 'Se puede seguir usando el análisis por curva.'));
    return;
  }
  if (estado.circuitoId === null) {
    cont.append(h('p', { class: 'state-empty' },
      'Sin circuito reconocido no se comparan los tiempos de referencia. Si eliges el trazado correcto, '
      + 'aparecerán aquí.'));
    return;
  }
  if (!estado.refTimes) {
    cont.append(h('p', { class: 'state-empty' }, 'No hay datos de referencia disponibles.'));
    return;
  }
  const entrada = findEntry(estado.refTimes, estado.circuitoId, estado.coche.id);
  if (!entrada) {
    cont.append(h('p', { class: 'state-empty' },
      `No hay tiempos de referencia para este circuito con el ${estado.coche.name}.`));
    return;
  }
  const cmp = compareWithReference(ms, entrada);
  const hayLicencias = cmp.byLicense.some((fila) => fila.median !== null);
  const hayDivisiones = cmp.byDivision.some((fila) => fila.median !== null);
  if (!hayLicencias && !hayDivisiones) {
    cont.append(h('p', { class: 'state-empty' },
      'La tabla de referencias de este circuito y coche no tiene medianas todavía.'));
    return;
  }

  const filas = [];
  for (const fila of cmp.byLicense) {
    const tr = filaNivel(`Licencia ${fila.label}`, fila);
    if (tr) filas.push(tr);
  }
  for (const fila of cmp.byDivision) {
    const tr = filaNivel(fila.label, fila);
    if (tr) filas.push(tr);
  }
  cont.append(h('table', { class: 'timing-table' },
    h('caption', {}, `Referencias del ${estado.coche.name}`),
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col' }, 'Nivel'),
      h('th', { scope: 'col', class: 'time' }, 'Mediana'),
      h('th', { scope: 'col', class: 'time' }, 'P25'),
      h('th', { scope: 'col', class: 'delta' }, 'Diferencia'))),
    h('tbody', {}, filas)));

  const niveles = [];
  for (const fila of cmp.byLicense) if (fila.current) niveles.push(`licencia ${fila.label}`);
  for (const fila of cmp.byDivision) if (fila.current) niveles.push(fila.label.toLowerCase());
  if (niveles.length > 0) {
    cont.append(h('p', {}, `Tu vuelta encaja en ${niveles.join(' y en ')}.`));
  } else {
    cont.append(h('p', {},
      'Tu vuelta es más lenta que todas las medianas de este coche en este circuito. '
      + 'Empieza por las frenadas de las curvas lentas: ahí se pierde más tiempo.'));
  }

  const siguienteLicencia = cmp.nextLevel ? cmp.nextLevel.byLicense : null;
  if (siguienteLicencia && Number.isFinite(siguienteLicencia.gapMs) && siguienteLicencia.gapMs > 0) {
    cont.append(h('p', {},
      `Te faltan ${(siguienteLicencia.gapMs / 1000).toFixed(3)} s para la mediana de la licencia `
      + `${siguienteLicencia.label}.`));
  }
  const siguienteDivision = cmp.nextLevel ? cmp.nextLevel.byDivision : null;
  if (siguienteDivision && Number.isFinite(siguienteDivision.gapMs) && siguienteDivision.gapMs > 0) {
    cont.append(h('p', {},
      `Te faltan ${(siguienteDivision.gapMs / 1000).toFixed(3)} s para la mediana de la `
      + `${siguienteDivision.label.toLowerCase()}.`));
  }
}

// ---------- resumen guardado y acciones ----------

function entradaGuardada() {
  if (estado.circuitoId === null || estado.coche === null) return null;
  const datos = leerAnalisis();
  return datos.analyses.find((a) => a.circuit === estado.circuitoId && a.car === estado.coche.id) || null;
}

function guardarMejorDelPrincipal() {
  if (estado.principal === null || estado.circuitoId === null || estado.coche === null) return;
  const best = mejorVuelta(estado.principal.laps);
  const ms = msDeVuelta(best);
  if (ms === null) return;
  const L = longitudPista();
  if (!(L > 0)) return;
  const datos = leerAnalisis();
  const indice = datos.analyses.findIndex(
    (a) => a.circuit === estado.circuitoId && a.car === estado.coche.id);
  if (indice >= 0 && datos.analyses[indice].ms <= ms) return;
  const corners = [];
  try {
    const vistaBest = vistaDe(best);
    // Sin encaje fiable no se guardan tiempos por curva (serían de otro eje).
    if (vistaBest && vistaBest.match) {
      for (const metrica of cornerMetrics(lapParaAnalisis(vistaBest), cornersAnalisis(), L)) {
        if (!metrica || typeof metrica.id !== 'string') continue;
        if (!Number.isFinite(metrica.timeInCornerS)) continue;
        corners.push({ id: metrica.id, ms: Math.round(metrica.timeInCornerS * 1000) });
        if (corners.length >= 25) break;
      }
    }
  } catch {
    // Sin métricas de curva se guarda solo el tiempo: el resumen sigue siendo válido.
  }
  const entrada = {
    circuit: estado.circuitoId,
    car: estado.coche.id,
    ms,
    date: ui.todayIso(),
    corners
  };
  if (indice >= 0) datos.analyses[indice] = entrada;
  else datos.analyses.push(entrada);
  escribirAnalisis(datos);
}

// UX M7: «Pasar a Mis tiempos» y «Borrar mis análisis» están al final de la
// página, lejos de #estado (bajo el h1). El aviso visible va junto al propio
// panel de acciones con showFormStatus y el mismo texto se anuncia en la
// región viva sin duplicarlo a la vista.
function avisoAcciones(texto, kind = '') {
  ui.showFormStatus('resumen-acciones', texto, kind);
  ui.showStatus(texto, kind, { oculto: true });
}

function pasarAMisTiempos() {
  const best = estado.principal !== null ? mejorVuelta(estado.principal.laps) : null;
  const ms = msDeVuelta(best);
  if (ms === null || estado.circuitoId === null || estado.coche === null) return;
  const resultado = addLap({
    circuit: estado.circuitoId,
    car: estado.coche.id,
    ms,
    date: ui.todayIso(),
    note: 'Análisis .ibt'
  });
  if (resultado.ok) {
    avisoAcciones('Vuelta pasada a Mis tiempos. También puedes verla en la página Mis tiempos.');
    renderAcciones();
  } else {
    avisoAcciones(resultado.error, 'error');
  }
}

function borrarTodosLosAnalisis() {
  if (borrarAnalisis()) {
    avisoAcciones('Análisis borrados de este navegador.');
    renderAcciones();
  } else {
    avisoAcciones('No se han podido borrar los análisis (el navegador bloquea el almacenamiento local).', 'error');
  }
}

// UX M6: «Borrar mis análisis» es destructivo e irreversible, así que pide
// confirmación con un <dialog> nativo, como la página de Mis tiempos. El
// contenido se construye con h() y textContent; el elemento <dialog> se crea
// con dom.js cuando su lista blanca lo permite y, si no, con createElement
// (es una etiqueta fija, sin datos de fuera).
let dialogoBorrado = null;

function cerrarDialogoBorrado(valor) {
  if (!dialogoBorrado || typeof dialogoBorrado.close !== 'function') return;
  try {
    dialogoBorrado.close(valor);
  } catch {
    // Ya estaba cerrado o el navegador no lo admite: no hay nada que hacer.
  }
}

function rellenarDialogoBorrado(dialogo) {
  clear(dialogo);
  const titulo = h('h2', { id: 'borrado-analisis-titulo' }, '¿Borrar los análisis guardados?');
  const descripcion = h('p', { id: 'borrado-analisis-desc' },
    'Se borrarán los resúmenes guardados en este navegador. Esta acción no se puede deshacer.');
  const acciones = h('div', { class: 'dialog-actions' });
  const cancelar = h('button', { type: 'button', class: 'button' }, 'Cancelar');
  const borrar = h('button', { type: 'button', class: 'button button--danger' }, 'Borrar');
  cancelar.addEventListener('click', () => cerrarDialogoBorrado('cancel'));
  borrar.addEventListener('click', () => {
    cerrarDialogoBorrado('confirm');
    borrarTodosLosAnalisis();
  });
  acciones.append(cancelar, borrar);
  dialogo.append(titulo, descripcion, acciones);
}

function montarDialogoBorrado() {
  const existente = document.getElementById('confirmar-borrado-analisis');
  if (existente && existente.tagName === 'DIALOG') {
    dialogoBorrado = existente;
    rellenarDialogoBorrado(existente);
    return;
  }
  let dialogo = null;
  try {
    dialogo = h('dialog', {
      id: 'confirmar-borrado-analisis',
      'aria-labelledby': 'borrado-analisis-titulo',
      'aria-describedby': 'borrado-analisis-desc'
    });
  } catch {
    dialogo = document.createElement('dialog');
    dialogo.setAttribute('id', 'confirmar-borrado-analisis');
    dialogo.setAttribute('aria-labelledby', 'borrado-analisis-titulo');
    dialogo.setAttribute('aria-describedby', 'borrado-analisis-desc');
  }
  rellenarDialogoBorrado(dialogo);
  document.body.append(dialogo);
  dialogoBorrado = dialogo;
}

function pedirConfirmacionBorrado() {
  if (!dialogoBorrado || typeof dialogoBorrado.showModal !== 'function') {
    // Sin <dialog> nativo se mantiene la acción directa: no se deja el botón
    // sin respuesta.
    borrarTodosLosAnalisis();
    return;
  }
  if (dialogoBorrado.open) return;
  dialogoBorrado.showModal();
  const cancelar = dialogoBorrado.querySelector('button');
  if (cancelar instanceof HTMLElement) cancelar.focus();
}

// Los botones ya están en el HTML (#pasar-a-tiempos y #borrar-analisis): se
// preparan una sola vez y renderAcciones() solo actualiza su estado y el
// párrafo de resumen que va delante.
function prepararAcciones() {
  const pasar = document.getElementById('pasar-a-tiempos');
  if (pasar instanceof HTMLButtonElement) pasar.addEventListener('click', pasarAMisTiempos);
  const borrar = document.getElementById('borrar-analisis');
  if (borrar instanceof HTMLButtonElement) {
    montarDialogoBorrado();
    borrar.setAttribute('aria-haspopup', 'dialog');
    borrar.addEventListener('click', pedirConfirmacionBorrado);
  }
}

function renderAcciones() {
  const cont = document.getElementById('resumen-acciones');
  if (!cont) return;
  const previo = cont.querySelector('.analysis-saved');
  if (previo) previo.remove();

  const best = estado.principal !== null ? mejorVuelta(estado.principal.laps) : null;
  const ms = msDeVuelta(best);
  const guardada = entradaGuardada();

  let texto;
  if (guardada !== null) {
    texto = `Resumen guardado en este navegador: ${formatLapTime(guardada.ms)} del ${fechaLocal(guardada.date)}.`;
  } else if (estado.circuitoId !== null && estado.coche !== null) {
    texto = 'Todavía no hay ningún resumen guardado para este circuito y coche.';
  } else {
    texto = 'Los resúmenes se guardan solo cuando se reconoce el circuito y el coche.';
  }
  const resumen = h('p', { class: 'analysis-saved' }, texto);
  const primero = cont.firstElementChild;
  if (primero) cont.insertBefore(resumen, primero);
  else cont.append(resumen);

  const pasar = document.getElementById('pasar-a-tiempos');
  if (pasar instanceof HTMLButtonElement) {
    pasar.disabled = !(ms !== null && estado.circuitoId !== null && estado.coche !== null);
  }
}

// ---------- orquestación ----------

function actualizarAnalisis() {
  // El mapa se elige con el mismo estado que la tabla: guía si la hay y GPS si
  // no. Si cambiar el mapa falla, la tabla y las gráficas no pueden quedarse
  // con el mensaje viejo (por eso van después y en su propio paso).
  try {
    montarMapa();
  } catch (err) {
    console.error(err);
    // Sin mapa se sigue: la lectura, las gráficas y la tabla valen igual.
  }
  try {
    actualizarLeyendaMapa();
  } catch (err) {
    console.error(err);
    // La leyenda es una ayuda: no puede tumbar el análisis.
  }
  actualizarControlesVuelta();
  // La tabla se pinta antes que las gráficas: un fallo del canvas no puede
  // dejar «Sin guía de curvas…» junto a un mapa que sí tiene insignias.
  renderTabla();
  try {
    renderGraficas();
  } catch (err) {
    console.error(err);
    ui.showStatus('No se han podido dibujar las gráficas; la tabla y el mapa siguen disponibles.', 'error');
  }
  renderNivel();
  renderAcciones();
  renderSesion();
}

async function aplicarCircuito(id, sesionExplicita = null, manual = false) {
  if (estado.cargandoCircuito) return;
  if (typeof id !== 'string' || !ID_RE.test(id)) return;
  const indice = estado.indice;
  if (!indice || !indice.circuits.some((c) => c.id === id)) {
    mostrarError('Ese circuito no está en el índice de la web.');
    return;
  }
  // A-1 (ux-15): la elección manual manda. Si la longitud del .ibt no cuadra
  // con la guía, la detección automática deja el análisis sin curvas; el
  // selector, en cambio, monta la guía pedida y avisa de la diferencia.
  const objetivo = indice.circuits.find((c) => c.id === id);
  const sesion = sesionExplicita || (estado.principal !== null ? estado.principal.session : null);
  const decision = decidirGuiaCircuito(sesion, objetivo, manual);
  if (!decision.montar) {
    estado.circuito = null;
    estado.circuitoId = null;
    estado.corners = null;
    estado.vistas = new WeakMap();
    estado.seleccionCurva = null;
    estado.avisoTrazado = decision.aviso;
    elegirPorDefecto();
    ui.showStatus(decision.aviso || '', 'error');
    renderVueltas();
    actualizarAnalisis();
    return;
  }
  // Mismo circuito que ya estaba cargado: no se vuelve a montar el mapa ni
  // las gráficas (cada montaje crea observadores nuevos); solo se cambian
  // las vueltas y se recalcula el análisis.
  if (hayGuiaCurvas() && estado.circuitoId === id) {
    estado.corners = null;
    estado.vistas = new WeakMap();
    estado.seleccionCurva = null;
    estado.avisoTrazado = decision.aviso;
    elegirPorDefecto();
    guardarMejorDelPrincipal();
    renderVueltas();
    ui.showStatus(decision.aviso || '', decision.aviso ? 'empty' : '', { oculto: decision.aviso !== null });
    actualizarAnalisis();
    return;
  }
  estado.cargandoCircuito = true;
  ocupado(true);
  ui.showStatus('Cargando el circuito…', 'loading');
  try {
    const circuito = await loadCircuit(id, estado.glosario);
    estado.circuito = circuito;
    estado.circuitoId = id;
    estado.corners = null;
    estado.vistas = new WeakMap();
    estado.seleccionCurva = null;
    estado.avisoTrazado = decision.aviso;
    elegirPorDefecto();
    montarMapa();
    crearChart();
    guardarMejorDelPrincipal();
    renderVueltas();
    ui.showStatus(decision.aviso || '', decision.aviso ? 'empty' : '', { oculto: decision.aviso !== null });
    actualizarAnalisis();
  } catch (err) {
    estado.circuito = null;
    estado.circuitoId = null;
    estado.corners = null;
    estado.vistas = new WeakMap();
    estado.seleccionCurva = null;
    mostrarError(mensajeDatos(err), { fatal: false });
    // Se retira el mapa guía (si lo había) y la tabla vuelve al estado sin
    // guía; la página no puede quedarse con insignias de un circuito que no
    // se ha llegado a cargar.
    try {
      actualizarAnalisis();
    } catch (err) {
      console.error(err);
      renderSesion();
    }
  } finally {
    estado.cargandoCircuito = false;
    ocupado(false);
  }
}

async function cargarArchivo(file, origen) {
  if (!file) return;
  if (estado.busy) {
    ui.showStatus('Espera a que termine la lectura anterior.', 'error');
    return;
  }
  const nombre = typeof file.name === 'string' ? file.name : '';
  if (!/\.ibt$/i.test(nombre)) {
    ui.showStatus('Elige un fichero con extensión .ibt.', 'error');
    return;
  }
  if (!(Number(file.size) > 0)) {
    ui.showStatus('El fichero está vacío.', 'error');
    return;
  }

  estado.ultimoError = null;
  ocupado(true);
  ponerProgreso(0, true);
  ui.showStatus('Leyendo el fichero .ibt…', 'loading');
  try {
    const resultado = await readIbt(file, {
      onProgress: (valor) => ponerProgreso(valor, true)
    });
    const avisos = Array.isArray(resultado.warnings) ? resultado.warnings : [];
    const laps = Array.isArray(resultado.laps) ? resultado.laps : [];
    if (laps.length === 0) {
      mostrarError('El .ibt no tiene ninguna vuelta completa que analizar.', { fatal: true });
      return;
    }
    // Sin un primero no hay con qué comparar: el segundo pasa a ser principal.
    const efectivo = origen === 'otro' && estado.principal === null ? 'principal' : origen;
    const envueltas = laps.map((lap) => ({ ...lap, _origen: efectivo }));
    const encontrado = circuitoDeSesion(resultado.session);

    if (efectivo === 'principal') {
      // Con un circuito ya montado no se cambia de pista en caliente: el mapa
      // no tiene destroy y dos instancias se pisarían al redimensionar.
      if (estado.circuitoId !== null
          && (encontrado.circuito === null
            || encontrado.circuito.id !== estado.circuitoId
            || encontrado.trazadoDistinto)) {
        mostrarError('Este .ibt es de otro circuito o de otro trazado. Recarga el analizador '
          + 'para analizarlo sin mezclar los dos mapas.');
        return;
      }
      estado.principal = {
        file,
        name: limpiarTexto(nombre, 80),
        session: resultado.session,
        tickRate: resultado.tickRate,
        laps: envueltas
      };
      estado.otro = null;
      estado.coche = cocheDeSesion(resultado.session);
      estado.referencia = null;
      estado.comparar = [];
      estado.avisoTrazado = encontrado.aviso;
      if (encontrado.circuito !== null && !encontrado.trazadoDistinto) {
        await aplicarCircuito(encontrado.circuito.id);
      } else {
        estado.circuito = null;
        estado.circuitoId = null;
        estado.corners = null;
        estado.vistas = new WeakMap();
        estado.seleccionCurva = null;
        elegirPorDefecto();
        asegurarChart();
        montarMapa();
        renderSesion();
        renderVueltas();
        actualizarAnalisis();
        ui.showStatus(encontrado.aviso
          || 'No he reconocido el circuito: elígelo en el panel de sesión.', 'empty');
      }
    } else {
      if (estado.circuitoId !== null && encontrado.circuito !== null
          && (encontrado.circuito.id !== estado.circuitoId || encontrado.trazadoDistinto)) {
        mostrarError('El segundo .ibt es de otro circuito o trazado. Abre otro análisis para ese circuito.');
        return;
      }
      estado.otro = {
        file,
        name: limpiarTexto(nombre, 80),
        session: resultado.session,
        tickRate: resultado.tickRate,
        laps: envueltas
      };
      if (estado.circuitoId === null && encontrado.circuito !== null && !encontrado.trazadoDistinto) {
        await aplicarCircuito(encontrado.circuito.id, resultado.session);
      } else {
        if (encontrado.trazadoDistinto) {
          ui.showStatus(encontrado.aviso, 'empty');
        } else if (encontrado.circuito === null) {
          ui.showStatus('No he podido identificar el circuito del segundo fichero; se usa el que ya está abierto.');
        } else {
          ui.showStatus('');
        }
        if (estado.referencia === null) elegirPorDefecto();
        renderSesion();
        renderVueltas();
        actualizarAnalisis();
      }
    }
    // D3: a partir de aquí hay un primer fichero analizado.
    mostrarBotonOtroFichero();
    // M-2: los avisos del lector se anuncian al final, cuando ya no hay otro
    // mensaje de la carga pendiente; si lo hay, se añaden detrás.
    mostrarAvisosFichero(avisos);
  } catch (err) {
    mostrarError(mensajeIbt(err), { fatal: estado.principal === null });
  } finally {
    ocupado(false);
    ponerProgreso(0, false);
    renderSesion();
  }
}

// ---------- eventos de la interfaz ----------

// UX M4: la lectura visible se queda fuera del árbol vivo y el resumen corto
// tiene su propia región (role="status"). Aquí se prepara una sola vez: se
// retira el aria-live que traía el HTML y se crea el anunciador.
function prepararLecturaViva() {
  const lectura = document.getElementById('trazas-lectura');
  if (lectura instanceof HTMLElement) lectura.removeAttribute('aria-live');
  regionAnuncioLectura();
}

function prepararSubida() {
  const input = document.getElementById('ibt-fichero');
  if (input instanceof HTMLInputElement) {
    input.addEventListener('change', () => {
      const file = input.files && input.files.length > 0 ? input.files[0] : null;
      // Se vacía para poder volver a elegir el mismo fichero.
      input.value = '';
      if (file) cargarArchivo(file, 'principal');
    });
  }

  const zona = document.getElementById('ibt-subida');
  if (zona instanceof HTMLElement) {
    zona.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      zona.classList.add('is-dragover');
    });
    zona.addEventListener('dragleave', () => {
      zona.classList.remove('is-dragover');
    });
    zona.addEventListener('drop', (ev) => {
      ev.preventDefault();
      zona.classList.remove('is-dragover');
      const transferencia = ev.dataTransfer;
      const file = transferencia && transferencia.files && transferencia.files.length > 0
        ? transferencia.files[0]
        : null;
      if (file) cargarArchivo(file, 'principal');
    });
  }

  const otro = document.getElementById('ibt-otro');
  if (otro instanceof HTMLInputElement && otro.type === 'file') {
    otro.addEventListener('change', () => {
      const file = otro.files && otro.files.length > 0 ? otro.files[0] : null;
      otro.value = '';
      if (file) cargarArchivo(file, 'otro');
    });
  } else if (otro instanceof HTMLElement) {
    // Es un botón: abre un selector .ibt oculto creado con h().
    let selector = null;
    otro.addEventListener('click', () => {
      if (!selector) {
        selector = h('input', {
          type: 'file',
          id: 'ibt-otro-archivo',
          hidden: true,
          tabindex: '-1'
        });
        selector.setAttribute('accept', '.ibt');
        selector.addEventListener('change', () => {
          const file = selector.files && selector.files.length > 0 ? selector.files[0] : null;
          selector.value = '';
          if (file) cargarArchivo(file, 'otro');
        });
        if (zona instanceof HTMLElement) zona.append(selector);
        else document.body.append(selector);
      }
      selector.click();
    });
  }
}

// ---------- arranque ----------

async function cargarDatos() {
  ocupado(true);
  renderSesion();
  ui.showStatus('Cargando los datos de circuitos y coches…', 'loading');

  try {
    estado.glosario = await loadGlossary();
  } catch {
    estado.glosario = null;
  }

  try {
    const [indice, cars, refTimes] = await Promise.all([
      loadCircuitIndex(estado.glosario),
      loadCars(estado.glosario),
      loadReferenceTimes()
    ]);
    estado.indice = indice;
    estado.cars = cars;
    estado.refTimes = refTimes;
    estado.ultimoError = null;
  } catch (err) {
    estado.errorDatos = mensajeDatos(err);
    mostrarError(estado.errorDatos, { fatal: true });
    return;
  } finally {
    estado.busy = false;
    // Si los datos fallaron, los campos se quedan desactivados a propósito.
    ocupado(estado.errorDatos !== null);
  }

  ui.showStatus('');
  renderSesion();
  actualizarAnalisis();
}

// Arranque solo en analizador.html: js/tests.js importa las funciones puras
// de este módulo y no debe ejecutar fetches ni tocar el DOM de las pruebas.
if (esPaginaAnalizador) {
  prepararSubida();
  prepararAcciones();
  prepararLecturaViva();
  ponerProgreso(0, false);
  renderSesion();
  renderVueltas();
  actualizarAnalisis();
  cargarDatos();
}
