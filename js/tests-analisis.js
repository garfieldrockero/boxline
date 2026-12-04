// Pruebas de js/lap-analysis.js con vueltas sintéticas construidas a mano.
// Mismo estilo de asserts que js/tests.js: test/ok/eq/casi/lanza, sin Node y
// sin dependencias. Este módulo no necesita contenedores para ejecutarse: las
// pruebas corren al importarlo y el resultado se pinta con h() y textContent
// si la página tiene #resultados-analisis y #resumen-analisis (tests.html los
// añade otro alcance; si no están, no se pinta nada).

import { h, clear } from './dom.js';
import {
  BRAKE_ON_THRESHOLD, BRAKE_SUSTAIN_S, THROTTLE_ON_THRESHOLD, THROTTLE_SUSTAIN_S,
  SPEED_SMOOTH_POINTS, BRAKE_DIFF_THRESHOLD_M, SPEED_DIFF_THRESHOLD_KMH,
  THROTTLE_DIFF_THRESHOLD_M, GEAR_DIFF_THRESHOLD,
  bestLap, deltaByDistance, cornerMetrics, compareCorners, compareWithGuide,
  tipsFor, compareWithReference, lossBreakdown
} from './lap-analysis.js';

const resultados = [];
export const resultadosAnalisis = resultados;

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

// ---------- fixtures ----------

const LARGO = 1000;
const PASO = 2;
const N = LARGO / PASO + 1; // 501 puntos de 0 a 1000 m

function sumaExtras(extras) {
  if (!Array.isArray(extras)) return 0;
  let total = 0;
  for (const tramo of extras) total += tramo.addS;
  return total;
}

// Vuelta sintética de 1000 m:
// - recta a 200 km/h salvo la frenada de la curva 1 (300 a 340) y su salida;
// - meseta de velocidad mínima entre 335 y 345 m;
// - frenada a fondo desde `frenadaDesde` hasta el vértice (340);
// - gas a 0 desde 300 m hasta `gasDesde` y a fondo después;
// - marcha 2 en la curva 1 y 4 en el resto;
// - t = d / 40 (25 s de vuelta) más los extras de `extras`, que son rampas de
//   tiempo [{sFrom, sTo, addS}] para probar el reparto de pérdidas.
function crearVuelta(opciones = {}) {
  const {
    frenadaDesde = 300,
    velocidadVertice = 80,
    gasDesde = 360,
    valid = true,
    extras = null,
    conPct = true,
    conBrake = true,
    conThrottle = true,
    conGear = true,
    conSpeed = true
  } = opciones;

  const dist = new Float32Array(N);
  const pct = new Float32Array(N);
  const speed = new Float32Array(N);
  const brake = new Float32Array(N);
  const throttle = new Float32Array(N);
  const gear = new Int8Array(N);
  const t = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const d = i * PASO;
    dist[i] = d;
    pct[i] = d / LARGO;

    let v = 200;
    if (d >= 300 && d < 335) v = 200 + ((velocidadVertice - 200) * (d - 300)) / 35;
    else if (d >= 335 && d <= 345) v = velocidadVertice;
    else if (d > 345 && d <= 380) v = velocidadVertice + ((200 - velocidadVertice) * (d - 345)) / 35;
    speed[i] = v;

    brake[i] = d >= frenadaDesde && d <= 340 ? 1 : 0;
    throttle[i] = d >= 300 && d < gasDesde ? 0 : 1;
    gear[i] = d >= 300 && d <= 380 ? 2 : 4;
    t[i] = d / 40;
  }

  if (Array.isArray(extras)) {
    for (let i = 0; i < N; i++) {
      const d = dist[i];
      let extra = 0;
      for (const tramo of extras) {
        if (d >= tramo.sTo) extra += tramo.addS;
        else if (d > tramo.sFrom) {
          extra += (tramo.addS * (d - tramo.sFrom)) / (tramo.sTo - tramo.sFrom);
        }
      }
      t[i] += extra;
    }
  }

  const vuelta = {
    lap: 1,
    timeS: LARGO / 40 + sumaExtras(extras),
    valid,
    dist,
    speed,
    throttle,
    brake,
    gear,
    t,
    steer: null,
    lat: null,
    lon: null,
    lengthM: LARGO
  };
  if (conPct) vuelta.pct = pct;
  if (!conBrake) delete vuelta.brake;
  if (!conThrottle) delete vuelta.throttle;
  if (!conGear) delete vuelta.gear;
  if (!conSpeed) delete vuelta.speed;
  return vuelta;
}

function curvasBase() {
  return [
    {
      id: 't1',
      number: '1',
      name: 'Curva uno',
      sStart: 300,
      sApex: 340,
      sEnd: 380,
      side: 'right',
      type: 'slow',
      gear: 2,
      speedKmh: 80,
      brake: { intensity: 'heavy', sFrom: 300, sTo: 340, marker: '' }
    },
    {
      id: 't2',
      number: '2',
      name: 'Curva dos',
      sStart: 700,
      sApex: 720,
      sEnd: 760,
      side: 'left',
      type: 'fast',
      gear: 3,
      speedKmh: 120,
      brake: { intensity: 'none', sFrom: 0, sTo: 0, marker: '' }
    }
  ];
}

// ---------- umbrales exportados ----------

test('analisis: los umbrales publicados son los del contrato', () => {
  eq(BRAKE_ON_THRESHOLD, 0.05, 'brake > 0,05');
  eq(BRAKE_SUSTAIN_S, 0.1, 'frenada sostenida 0,1 s');
  eq(THROTTLE_ON_THRESHOLD, 0.9, 'gas > 0,9');
  eq(THROTTLE_SUSTAIN_S, 0.2, 'gas sostenido 0,2 s');
  eq(SPEED_SMOOTH_POINTS, 3, 'media móvil de 3 puntos');
  eq(BRAKE_DIFF_THRESHOLD_M, 10, 'frenada 10 m');
  eq(SPEED_DIFF_THRESHOLD_KMH, 3, 'velocidad 3 km/h');
  eq(THROTTLE_DIFF_THRESHOLD_M, 10, 'gas 10 m');
  eq(GEAR_DIFF_THRESHOLD, 1, 'una marcha');
});

// ---------- bestLap ----------

test('bestLap: elige la vuelta válida más rápida', () => {
  const rapida = crearVuelta();
  const lenta = crearVuelta();
  lenta.timeS = 30;
  const invalida = crearVuelta();
  invalida.timeS = 20;
  invalida.valid = false;
  const mejor = bestLap([lenta, invalida, rapida]);
  ok(mejor !== null, 'devuelve una vuelta');
  casi(mejor.timeS, 25, 1e-9, 'la válida de 25 s');
});

test('bestLap: lista vacía, nula o sin vueltas válidas → null', () => {
  eq(bestLap([]), null, 'vacía');
  eq(bestLap(null), null, 'null');
  eq(bestLap([{ valid: true }]), null, 'sin timeS');
  const mala = crearVuelta();
  mala.valid = false;
  eq(bestLap([mala]), null, 'todas inválidas');
});

// ---------- deltaByDistance (alineado por pct) ----------

test('deltaByDistance: interpola t(lap) en los pct de ref', () => {
  const ref = {
    pct: new Float32Array([0, 0.25, 0.5, 0.75, 1]),
    t: new Float32Array([0, 5, 10, 15, 20]),
    // dist incoherente a propósito: manda pct.
    dist: new Float32Array([0, 100, 200, 300, 1000])
  };
  const pctLap = new Float32Array(11);
  const tLap = new Float32Array(11);
  for (let i = 0; i < 11; i++) {
    pctLap[i] = i / 10;
    tLap[i] = 2.1 * i; // 21 · pct
  }
  const lap = { pct: pctLap, t: tLap, dist: new Float32Array(11) };
  const delta = deltaByDistance(lap, ref);
  eq(delta.length, 5, 'un valor por punto de ref');
  casi(delta[0], 0, 1e-5, 'pct 0');
  casi(delta[1], 0.25, 1e-4, 'pct 0,25');
  casi(delta[2], 0.5, 1e-4, 'pct 0,5');
  casi(delta[3], 0.75, 1e-4, 'pct 0,75');
  casi(delta[4], 1, 1e-4, 'pct 1');
});

test('deltaByDistance: sin pct deriva el eje de dist / lengthM', () => {
  const ref = {
    dist: new Float32Array([0, 250, 500, 750, 1000]),
    t: new Float32Array([0, 5, 10, 15, 20]),
    lengthM: 1000
  };
  const distLap = new Float32Array(11);
  const tLap = new Float32Array(11);
  for (let i = 0; i < 11; i++) {
    distLap[i] = 100 * i;
    tLap[i] = 2.1 * i;
  }
  const lap = { dist: distLap, t: tLap, lengthM: 1000 };
  const delta = deltaByDistance(lap, ref);
  eq(delta.length, 5, 'cinco valores');
  casi(delta[1], 0.25, 1e-4, 'pct 0,25');
  casi(delta[4], 1, 1e-4, 'pct 1');
});

test('deltaByDistance: sin datos devuelve un array vacío', () => {
  eq(deltaByDistance(null, { pct: new Float32Array([0, 1]), t: new Float32Array([0, 1]) }).length, 0, 'lap null');
  eq(deltaByDistance({ pct: new Float32Array([0, 1]), t: new Float32Array([0, 1]) }, null).length, 0, 'ref null');
  eq(deltaByDistance({ t: new Float32Array([0, 1]) }, { t: new Float32Array([0, 1]) }).length, 0, 'sin ejes');
});

// ---------- cornerMetrics ----------

test('cornerMetrics: frenada, vértice, gas, marcha y tiempo de la curva', () => {
  const m = cornerMetrics(crearVuelta(), curvasBase(), LARGO);
  eq(m.length, 2, 'dos curvas');
  const t1 = m[0];
  eq(t1.id, 't1', 'id');
  casi(t1.brakeStartM, 300, 1e-9, 'inicio de frenada');
  casi(t1.brakePeak, 1, 1e-9, 'pico de freno');
  casi(t1.minSpeedKmh, 80, 1e-6, 'velocidad mínima');
  ok(t1.minSpeedAtM >= 335 && t1.minSpeedAtM <= 345,
    `el mínimo cae en la meseta del vértice (${t1.minSpeedAtM})`);
  casi(t1.throttleOnM, 360, 1e-9, 'apertura de gas');
  eq(t1.gearMin, 2, 'marcha mínima');
  casi(t1.timeInCornerS, 2, 1e-4, 'tiempo de la sección de curva');
});

test('cornerMetrics: una curva sin frenada deja brakeStartM a null y el pico a 0', () => {
  const m = cornerMetrics(crearVuelta(), curvasBase(), LARGO);
  const t2 = m[1];
  eq(t2.id, 't2', 'id');
  eq(t2.brakeStartM, null, 'sin frenada');
  eq(t2.brakePeak, 0, 'pico 0');
  eq(t2.gearMin, 4, 'marcha del tramo');
});

test('cornerMetrics: una vuelta sin datos devuelve métricas vacías, no lanza', () => {
  const m = cornerMetrics(null, curvasBase(), LARGO);
  eq(m.length, 2, 'una por curva');
  for (const fila of m) {
    eq(fila.brakeStartM, null, 'sin frenada');
    eq(fila.brakePeak, null, 'sin pico');
    eq(fila.minSpeedKmh, null, 'sin velocidad');
    eq(fila.throttleOnM, null, 'sin gas');
    eq(fila.gearMin, null, 'sin marcha');
    eq(fila.timeInCornerS, null, 'sin tiempo');
  }
});

test('cornerMetrics: sin canal de freno no inventa frenadas', () => {
  const m = cornerMetrics(crearVuelta({ conBrake: false }), curvasBase(), LARGO);
  eq(m[0].brakeStartM, null, 'sin frenada');
  eq(m[0].brakePeak, null, 'sin pico');
});

test('cornerMetrics: un pico aislado de freno no cuenta como inicio de frenada', () => {
  const vuelta = crearVuelta();
  vuelta.brake.fill(0);
  vuelta.brake[165] = 0.8; // 330 m, un solo punto (0,05 s)
  eq(cornerMetrics(vuelta, curvasBase(), LARGO)[0].brakeStartM, null, 'pico ignorado');
});

test('cornerMetrics: una frenada sostenida 0,1 s sí cuenta', () => {
  const vuelta = crearVuelta();
  vuelta.brake.fill(0);
  for (let i = 160; i <= 170; i++) vuelta.brake[i] = 0.6; // 320 a 340 m
  casi(cornerMetrics(vuelta, curvasBase(), LARGO)[0].brakeStartM, 320, 1e-9, 'inicio de frenada');
});

test('cornerMetrics: el gas solo se abre si se mantiene 0,2 s', () => {
  const vuelta = crearVuelta();
  for (let i = 0; i < N; i++) {
    const d = i * PASO;
    vuelta.throttle[i] = d >= 340 && d < 400 ? 0 : 1;
  }
  vuelta.throttle[175] = 1; // 350 m: un pico aislado
  casi(cornerMetrics(vuelta, curvasBase(), LARGO)[0].throttleOnM, 400, 1e-9, 'gas a fondo a partir de 400 m');
});

test('cornerMetrics: la velocidad mínima usa la media móvil de 3 puntos', () => {
  const vuelta = crearVuelta();
  vuelta.speed.fill(200);
  vuelta.speed[170] = 50; // 340 m: un pico de 50 rodeado de 200
  casi(cornerMetrics(vuelta, curvasBase(), LARGO)[0].minSpeedKmh, 150, 1e-6, 'media de 200, 50 y 200');
});

test('cornerMetrics: funciona sin pct, derivando las distancias', () => {
  const m = cornerMetrics(crearVuelta({ conPct: false }), curvasBase(), LARGO);
  casi(m[0].brakeStartM, 300, 1e-9, 'inicio de frenada');
  casi(m[0].throttleOnM, 360, 1e-9, 'apertura de gas');
});

// ---------- compareCorners ----------

test('compareCorners: diferencias lap − ref en frenada, vértice y gas', () => {
  const ref = crearVuelta();
  const lenta = crearVuelta({ frenadaDesde: 280, velocidadVertice: 70, gasDesde: 372 });
  const cmp = compareCorners(lenta, ref, curvasBase(), LARGO);
  eq(cmp.length, 2, 'dos curvas');
  const t1 = cmp[0];
  casi(t1.brakeDiffM, -20, 1e-9, 'frena 20 m antes');
  casi(t1.minSpeedDiffKmh, -10, 1e-9, '10 km/h más lento');
  casi(t1.throttleDiffM, 12, 1e-9, 'abre gas 12 m más tarde');
  eq(t1.valid, true, 'válida');
  casi(t1.lossS, 0, 1e-6, 'sin pérdida: los tiempos son iguales');
});

test('compareCorners: la pérdida es la variación del delta en la ventana', () => {
  const ref = crearVuelta();
  const lenta = crearVuelta({
    extras: [
      { sFrom: 300, sTo: 540, addS: 0.4 },
      { sFrom: 700, sTo: 1000, addS: 0.4 }
    ]
  });
  const cmp = compareCorners(lenta, ref, curvasBase(), LARGO);
  casi(cmp[0].lossS, 0.4, 1e-4, 'curva 1: 0,4 s');
  casi(cmp[1].lossS, 0.4, 1e-4, 'curva 2 cruzando la meta: 0,4 s');
});

test('compareCorners: una vuelta no válida se marca en cada fila', () => {
  const ref = crearVuelta();
  const mala = crearVuelta();
  mala.valid = false;
  const cmp = compareCorners(mala, ref, curvasBase(), LARGO);
  ok(cmp.every((fila) => fila.valid === false), 'todas inválidas');
});

// ---------- lossBreakdown: curvas + rectas = total ----------

test('lossBreakdown: curvas más rectas cuadran con la diferencia total (< 1 ms)', () => {
  const ref = crearVuelta();
  const lenta = crearVuelta({
    extras: [
      { sFrom: 300, sTo: 540, addS: 0.4 },
      { sFrom: 700, sTo: 1000, addS: 0.4 }
    ]
  });
  const desglose = lossBreakdown(lenta, ref, curvasBase(), LARGO);
  eq(desglose.corners.length, 2, 'dos curvas');
  casi(desglose.corners[0].lossS, 0.4, 1e-4, 'pérdida de la curva 1');
  casi(desglose.corners[1].lossS, 0.4, 1e-4, 'pérdida de la curva 2');
  eq(desglose.straights.length, 2, 'dos tramos de recta');
  casi(desglose.cornerLossS + desglose.straightLossS, desglose.totalLossS, 1e-9, 'suma interna');
  casi(desglose.totalLossS, lenta.timeS - ref.timeS, 0.001, 'cuadra con la diferencia de la vuelta');
  casi(desglose.lapDeltaS, lenta.timeS - ref.timeS, 1e-9, 'delta de vuelta');
});

test('lossBreakdown: sin datos devuelve el objeto vacío', () => {
  const vacio = lossBreakdown(null, null, curvasBase(), LARGO);
  eq(vacio.corners.length, 0, 'sin curvas');
  eq(vacio.straights.length, 0, 'sin rectas');
  eq(vacio.totalLossS, 0, 'cero');
});

// ---------- compareWithGuide ----------

test('compareWithGuide: marcha y frenada medidas contra la guía', () => {
  const vuelta = crearVuelta();
  const m = cornerMetrics(vuelta, curvasBase(), LARGO);
  const guia = compareWithGuide(m, curvasBase());
  eq(guia.length, 2, 'dos curvas');
  eq(guia[0].gearDiff, 0, 'misma marcha');
  casi(guia[0].brakeVsGuideM, 0, 1e-9, 'misma frenada');
  eq(guia[1].brakeVsGuideM, null, 'la guía no frena en la curva 2');
});

test('compareWithGuide: detecta marcha más corta y frenada más tarde', () => {
  const vuelta = crearVuelta();
  const m = cornerMetrics(vuelta, curvasBase(), LARGO);
  const guiaDatos = curvasBase();
  guiaDatos[0].gear = 3;
  guiaDatos[0].brake.sFrom = 290;
  const guia = compareWithGuide(m, guiaDatos);
  eq(guia[0].gearDiff, -1, 'una marcha más corta');
  casi(guia[0].brakeVsGuideM, 10, 1e-9, 'frena 10 m más tarde que la guía');
});

test('compareWithGuide: sin métricas o sin guía devuelve listas vacías o nulos', () => {
  eq(compareWithGuide(null, curvasBase()).length, 0, 'sin métricas');
  eq(compareWithGuide([], null).length, 0, 'sin guía');
  const r = compareWithGuide([{ id: 't9', gearMin: 3, brakeStartM: 10 }], curvasBase());
  eq(r[0].gearDiff, null, 'curva que no está en la guía');
});

// ---------- tipsFor ----------

test('tipsFor: consejos con magnitud y umbral para la curva lenta', () => {
  const ref = crearVuelta();
  const lenta = crearVuelta({ frenadaDesde: 280, velocidadVertice: 70, gasDesde: 372 });
  const cmp = compareCorners(lenta, ref, curvasBase(), LARGO);
  const guiaDatos = curvasBase();
  guiaDatos[0].gear = 3;
  guiaDatos[0].brake.sFrom = 290;
  const guia = compareWithGuide(cornerMetrics(lenta, curvasBase(), LARGO), guiaDatos);
  const tips = tipsFor(cmp, guia);
  eq(tips.length, 2, 'una entrada por curva');
  eq(tips[0].id, 't1', 'id de la curva');
  eq(tips[0].tips.length, 4, 'cuatro consejos');
  eq(tips[0].tips.map((t) => t.kind).join(','), 'brake,speed,throttle,gear', 'orden de los consejos');
  for (const tip of tips[0].tips) {
    ok(Number.isFinite(tip.value), 'magnitud medida');
    ok(Number.isFinite(tip.threshold), 'umbral');
    ok(typeof tip.unit === 'string' && tip.unit.length > 0, 'unidad');
    ok(tip.text.length > 0, 'texto');
  }
  casi(tips[0].tips[0].value, 20, 1e-9, '20 m de frenada');
  eq(tips[0].tips[0].threshold, BRAKE_DIFF_THRESHOLD_M, 'umbral de frenada');
  ok(tips[0].tips[0].text.includes('20 m'), 'el texto lleva la magnitud');
  casi(tips[0].tips[1].value, 10, 1e-9, '10 km/h');
  eq(tips[0].tips[1].threshold, SPEED_DIFF_THRESHOLD_KMH, 'umbral de velocidad');
  casi(tips[0].tips[2].value, 12, 1e-9, '12 m de gas');
  eq(tips[0].tips[2].threshold, THROTTLE_DIFF_THRESHOLD_M, 'umbral de gas');
  casi(tips[0].tips[3].value, 1, 1e-9, 'una marcha');
  eq(tips[0].tips[3].threshold, GEAR_DIFF_THRESHOLD, 'umbral de marcha');
});

test('tipsFor: justo en el umbral no hay consejo', () => {
  const ref = crearVuelta();
  const justa = crearVuelta({ frenadaDesde: 290, velocidadVertice: 77, gasDesde: 370 });
  const cmp = compareCorners(justa, ref, curvasBase(), LARGO);
  const guia = compareWithGuide(cornerMetrics(justa, curvasBase(), LARGO), curvasBase());
  const tips = tipsFor(cmp, guia);
  eq(tips[0].tips.length, 0, 'ni frenada, ni velocidad, ni gas, ni marcha');
});

test('tipsFor: si la vuelta o la referencia no son válidas, no hay consejos', () => {
  const ref = crearVuelta();
  const lenta = crearVuelta({ frenadaDesde: 280, velocidadVertice: 70, gasDesde: 372 });
  const mala = crearVuelta({ frenadaDesde: 280, velocidadVertice: 70, gasDesde: 372 });
  mala.valid = false;
  const cmpMala = compareCorners(mala, ref, curvasBase(), LARGO);
  const tipsMala = tipsFor(cmpMala, compareWithGuide(cornerMetrics(mala, curvasBase(), LARGO), curvasBase()));
  ok(tipsMala.every((fila) => fila.tips.length === 0), 'vuelta no válida');

  const cmpBuena = compareCorners(lenta, ref, curvasBase(), LARGO);
  const guia = compareWithGuide(cornerMetrics(lenta, curvasBase(), LARGO), curvasBase());
  const tipsRef = tipsFor(cmpBuena, guia, { refValid: false });
  ok(tipsRef.every((fila) => fila.tips.length === 0), 'referencia no válida');
});

test('tipsFor: sin comparación no lanza', () => {
  eq(tipsFor(null, null).length, 0, 'null');
  eq(tipsFor([], []).length, 0, 'vacío');
});

// ---------- compareWithReference ----------

function referenciaCompleta() {
  return {
    circuit: 'spa',
    car: 'mx5',
    byLicense: {
      P: { median: 184000, p25: 182700, n: 0 },
      A: { median: 186600, p25: 185300, n: 0 },
      B: { median: 189200, p25: 187900, n: 0 },
      C: { median: 191800, p25: 190500, n: 0 },
      D: { median: 194400, p25: 193100, n: 0 },
      R: { median: 197000, p25: 195700, n: 0 }
    },
    byDivision: {
      '1': { median: 184000, p25: 182700, n: 0 },
      '2': { median: 185300, p25: 184000, n: 0 },
      '3': { median: 186600, p25: 185300, n: 0 },
      '4': { median: 187900, p25: 186600, n: 0 },
      '5': { median: 189200, p25: 187900, n: 0 },
      '6': { median: 190500, p25: 189200, n: 0 },
      '7': { median: 191800, p25: 190500, n: 0 },
      '8': { median: 193100, p25: 191800, n: 0 },
      '9': { median: 194400, p25: 193100, n: 0 },
      '10': { median: 197000, p25: 195700, n: 0 }
    }
  };
}

test('referencia: 3:10 encaja en C y división 6, con 0,8 s para B y 5', () => {
  const cmp = compareWithReference(190000, referenciaCompleta());
  const C = cmp.byLicense.find((r) => r.key === 'C');
  eq(C.current, true, 'licencia C actual');
  eq(cmp.nextLevel.byLicense.key, 'B', 'siguiente licencia B');
  eq(cmp.nextLevel.byLicense.gapMs, 800, 'faltan 800 ms');
  casi(cmp.nextLevel.byLicense.gapS, 0.8, 1e-9, 'faltan 0,8 s');
  const div6 = cmp.byDivision.find((r) => r.key === '6');
  eq(div6.current, true, 'división 6 actual');
  eq(cmp.nextLevel.byDivision.key, '5', 'siguiente división 5');
  eq(cmp.nextLevel.byDivision.gapMs, 800, 'faltan 800 ms');
});

test('referencia: más rápido que todos, en el nivel más alto y sin siguiente', () => {
  const cmp = compareWithReference(183000, referenciaCompleta());
  eq(cmp.byLicense.find((r) => r.key === 'P').current, true, 'licencia P');
  eq(cmp.byDivision.find((r) => r.key === '1').current, true, 'división 1');
  eq(cmp.nextLevel.byLicense, null, 'sin licencia siguiente');
  eq(cmp.nextLevel.byDivision, null, 'sin división siguiente');
});

test('referencia: más lento que todo, el siguiente es el nivel más lento', () => {
  const cmp = compareWithReference(200000, referenciaCompleta());
  ok(cmp.byLicense.every((r) => r.current === false), 'ninguna licencia actual');
  eq(cmp.nextLevel.byLicense.key, 'R', 'objetivo R');
  eq(cmp.nextLevel.byLicense.gapMs, 3000, 'faltan 3 s');
  eq(cmp.nextLevel.byDivision.key, '10', 'objetivo división 10');
  eq(cmp.nextLevel.byDivision.gapMs, 3000, 'faltan 3 s');
});

test('referencia: celdas ausentes quedan a null y no rompen el nivel', () => {
  const parcial = {
    byLicense: { R: { median: 197000, p25: 195700, n: 0 } },
    byDivision: {}
  };
  const cmp = compareWithReference(200000, parcial);
  eq(cmp.byLicense.length, 6, 'seis licencias');
  eq(cmp.byLicense.find((r) => r.key === 'P').median, null, 'P sin datos');
  eq(cmp.byDivision.length, 10, 'diez divisiones');
  ok(cmp.byDivision.every((r) => r.median === null), 'divisiones sin datos');
  eq(cmp.nextLevel.byLicense.key, 'R', 'objetivo R');
  eq(cmp.nextLevel.byDivision, null, 'sin división siguiente');
});

test('referencia: sin entrada o con tiempo no entero devuelve vacío', () => {
  const vacio = compareWithReference(190000, null);
  eq(vacio.byLicense.length, 0, 'sin licencias');
  eq(vacio.byDivision.length, 0, 'sin divisiones');
  eq(vacio.nextLevel, null, 'sin siguiente');
  eq(compareWithReference(190000.5, referenciaCompleta()).byLicense.length, 0, 'tiempo no entero');
  eq(compareWithReference('190000', referenciaCompleta()).byLicense.length, 0, 'tiempo texto');
  eq(compareWithReference(190000, { byLicense: {}, byDivision: {} }).nextLevel, null, 'sin celdas');
});

// ---------- pintado de resultados (opcional, si la página lo ofrece) ----------

export function ejecutarPruebasAnalisis(lista, resumen) {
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
      ? `${resultados.length} pruebas de análisis, todo correcto.`
      : `${resultados.length} pruebas de análisis, ${fallos.length} ${fallos.length === 1 ? 'fallo' : 'fallos'}.`;
  }
  return { total: resultados.length, fallos: fallos.length };
}

if (typeof document !== 'undefined') {
  const lista = document.getElementById('resultados-analisis');
  if (lista) {
    ejecutarPruebasAnalisis(lista, document.getElementById('resumen-analisis'));
  }
}

// Resultado para el resumen global de tests.html. tests.js escucha este
// evento; así los fallos de este módulo cuentan en la cabecera de la página.
function publicarResultado() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function'
    || typeof CustomEvent !== 'function') return;
  const fallos = resultados.filter((r) => !r.ok).length;
  window.dispatchEvent(new CustomEvent('tests-resultado', {
    detail: { modulo: 'analisis', total: resultados.length, fallos }
  }));
}

publicarResultado();
