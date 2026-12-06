// Pruebas de js/trace-chart.js: diezmado min/max por píxel, marcas de los ejes
// (distancia y verticales), rango del Δt y lógica pura de cursor y zoom. Mismo
// estilo de asserts que tests.js y tests-analisis.js: sin Node y sin
// dependencias. El módulo corre al importarse y publica el resultado con el
// evento tests-resultado.

import { h, clear } from './dom.js';
import {
  minMaxPorPixel, ticksDistancia, acotarCursor, acotarRango, zoomAlrededor,
  bandaTitulo, geometriaCanal, marcasBonitas, formatoMarca, rangoDelta,
  ZOOM_MIN_M, PASO_CURSOR_M, PASO_CURSOR_RAPIDO_M
} from './trace-chart.js';

const resultados = [];
export const resultadosChart = resultados;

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

function casi(actual, esperado, tolerancia, nombre) {
  if (!Number.isFinite(actual) || Math.abs(actual - esperado) > tolerancia) {
    throw new Error(`${nombre}: esperaba ${esperado} ± ${tolerancia}, obtuvo ${actual}`);
  }
}

// ---------- minMaxPorPixel ----------

test('chart: minMaxPorPixel conserva los picos de cada columna', () => {
  const r = minMaxPorPixel([0, 1, 2, 3, 4], [0, 10, -5, 20, 2], 0, 4, 2);
  eq(r.x.length, 2, 'dos columnas');
  casi(r.x[0], 1, 1e-9, 'centro de la primera columna');
  casi(r.x[1], 3, 1e-9, 'centro de la segunda columna');
  eq(r.yMin[0], 0, 'mínimo de la primera columna');
  eq(r.yMax[0], 10, 'máximo de la primera columna');
  eq(r.yMin[1], -5, 'pico negativo conservado');
  eq(r.yMax[1], 20, 'pico positivo conservado');
});

test('chart: minMaxPorPixel incluye los bordes y descarta lo de fuera', () => {
  const r = minMaxPorPixel([-1, 0, 50, 100, 101], [9, 1, 5, 7, 8], 0, 100, 4);
  eq(r.x.length, 4, 'cuatro columnas');
  eq(r.yMin[0], 1, 'el borde x0 entra');
  eq(r.yMax[0], 1, 'sin valores de -1 m');
  eq(r.yMin[2], 5, 'el punto de 50 m entra en su columna');
  eq(r.yMin[3], 7, 'el borde x1 entra');
  eq(r.yMax[3], 7, 'sin valores de 101 m');
});

test('chart: minMaxPorPixel deja NaN en las columnas sin muestras', () => {
  const r = minMaxPorPixel([0, 4], [1, 2], 0, 4, 4);
  eq(r.x.length, 4, 'cuatro columnas');
  eq(r.yMin[0], 1, 'primera muestra');
  eq(r.yMin[3], 2, 'última muestra');
  ok(Number.isNaN(r.yMin[1]) && Number.isNaN(r.yMax[1]), 'columna vacía 1');
  ok(Number.isNaN(r.yMin[2]) && Number.isNaN(r.yMax[2]), 'columna vacía 2');
});

test('chart: minMaxPorPixel conserva un pico entre muchos puntos', () => {
  const xs = [];
  const ys = [];
  for (let i = 0; i < 1000; i++) {
    xs.push(i);
    ys.push(100);
  }
  ys[500] = 999;
  ys[600] = -999;
  const r = minMaxPorPixel(xs, ys, 0, 999, 100);
  eq(r.x.length, 100, 'cien columnas');
  ok(r.yMax.includes(999), 'el pico positivo no se pierde');
  ok(r.yMin.includes(-999), 'el pico negativo no se pierde');
});

test('chart: minMaxPorPixel acepta los Float32Array de la telemetría', () => {
  const r = minMaxPorPixel(
    new Float32Array([0, 2]),
    new Float32Array([0, 5]),
    0, 2, 2
  );
  eq(r.x.length, 2, 'dos columnas');
  eq(r.yMin[0], 0, 'mínimo de la primera');
  eq(r.yMax[0], 0, 'máximo de la primera');
  eq(r.yMin[1], 5, 'mínimo de la segunda');
  eq(r.yMax[1], 5, 'máximo de la segunda');
});

test('chart: minMaxPorPixel con rangos vacíos o argumentos inválidos', () => {
  eq(minMaxPorPixel([0, 1], [0, 1], 5, 5, 10).x.length, 0, 'rango de ancho cero');
  eq(minMaxPorPixel([0, 1], [0, 1], 10, 20, 10).x.length, 0, 'sin muestras en el rango');
  eq(minMaxPorPixel([0, 1], [0], 0, 1, 10).x.length, 0, 'listas de distinto tamaño');
  eq(minMaxPorPixel(null, null, 0, 1, 10).x.length, 0, 'sin datos');
  eq(minMaxPorPixel([0, 1], [0, 1], 0, 1, 0).x.length, 0, 'ancho no válido');
  eq(minMaxPorPixel([0, 1], [0, 1], 1, 0, 10).x.length, 0, 'rango al revés');
});

// ---------- ticksDistancia ----------

function pasoRedondo(paso) {
  if (!(paso > 0)) return false;
  const potencia = Math.pow(10, Math.floor(Math.log10(paso)));
  const normalizado = paso / potencia;
  return [1, 2, 5].some((valor) => Math.abs(normalizado - valor) < 1e-9);
}

test('chart: ticksDistancia da valores redondos y nunca más de diez marcas', () => {
  for (const ancho of [120, 300, 600, 1200, 2400]) {
    const marcas = ticksDistancia(0, 1000, ancho);
    ok(marcas.length >= 2, `al menos dos marcas con ancho ${ancho}`);
    ok(marcas.length <= 10, `como mucho diez marcas con ancho ${ancho}`);
    ok(marcas[0] >= 0 && marcas[marcas.length - 1] <= 1000, 'dentro de la vuelta');
    for (let i = 1; i < marcas.length; i++) {
      ok(marcas[i] > marcas[i - 1], 'en orden');
      if (i === 1) ok(pasoRedondo(marcas[i] - marcas[i - 1]), 'paso 1, 2 o 5 por potencia de 10');
      casi(marcas[i] - marcas[i - 1], marcas[1] - marcas[0], 1e-6, 'paso constante');
    }
  }
});

test('chart: ticksDistancia empieza en la primera marca redonda del rango', () => {
  const marcas = ticksDistancia(123, 987, 600);
  ok(marcas.length > 0, 'hay marcas');
  ok(marcas[0] >= 123, 'no se sale por abajo');
  ok(marcas[marcas.length - 1] <= 987, 'no se sale por arriba');
  const paso = marcas.length > 1 ? marcas[1] - marcas[0] : 100;
  for (const marca of marcas) {
    const multiplo = marca / paso;
    casi(multiplo, Math.round(multiplo), 1e-9, `marca redonda (${marca})`);
  }
});

test('chart: ticksDistancia con zoom mínimo de 50 m y con rangos inválidos', () => {
  const marcas = ticksDistancia(500, 550, 300);
  ok(marcas.length >= 2, 'marcas en 50 m');
  ok(marcas.length <= 10, 'sin excederse');
  eq(ticksDistancia(100, 100, 600).length, 0, 'rango de ancho cero');
  eq(ticksDistancia(200, 100, 600).length, 0, 'rango al revés');
  eq(ticksDistancia(NaN, 100, 600).length, 0, 'inicio no finito');
  const estrecho = ticksDistancia(123, 987, 120);
  ok(estrecho.length > 0, 'un rango descentrado y estrecho conserva alguna marca');
});

// ---------- cursor y zoom ----------

test('chart: los pasos del teclado son los del contrato', () => {
  eq(PASO_CURSOR_M, 2, 'flecha normal');
  eq(PASO_CURSOR_RAPIDO_M, 50, 'Mayúsculas + flecha');
  eq(ZOOM_MIN_M, 50, 'zoom mínimo');
});

test('chart: acotarCursor deja el cursor dentro de la vuelta', () => {
  eq(acotarCursor(-5, 0, 1000), 0, 'por debajo');
  eq(acotarCursor(1500, 0, 1000), 1000, 'por encima');
  eq(acotarCursor(250.5, 100, 900), 250.5, 'dentro');
  eq(acotarCursor(NaN, 100, 900), 100, 'sin valor');
  eq(acotarCursor(50, 900, 100), 100, 'rango invertido se ordena y acota');
});

test('chart: acotarRango ordena, acota y aplica el mínimo de 50 m', () => {
  const cambiado = acotarRango(800, 200, 0, 1000);
  eq(cambiado.sFrom, 200, 'extremo menor');
  eq(cambiado.sTo, 800, 'extremo mayor');

  const centrado = acotarRango(500, 500, 0, 1000);
  casi(centrado.sTo - centrado.sFrom, ZOOM_MIN_M, 1e-9, 'ancho mínimo');
  casi((centrado.sFrom + centrado.sTo) / 2, 500, 1e-9, 'centro estable');

  const alInicio = acotarRango(0, 10, 0, 1000);
  eq(alInicio.sFrom, 0, 'no se sale por la izquierda');
  casi(alInicio.sTo, ZOOM_MIN_M, 1e-9, '50 m desde el principio');

  const alFinal = acotarRango(990, 1000, 0, 1000);
  eq(alFinal.sTo, 1000, 'no se sale por la derecha');
  casi(alFinal.sFrom, 950, 1e-9, '50 m hasta el final');

  const todo = acotarRango(-20, 2000, 0, 1000);
  eq(todo.sFrom, 0, 'recortado al inicio');
  eq(todo.sTo, 1000, 'recortado al final');
});

test('chart: acotarRango no amplía una vuelta de menos de 50 m', () => {
  const r = acotarRango(20, 20, 0, 40);
  eq(r.sFrom, 0, 'principio');
  eq(r.sTo, 40, 'final');
});

test('chart: zoomAlrededor mantiene el centro y respeta el mínimo', () => {
  const acercado = zoomAlrededor(0, 1000, 500, 1.6, 0, 1000);
  casi(acercado.sTo - acercado.sFrom, 625, 1e-6, '1000 / 1,6');
  casi((acercado.sFrom + acercado.sTo) / 2, 500, 1e-6, 'centro');

  const alMaximo = zoomAlrededor(0, 1000, 500, 1000, 0, 1000);
  casi(alMaximo.sTo - alMaximo.sFrom, ZOOM_MIN_M, 1e-9, 'mínimo de 50 m');
  casi((alMaximo.sFrom + alMaximo.sTo) / 2, 500, 1e-9, 'centro del zoom máximo');

  const enInicio = zoomAlrededor(0, 1000, 0, 1000, 0, 1000);
  eq(enInicio.sFrom, 0, 'pegado al principio');
  casi(enInicio.sTo, ZOOM_MIN_M, 1e-9, 'sin salirse');

  const enFinal = zoomAlrededor(0, 1000, 1000, 1000, 0, 1000);
  eq(enFinal.sTo, 1000, 'pegado al final');
  casi(enFinal.sFrom, 950, 1e-9, 'sin salirse');

  const alejado = zoomAlrededor(0, 1000, 500, 0.01, 0, 1000);
  eq(alejado.sFrom, 0, 'no se aleja más que la vuelta');
  eq(alejado.sTo, 1000, 'final de la vuelta');
});

test('chart: zoomAlrededor trabaja sobre un tramo ya acotado', () => {
  const r = zoomAlrededor(400, 600, 500, 2, 0, 1000);
  casi(r.sFrom, 450, 1e-9, 'inicio');
  casi(r.sTo, 550, 1e-9, 'fin');
  casi((r.sFrom + r.sTo) / 2, 500, 1e-9, 'centro');
});

// ---------- franja del título y geometría del carril ----------

test('chart: la franja del título queda por encima del área de datos', () => {
  eq(bandaTitulo(48), 14, 'carril pequeño');
  eq(bandaTitulo(62), 14, 'carril de la marcha');
  eq(bandaTitulo(80), 18, 'carril normal');
  eq(bandaTitulo(140), 18, 'carril del delta');
  eq(bandaTitulo(NaN), 18, 'sin alto válido se usa la franja normal');

  for (const alto of [48, 62, 80, 120, 140, 220]) {
    for (const ultimo of [false, true]) {
      const geo = geometriaCanal(alto, ultimo, 900);
      ok(geo.bandaTitulo >= 14, `franja reservada con ${alto} px`);
      ok(geo.plotTop - geo.bandaTitulo >= 4, `separación título-datos con ${alto} px`);
      ok(geo.altoPlot >= 8, `área de datos con ${alto} px`);
      ok(geo.centroTitulo + 6 <= geo.plotTop, `el título no invade los datos con ${alto} px`);
      ok(geo.plotBottom <= alto, `el área no se sale del carril con ${alto} px`);
    }
  }
});

test('chart: la geometría del carril reserva el margen de las cifras del eje', () => {
  for (const ancho of [120, 320, 640, 900, 1600]) {
    const geo = geometriaCanal(140, false, ancho);
    ok(geo.plotLeft >= 20, `margen izquierdo con ${ancho} px`);
    ok(geo.plotLeft < geo.plotRight, `área horizontal con ${ancho} px`);
    ok(geo.anchoPlot >= 8, `ancho mínimo del área con ${ancho} px`);
    ok(geo.plotRight <= Math.max(40, ancho), `sin salirse por la derecha con ${ancho} px`);
  }
  const invalida = geometriaCanal(NaN, 'no', -5);
  ok(invalida.altoPlot >= 8 && invalida.anchoPlot >= 8, 'argumentos no válidos no rompen el carril');
});

// ---------- marcas «bonitas» del eje vertical ----------

test('chart: las marcas del eje son 1/2/5 × 10ⁿ y caben en el área de datos', () => {
  const casos = [
    { min: 4.4, max: 206.4, alto: 90 },
    { min: 0, max: 212, alto: 70 },
    { min: -145.2, max: 145.2, alto: 50 },
    { min: -0.5, max: 0.5, alto: 110 },
    { min: -20, max: 8.8, alto: 40 },
    { min: 0.9, max: 1.15, alto: 160 }
  ];
  for (const caso of casos) {
    const eje = marcasBonitas(caso.min, caso.max, caso.alto);
    const etiqueta = ` (${caso.min}..${caso.max} en ${caso.alto} px)`;
    ok(eje.marcas.length >= 1, `al menos una marca${etiqueta}`);
    ok(eje.marcas.length <= 6, `como mucho seis marcas${etiqueta}`);
    for (const marca of eje.marcas) {
      ok(marca >= caso.min - 1e-9 && marca <= caso.max + 1e-9,
        `marca dentro del rango${etiqueta}: ${marca}`);
    }
    if (eje.marcas.length < 2) continue;
    const paso = eje.marcas[1] - eje.marcas[0];
    ok(pasoRedondo(paso), `paso 1/2/5 × 10ⁿ${etiqueta}: ${paso}`);
    for (let i = 1; i < eje.marcas.length; i++) {
      ok(eje.marcas[i] > eje.marcas[i - 1], `marcas en orden${etiqueta}`);
      casi(eje.marcas[i] - eje.marcas[i - 1], paso, 1e-9, `paso constante${etiqueta}`);
    }
  }
});

test('chart: un eje continuo gana marcas cuando el área de datos es más alta', () => {
  const bajo = marcasBonitas(4.4, 206.4, 40);
  const normal = marcasBonitas(4.4, 206.4, 90);
  ok(normal.marcas.length >= bajo.marcas.length,
    'con más alto no hay menos marcas que con menos');
  ok(bajo.marcas.length <= 3, 'en un carril bajo se quedan dos o tres');
  const vacio = marcasBonitas(NaN, 10, 90);
  eq(vacio.marcas.length, 0, 'un rango no válido no da marcas');
  eq(marcasBonitas(10, 10, 90).marcas.length, 0, 'un rango de ancho cero no da marcas');
});

test('chart: todas las cifras de un eje llevan los mismos decimales', () => {
  const delta = marcasBonitas(-0.5, 0.5, 110, 2);
  eq(delta.decimales, 2, 'dos decimales en un Δt menor de un segundo');
  ok(delta.marcas.length >= 3, 'el Δt conserva varias marcas');
  for (const marca of delta.marcas) {
    ok(/^-?\d+,\d{2}$/.test(formatoMarca(marca, delta.decimales)),
      `dos decimales en todas las cifras (${marca})`);
  }
  eq(formatoMarca(delta.marcas[0], delta.decimales), '-0,40', 'primera marca del Δt');

  const velocidad = marcasBonitas(4.4, 206.4, 90);
  eq(velocidad.decimales, 0, 'la velocidad va sin decimales');
  eq(formatoMarca(velocidad.marcas[0], velocidad.decimales), '50', 'primera marca de velocidad');

  eq(formatoMarca(1, 0), '1', 'sin decimales');
  eq(formatoMarca(-2, 0), '-2', 'negativo sin decimales');
  eq(formatoMarca(-2.5, 1), '-2,5', 'coma decimal');
  eq(formatoMarca(-1e-12, 1), '0,0', 'el cero negativo no se cuela');
  eq(formatoMarca(NaN, 1), '—', 'sin número, raya');
});

test('chart: el rango del Δt recorta los atípicos y va en pasos redondos', () => {
  eq(rangoDelta([]), 0.5, 'sin datos, medio segundo');
  eq(rangoDelta([0, 0, 0]), 0.5, 'delta plano');
  eq(rangoDelta([0.2, -0.45, 0.31]), 0.5, 'menos de medio segundo');
  eq(rangoDelta([0.8, -0.9]), 1, 'hasta un segundo');
  eq(rangoDelta([1.4, -1.7]), 2, 'hasta dos segundos');
  eq(rangoDelta([3.2, -4.9]), 5, 'hasta cinco segundos');
  eq(rangoDelta([9.5, -8.1]), 10, 'hasta diez segundos');
  eq(rangoDelta([40, 2]), 50, 'por encima de diez se sigue el escalón bonito');

  // Un pico suelto de 17 s no aplana el eje: el percentil 99 lo descarta.
  const valores = [];
  for (let i = 0; i < 300; i++) valores.push(i % 2 === 0 ? 0.32 : -0.28);
  valores.push(17);
  eq(rangoDelta(valores), 0.5, 'el atípico se recorta');
  eq(rangoDelta(new Float32Array([0.6, -0.7])), 1, 'acepta los Float32Array de la telemetría');
});

// ---------- pintado de resultados (si la página lo ofrece) ----------

export function ejecutarPruebasChart(lista, resumen) {
  const fallos = resultados.filter((r) => !r.ok);
  if (typeof Element !== 'undefined' && lista instanceof Element) {
    clear(lista);
    for (const r of resultados) {
      const texto = r.ok ? `${r.nombre}: correcto` : `${r.nombre}: FALLO — ${r.msg}`;
      lista.append(h('li', { class: r.ok ? 'test-ok' : 'test-fail' }, texto));
    }
  }
  if (typeof Element !== 'undefined' && resumen instanceof Element) {
    resumen.textContent = fallos.length === 0
      ? `${resultados.length} pruebas de gráficas, todo correcto.`
      : `${resultados.length} pruebas de gráficas, ${fallos.length} ${fallos.length === 1 ? 'fallo' : 'fallos'}.`;
  }
  return { total: resultados.length, fallos: fallos.length };
}

if (typeof document !== 'undefined') {
  const lista = document.getElementById('resultados-chart');
  if (lista) {
    ejecutarPruebasChart(lista, document.getElementById('resumen-chart'));
  }
}

function publicarResultado() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function'
    || typeof CustomEvent !== 'function') return;
  const fallos = resultados.filter((r) => !r.ok).length;
  window.dispatchEvent(new CustomEvent('tests-resultado', {
    detail: { modulo: 'chart', total: resultados.length, fallos }
  }));
}

publicarResultado();
