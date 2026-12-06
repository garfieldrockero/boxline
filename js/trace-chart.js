// Gráficas de telemetría por distancia (docs/IBT.md, «Interfaz del analizador»).
//
// Canales apilados en Canvas 2D con el mismo eje X en metros. El cursor es una
// línea vertical sincronizada que se mueve con el ratón, el dedo o el teclado y
// que publica su posición con onCursor(s). El zoom se hace arrastrando sobre el
// eje inferior o con Ctrl+rueda, y publica el tramo con onZoom(sFrom, sTo).
//
// Reglas del proyecto que se cumplen aquí:
// - Nada de sumideros del DOM: el HTML se crea con h() y el texto se escribe
//   con textContent. Los canvas se crean con document.createElement porque h()
//   no admite la etiqueta canvas; no es un sumidero.
// - Los colores salen de los tokens del tema (--lap-ref, --lap-1..3,
//   --delta-pierde, --delta-gana) y, si no existen, de respaldos neutros. Nunca
//   se falla por un color que no se sepa interpretar.
// - El repintado se agrupa con requestAnimationFrame y el tamaño se sigue con
//   ResizeObserver y devicePixelRatio (limitado a 2).
// - El diezmado es min/max por píxel para no perder los picos de freno.
// - No hay animaciones: el zoom y el cursor se repintan al instante, así que
//   prefers-reduced-motion se respeta sin necesidad de desactivar nada.
// - El módulo no tiene efectos al importarse.

import { h, clear } from './dom.js';
import { formatDelta } from './laptime.js';

export const ZOOM_MIN_M = 50;
export const PASO_CURSOR_M = 2;
export const PASO_CURSOR_RAPIDO_M = 50;

const MAX_VUELTAS = 4;
const ALTO_EJE = 22;
// Margen izquierdo para las cifras del eje: con el texto a 12 px y cifras como
// «-1,00» el hueco de 48 px se quedaba corto y el número se pegaba al borde.
const MARGEN_IZQ = 56;
const MARGEN_DER = 10;
const MARGEN_INF = 6;
// Franja propia para el título del carril (por encima del área de datos) y
// separación con la primera cifra del eje. El título nunca comparte píxeles
// con el área de datos, así que la cifra máxima del eje no puede taparlo.
const ALTO_TITULO = 18;
const ALTO_TITULO_COMPACTO = 14;
const SEPARACION_TITULO_DATOS = 6;
const ANCHO_MAXIMO_DIEZMADO = 20000;
const SEPARACION_MINIMA_ZOOM_PX = 8;

// Estilos de línea por vuelta: continua para la referencia y tres tramas para
// las comparadas, en el mismo orden que los tokens --lap-1..3.
const ESTILOS_LINEA = [[], [6, 4], [2, 3], [10, 3, 2, 3]];

const CANALES_CONOCIDOS = {
  delta: { label: 'Δt', unit: 's', height: 140, min: null, max: null },
  speed: { label: 'Velocidad', unit: 'km/h', height: 120, min: null, max: null },
  throttle: { label: 'Acelerador', unit: '%', height: 80, min: null, max: null },
  brake: { label: 'Freno', unit: '%', height: 80, min: null, max: null },
  gear: { label: 'Marcha', unit: '', height: 62, min: null, max: null },
  steer: { label: 'Volante', unit: '°', height: 80, min: null, max: null }
};

const ORDEN_CANALES = ['delta', 'speed', 'throttle', 'brake', 'gear', 'steer'];

// Texto del lienzo. El canvas no hereda la tipografía de la página, así que el
// tamaño se calcula desde la raíz (0,8125rem para los títulos de canal y
// 0,75rem para las cifras del eje) para que crezca con el texto del sistema,
// con un suelo de 12 px. Se recalcula en cada repintado: el usuario puede
// cambiar el tamaño del texto sin recargar la página.
const REM_TITULO = 0.8125;
const REM_CIFRA = 0.75;
const TEXTO_MINIMO_PX = 12;
const FAMILIA_TEXTO = '"Titillium Web", system-ui, -apple-system, "Segoe UI", sans-serif';

function tamanoRaizPx() {
  try {
    const valor = parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (Number.isFinite(valor) && valor > 0) return valor;
  } catch {
    // Sin documento o sin getComputedStyle se usa el tamaño por omisión.
  }
  return 16;
}

function fuentesCanvas() {
  const raiz = tamanoRaizPx();
  const titulo = Math.max(TEXTO_MINIMO_PX, Math.round(raiz * REM_TITULO));
  const cifra = Math.max(TEXTO_MINIMO_PX, Math.round(raiz * REM_CIFRA));
  return {
    titulo: `${titulo}px ${FAMILIA_TEXTO}`,
    cifra: `${cifra}px ${FAMILIA_TEXTO}`
  };
}

let contadorInstancias = 0;

// ---------- utilidades de datos ----------

function esLista(valor) {
  return valor !== null && typeof valor === 'object' &&
    Number.isInteger(valor.length) && valor.length > 0;
}

function esNumeroFinito(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function textoCorto(valor, maximo) {
  const texto = typeof valor === 'string' ? valor : String(valor === undefined ? '' : valor);
  const limpio = texto.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return limpio.length > maximo ? limpio.slice(0, maximo) : limpio;
}

function acotar(valor, minimo, maximo) {
  if (!Number.isFinite(valor)) return minimo;
  return Math.max(minimo, Math.min(maximo, valor));
}

// Interpolación lineal sobre un eje no decreciente. Con `discreto` se queda con
// el último punto conocido (marchas) en lugar de inventar valores intermedios.
function interpolar(xs, ys, x, discreto) {
  if (!esLista(xs) || !esLista(ys) || xs.length !== ys.length) return NaN;
  const n = xs.length;
  const v = Number(x);
  if (!Number.isFinite(v)) return NaN;
  if (v <= xs[0]) return ys[0];
  if (v >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const medio = (lo + hi) >> 1;
    if (xs[medio] <= v) lo = medio;
    else hi = medio;
  }
  if (discreto) return ys[lo];
  const x0 = xs[lo];
  const x1 = xs[hi];
  const y0 = ys[lo];
  const y1 = ys[hi];
  if (!(x1 > x0)) return y0;
  if (!Number.isFinite(y0) || !Number.isFinite(y1)) return NaN;
  return y0 + (y1 - y0) * ((v - x0) / (x1 - x0));
}

// ---------- diezmado y eje (funciones puras, exportadas para las pruebas) ----------

// Diezmado min/max por píxel. Divide [x0, x1] en `anchoPx` columnas y devuelve
// el mínimo y el máximo de y en cada una. Las columnas sin muestras quedan como
// NaN para no unir puntos que no existen. Si no hay ninguna muestra en el rango
// (o los argumentos no son válidos) devuelve tres arrays vacíos.
export function minMaxPorPixel(xs, ys, x0, x1, anchoPx) {
  const vacio = { x: [], yMin: [], yMax: [] };
  if (!esLista(xs) || !esLista(ys) || xs.length !== ys.length) return vacio;

  const a = Number(x0);
  const b = Number(x1);
  const bruto = Number(anchoPx);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return vacio;
  if (!Number.isFinite(bruto) || bruto < 1) return vacio;

  const ancho = Math.max(1, Math.min(ANCHO_MAXIMO_DIEZMADO, Math.round(bruto)));
  const paso = (b - a) / ancho;
  const x = new Array(ancho);
  const yMin = new Array(ancho).fill(Infinity);
  const yMax = new Array(ancho).fill(-Infinity);
  let hayDatos = false;

  for (let i = 0; i < xs.length; i++) {
    const xv = xs[i];
    const yv = ys[i];
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    if (xv < a || xv > b) continue;
    let columna = Math.floor((xv - a) / paso);
    if (columna < 0) columna = 0;
    if (columna >= ancho) columna = ancho - 1;
    if (yv < yMin[columna]) yMin[columna] = yv;
    if (yv > yMax[columna]) yMax[columna] = yv;
    hayDatos = true;
  }

  if (!hayDatos) return vacio;

  for (let i = 0; i < ancho; i++) {
    x[i] = a + (i + 0.5) * paso;
    if (yMin[i] === Infinity) {
      yMin[i] = NaN;
      yMax[i] = NaN;
    }
  }
  return { x, yMin, yMax };
}

// Escalón de la serie 1, 2 o 5 por potencia de 10 que es mayor o igual que
// `bruto`. Es la base de las marcas «redondas» del eje de distancia y de los
// ejes verticales. Es pura y se prueba en js/tests-chart.js.
export function pasoBonito(bruto) {
  const valor = Number(bruto);
  if (!Number.isFinite(valor) || valor <= 0) return 1;
  const potencia = Math.pow(10, Math.floor(Math.log10(valor) + 1e-9));
  if (!(potencia > 0) || !Number.isFinite(potencia)) return 1;
  const normalizado = valor / potencia;
  if (normalizado <= 1 + 1e-9) return potencia;
  if (normalizado <= 2 + 1e-9) return 2 * potencia;
  if (normalizado <= 5 + 1e-9) return 5 * potencia;
  return 10 * potencia;
}

// Escalón siguiente y anterior de la misma serie 1, 2, 5 × 10ⁿ.
function escalonArriba(paso) {
  const valor = Number(paso);
  if (!Number.isFinite(valor) || !(valor > 0)) return 1;
  const potencia = Math.pow(10, Math.floor(Math.log10(valor) + 1e-9));
  const normalizado = valor / potencia;
  if (normalizado < 2 - 1e-9) return 2 * potencia;
  if (normalizado < 5 - 1e-9) return 5 * potencia;
  return 10 * potencia;
}

function escalonAbajo(paso) {
  const valor = Number(paso);
  if (!Number.isFinite(valor) || !(valor > 0)) return 1;
  const potencia = Math.pow(10, Math.floor(Math.log10(valor) + 1e-9));
  const normalizado = Math.round(valor / potencia);
  if (normalizado >= 10) return 5 * potencia;
  if (normalizado >= 5) return 2 * potencia;
  if (normalizado >= 2) return potencia;
  return 5 * potencia / 10;
}

// Decimales que necesita un paso para escribirse exacto (0,2 → 1; 0,05 → 2).
function decimalesDePaso(paso) {
  const valor = Number(paso);
  if (!Number.isFinite(valor) || !(valor > 0)) return 0;
  for (let decimales = 0; decimales <= 6; decimales++) {
    const escalado = valor * Math.pow(10, decimales);
    const redondeado = Math.round(escalado);
    if (Math.abs(escalado - redondeado) <= Math.abs(escalado) * 1e-9 + 1e-12) return decimales;
  }
  return 6;
}

// Marcas del eje vertical en valores «redondos» (1, 2 o 5 por potencia de 10)
// dentro de [minimo, maximo]. El número de marcas se ajusta al alto del área de
// datos, y todas se escriben con los mismos decimales (los del paso, o los que
// pida `decimalesMinimos`). Es pura y se prueba en js/tests-chart.js.
export function marcasBonitas(minimo, maximo, altoPlot, decimalesMinimos) {
  const a = Number(minimo);
  const b = Number(maximo);
  const minimoDecimales = Number.isFinite(Number(decimalesMinimos))
    ? Math.max(0, Math.min(6, Math.round(Number(decimalesMinimos))))
    : 0;
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) {
    return { paso: 0, decimales: minimoDecimales, marcas: [] };
  }

  const alto = Number.isFinite(Number(altoPlot)) && Number(altoPlot) > 0
    ? Math.max(16, Math.min(2000, Number(altoPlot)))
    : 60;
  // Una cifra de 12 px necesita unos 18 px de aire: cuántas caben sin pisarse.
  const maxMarcas = Math.max(2, Math.min(6, Math.floor(alto / 18) + 1));

  function generar(paso) {
    const decimalesPaso = decimalesDePaso(paso);
    const factor = Math.pow(10, decimalesPaso);
    const inicio = Math.ceil(a / paso - 1e-9) * paso;
    const marcas = [];
    for (let v = inicio, i = 0; v <= b + paso * 1e-9 && i < 200; v += paso, i++) {
      const redondeada = Math.round(v * factor) / factor;
      if (marcas.length === 0 || redondeada !== marcas[marcas.length - 1]) {
        marcas.push(redondeada);
      }
    }
    return { paso, decimales: Math.max(minimoDecimales, decimalesPaso), marcas };
  }

  let resultado = generar(pasoBonito((b - a) / Math.max(1, maxMarcas - 1)));
  for (let intento = 0; intento < 4 && resultado.marcas.length > maxMarcas; intento++) {
    resultado = generar(escalonArriba(resultado.paso));
  }
  // Si sobra sitio, se prueba un escalón por debajo: marcas más juntas, pero
  // redondas y sin pasarse del alto disponible.
  const abajo = generar(escalonAbajo(resultado.paso));
  if (abajo.marcas.length >= 2 && abajo.marcas.length <= maxMarcas) resultado = abajo;
  // Un rango corto y descentrado puede quedarse sin ninguna marca: se baja el
  // paso hasta que al menos haya una.
  for (let intento = 0; intento < 4 && resultado.marcas.length === 0; intento++) {
    resultado = generar(escalonAbajo(resultado.paso));
  }
  return resultado;
}

// Cifra de una marca del eje, con coma decimal y los mismos decimales en todas
// las marcas del eje. Es pura y se prueba en js/tests-chart.js.
export function formatoMarca(valor, decimales) {
  const d = Number.isFinite(Number(decimales))
    ? Math.max(0, Math.min(6, Math.round(Number(decimales))))
    : 0;
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '—';
  // Se evita el «-0,00» que sale de redondeos del cero.
  const limpio = Math.abs(numero) < 1e-9 ? 0 : numero;
  return limpio.toFixed(d).replace('.', ',');
}

// Pasos admitidos por el eje del Δt, en segundos.
const PASOS_DELTA = [0.5, 1, 2, 5, 10];

// Mitad del rango simétrico del Δt: recorta los valores atípicos con el
// percentil 99 del valor absoluto (un solo pico no aplana la comparación) y
// acota el resultado a un paso de ±0,5/1/2/5/10 s. Devuelve el máximo, de modo
// que el eje va de -máximo a +máximo. Es pura y se prueba en js/tests-chart.js.
export function rangoDelta(valores) {
  const absolutos = [];
  if (valores !== null && typeof valores === 'object' &&
    Number.isInteger(valores.length) && valores.length > 0) {
    for (let i = 0; i < valores.length; i++) {
      const valor = Number(valores[i]);
      if (Number.isFinite(valor)) absolutos.push(Math.abs(valor));
    }
  }
  if (absolutos.length === 0) return PASOS_DELTA[0];

  absolutos.sort((uno, otro) => uno - otro);
  // Percentil 99 redondeado hacia arriba: con dos muestras se queda la mayor y
  // con muchas se descarta ese 1 % de picos que aplastaba el eje.
  const indice = Math.min(absolutos.length - 1, Math.ceil(0.99 * (absolutos.length - 1)));
  const corte = absolutos[indice];
  if (!(corte > 0)) return PASOS_DELTA[0];
  for (const paso of PASOS_DELTA) {
    if (corte <= paso + 1e-12) return paso;
  }
  return pasoBonito(corte);
}

// Marcas del eje de distancia en metros «redondos» (1, 2 o 5 por potencia de
// 10). Se ajusta al ancho para no pasar de unas 10 marcas.
export function ticksDistancia(sFrom, sTo, anchoPx) {
  const a = Number(sFrom);
  const b = Number(sTo);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !(b > a)) return [];

  const ancho = Number.isFinite(Number(anchoPx)) && Number(anchoPx) > 0
    ? Math.round(Number(anchoPx))
    : 600;
  const maxMarcas = Math.max(2, Math.min(10, Math.floor(ancho / 70)));

  function generar(paso) {
    const decimales = paso >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(paso)));
    const factor = Math.pow(10, decimales);
    const inicio = Math.ceil(a / paso - 1e-9) * paso;
    const marcas = [];
    for (let v = inicio, i = 0; v <= b + paso * 1e-9 && i < 100; v += paso, i++) {
      const redondeada = Math.round(v * factor) / factor;
      if (marcas.length === 0 || redondeada !== marcas[marcas.length - 1]) {
        marcas.push(redondeada);
      }
    }
    return marcas;
  }

  const bruto = (b - a) / Math.max(1, maxMarcas - 1);
  let paso = pasoBonito(bruto);
  let marcas = generar(paso);
  for (let intento = 0; intento < 3 && marcas.length > maxMarcas; intento++) {
    paso = pasoBonito(paso * 2.5);
    marcas = generar(paso);
  }
  // Un rango corto y descentrado puede quedarse sin múltiplos de un paso
  // grande. En ese caso se baja el paso hasta que al menos haya una marca.
  for (let intento = 0; intento < 4 && marcas.length === 0; intento++) {
    paso = pasoBonito(paso / 2.5);
    marcas = generar(paso);
  }
  return marcas;
}

// Cursor dentro del tramo visible.
export function acotarCursor(s, sFrom, sTo) {
  const a = Number(sFrom);
  const b = Number(sTo);
  const valor = Number(s);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  if (a === b) return a;
  const minimo = Math.min(a, b);
  const maximo = Math.max(a, b);
  if (!Number.isFinite(valor)) return minimo;
  return Math.max(minimo, Math.min(maximo, valor));
}

// Rango de zoom válido: ordena los extremos, los acota a la vuelta y garantiza
// un mínimo de ZOOM_MIN_M metros (o la vuelta entera si mide menos).
export function acotarRango(sFrom, sTo, limiteMin, limiteMax) {
  let lo = Number(limiteMin);
  let hi = Number(limiteMax);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) {
    const a = Number(sFrom);
    const b = Number(sTo);
    lo = Number.isFinite(a) && Number.isFinite(b) ? Math.min(a, b) : 0;
    hi = Number.isFinite(a) && Number.isFinite(b) ? Math.max(a, b) : 1;
    if (!(hi > lo)) hi = lo + 1;
  }

  let a = Number(sFrom);
  let b = Number(sTo);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { sFrom: lo, sTo: hi };
  if (a > b) {
    const temporal = a;
    a = b;
    b = temporal;
  }
  a = Math.max(lo, Math.min(hi, a));
  b = Math.max(lo, Math.min(hi, b));

  const vuelta = hi - lo;
  const minimo = Math.min(ZOOM_MIN_M, vuelta);
  if (b - a < minimo) {
    const centro = (a + b) / 2;
    a = centro - minimo / 2;
    b = a + minimo;
    if (a < lo) {
      a = lo;
      b = lo + minimo;
    }
    if (b > hi) {
      b = hi;
      a = hi - minimo;
    }
  }
  return { sFrom: a, sTo: b };
}

// Zoom alrededor de un punto. factor > 1 acerca y factor < 1 aleja. El centro
// se mantiene en la misma proporción del tramo y el resultado se acota.
export function zoomAlrededor(sFrom, sTo, centro, factor, limiteMin, limiteMax) {
  const actual = acotarRango(sFrom, sTo, limiteMin, limiteMax);
  const ancho = actual.sTo - actual.sFrom;
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return actual;

  let lo = Number(limiteMin);
  let hi = Number(limiteMax);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) {
    lo = actual.sFrom;
    hi = actual.sTo;
  }
  const minimo = Math.min(ZOOM_MIN_M, hi - lo);
  const nuevoAncho = Math.max(minimo, Math.min(hi - lo, ancho / f));
  const c = acotarCursor(centro, actual.sFrom, actual.sTo);
  const proporcion = ancho > 0 ? (c - actual.sFrom) / ancho : 0.5;

  let a = c - proporcion * nuevoAncho;
  let b = a + nuevoAncho;
  if (a < lo) {
    a = lo;
    b = a + nuevoAncho;
  }
  if (b > hi) {
    b = hi;
    a = b - nuevoAncho;
  }
  return acotarRango(a, b, lo, hi);
}

// ---------- franja del título y geometría del carril (puras) ----------

// Alto reservado al título de cada carril, en píxeles CSS. Es pura y se prueba
// en js/tests-chart.js. Con alturas pequeñas se acorta, pero siempre queda por
// encima del área de datos.
export function bandaTitulo(altoCss) {
  const alto = Number(altoCss);
  if (!Number.isFinite(alto) || alto <= 0) return ALTO_TITULO;
  return alto < 72 ? ALTO_TITULO_COMPACTO : ALTO_TITULO;
}

// Reparto vertical y horizontal de un carril. La franja del título va de 0 a
// `bandaTitulo`; el área de datos empieza en `plotTop` y termina en
// `plotBottom`. El eje de distancia solo reserva espacio en el último carril.
// Es pura: las pruebas comprueban que el título y la cifra del eje no se pisan
// en ninguna altura razonable.
export function geometriaCanal(altoCss, esUltimo, anchoCss) {
  const alto = Number.isFinite(Number(altoCss)) && Number(altoCss) > 0
    ? Math.max(40, Math.min(400, Math.round(Number(altoCss))))
    : 100;
  const ancho = Number.isFinite(Number(anchoCss)) && Number(anchoCss) > 0
    ? Math.max(40, Math.round(Number(anchoCss)))
    : 320;
  const banda = bandaTitulo(alto);
  const compacto = alto < 72;
  const margenInferior = esUltimo === true ? (compacto ? 18 : ALTO_EJE) : MARGEN_INF;
  const plotTop = banda + SEPARACION_TITULO_DATOS;
  const plotBottom = Math.max(plotTop + 8, alto - margenInferior);
  const plotLeft = Math.min(MARGEN_IZQ, Math.max(20, ancho * 0.3));
  const plotRight = Math.max(plotLeft + 8, ancho - MARGEN_DER);
  return {
    bandaTitulo: banda,
    centroTitulo: banda / 2 + 1,
    plotTop,
    plotBottom,
    plotLeft,
    plotRight,
    anchoPlot: plotRight - plotLeft,
    altoPlot: plotBottom - plotTop,
    margenInferior
  };
}

// ---------- colores ----------

function separarComas(texto) {
  const partes = [];
  let profundidad = 0;
  let actual = '';
  for (const caracter of texto) {
    if (caracter === '(') {
      profundidad += 1;
      actual += caracter;
    } else if (caracter === ')') {
      profundidad = Math.max(0, profundidad - 1);
      actual += caracter;
    } else if (caracter === ',' && profundidad === 0) {
      partes.push(actual);
      actual = '';
    } else {
      actual += caracter;
    }
  }
  if (actual.trim() !== '') partes.push(actual);
  return partes;
}

function colorDeHex(hex) {
  if (hex.length === 3 || hex.length === 4) {
    const canales = [];
    for (let i = 0; i < hex.length; i++) {
      const valor = parseInt(hex[i] + hex[i], 16);
      if (!Number.isFinite(valor)) return null;
      canales.push(valor);
    }
    if (canales.length === 4) return [canales[0], canales[1], canales[2], canales[3] / 255];
    return [canales[0], canales[1], canales[2], 1];
  }
  if (hex.length === 6 || hex.length === 8) {
    const canales = [];
    for (let i = 0; i < 6; i += 2) {
      const valor = parseInt(hex.slice(i, i + 2), 16);
      if (!Number.isFinite(valor)) return null;
      canales.push(valor);
    }
    const alfa = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    if (!Number.isFinite(alfa)) return null;
    return [canales[0], canales[1], canales[2], alfa];
  }
  return null;
}

function colorDeTexto(valor, temaClaro) {
  if (typeof valor !== 'string') return null;
  let texto = valor.trim().toLowerCase();
  if (texto.length === 0) return null;

  if (texto.startsWith('light-dark(') && texto.endsWith(')')) {
    const partes = separarComas(texto.slice('light-dark('.length, -1));
    if (partes.length !== 2) return null;
    return colorDeTexto((temaClaro ? partes[0] : partes[1]).trim(), temaClaro);
  }

  if (texto === 'transparent') return [0, 0, 0, 0];
  const nombres = {
    white: [255, 255, 255, 1],
    black: [0, 0, 0, 1],
    gray: [128, 128, 128, 1],
    grey: [128, 128, 128, 1],
    red: [255, 0, 0, 1],
    green: [0, 128, 0, 1]
  };
  if (Object.prototype.hasOwnProperty.call(nombres, texto)) return nombres[texto].slice();

  if (texto.startsWith('#')) return colorDeHex(texto.slice(1));

  const coincidencia = /^rgba?\(([^)]*)\)$/.exec(texto);
  if (!coincidencia) return null;
  const crudo = coincidencia[1].replace(/\//g, ' ');
  const partes = crudo.split(/[\s,]+/).filter((parte) => parte.length > 0);
  if (partes.length < 3) return null;

  const canales = [];
  for (let i = 0; i < 3; i++) {
    let numero = Number(partes[i]);
    if (partes[i].endsWith('%')) numero = (Number(partes[i].slice(0, -1)) * 255) / 100;
    if (!Number.isFinite(numero)) return null;
    canales.push(Math.max(0, Math.min(255, Math.round(numero))));
  }
  let alfa = 1;
  if (partes.length >= 4) {
    let numero = Number(partes[3]);
    if (partes[3].endsWith('%')) numero = Number(partes[3].slice(0, -1)) / 100;
    if (!Number.isFinite(numero)) return null;
    alfa = Math.max(0, Math.min(1, numero));
  }
  return [canales[0], canales[1], canales[2], alfa];
}

function normalizarColor(valor, temaClaro) {
  const color = colorDeTexto(valor, temaClaro);
  if (!color) return null;
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3]})`;
}

function conAlfa(color, alfa) {
  const temaClaro = typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'light';
  const partes = colorDeTexto(color, temaClaro);
  if (!partes) return `rgba(128, 128, 128, ${acotar(Number(alfa), 0, 1)})`;
  return `rgba(${partes[0]}, ${partes[1]}, ${partes[2]}, ${acotar(Number(alfa), 0, 1)})`;
}

function leerPaleta(contenedor) {
  const raiz = document.documentElement;
  const temaClaro = raiz.getAttribute('data-theme') === 'light';
  let estiloRaiz = null;
  let estiloContenedor = null;
  try {
    estiloRaiz = getComputedStyle(raiz);
  } catch {
    estiloRaiz = null;
  }
  try {
    estiloContenedor = getComputedStyle(contenedor);
  } catch {
    estiloContenedor = null;
  }

  // Lee una variable del contenedor (hereda los tokens de :root) y, si no
  // aparece, del documento.
  function leerVariable(nombre) {
    let valor = '';
    if (estiloContenedor) {
      try {
        valor = estiloContenedor.getPropertyValue(nombre);
      } catch {
        valor = '';
      }
    }
    if ((!valor || valor.trim() === '') && estiloRaiz) {
      try {
        valor = estiloRaiz.getPropertyValue(nombre);
      } catch {
        valor = '';
      }
    }
    return valor;
  }

  // Los tokens se definen a menudo como light-dark(var(--uno), var(--otro)).
  // getPropertyValue devuelve esos var() sin resolver, así que se expanden a
  // mano antes de interpretar el color.
  function expandirVariables(texto, profundidad) {
    if (typeof texto !== 'string' || profundidad > 8 || !texto.includes('var(')) return texto;
    const patron = /var\(\s*(--[a-z0-9-]+)\s*(?:,\s*([^()]*))?\)/gi;
    return texto.replace(patron, (todo, variable, respaldo) => {
      let valor = leerVariable(variable).trim();
      if (valor === '' && typeof respaldo === 'string') valor = respaldo.trim();
      if (valor === '') return todo;
      return expandirVariables(valor, profundidad + 1);
    });
  }

  function token(nombre) {
    return normalizarColor(expandirVariables(leerVariable(nombre), 0), temaClaro);
  }

  const texto = normalizarColor(
    estiloContenedor && typeof estiloContenedor.color === 'string' ? estiloContenedor.color : '',
    temaClaro
  ) || (temaClaro ? 'rgba(0, 0, 0, 1)' : 'rgba(244, 244, 244, 1)');

  const tenue = token('--color-text-muted') || conAlfa(texto, 0.62);
  const borde = token('--color-border') || conAlfa(texto, 0.28);
  const lapRef = token('--lap-ref') || texto;
  const lap1 = token('--lap-1') || conAlfa(texto, 0.8);
  const lap2 = token('--lap-2') || conAlfa(texto, 0.62);
  const lap3 = token('--lap-3') || conAlfa(texto, 0.45);
  const deltaPierde = token('--delta-pierde') || token('--color-error') || 'rgba(255, 77, 94, 1)';
  const deltaGana = token('--delta-gana') || token('--color-green') || 'rgba(62, 224, 122, 1)';
  const freno = token('--color-error') || token('--map-brake-hard') || deltaPierde;
  const acento = token('--color-accent') || texto;

  return {
    texto,
    tenue,
    borde,
    lapRef,
    lap1,
    lap2,
    lap3,
    deltaPierde,
    deltaGana,
    freno,
    acento,
    temaClaro
  };
}

// ---------- canales y vueltas ----------

function normalizarCanales(canales) {
  const entrada = Array.isArray(canales) && canales.length > 0 ? canales : ORDEN_CANALES;
  const salida = [];
  const vistos = new Set();

  for (const item of entrada) {
    let id = '';
    let configuracion = null;
    if (typeof item === 'string') {
      id = item;
    } else if (item && typeof item === 'object') {
      if (typeof item.id === 'string') id = item.id;
      else if (typeof item.key === 'string') id = item.key;
      if (id.length > 0) configuracion = item;
    }
    if (id.length === 0 || vistos.has(id)) continue;
    vistos.add(id);

    const base = CANALES_CONOCIDOS[id] || { label: id, unit: '', height: 80, min: null, max: null };
    const mezcla = configuracion ? { ...base, ...configuracion } : { ...base };
    const altura = Number(mezcla.height);
    salida.push({
      id,
      label: textoCorto(mezcla.label || id, 40) || id,
      unit: textoCorto(mezcla.unit || '', 16),
      height: Number.isFinite(altura) ? Math.max(48, Math.min(220, altura)) : base.height,
      min: esNumeroFinito(mezcla.min) ? mezcla.min : null,
      max: esNumeroFinito(mezcla.max) ? mezcla.max : null
    });
  }

  if (salida.length === 0) {
    for (const id of ORDEN_CANALES) {
      const base = CANALES_CONOCIDOS[id];
      salida.push({ id, label: base.label, unit: base.unit, height: base.height, min: null, max: null });
    }
  }
  return salida;
}

// Eje X de una vuelta. matchLap devuelve s en [0, lengthM), así que la última
// muestra puede volver a 0 al cruzar la meta: en ese caso se desenrolla con la
// longitud de la vuelta. Si no hay una s utilizable, se usa la distancia del
// .ibt (lap.dist).
function ejeDistancia(lap) {
  if (esLista(lap.s)) {
    const s = lap.s;
    const n = s.length;
    let monotona = true;
    let maximo = -Infinity;
    for (let i = 0; i < n; i++) {
      const valor = s[i];
      if (!Number.isFinite(valor)) {
        monotona = false;
        break;
      }
      if (i > 0 && valor < s[i - 1]) monotona = false;
      if (valor > maximo) maximo = valor;
    }
    if (monotona) return s;

    let longitud = Number(lap.lengthM);
    if (!Number.isFinite(longitud) || !(longitud > 0)) {
      longitud = 0;
      if (esLista(lap.dist)) {
        const ultimo = lap.dist[lap.dist.length - 1];
        if (Number.isFinite(ultimo) && ultimo > 0) longitud = ultimo;
      }
    }
    if (!Number.isFinite(longitud) || !(longitud > 0)) {
      longitud = Math.max(1, maximo + 2);
    }

    const eje = new Float64Array(n);
    let extra = 0;
    let anteriorCrudo = -Infinity;
    let anteriorEje = -Infinity;
    let valida = true;
    for (let i = 0; i < n; i++) {
      const valor = s[i];
      if (!Number.isFinite(valor)) {
        valida = false;
        break;
      }
      if (i > 0 && valor < anteriorCrudo - 1) extra += longitud;
      eje[i] = valor + extra;
      if (eje[i] < anteriorEje) {
        valida = false;
        break;
      }
      anteriorCrudo = valor;
      anteriorEje = eje[i];
    }
    if (valida) return eje;
  }
  if (esLista(lap.dist)) return lap.dist;
  return null;
}

function normalizarVuelta(lap) {
  if (!lap || typeof lap !== 'object') return null;
  // El eje X son los metros de nuestra pista. Si el encaje por GPS ya añadió
  // lap.s, se prefiere; si no, se usa lap.dist (la distancia del .ibt).
  const dist = ejeDistancia(lap);
  if (!dist || dist.length < 2) return null;
  let anterior = -Infinity;
  for (let i = 0; i < dist.length; i++) {
    const valor = dist[i];
    if (!Number.isFinite(valor) || valor < anterior) return null;
    anterior = valor;
  }

  const t = esLista(lap.t) && lap.t.length === dist.length ? lap.t : null;
  return {
    raw: lap,
    dist,
    t,
    numero: Number.isInteger(lap.lap) ? lap.lap : null,
    series: new Map(),
    color: null,
    dash: []
  };
}

function serieDeVuelta(vuelta, canal) {
  const n = vuelta.dist.length;
  function lista(valor) {
    return esLista(valor) && valor.length === n ? valor : null;
  }

  if (canal.id === 'delta') return null;

  if (canal.id === 'speed') {
    const y = lista(vuelta.raw.speed);
    return y ? { xs: vuelta.dist, ys: y } : null;
  }
  if (canal.id === 'throttle' || canal.id === 'brake') {
    const y = lista(vuelta.raw[canal.id]);
    if (!y) return null;
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) ys[i] = Number(y[i]) * 100;
    return { xs: vuelta.dist, ys };
  }
  if (canal.id === 'gear') {
    const y = lista(vuelta.raw.gear);
    return y ? { xs: vuelta.dist, ys: y } : null;
  }
  if (canal.id === 'steer') {
    const y = lista(vuelta.raw.steer);
    if (!y) return null;
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) ys[i] = (Number(y[i]) * 180) / Math.PI;
    return { xs: vuelta.dist, ys };
  }

  const y = lista(vuelta.raw[canal.id]);
  return y ? { xs: vuelta.dist, ys: y } : null;
}

function serieDelta(vuelta, referencia) {
  if (!referencia || !vuelta.t || !referencia.t) return null;
  const xs = referencia.dist;
  const ys = new Float32Array(xs.length);
  if (vuelta === referencia) return { xs, ys };
  for (let i = 0; i < xs.length; i++) {
    const propio = interpolar(vuelta.dist, vuelta.t, xs[i], false);
    const base = interpolar(referencia.dist, referencia.t, xs[i], false);
    ys[i] = propio - base;
  }
  return { xs, ys };
}

function valorEnVuelta(vuelta, canalId, s) {
  if (!vuelta) return null;
  const serie = vuelta.series.get(canalId);
  if (!serie) return null;
  const valor = interpolar(serie.xs, serie.ys, s, canalId === 'gear');
  return Number.isFinite(valor) ? valor : null;
}

// ---------- formato ----------

function numeroConComa(valor, decimales) {
  if (!Number.isFinite(valor)) return '—';
  const texto = Math.abs(valor) >= 1000
    ? Math.round(valor).toString()
    : valor.toFixed(decimales).replace('.', ',');
  return texto;
}

function formatearValor(canal, valor) {
  if (valor === null || !Number.isFinite(valor)) return '—';
  if (canal.id === 'delta') return `${formatDelta(valor * 1000)} s`;
  if (canal.id === 'speed') return `${Math.round(valor)} km/h`;
  if (canal.id === 'throttle' || canal.id === 'brake') return `${Math.round(valor)} %`;
  if (canal.id === 'gear') return String(Math.round(valor));
  if (canal.id === 'steer') return `${numeroConComa(valor, 1)} °`;
  const base = numeroConComa(valor, 1);
  return canal.unit ? `${base} ${canal.unit}` : base;
}

function nombreVuelta(vuelta, posicion, esReferencia) {
  const origen = vuelta.raw && vuelta.raw.origin === 'otro' ? ' (otro .ibt)' : '';
  if (esReferencia) return `Referencia${origen}`;
  if (vuelta.numero !== null) return `Vuelta ${vuelta.numero}${origen}`;
  return `Vuelta ${posicion + 1}${origen}`;
}

// ---------- creación ----------

export function createTraceChart(container, opciones = {}) {
  const opcionesSeguras = opciones && typeof opciones === 'object' ? opciones : {};
  const canales = normalizarCanales(opcionesSeguras.channels);
  const onCursor = typeof opcionesSeguras.onCursor === 'function' ? opcionesSeguras.onCursor : null;
  const onZoom = typeof opcionesSeguras.onZoom === 'function' ? opcionesSeguras.onZoom : null;

  const numeracion = contadorInstancias++;
  const idInstrucciones = `trace-chart-instrucciones-${numeracion}`;

  if (typeof Element === 'undefined' || !(container instanceof Element)) {
    return {
      setLaps() {},
      setCorners() {},
      setCursor() {},
      setRange() {},
      resetRange() {},
      destroy() {}
    };
  }

  // La página puede traer ya el contenedor con su clase, su tabindex y su
  // descripción (analizador.html lo hace). Se reutiliza tal cual en vez de
  // anidar otro .trace-chart dentro, que rompería la rejilla y duplicaría el
  // foco y las etiquetas ARIA.
  const envoltorio = container;
  const descripcionPropia = !envoltorio.hasAttribute('aria-describedby');
  const clasePropia = !envoltorio.classList.contains('trace-chart');
  const atributosPropios = [];
  const instrucciones = h('p', { id: idInstrucciones, class: 'visually-hidden' },
    'Gráficas de telemetría por distancia. Usa las flechas izquierda y derecha para mover el cursor 2 metros, ' +
    'con Mayúsculas 50 metros. Las teclas más y menos hacen zoom, y la tecla 0 restablece la vista. ' +
    'También puedes arrastrar sobre el eje de distancia, usar Ctrl con la rueda del ratón o hacer doble clic para restablecer.');

  if (clasePropia) envoltorio.classList.add('trace-chart');
  if (!envoltorio.hasAttribute('tabindex')) {
    envoltorio.setAttribute('tabindex', '0');
    atributosPropios.push('tabindex');
  }
  if (!envoltorio.hasAttribute('role')) {
    envoltorio.setAttribute('role', 'application');
    atributosPropios.push('role');
  }
  if (!envoltorio.hasAttribute('aria-label') && !envoltorio.hasAttribute('aria-labelledby')) {
    envoltorio.setAttribute('aria-label', 'Gráficas de telemetría por distancia');
    atributosPropios.push('aria-label');
  }
  if (descripcionPropia) envoltorio.setAttribute('aria-describedby', idInstrucciones);

  // Si la página ya tiene su propia lectura del cursor (el <p
  // class="trace-readout"> de analizador.html), se usa esa y no se duplica.
  let lecturaExterna = null;
  try {
    const padre = envoltorio.parentElement;
    if (padre) {
      for (const hermano of padre.children) {
        if (hermano !== envoltorio && hermano.classList &&
          hermano.classList.contains('trace-readout')) {
          lecturaExterna = hermano;
          break;
        }
      }
    }
  } catch {
    lecturaExterna = null;
  }

  let distanciaLectura = null;
  let filasLectura = null;
  let lectura = null;
  let live = null;
  if (!lecturaExterna) {
    distanciaLectura = h('span', { class: 'trace-chart__lectura-distancia' }, 'Distancia: —');
    filasLectura = h('div', { class: 'trace-chart__lectura-filas' });
    lectura = h('div', { class: 'trace-readout trace-chart__lectura', hidden: true },
      distanciaLectura, filasLectura);
    live = h('p', { class: 'visually-hidden', 'aria-live': 'polite', 'aria-atomic': 'true' });
  }

  const vacio = h('p', { class: 'trace-chart__vacio state-loading' }, 'Preparando las gráficas…');
  const lienzos = h('div', { class: 'trace-chart__lienzos' });

  clear(envoltorio);
  if (descripcionPropia) envoltorio.append(instrucciones);
  if (lectura) envoltorio.append(lectura);
  envoltorio.append(vacio, lienzos);
  if (live) envoltorio.append(live);

  // ----- estado -----

  let destruido = false;
  let vueltasSeleccionadas = [];
  let indiceReferencia = 0;
  let referencia = null;
  let limites = { min: 0, max: 1 };
  let rango = { sFrom: 0, sTo: 1 };
  let cursorS = 0;
  let esquinas = [];
  let paleta = leerPaleta(envoltorio);
  // Fuentes del lienzo, recalculadas en cada repintado desde la raíz.
  let fuentes = fuentesCanvas();
  let dpr = 1;
  let anchoCss = 0;
  let anchoAnterior = -1;
  let rafPintado = 0;
  let rafCursor = 0;
  let temporizadorLive = 0;
  let cursorNotificado = null;
  let arrastre = null;
  let seleccion = null;
  let indiceCanalUltimo = canales.length - 1;

  const filasPorVuelta = [];
  const idsCanalesVisibles = new Set();

  // ----- canvas por canal -----

  const capas = canales.map((canal, indice) => {
    const canvas = document.createElement('canvas');
    canvas.className = `trace-chart__canvas trace-chart__canvas--${canal.id}`;
    canvas.setAttribute('aria-hidden', 'true');
    // Estas cuatro propiedades son funcionales (no decorativas): el canvas se
    // dibuja en píxeles de dispositivo pero se muestra al ancho CSS del bloque,
    // y el gesto horizontal no arrastra la página en el móvil. No se usan
    // colores ni tokens aquí.
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = 'auto';
    canvas.style.touchAction = 'pan-y';
    const ctx = canvas.getContext('2d');
    if (ctx) {
      canvas.height = Math.max(1, Math.round(canal.height * dpr));
    }
    // Un bloque por canal mantiene las gráficas apiladas aunque la página aún
    // no tenga cargado su CSS.
    const marco = h('div', { class: 'trace-chart__canal' }, canvas);
    lienzos.append(marco);
    return {
      canal,
      canvas,
      ctx,
      marco,
      esUltimo: indice === indiceCanalUltimo,
      altoCss: canal.height
    };
  });

  // Un canal sin datos en ninguna vuelta (por ejemplo, el volante si el .ibt
  // no lo trae) no ocupa sitio. El eje de distancia pasa al último visible.
  function actualizarCanalesVisibles() {
    idsCanalesVisibles.clear();
    let ultimo = null;
    for (let i = capas.length - 1; i >= 0; i--) {
      const capa = capas[i];
      const visible = vueltasSeleccionadas.some((vuelta) =>
        vuelta.series && vuelta.series.has(capa.canal.id));
      capa.marco.hidden = !visible;
      capa.esUltimo = false;
      if (visible) {
        idsCanalesVisibles.add(capa.canal.id);
        if (ultimo === null) ultimo = capa;
      }
    }
    if (ultimo) ultimo.esUltimo = true;
  }

  // Si el contenedor no da ancho aún, se usa un tamaño razonable y el
  // ResizeObserver lo corrige en cuanto la página tenga layout.
  function medir() {
    if (destruido) return;
    let ancho = 0;
    try {
      for (const capa of capas) {
        if (capa.marco.hidden) continue;
        const medido = capa.canvas.getBoundingClientRect().width;
        if (medido > 0) {
          ancho = medido;
          break;
        }
      }
    } catch {
      ancho = 0;
    }
    if (!(ancho > 0)) {
      try {
        ancho = envoltorio.getBoundingClientRect().width;
      } catch {
        ancho = 0;
      }
    }
    if (!(ancho > 0)) {
      try {
        ancho = container.getBoundingClientRect().width;
      } catch {
        ancho = 0;
      }
    }
    if (!(ancho > 0)) ancho = 320;
    const anchoRedondeado = Math.max(1, Math.round(ancho));
    const dprActual = Math.min(
      typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
        ? window.devicePixelRatio
        : 1,
      2
    );

    const cambioDpr = dprActual !== dpr;
    dpr = dprActual > 0 ? dprActual : 1;
    if (anchoRedondeado === anchoAnterior && !cambioDpr) return;
    anchoAnterior = anchoRedondeado;
    anchoCss = anchoRedondeado;

    for (const capa of capas) {
      if (!capa.ctx) continue;
      capa.canvas.width = Math.max(1, Math.round(anchoCss * dpr));
      capa.canvas.height = Math.max(1, Math.round(capa.altoCss * dpr));
      capa.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    programarPintado();
  }

  // ----- geometría de un canal -----

  function geometria(capa) {
    return geometriaCanal(capa.altoCss, capa.esUltimo, anchoCss);
  }

  function xDe(s, geo) {
    const ancho = rango.sTo - rango.sFrom;
    if (!(ancho > 0)) return geo.plotLeft;
    return geo.plotLeft + ((s - rango.sFrom) / ancho) * geo.anchoPlot;
  }

  function sDePixel(x) {
    const ancho = rango.sTo - rango.sFrom;
    if (!(ancho > 0)) return rango.sFrom;
    const geo = geometria({ esUltimo: false, altoCss: 100 });
    const proporcion = (x - geo.plotLeft) / geo.anchoPlot;
    return acotarCursor(rango.sFrom + proporcion * ancho, rango.sFrom, rango.sTo);
  }

  function yDe(valor, rangoY, geo) {
    const alto = rangoY.max - rangoY.min;
    if (!(alto > 0)) return (geo.plotTop + geo.plotBottom) / 2;
    return geo.plotBottom - ((valor - rangoY.min) / alto) * geo.altoPlot;
  }

  // ----- escala vertical -----

  function calcularRangoY(canal, decimados) {
    const explicito = Number.isFinite(canal.min) && Number.isFinite(canal.max) && canal.max > canal.min;
    if (explicito) return { min: canal.min, max: canal.max, sinDatos: false };

    let minimo = Infinity;
    let maximo = -Infinity;
    for (const entrada of decimados) {
      const { yMin, yMax } = entrada.decimado;
      for (let i = 0; i < yMin.length; i++) {
        const bajo = yMin[i];
        const alto = yMax[i];
        if (Number.isFinite(bajo) && bajo < minimo) minimo = bajo;
        if (Number.isFinite(alto) && alto > maximo) maximo = alto;
      }
    }

    if (!Number.isFinite(minimo) || !Number.isFinite(maximo)) {
      return { min: 0, max: 1, sinDatos: true };
    }

    if (canal.id === 'delta') {
      // El Δt es simétrico y recortado: se mira el valor absoluto de cada
      // columna y se descartan los atípicos (percentil 99) para que un solo
      // susto no aplaste las diferencias de dos o tres décimas.
      const absolutos = [];
      for (const entrada of decimados) {
        const { yMin, yMax } = entrada.decimado;
        for (let i = 0; i < yMin.length; i++) {
          if (Number.isFinite(yMin[i])) absolutos.push(yMin[i]);
          if (Number.isFinite(yMax[i])) absolutos.push(yMax[i]);
        }
      }
      const tope = rangoDelta(absolutos);
      return { min: -tope, max: tope, sinDatos: false };
    }

    if (canal.id === 'steer') {
      const maximoAbsoluto = Math.max(Math.abs(minimo), Math.abs(maximo));
      const margen = maximoAbsoluto > 0 ? maximoAbsoluto * 1.1 : 10;
      return { min: -margen, max: margen, sinDatos: false };
    }

    if (canal.id === 'throttle' || canal.id === 'brake') {
      return { min: 0, max: 100, sinDatos: false };
    }

    if (canal.id === 'gear') {
      let bajo = Math.floor(minimo);
      let alto = Math.ceil(maximo);
      if (!(alto > bajo)) alto = bajo + 1;
      return { min: bajo - 0.5, max: alto + 0.5, sinDatos: false, marchas: true };
    }

    let vuelo = maximo - minimo;
    if (!(vuelo > 0)) {
      vuelo = Math.max(1, Math.abs(maximo) * 0.1);
      minimo -= vuelo / 2;
      maximo += vuelo / 2;
      vuelo = maximo - minimo;
    }
    const margen = vuelo * 0.08;
    let bajo = minimo - margen;
    let alto = maximo + margen;
    if (minimo >= 0 && bajo < 0) bajo = 0;
    if (!(alto > bajo)) alto = bajo + 1;
    return { min: bajo, max: alto, sinDatos: false };
  }

  // Marcas y decimales del eje vertical de un carril. Los canales continuos usan
  // escalones 1/2/5 × 10ⁿ; el gas y el freno, su 0/50/100 de siempre, y la
  // marcha, números enteros. Todas las cifras de un eje llevan los mismos
  // decimales; el Δt, dos cuando su rango no llega a ±1 s.
  function marcasDeEje(canal, rangoY, altoPlot) {
    const alto = Number.isFinite(Number(altoPlot)) && Number(altoPlot) > 0
      ? Number(altoPlot)
      : 60;

    if (canal.id === 'throttle' || canal.id === 'brake') {
      return { marcas: [0, 50, 100], decimales: 0 };
    }

    if (rangoY.marchas) {
      const marcas = [];
      const desde = Math.ceil(rangoY.min + 0.5);
      const hasta = Math.floor(rangoY.max - 0.5);
      for (let v = desde; v <= hasta && marcas.length < 10; v++) marcas.push(v);
      const lista = marcas.length > 0 ? marcas : [Math.round((rangoY.min + rangoY.max) / 2)];
      return { marcas: reducirMarcas(lista, alto), decimales: 0 };
    }

    const decimales = canal.id === 'delta' && Math.abs(rangoY.max) < 1 ? 2 : 0;
    const eje = marcasBonitas(rangoY.min, rangoY.max, alto, decimales);
    return { marcas: eje.marcas, decimales: eje.decimales };
  }

  // Deja como mucho tres marcas repartidas, conservando los extremos: con
  // carriles bajos las cifras de la marcha no caben todas.
  function reducirMarcas(marcas, altoPlot) {
    const alto = Number.isFinite(Number(altoPlot)) && Number(altoPlot) > 0
      ? Number(altoPlot)
      : 0;
    const maximo = alto > 0 ? Math.max(1, Math.min(3, Math.floor(alto / 14) + 1)) : 1;
    if (marcas.length <= maximo) return marcas;
    const salida = [];
    for (let i = 0; i < maximo; i++) {
      const indice = maximo === 1
        ? marcas.length - 1
        : Math.round((i * (marcas.length - 1)) / (maximo - 1));
      if (salida.length === 0 || marcas[indice] !== salida[salida.length - 1]) {
        salida.push(marcas[indice]);
      }
    }
    return salida;
  }

  // ----- bandas de curvas y frenadas -----

  function dibujarBandas(ctx, capa, geo) {
    if (!Array.isArray(esquinas) || esquinas.length === 0) return;
    ctx.save();
    const primeraVisible = capas.find((otra) => !otra.marco.hidden);
    for (const esquina of esquinas) {
      const xInicio = xDe(esquina.sStart, geo);
      const xFin = xDe(esquina.sEnd, geo);
      const desde = Math.max(geo.plotLeft, Math.min(xInicio, xFin));
      const hasta = Math.min(geo.plotRight, Math.max(xInicio, xFin));
      if (!(hasta > desde)) continue;

      ctx.fillStyle = conAlfa(paleta.texto, 0.055);
      ctx.fillRect(desde, geo.plotTop, hasta - desde, geo.altoPlot);

      if (esquina.numero && capa === primeraVisible && hasta - desde >= 12 &&
        geo.altoPlot >= 22) {
        ctx.fillStyle = conAlfa(paleta.texto, 0.6);
        ctx.font = fuentes.cifra;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        // Justo dentro del área de datos, por debajo de la franja del título.
        ctx.fillText(esquina.numero, (desde + hasta) / 2, geo.plotTop + 9);
      }

      if (esquina.freno) {
        const xFrenoInicio = xDe(esquina.freno.sFrom, geo);
        const xFrenoFin = xDe(esquina.freno.sTo, geo);
        const fDesde = Math.max(geo.plotLeft, Math.min(xFrenoInicio, xFrenoFin));
        const fHasta = Math.min(geo.plotRight, Math.max(xFrenoInicio, xFrenoFin));
        if (fHasta > fDesde) {
          ctx.fillStyle = conAlfa(paleta.freno, 0.1);
          ctx.fillRect(fDesde, geo.plotTop, fHasta - fDesde, geo.altoPlot);
          ctx.strokeStyle = conAlfa(paleta.freno, 0.55);
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(fDesde + 0.5, geo.plotTop);
          ctx.lineTo(fDesde + 0.5, geo.plotBottom);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // ----- rejilla y etiquetas del eje -----

  function dibujarRejilla(ctx, capa, geo, rangoY, marcasX) {
    const ejeY = marcasDeEje(capa.canal, rangoY, geo.altoPlot);
    ctx.save();
    ctx.strokeStyle = conAlfa(paleta.borde, 0.7);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);

    for (const marca of marcasX) {
      const x = xDe(marca, geo);
      if (x < geo.plotLeft - 0.5 || x > geo.plotRight + 0.5) continue;
      ctx.beginPath();
      ctx.moveTo(x, geo.plotTop);
      ctx.lineTo(x, geo.plotBottom);
      ctx.stroke();
    }

    for (const valor of ejeY.marcas) {
      const y = yDe(valor, rangoY, geo);
      if (y < geo.plotTop - 0.5 || y > geo.plotBottom + 0.5) continue;
      ctx.beginPath();
      ctx.moveTo(geo.plotLeft, y);
      ctx.lineTo(geo.plotRight, y);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.fillStyle = paleta.tenue;
    ctx.font = fuentes.cifra;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const valor of ejeY.marcas) {
      const y = yDe(valor, rangoY, geo);
      if (y < geo.plotTop || y > geo.plotBottom) continue;
      ctx.fillText(formatoMarca(valor, ejeY.decimales), geo.plotLeft - 6, y);
    }
    ctx.restore();

    if (capa.canal.id === 'delta' || capa.canal.id === 'steer') {
      const yCero = yDe(0, rangoY, geo);
      if (yCero >= geo.plotTop && yCero <= geo.plotBottom) {
        ctx.save();
        ctx.strokeStyle = conAlfa(paleta.texto, 0.45);
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(geo.plotLeft, yCero);
        ctx.lineTo(geo.plotRight, yCero);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.save();
    ctx.strokeStyle = conAlfa(paleta.borde, 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(geo.plotLeft, geo.plotBottom + 0.5);
    ctx.lineTo(geo.plotRight, geo.plotBottom + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  function dibujarEjeInferior(ctx, capa, geo, marcasX) {
    if (!capa.esUltimo) return;
    ctx.save();
    ctx.fillStyle = paleta.tenue;
    ctx.font = fuentes.cifra;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const marca of marcasX) {
      const x = xDe(marca, geo);
      if (x < geo.plotLeft - 0.5 || x > geo.plotRight + 0.5) continue;
      ctx.strokeStyle = conAlfa(paleta.borde, 0.9);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, geo.plotBottom + 0.5);
      ctx.lineTo(x, geo.plotBottom + 4.5);
      ctx.stroke();
      if (anchoCss >= 220) ctx.fillText(String(Math.round(marca)), x, capa.altoCss - 5);
    }
    ctx.textAlign = 'left';
    ctx.fillText('m', 6, capa.altoCss - 5);
    ctx.restore();
  }

  // ----- series -----

  function gruposValidos(decimado) {
    const grupos = [];
    let inicio = -1;
    for (let i = 0; i < decimado.x.length; i++) {
      const valido = Number.isFinite(decimado.yMin[i]) && Number.isFinite(decimado.yMax[i]);
      if (valido && inicio < 0) inicio = i;
      if (!valido && inicio >= 0) {
        grupos.push([inicio, i - 1]);
        inicio = -1;
      }
    }
    if (inicio >= 0) grupos.push([inicio, decimado.x.length - 1]);
    return grupos;
  }

  function trazarCentro(ctx, decimado, rangoY, geo) {
    const grupos = gruposValidos(decimado);
    for (const [inicio, fin] of grupos) {
      ctx.beginPath();
      let primero = true;
      for (let i = inicio; i <= fin; i++) {
        const valor = (decimado.yMin[i] + decimado.yMax[i]) / 2;
        const x = xDe(decimado.x[i], geo);
        const y = yDe(valor, rangoY, geo);
        if (primero) {
          ctx.moveTo(x, y);
          primero = false;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
  }

  function rellenarEnvolvente(ctx, decimado, rangoY, geo) {
    const grupos = gruposValidos(decimado);
    for (const [inicio, fin] of grupos) {
      if (fin <= inicio) continue;
      ctx.beginPath();
      ctx.moveTo(xDe(decimado.x[inicio], geo), yDe(decimado.yMax[inicio], rangoY, geo));
      for (let i = inicio + 1; i <= fin; i++) {
        ctx.lineTo(xDe(decimado.x[i], geo), yDe(decimado.yMax[i], rangoY, geo));
      }
      for (let i = fin; i >= inicio; i--) {
        ctx.lineTo(xDe(decimado.x[i], geo), yDe(decimado.yMin[i], rangoY, geo));
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  function dibujarDelta(ctx, entrada, rangoY, geo, paletaActual) {
    const { vuelta, decimado } = entrada;
    const yCero = yDe(0, rangoY, geo);
    const grupos = gruposValidos(decimado);

    function trazar() {
      for (const [inicio, fin] of grupos) {
        ctx.beginPath();
        let primero = true;
        for (let i = inicio; i <= fin; i++) {
          const valor = (decimado.yMin[i] + decimado.yMax[i]) / 2;
          const x = xDe(decimado.x[i], geo);
          const y = yDe(valor, rangoY, geo);
          if (primero) {
            ctx.moveTo(x, y);
            primero = false;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(vuelta.dash);

    if (yCero > geo.plotTop) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(geo.plotLeft, geo.plotTop, geo.anchoPlot, yCero - geo.plotTop);
      ctx.clip();
      ctx.strokeStyle = paletaActual.deltaPierde;
      trazar();
      ctx.restore();
    }
    if (yCero < geo.plotBottom) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(geo.plotLeft, yCero, geo.anchoPlot, geo.plotBottom - yCero);
      ctx.clip();
      ctx.strokeStyle = paletaActual.deltaGana;
      trazar();
      ctx.restore();
    }
    ctx.restore();
  }

  function dibujarSerie(ctx, capa, entrada, rangoY, geo, paletaActual) {
    if (entrada.decimado.x.length === 0) return;
    if (capa.canal.id === 'delta') {
      dibujarDelta(ctx, entrada, rangoY, geo, paletaActual);
      return;
    }

    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = entrada.vuelta.color;
    rellenarEnvolvente(ctx, entrada.decimado, rangoY, geo);
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = entrada.vuelta.color;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash(entrada.vuelta.dash);
    trazarCentro(ctx, entrada.decimado, rangoY, geo);
    ctx.restore();
  }

  // ----- cursor y selección -----

  function dibujarCursor(ctx, capa, geo) {
    if (seleccion) {
      const desde = Math.min(seleccion.x0, seleccion.x1);
      const hasta = Math.max(seleccion.x0, seleccion.x1);
      if (hasta > desde) {
        ctx.save();
        ctx.fillStyle = conAlfa(paleta.acento, 0.12);
        ctx.fillRect(desde, geo.plotTop, hasta - desde, geo.altoPlot);
        ctx.strokeStyle = conAlfa(paleta.acento, 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(desde + 0.5, geo.plotTop);
        ctx.lineTo(desde + 0.5, geo.plotBottom);
        ctx.moveTo(hasta + 0.5, geo.plotTop);
        ctx.lineTo(hasta + 0.5, geo.plotBottom);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (cursorS < rango.sFrom || cursorS > rango.sTo) return;
    const x = xDe(cursorS, geo);
    if (x < geo.plotLeft || x > geo.plotRight) return;
    ctx.save();
    ctx.strokeStyle = conAlfa(paleta.texto, 0.9);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x + 0.5, geo.plotTop);
    ctx.lineTo(x + 0.5, geo.plotBottom);
    ctx.stroke();
    ctx.restore();
  }

  function dibujarEtiquetaCanal(ctx, capa, geo) {
    ctx.save();
    ctx.fillStyle = paleta.texto;
    ctx.font = fuentes.titulo;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const unidad = capa.canal.unit ? ` (${capa.canal.unit})` : '';
    // El título vive en la franja de arriba; el área de datos empieza por
    // debajo del todo, así que no comparte píxeles con las cifras del eje.
    ctx.fillText(`${capa.canal.label}${unidad}`, 6, geo.centroTitulo);
    ctx.restore();
  }

  function dibujarSinDatos(ctx, capa, geo) {
    ctx.save();
    ctx.fillStyle = paleta.tenue;
    ctx.font = fuentes.titulo;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sin datos en este tramo', (geo.plotLeft + geo.plotRight) / 2,
      (geo.plotTop + geo.plotBottom) / 2);
    ctx.restore();
  }

  // ----- repintado -----

  function pintarCapa(capa, decimados, marcasX) {
    const ctx = capa.ctx;
    if (!ctx || capa.marco.hidden) return;
    const geo = geometria(capa);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, anchoCss, capa.altoCss);

    const rangoY = calcularRangoY(capa.canal, decimados);
    dibujarBandas(ctx, capa, geo);
    dibujarRejilla(ctx, capa, geo, rangoY, marcasX);
    dibujarEtiquetaCanal(ctx, capa, geo);

    if (rangoY.sinDatos) {
      dibujarSinDatos(ctx, capa, geo);
    } else {
      // La referencia se pinta la última para que quede por encima. Se compara
      // por identidad: la lista decimada puede no tener todas las vueltas.
      const orden = [];
      const entradaRef = decimados.find((entrada) => entrada.vuelta === referencia);
      for (const entrada of decimados) {
        if (entrada !== entradaRef) orden.push(entrada);
      }
      if (entradaRef) orden.push(entradaRef);
      for (const entrada of orden) {
        dibujarSerie(ctx, capa, entrada, rangoY, geo, paleta);
      }
    }

    dibujarCursor(ctx, capa, geo);
    dibujarEjeInferior(ctx, capa, geo, marcasX);
  }

  function pintarTodo() {
    if (destruido) return;
    if (anchoCss < 2) return;
    if (vueltasSeleccionadas.length === 0) {
      for (const capa of capas) {
        if (!capa.ctx) continue;
        capa.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        capa.ctx.clearRect(0, 0, anchoCss, capa.altoCss);
      }
      return;
    }

    // El tamaño del texto del lienzo se relee en cada repintado: así respeta un
    // cambio del tamaño de fuente del navegador sin recargar la página.
    fuentes = fuentesCanvas();

    const geoBase = geometria(capas[0]);
    const marcasX = ticksDistancia(rango.sFrom, rango.sTo, geoBase.anchoPlot);

    for (const capa of capas) {
      if (capa.marco.hidden) continue;
      const geo = geometria(capa);
      const decimados = [];
      for (const vuelta of vueltasSeleccionadas) {
        const serie = vuelta.series.get(capa.canal.id);
        if (!serie) continue;
        const decimado = minMaxPorPixel(serie.xs, serie.ys, rango.sFrom, rango.sTo, geo.anchoPlot);
        if (decimado.x.length > 0) decimados.push({ vuelta, decimado });
      }
      pintarCapa(capa, decimados, marcasX);
    }
  }

  function programarPintado() {
    if (destruido || rafPintado) return;
    if (typeof requestAnimationFrame !== 'function') {
      pintarTodo();
      return;
    }
    rafPintado = requestAnimationFrame(() => {
      rafPintado = 0;
      pintarTodo();
    });
  }

  // ----- lectura en HTML -----

  function reconstruirLectura() {
    if (!lectura || !filasLectura || !distanciaLectura) return;
    clear(filasLectura);
    filasPorVuelta.length = 0;

    if (vueltasSeleccionadas.length === 0 || idsCanalesVisibles.size === 0) {
      lectura.hidden = true;
      distanciaLectura.textContent = 'Distancia: —';
      return;
    }

    for (let i = 0; i < vueltasSeleccionadas.length; i++) {
      const vuelta = vueltasSeleccionadas[i];
      const nombre = h('span', { class: 'trace-chart__lectura-nombre' },
        nombreVuelta(vuelta, i, i === indiceReferencia));
      const valores = h('span', { class: 'trace-chart__lectura-valores' });
      const celdas = new Map();
      for (const canal of canales) {
        if (!idsCanalesVisibles.has(canal.id)) continue;
        if (celdas.size > 0) valores.append(', ');
        const atributos = { class: 'trace-chart__lectura-valor' };
        if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(canal.id)) {
          atributos['data-channel'] = canal.id;
        }
        const celda = h('span', atributos, '—');
        celdas.set(canal.id, celda);
        valores.append(celda);
      }
      const claseFila = i === indiceReferencia
        ? 'trace-chart__lectura-fila trace-chart__lectura-fila--ref'
        : 'trace-chart__lectura-fila';
      const fila = h('div', { class: claseFila, 'data-lap': String(i) }, nombre, ': ', valores);
      filasLectura.append(fila);
      filasPorVuelta.push({ vuelta, celdas });
    }
    lectura.hidden = false;
  }

  function actualizarLectura() {
    if (!lectura || !distanciaLectura) return;
    if (vueltasSeleccionadas.length === 0 || idsCanalesVisibles.size === 0) {
      lectura.hidden = true;
      return;
    }
    lectura.hidden = false;
    distanciaLectura.textContent = `Distancia: ${Math.round(cursorS)} m`;
    for (const fila of filasPorVuelta) {
      for (const canal of canales) {
        if (!idsCanalesVisibles.has(canal.id)) continue;
        const celda = fila.celdas.get(canal.id);
        if (!celda) continue;
        const valor = valorEnVuelta(fila.vuelta, canal.id, cursorS);
        celda.textContent = `${canal.label} ${formatearValor(canal, valor)}`;
      }
    }
  }

  function textoLecturaLive() {
    if (vueltasSeleccionadas.length === 0) return 'Gráficas sin vueltas cargadas.';
    const partes = [`A ${Math.round(cursorS)} metros`];
    for (let i = 0; i < vueltasSeleccionadas.length; i++) {
      const vuelta = vueltasSeleccionadas[i];
      const nombre = nombreVuelta(vuelta, i, i === indiceReferencia);
      const valores = [];
      for (const canal of canales) {
        if (!idsCanalesVisibles.has(canal.id)) continue;
        const valor = valorEnVuelta(vuelta, canal.id, cursorS);
        valores.push(`${canal.label} ${formatearValor(canal, valor)}`);
      }
      partes.push(`${nombre}: ${valores.join(', ')}`);
    }
    return partes.join('. ');
  }

  function programarLive() {
    if (destruido || !live || idsCanalesVisibles.size === 0) return;
    if (temporizadorLive) {
      clearTimeout(temporizadorLive);
      temporizadorLive = 0;
    }
    temporizadorLive = setTimeout(() => {
      temporizadorLive = 0;
      if (destruido) return;
      live.textContent = textoLecturaLive();
    }, 350);
  }

  // ----- notificaciones -----

  function programarNotificacionCursor() {
    if (destruido || !onCursor) return;
    if (rafCursor) return;
    if (typeof requestAnimationFrame !== 'function') {
      notificarCursor();
      return;
    }
    rafCursor = requestAnimationFrame(() => {
      rafCursor = 0;
      notificarCursor();
    });
  }

  function notificarCursor() {
    if (!onCursor || vueltasSeleccionadas.length === 0 || cursorNotificado === cursorS) return;
    cursorNotificado = cursorS;
    try {
      onCursor(cursorS);
    } catch {
      // Un fallo del consumidor no debe romper las gráficas.
    }
  }

  function notificarZoom() {
    if (!onZoom) return;
    try {
      onZoom(rango.sFrom, rango.sTo);
    } catch {
      // Ídem.
    }
  }

  // ----- estados -----

  function mostrarEstado(tipo, texto) {
    if (temporizadorLive) {
      clearTimeout(temporizadorLive);
      temporizadorLive = 0;
    }
    vacio.hidden = false;
    vacio.className = `trace-chart__vacio state-${tipo}`;
    vacio.textContent = texto;
    if (lectura) lectura.hidden = true;
    if (live) live.textContent = texto;
  }

  function limpiarLienzos() {
    for (const capa of capas) {
      if (!capa.ctx) continue;
      capa.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      capa.ctx.clearRect(0, 0, Math.max(1, anchoCss), capa.altoCss);
    }
  }

  // ----- API de datos -----

  function setLaps(laps, indiceRef) {
    if (destruido) return;
    arrastre = null;
    seleccion = null;
    const rangoPrevio = { sFrom: rango.sFrom, sTo: rango.sTo };
    const datosPrevios = vueltasSeleccionadas.length > 0;
    try {
      const normalizadas = [];
      if (Array.isArray(laps)) {
        for (let i = 0; i < laps.length; i++) {
          const vuelta = normalizarVuelta(laps[i]);
          if (vuelta) normalizadas.push({ vuelta, indiceOriginal: i });
        }
      }

      if (normalizadas.length === 0) {
        vueltasSeleccionadas = [];
        referencia = null;
        indiceReferencia = 0;
        filasPorVuelta.length = 0;
        actualizarCanalesVisibles();
        limpiarLienzos();
        reconstruirLectura();
        if (Array.isArray(laps) && laps.length > 0) {
          mostrarEstado('error', 'No se han podido preparar las gráficas: las vueltas no traen una distancia válida.');
        } else {
          mostrarEstado('empty', 'Aún no hay vueltas. Carga un fichero .ibt y elige una referencia y hasta tres vueltas.');
        }
        return;
      }

      const refPedida = Number.isInteger(indiceRef) ? indiceRef : 0;
      let posicionRef = normalizadas.findIndex((item) => item.indiceOriginal === refPedida);
      if (posicionRef < 0) posicionRef = 0;

      let seleccionNormalizadas;
      if (normalizadas.length > MAX_VUELTAS) {
        seleccionNormalizadas = [normalizadas[posicionRef]];
        for (let i = 0; i < normalizadas.length && seleccionNormalizadas.length < MAX_VUELTAS; i++) {
          if (i !== posicionRef) seleccionNormalizadas.push(normalizadas[i]);
        }
      } else {
        seleccionNormalizadas = normalizadas.slice();
      }

      vueltasSeleccionadas = seleccionNormalizadas.map((item) => item.vuelta);
      indiceReferencia = seleccionNormalizadas.findIndex((item) => item === normalizadas[posicionRef]);
      if (indiceReferencia < 0) indiceReferencia = 0;
      referencia = vueltasSeleccionadas[indiceReferencia];

      // La escala X es la distancia común. La vuelta manda si empieza o acaba
      // ligeramente antes, pero el cursor siempre queda dentro.
      let minimo = Infinity;
      let maximo = -Infinity;
      for (const vuelta of vueltasSeleccionadas) {
        const primero = vuelta.dist[0];
        const ultimo = vuelta.dist[vuelta.dist.length - 1];
        if (Number.isFinite(primero) && primero < minimo) minimo = primero;
        if (Number.isFinite(ultimo) && ultimo > maximo) maximo = ultimo;
      }
      if (!Number.isFinite(minimo) || !Number.isFinite(maximo) || !(maximo > minimo)) {
        vueltasSeleccionadas = [];
        referencia = null;
        actualizarCanalesVisibles();
        limpiarLienzos();
        reconstruirLectura();
        mostrarEstado('error', 'No se han podido preparar las gráficas: la distancia de las vueltas no es válida.');
        return;
      }

      limites = { min: minimo, max: maximo };
      // Al cambiar la referencia o las comparaciones se conserva el zoom; al
      // cargar datos por primera vez (o tras vaciarlos) se ve la vuelta entera.
      rango = datosPrevios
        ? acotarRango(rangoPrevio.sFrom, rangoPrevio.sTo, minimo, maximo)
        : { sFrom: minimo, sTo: maximo };
      cursorS = acotarCursor(cursorS, rango.sFrom, rango.sTo);
      if (!Number.isFinite(cursorS)) cursorS = minimo;

      // Series de cada vuelta y delta frente a la referencia.
      let contadorComparadas = 0;
      for (let i = 0; i < vueltasSeleccionadas.length; i++) {
        const vuelta = vueltasSeleccionadas[i];
        vuelta.series = new Map();
        for (const canal of canales) {
          if (canal.id === 'delta') continue;
          const serie = serieDeVuelta(vuelta, canal);
          if (serie) vuelta.series.set(canal.id, serie);
        }
        const delta = serieDelta(vuelta, referencia);
        if (delta) vuelta.series.set('delta', delta);

        if (i === indiceReferencia) {
          vuelta.dash = ESTILOS_LINEA[0];
          vuelta.color = paleta.lapRef;
        } else {
          const posicion = contadorComparadas % 3;
          vuelta.dash = ESTILOS_LINEA[1 + posicion];
          vuelta.color = [paleta.lap1, paleta.lap2, paleta.lap3][posicion];
          contadorComparadas += 1;
        }
      }

      actualizarCanalesVisibles();
      if (idsCanalesVisibles.size === 0) {
        limpiarLienzos();
        reconstruirLectura();
        mostrarEstado('empty', 'Las vueltas no traen los canales que se piden para las gráficas.');
        return;
      }
      medir();
      reconstruirLectura();
      actualizarLectura();
      vacio.hidden = true;
      programarLive();
      programarPintado();
      programarNotificacionCursor();
    } catch {
      vueltasSeleccionadas = [];
      referencia = null;
      actualizarCanalesVisibles();
      limpiarLienzos();
      reconstruirLectura();
      mostrarEstado('error', 'No se han podido preparar las gráficas por un problema en los datos de las vueltas.');
    }
  }

  function setCorners(corners) {
    if (destruido) return;
    const lista = [];
    if (Array.isArray(corners)) {
      for (let i = 0; i < corners.length && lista.length < 100; i++) {
        const curva = corners[i];
        if (!curva || typeof curva !== 'object') continue;
        const sStart = Number(curva.sStart);
        const sEnd = Number(curva.sEnd);
        if (!Number.isFinite(sStart) || !Number.isFinite(sEnd)) continue;
        const desde = Math.min(sStart, sEnd);
        const hasta = Math.max(sStart, sEnd);
        if (!(hasta > desde)) continue;
        const numero = textoCorto(curva.number || curva.id || '', 8);
        const freno = curva.brake && typeof curva.brake === 'object' &&
          curva.brake.intensity !== 'none' &&
          Number.isFinite(Number(curva.brake.sFrom)) && Number.isFinite(Number(curva.brake.sTo))
          ? {
            sFrom: Math.min(Number(curva.brake.sFrom), Number(curva.brake.sTo)),
            sTo: Math.max(Number(curva.brake.sFrom), Number(curva.brake.sTo))
          }
          : null;
        lista.push({ sStart: desde, sEnd: hasta, numero, freno });
      }
    }
    esquinas = lista;
    programarPintado();
  }

  function aplicarRango(sFrom, sTo, avisar) {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    const nuevo = acotarRango(sFrom, sTo, limites.min, limites.max);
    const igual = Math.abs(nuevo.sFrom - rango.sFrom) < 1e-6 &&
      Math.abs(nuevo.sTo - rango.sTo) < 1e-6;
    if (igual) return;

    rango = nuevo;
    const cursorAnterior = cursorS;
    cursorS = acotarCursor(cursorS, rango.sFrom, rango.sTo);
    actualizarLectura();
    programarLive();
    programarPintado();
    if (cursorS !== cursorAnterior) programarNotificacionCursor();
    if (avisar !== false) notificarZoom();
  }

  function setCursor(s) {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    // El cursor puede quedar fuera del tramo visible si lo mueve el mapa: se
    // acota a la vuelta, no al zoom, para que el mapa y las gráficas digan lo
    // mismo. La línea solo se pinta cuando cae dentro del tramo.
    const nuevo = acotarCursor(s, limites.min, limites.max);
    if (Math.abs(nuevo - cursorS) < 1e-6) return;
    cursorS = nuevo;

    // Si el cursor viene del mapa y cae fuera del tramo ampliado, se desplaza
    // la ventana (sin cambiar su ancho) para que la línea siga viéndose.
    const ancho = rango.sTo - rango.sFrom;
    const total = limites.max - limites.min;
    if ((cursorS < rango.sFrom || cursorS > rango.sTo) && ancho < total) {
      let desde = cursorS - ancho / 2;
      desde = Math.max(limites.min, Math.min(limites.max - ancho, desde));
      rango = { sFrom: desde, sTo: desde + ancho };
      notificarZoom();
    }

    actualizarLectura();
    programarLive();
    programarPintado();
    programarNotificacionCursor();
  }

  function setRange(sFrom, sTo) {
    aplicarRango(sFrom, sTo, true);
  }

  function resetRange() {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    aplicarRango(limites.min, limites.max, true);
  }

  // ----- interacción -----

  function puntoDeEvento(capa, evento) {
    const rect = capa.canvas.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    const x = ((evento.clientX - rect.left) * anchoCss) / rect.width;
    const y = ((evento.clientY - rect.top) * capa.altoCss) / rect.height;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  }

  function acotarPixel(x) {
    const geo = geometria({ esUltimo: false, altoCss: 100 });
    return Math.max(geo.plotLeft, Math.min(geo.plotRight, x));
  }

  function enfocarEnvoltorio() {
    try {
      envoltorio.focus({ preventScroll: true });
    } catch {
      // Navegadores antiguos sin opciones de focus.
    }
  }

  function alPulsar(capa, evento) {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    if (evento.isPrimary === false) return;
    if (typeof evento.button === 'number' && evento.button !== 0) return;
    const punto = puntoDeEvento(capa, evento);
    if (!punto) return;

    enfocarEnvoltorio();
    const geo = geometria(capa);
    const esEje = capa.esUltimo && punto.y >= capa.altoCss - geo.margenInferior;
    arrastre = {
      tipo: esEje ? 'zoom' : 'cursor',
      x0: acotarPixel(punto.x),
      x1: acotarPixel(punto.x),
      pointerId: evento.pointerId,
      capa
    };

    if (esEje) {
      seleccion = { x0: arrastre.x0, x1: arrastre.x1 };
    } else {
      seleccion = null;
      setCursor(sDePixel(punto.x));
    }

    try {
      capa.canvas.setPointerCapture(evento.pointerId);
    } catch {
      // Sin captura, el arrastre se sigue con los listeners de window.
    }
    // En ratón no se cancela el evento para no interferir con el doble clic.
    if (evento.pointerType !== 'mouse') evento.preventDefault();
    programarPintado();
  }

  function alMoverCapa(capa, evento) {
    if (destruido || vueltasSeleccionadas.length === 0 || arrastre) return;
    if (evento.isPrimary === false || evento.pointerType !== 'mouse') return;
    const punto = puntoDeEvento(capa, evento);
    if (!punto) return;
    const geo = geometria(capa);
    if (punto.x < geo.plotLeft || punto.x > geo.plotRight) return;
    if (typeof evento.buttons === 'number' && evento.buttons !== 0) return;
    setCursor(sDePixel(punto.x));
  }

  function alMoverGlobal(evento) {
    if (!arrastre || destruido) return;
    if (evento.isPrimary === false) return;
    if (arrastre.pointerId !== undefined && evento.pointerId !== undefined &&
      evento.pointerId !== arrastre.pointerId) return;
    const punto = puntoDeEvento(arrastre.capa, evento);
    if (!punto) return;
    if (arrastre.tipo === 'zoom') {
      arrastre.x1 = acotarPixel(punto.x);
      seleccion = { x0: arrastre.x0, x1: arrastre.x1 };
      programarPintado();
    } else {
      setCursor(sDePixel(punto.x));
    }
    if (evento.pointerType !== 'mouse') evento.preventDefault();
  }

  function terminarArrastre(evento) {
    if (!arrastre) return;
    if (evento && evento.isPrimary === false) return;
    if (arrastre.pointerId !== undefined && evento && evento.pointerId !== undefined &&
      evento.pointerId !== arrastre.pointerId) return;

    const capa = arrastre.capa;
    const cancelado = Boolean(evento && evento.type === 'pointercancel');
    if (!cancelado && arrastre.tipo === 'zoom' && seleccion) {
      const desde = Math.min(seleccion.x0, seleccion.x1);
      const hasta = Math.max(seleccion.x0, seleccion.x1);
      if (hasta - desde >= SEPARACION_MINIMA_ZOOM_PX) {
        const a = sDePixel(desde);
        const b = sDePixel(hasta);
        aplicarRango(a, b, true);
      } else {
        setCursor(sDePixel(desde));
      }
    }

    try {
      capa.canvas.releasePointerCapture(arrastre.pointerId);
    } catch {
      // La captura pudo no haberse concedido.
    }
    arrastre = null;
    seleccion = null;
    programarPintado();
  }

  function alRueda(capa, evento) {
    if (destruido || vueltasSeleccionadas.length === 0 || !evento.ctrlKey) return;
    evento.preventDefault();
    const punto = puntoDeEvento(capa, evento);
    let centro = cursorS;
    if (punto) {
      const geo = geometria(capa);
      if (punto.x >= geo.plotLeft && punto.x <= geo.plotRight) centro = sDePixel(punto.x);
    }
    const factor = Math.max(0.25, Math.min(4, Math.exp(-evento.deltaY * 0.0015)));
    const nuevo = zoomAlrededor(rango.sFrom, rango.sTo, centro, factor, limites.min, limites.max);
    aplicarRango(nuevo.sFrom, nuevo.sTo, true);
  }

  function alDobleClic(evento) {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    evento.preventDefault();
    resetRange();
  }

  // Teclado: la izquierda y la derecha mueven el cursor (2 m, y con Mayúsculas
  // 50 m). Las flechas arriba y abajo se dejan al navegador: el contenedor es
  // enfocable y mide varios cientos de píxeles, así que quedárselas dejaba al
  // usuario de teclado sin poder desplazar la página (M5 de ux-22).
  function alTeclear(evento) {
    if (destruido || vueltasSeleccionadas.length === 0) return;
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    let manejado = true;
    switch (evento.key) {
      case 'ArrowLeft': {
        const paso = evento.shiftKey ? PASO_CURSOR_RAPIDO_M : PASO_CURSOR_M;
        setCursor(acotarCursor(cursorS - paso, rango.sFrom, rango.sTo));
        break;
      }
      case 'ArrowRight': {
        const paso = evento.shiftKey ? PASO_CURSOR_RAPIDO_M : PASO_CURSOR_M;
        setCursor(acotarCursor(cursorS + paso, rango.sFrom, rango.sTo));
        break;
      }
      case '+':
      case '=':
      case 'Add': {
        const nuevo = zoomAlrededor(rango.sFrom, rango.sTo, cursorS, 1.6, limites.min, limites.max);
        aplicarRango(nuevo.sFrom, nuevo.sTo, true);
        break;
      }
      case '-':
      case '_':
      case 'Subtract': {
        const nuevo = zoomAlrededor(rango.sFrom, rango.sTo, cursorS, 1 / 1.6, limites.min, limites.max);
        aplicarRango(nuevo.sFrom, nuevo.sTo, true);
        break;
      }
      case '0':
      case 'Home':
        resetRange();
        break;
      default:
        manejado = false;
    }
    if (manejado) evento.preventDefault();
  }

  // ----- enganches -----

  for (const capa of capas) {
    capa.canvas.addEventListener('pointerdown', (evento) => alPulsar(capa, evento));
    capa.canvas.addEventListener('pointermove', (evento) => alMoverCapa(capa, evento));
    capa.canvas.addEventListener('wheel', (evento) => alRueda(capa, evento), { passive: false });
    capa.canvas.addEventListener('dblclick', alDobleClic);
  }
  envoltorio.addEventListener('keydown', alTeclear);
  window.addEventListener('pointermove', alMoverGlobal);
  window.addEventListener('pointerup', terminarArrastre);
  window.addEventListener('pointercancel', terminarArrastre);

  // ----- tamaño y tema -----

  let observadorTam = null;
  if (typeof ResizeObserver === 'function') {
    observadorTam = new ResizeObserver(medir);
    observadorTam.observe(container);
  } else {
    window.addEventListener('resize', medir);
  }

  let observadorTema = null;
  if (typeof MutationObserver === 'function') {
    observadorTema = new MutationObserver((registros) => {
      if (destruido) return;
      for (const registro of registros) {
        if (registro.attributeName !== 'data-theme') continue;
        paleta = leerPaleta(envoltorio);
        for (const vuelta of vueltasSeleccionadas) {
          if (!vuelta) continue;
          if (vuelta === referencia) {
            vuelta.color = paleta.lapRef;
          }
        }
        let comparadas = 0;
        for (let i = 0; i < vueltasSeleccionadas.length; i++) {
          if (i === indiceReferencia) continue;
          vueltasSeleccionadas[i].color = [paleta.lap1, paleta.lap2, paleta.lap3][comparadas % 3];
          comparadas += 1;
        }
        programarPintado();
      }
    });
    observadorTema.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  actualizarCanalesVisibles();
  medir();

  // ----- cierre -----

  function destroy() {
    if (destruido) return;
    destruido = true;
    if (rafPintado && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafPintado);
    if (rafCursor && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafCursor);
    rafPintado = 0;
    rafCursor = 0;
    if (temporizadorLive) {
      clearTimeout(temporizadorLive);
      temporizadorLive = 0;
    }
    if (observadorTam) observadorTam.disconnect();
    else window.removeEventListener('resize', medir);
    if (observadorTema) observadorTema.disconnect();
    envoltorio.removeEventListener('keydown', alTeclear);
    window.removeEventListener('pointermove', alMoverGlobal);
    window.removeEventListener('pointerup', terminarArrastre);
    window.removeEventListener('pointercancel', terminarArrastre);
    if (descripcionPropia) envoltorio.removeAttribute('aria-describedby');
    for (const atributo of atributosPropios) envoltorio.removeAttribute(atributo);
    if (clasePropia) envoltorio.classList.remove('trace-chart');
    clear(container);
  }

  return {
    setLaps,
    setCorners,
    setCursor,
    setRange,
    resetRange,
    destroy
  };
}
