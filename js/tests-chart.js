// Pruebas de js/trace-chart.js: diezmado min/max por píxel, marcas del eje de
// distancia y lógica pura de cursor y zoom. Mismo estilo de asserts que
// tests.js y tests-analisis.js: sin Node y sin dependencias. El módulo corre al
// importarse y publica el resultado con el evento tests-resultado.

import { h, clear } from './dom.js';
import {
  minMaxPorPixel, ticksDistancia, acotarCursor, acotarRango, zoomAlrededor,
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
