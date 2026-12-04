// Pruebas de js/track-match.js con circuitos y vueltas sintéticos.
// Mismo estilo de asserts que js/tests.js: test/ok/eq/casi/lanza, sin Node y
// sin dependencias. Las pruebas corren al importar el módulo y el resultado se
// pinta con h() y textContent si la página tiene #resultados-match y
// #resumen-match (tests.html los añade otro alcance; si no están, no se pinta
// nada, igual que js/tests-analisis.js).

import { h, clear } from './dom.js';
import { buildTrack, pointAtS } from './track-geometry.js';
import {
  projectLatLon, buildCenterline, matchLap, MATCH_MAX_ERR_M, MATCH_WINDOW_M,
  MATCH_MAX_MUESTRAS
} from './track-match.js';

const resultados = [];
export const resultadosMatch = resultados;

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

// ---------- fixtures: pistas sintéticas ----------

function perimetro(pts) {
  let suma = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    suma += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return suma;
}

// Área con signo (shoelace). Con y hacia abajo, horario = positiva.
function areaConSigno(pts) {
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    total += a[0] * b[1] - b[0] * a[1];
  }
  return total / 2;
}

// Óvalo tipo estadio, en sentido horario de pantalla (y hacia abajo): recta
// superior hacia el este, semicírculo derecho, recta inferior y semicírculo
// izquierdo. Mismo dibujo que el de js/tests.js, copiado aquí para no tocar
// el fichero de pruebas principal.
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

// Ocho de Gerono: x = R·sen t, y = R·sen t·cos t. Pasa dos veces por el
// origen (t = 0 y t = π) con tangentes distintas, así que la línea central
// se cruza de verdad en un punto: el caso de Suzuka (MAPA-V2 A5).
function puntosOcho(radio, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    pts.push([radio * Math.sin(t), radio * Math.sin(t) * Math.cos(t)]);
  }
  return pts;
}

// Circuito mínimo para buildTrack/matchLap: geometría v2 con origen local,
// longitud declarada y meta en startFinishS. Los puntos se redondean a 0,1 m
// como los datos reales.
function circuitoDePuntos(pts, startFinishS = 0) {
  const P = perimetro(pts);
  const lengthM = Math.round(P * 10) / 10;
  const meta = Math.min(Math.max(0, startFinishS), lengthM - 1);
  return {
    id: 'prueba',
    name: 'Circuito de prueba',
    geometry: {
      originLat: 40,
      originLon: -3,
      widthM: 12,
      lengthM,
      points: pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10])
    },
    startFinishS: meta
  };
}

function circuitoOvalo(centroX = 0, startFinishS = 0) {
  return circuitoDePuntos(puntosOvalo(centroX, 0, 200, 60, 5), startFinishS);
}

function circuitoOcho(startFinishS = null) {
  const pts = puntosOcho(100, 480);
  const P = perimetro(pts);
  const meta = startFinishS === null ? P * 0.15 : startFinishS;
  return circuitoDePuntos(pts, meta);
}

// ---------- vueltas sintéticas con GPS ----------

function envuelve(s, lengthM) {
  const v = s % lengthM;
  return v < 0 ? v + lengthM : v;
}

// Punto de la central en s, interpolando entre vértices (el mismo criterio
// que usa matchLap para proyectar).
function puntoEnS(center, s) {
  const L = center.lengthM;
  const n = center.pts.length;
  const u = envuelve(s, L);
  const indice = u / center.step;
  let k = Math.floor(indice);
  let f = indice - k;
  if (k >= n) {
    k = n - 1;
    f = 1;
  }
  const a = center.pts[k];
  const b = center.pts[(k + 1) % n];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

// Proyección inversa de la del contrato, para generar lat/lon desde x/y.
function latLonDesdeXY(x, y, geometry) {
  const lat = geometry.originLat - y / 110574;
  const lon = geometry.originLon
    + x / (111320 * Math.cos((geometry.originLat * Math.PI) / 180));
  return { lat, lon };
}

// Vuelta sintética: una muestra cada `paso` metros de iRacing, con la meta de
// iRacing desplazada `desplazamiento` metros respecto a la nuestra. El GPS se
// genera desde la propia central (proyección inversa) con ruido determinista
// de ±ruido m en cada eje. sTrue guarda la s real de cada muestra.
function crearVueltaGps(center, geometry, opciones = {}) {
  const paso = opciones.paso !== undefined ? opciones.paso : 2;
  const desplazamiento = opciones.desplazamiento !== undefined ? opciones.desplazamiento : 0;
  const ruido = opciones.ruido !== undefined ? opciones.ruido : 0;
  const semilla = opciones.semilla !== undefined ? opciones.semilla : 123456789;
  const L = center.lengthM;
  const total = Math.max(1, Math.floor(L / paso));
  const dist = new Float32Array(total);
  const lat = new Float64Array(total);
  const lon = new Float64Array(total);
  const sTrue = new Float64Array(total);
  let estado = semilla >>> 0;
  const aleatorio = () => {
    estado = (1664525 * estado + 1013904223) >>> 0;
    return estado / 4294967296;
  };
  for (let i = 0; i < total; i++) {
    const d = i * paso;
    const s = envuelve(d + desplazamiento, L);
    const p = puntoEnS(center, s);
    let x = p[0];
    let y = p[1];
    if (ruido > 0) {
      x += (aleatorio() * 2 - 1) * ruido;
      y += (aleatorio() * 2 - 1) * ruido;
    }
    const geo = latLonDesdeXY(x, y, geometry);
    dist[i] = d;
    lat[i] = geo.lat;
    lon[i] = geo.lon;
    sTrue[i] = s;
  }
  return { dist, lat, lon, sTrue };
}

function errorCircular(a, b, lengthM) {
  let d = (a - b) % lengthM;
  if (d > lengthM / 2) d -= lengthM;
  if (d < -lengthM / 2) d += lengthM;
  return Math.abs(d);
}

// ---------- projectLatLon ----------

test('encaje: MATCH_MAX_ERR_M vale 25 m', () => {
  eq(MATCH_MAX_ERR_M, 25, 'umbral de error lateral');
});

test('encaje: projectLatLon usa las constantes del contrato', () => {
  const geometry = { originLat: 40, originLon: -3 };
  const origen = projectLatLon(40, -3, geometry);
  casi(origen.x, 0, 1e-9, 'x del origen');
  casi(origen.y, 0, 1e-9, 'y del origen');
  const este = projectLatLon(40, -2.999, geometry);
  const esperadoX = 0.001 * 111320 * Math.cos((40 * Math.PI) / 180);
  casi(este.x, esperadoX, 1e-6, '1 milésima de grado al este');
  const norte = projectLatLon(40.001, -3, geometry);
  casi(norte.y, -110.574, 1e-6, '1 milésima de grado al norte');
});

test('encaje: projectLatLon devuelve NaN con lat/lon inválidas', () => {
  const geometry = { originLat: 40, originLon: -3 };
  for (const [lat, lon] of [[NaN, -3], [40, Infinity], [91, -3], [40, 181], ['x', -3]]) {
    const p = projectLatLon(lat, lon, geometry);
    ok(Number.isNaN(p.x) && Number.isNaN(p.y), `lat ${String(lat)}, lon ${String(lon)}`);
  }
});

test('encaje: projectLatLon sin origen válido lanza', () => {
  lanza(() => projectLatLon(40, -3, null), 'geometría nula');
  lanza(() => projectLatLon(40, -3, { originLat: 100, originLon: 0 }), 'lat fuera de rango');
  lanza(() => projectLatLon(40, -3, { originLat: 0, originLon: NaN }), 'lon NaN');
});

// ---------- buildCenterline ----------

test('encaje: buildCenterline arranca en la meta y reparte la s uniforme', () => {
  const circuito = circuitoOvalo(0, 120);
  const center = buildCenterline(circuito);
  eq(center.startFinishS, 0, 's = 0 en la meta');
  eq(center.lengthM, circuito.geometry.lengthM, 'longitud declarada');
  eq(center.pts.length, center.s.length, 'un punto y una s por vértice');
  const n = center.pts.length;
  const track = buildTrack(circuito);
  const esperado = pointAtS(track, circuito.startFinishS);
  const d = Math.hypot(center.pts[0][0] - esperado[0], center.pts[0][1] - esperado[1]);
  ok(d < 1e-6, `el primer punto cae en la meta (${d.toExponential(2)} m)`);
  casi(center.s[0], 0, 1e-12, 's[0]');
  for (let i = 0; i < n; i++) {
    casi(center.s[i], i * center.step, 1e-9, `s[${i}] uniforme`);
  }
  ok(center.s[n - 1] < center.lengthM, 'la última s queda por debajo de lengthM');
  ok(center.step > 0 && center.step < 10, `paso de muestreo razonable (${center.step} m)`);
  const areaDatos = areaConSigno(circuito.geometry.points);
  const areaCentral = areaConSigno(center.pts);
  ok(areaDatos !== 0 && areaCentral * areaDatos > 0,
    'el sentido de giro es el mismo que el de los datos');
});

test('encaje: buildCenterline sin geometría lanza', () => {
  lanza(() => buildCenterline(null), 'circuito nulo');
  lanza(() => buildCenterline({}), 'circuito sin geometry');
});

// ---------- matchLap: óvalo sin ruido ----------

test('encaje: una vuelta GPS sin ruido recupera la s con error < 1 m', () => {
  const circuito = circuitoOvalo();
  const center = buildCenterline(circuito);
  const vuelta = crearVueltaGps(center, circuito.geometry, {
    desplazamiento: 40, ruido: 0
  });
  const m = matchLap(vuelta, circuito);
  eq(m.s.length, vuelta.dist.length, 'una s por muestra');
  eq(m.lateral.length, vuelta.dist.length, 'un lateral por muestra');
  let maxErr = 0;
  for (let i = 0; i < m.s.length; i++) {
    maxErr = Math.max(maxErr, errorCircular(m.s[i], vuelta.sTrue[i], center.lengthM));
  }
  ok(maxErr < 1, `error máximo de s ${maxErr.toFixed(3)} m (< 1 m)`);
  casi(m.offsetM, 40, 1, 'desfase de la meta de iRacing');
  casi(m.quality.matchedPct, 100, 1e-9, 'todas las muestras encajadas');
  ok(m.quality.medianErrM < 0.5, `mediana del error lateral ${m.quality.medianErrM}`);
});

// ---------- matchLap: óvalo con ruido ±2 m ----------

test('encaje: con ruido de ±2 m la s sigue por debajo de 3 m de error', () => {
  const circuito = circuitoOvalo();
  const center = buildCenterline(circuito);
  const vuelta = crearVueltaGps(center, circuito.geometry, {
    desplazamiento: 40, ruido: 2
  });
  const m = matchLap(vuelta, circuito);
  let maxErr = 0;
  for (let i = 0; i < m.s.length; i++) {
    maxErr = Math.max(maxErr, errorCircular(m.s[i], vuelta.sTrue[i], center.lengthM));
  }
  ok(maxErr < 3, `error máximo de s con ruido ${maxErr.toFixed(3)} m (< 3 m)`);
  casi(m.offsetM, 40, 1.5, 'desfase medio con ruido');
  casi(m.quality.matchedPct, 100, 1e-9, 'todas las muestras encajadas');
  ok(m.quality.medianErrM > 0.5, 'el ruido se nota en el lateral');
  ok(m.quality.medianErrM < 3, `mediana del lateral ${m.quality.medianErrM} (< 3 m)`);
  ok(m.quality.maxErrM < 3.5, `error lateral máximo ${m.quality.maxErrM} (< 3,5 m)`);
});

// ---------- matchLap: ocho con cruce ----------

test('encaje: en el cruce del ocho la s no salta y avanza monótona', () => {
  const circuito = circuitoOcho();
  const center = buildCenterline(circuito);
  const vuelta = crearVueltaGps(center, circuito.geometry, {
    desplazamiento: 0, ruido: 1.5, paso: 2
  });
  const m = matchLap(vuelta, circuito);
  casi(m.quality.matchedPct, 100, 1e-9, 'todas las muestras encajadas');

  let maxErr = 0;
  let maxErrCruce = 0;
  let cercaDelCruce = 0;
  for (let i = 0; i < m.s.length; i++) {
    const err = errorCircular(m.s[i], vuelta.sTrue[i], center.lengthM);
    if (err > maxErr) maxErr = err;
    const p = puntoEnS(center, vuelta.sTrue[i]);
    if (Math.hypot(p[0], p[1]) < 10) {
      cercaDelCruce++;
      if (err > maxErrCruce) maxErrCruce = err;
    }
  }
  ok(cercaDelCruce > 10, `hay ${cercaDelCruce} muestras junto al cruce`);
  ok(maxErr < 3, `error máximo de s ${maxErr.toFixed(3)} m (< 3 m)`);
  ok(maxErrCruce < 3, `error junto al cruce ${maxErrCruce.toFixed(3)} m`);

  // La s encajada no puede retroceder. Se desenvuelve la vuelta de la meta,
  // que aquí no llega a cruzar el 0 (la meta sintética está en s = 0).
  let u = m.s[0];
  let previa = m.s[0];
  let vueltas = 0;
  for (let i = 1; i < m.s.length; i++) {
    let v = m.s[i];
    if (v < previa - center.lengthM / 2) {
      v += center.lengthM;
      vueltas++;
    }
    ok(v >= u - 1e-3, `la s no retrocede en la muestra ${i}: ${v} < ${u}`);
    u = v;
    previa = m.s[i];
  }
  ok(vueltas <= 1, `la vuelta de la meta aparece ${vueltas} vez/veces`);
});

// ---------- matchLap: caída sin GPS ----------

test('encaje: sin GPS cae a la distancia de iRacing y matchedPct 0', () => {
  const circuito = circuitoOvalo();
  const L = circuito.geometry.lengthM;
  const total = 12;
  const dist = new Float32Array(total);
  for (let i = 0; i < total; i++) dist[i] = i * 10;
  const m = matchLap({ dist, lat: null, lon: null }, circuito);
  eq(m.s.length, total, 'una s por muestra');
  eq(m.offsetM, 0, 'sin GPS no hay desfase calibrado');
  eq(m.quality.matchedPct, 0, 'ninguna muestra encajada');
  for (let i = 0; i < total; i++) {
    casi(m.s[i], dist[i] % L, 1e-3, `s de la muestra ${i}`);
    ok(Number.isNaN(m.lateral[i]), `lateral desconocido en la muestra ${i}`);
  }
});

test('encaje: sin GPS también acepta pct (0-1) como respaldo', () => {
  const circuito = circuitoOvalo();
  const L = circuito.geometry.lengthM;
  const total = 10;
  const pct = new Float32Array(total);
  for (let i = 0; i < total; i++) pct[i] = i / total;
  const m = matchLap({ pct }, circuito);
  eq(m.quality.matchedPct, 0, 'ninguna muestra encajada');
  eq(m.offsetM, 0, 'sin GPS no hay desfase');
  for (let i = 0; i < total; i++) {
    casi(m.s[i], envuelve(pct[i] * L, L), 1e-2, `s desde pct en la muestra ${i}`);
  }
});

test('encaje: una vuelta vacía devuelve arrays vacíos y calidad a cero', () => {
  const circuito = circuitoOvalo();
  const m = matchLap({ dist: new Float32Array(0) }, circuito);
  eq(m.s.length, 0, 'sin s');
  eq(m.lateral.length, 0, 'sin lateral');
  eq(m.offsetM, 0, 'sin desfase');
  eq(m.quality.matchedPct, 0, 'sin encaje');
});

// B-1 de la revisión de seguridad 6: tope de muestras antes de reservar.
test('encaje: el tope de muestras por vuelta es 200 000', () => {
  eq(MATCH_MAX_MUESTRAS, 200000, 'tope de muestras');
});

test('encaje: más de 200 000 muestras lanza sin reservar los arrays', () => {
  const circuito = circuitoOvalo();
  // Objeto con length y sin datos: matchLap solo mira el tipo y el tope, así
  // que la prueba no reserva 200 001 muestras de verdad.
  const err = lanza(() => matchLap({ dist: { length: MATCH_MAX_MUESTRAS + 1 } }, circuito),
    '200 001 muestras');
  ok(String(err.message).includes('200000') || String(err.message).includes('200 000'),
    `el mensaje explica el tope (${err.message})`);
  ok(String(err.message).includes(String(MATCH_MAX_MUESTRAS + 1)),
    `el mensaje dice cuántas muestras trae (${err.message})`);
});

// ---------- matchLap: otro trazado ----------

test('encaje: un trazado distinto supera MATCH_MAX_ERR_M y avisa', () => {
  const bueno = circuitoOvalo(0);
  const otro = circuitoOvalo(300);
  const center = buildCenterline(bueno);
  const vuelta = crearVueltaGps(center, bueno.geometry, {
    desplazamiento: 40, ruido: 0
  });
  const m = matchLap(vuelta, otro);
  ok(m.quality.medianErrM > MATCH_MAX_ERR_M,
    `mediana ${m.quality.medianErrM.toFixed(1)} m > ${MATCH_MAX_ERR_M} m`);
  ok(MATCH_WINDOW_M > 0 && MATCH_WINDOW_M < bueno.geometry.lengthM,
    'la ventana de búsqueda es local');
});

// ---------- pintar resultados ----------

export function ejecutarPruebasMatch(lista, resumen) {
  const fallos = resultados.filter((r) => !r.ok);
  if (lista instanceof Element) {
    clear(lista);
    for (const r of resultados) {
      const texto = r.ok ? `${r.nombre}: correcto` : `${r.nombre}: FALLO — ${r.msg}`;
      lista.append(h('li', { class: r.ok ? 'test-ok' : 'test-fail' }, texto));
    }
  }
  if (resumen instanceof Element) {
    resumen.textContent = fallos.length === 0
      ? `${resultados.length} pruebas de encaje, todo correcto.`
      : `${resultados.length} pruebas de encaje, ${fallos.length} ${fallos.length === 1 ? 'fallo' : 'fallos'}.`;
  }
  return { total: resultados.length, fallos: fallos.length };
}

if (typeof document !== 'undefined') {
  const lista = document.getElementById('resultados-match');
  if (lista) {
    ejecutarPruebasMatch(lista, document.getElementById('resumen-match'));
  }
}

// Resultado para el resumen global de tests.html. tests.js escucha este
// evento; así los fallos de este módulo cuentan en la cabecera de la página.
function publicarResultado() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function'
    || typeof CustomEvent !== 'function') return;
  const fallos = resultados.filter((r) => !r.ok).length;
  window.dispatchEvent(new CustomEvent('tests-resultado', {
    detail: { modulo: 'match', total: resultados.length, fallos }
  }));
}

publicarResultado();
