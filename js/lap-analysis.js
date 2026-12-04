// Análisis de vueltas .ibt: funciones puras, sin DOM, sin dependencias y sin
// efectos al importar.
//
// Entrada: las Lap de js/ibt.js (docs/IBT.md) y los corners del esquema v2 de
// docs/MAPA-V2.md. Las dos vueltas se alinean por el campo pct (0-1) y no por
// metros absolutos: la distancia recorrida cambia con la trazada, así que dos
// pilotos no pasan por el mismo metro en el mismo punto de la vuelta. Si una
// Lap no trae pct (contrato anterior), se deriva de dist / lengthM.
//
// Precisión del analizador (ampliación del orquestador del 04-12-2026):
// - inicio de frenada: primer punto con brake > 0,05 sostenido 0,1 s;
// - apertura de gas: primer punto tras el vértice con throttle > 0,9 sostenido
//   0,2 s;
// - velocidad mínima con media móvil de 3 puntos (6 m con muestreo de 2 m);
// - pérdida por curva: variación del delta entre la entrada y la salida de la
//   ventana, de modo que curvas más rectas suman la diferencia total de la
//   vuelta (lossBreakdown lo comprueba);
// - cada consejo lleva la magnitud medida y su umbral, y no se aconseja nada
//   si la vuelta o la referencia no son válidas.

export const BRAKE_ON_THRESHOLD = 0.05;
export const BRAKE_SUSTAIN_S = 0.1;
export const THROTTLE_ON_THRESHOLD = 0.9;
export const THROTTLE_SUSTAIN_S = 0.2;
export const SPEED_SMOOTH_POINTS = 3;
export const BRAKE_DIFF_THRESHOLD_M = 10;
export const SPEED_DIFF_THRESHOLD_KMH = 3;
export const THROTTLE_DIFF_THRESHOLD_M = 10;
export const GEAR_DIFF_THRESHOLD = 1;

const LICENCIAS = ['P', 'A', 'B', 'C', 'D', 'R'];
const DIVISIONES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

// ---------- utilidades de muestras ----------

function esMuestras(valor) {
  return valor !== null && typeof valor === 'object' &&
    Number.isInteger(valor.length) && valor.length > 0;
}

function esNumero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function modulo(valor, total) {
  if (!(total > 0)) return 0;
  const r = valor % total;
  return r < 0 ? r + total : r;
}

// Distancia hacia delante desde `desde` hasta `s`, en [0, lengthM).
function relDist(s, desde, lengthM) {
  return modulo(s - desde, lengthM);
}

// Eje pct de una vuelta. Se prefiere lap.pct; si falta, se deriva de
// dist / lengthM (o de la última muestra de dist si no hay lengthM).
function ejePctVuelta(lap, lengthM) {
  if (!lap || !esMuestras(lap.t)) return null;
  const n = lap.t.length;
  if (esMuestras(lap.pct) && lap.pct.length === n) return lap.pct;
  if (esMuestras(lap.dist) && lap.dist.length === n) {
    let total = 0;
    if (esNumero(lengthM) && lengthM > 0) total = lengthM;
    else if (esNumero(lap.lengthM) && lap.lengthM > 0) total = lap.lengthM;
    else total = lap.dist[n - 1];
    if (!(total > 0)) return null;
    const pct = new Float64Array(n);
    for (let i = 0; i < n; i++) pct[i] = lap.dist[i] / total;
    return pct;
  }
  return null;
}

// Interpolación lineal sobre un eje estrictamente creciente.
function interpLineal(xs, ys, x) {
  const n = xs.length;
  if (n === 0) return NaN;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const x0 = xs[lo];
  const x1 = xs[hi];
  if (!(x1 > x0)) return ys[lo];
  const u = (x - x0) / (x1 - x0);
  return ys[lo] + (ys[hi] - ys[lo]) * u;
}

function tEnPct(lap, pct, lengthM) {
  if (!lap || !esMuestras(lap.t)) return NaN;
  const eje = ejePctVuelta(lap, lengthM);
  if (!eje || eje.length !== lap.t.length) return NaN;
  return interpLineal(eje, lap.t, pct);
}

function tiempoVuelta(lap) {
  if (!lap || !esMuestras(lap.t)) return NaN;
  if (esNumero(lap.timeS) && lap.timeS > 0) return lap.timeS;
  return lap.t[lap.t.length - 1];
}

// Tiempo que se tarda en un tramo [sFrom, sTo]. Si el tramo cruza la meta
// (sTo < sFrom), se suma la parte final de la vuelta a la parte inicial.
function tiempoTramo(lap, sFrom, sTo, lengthM) {
  if (!lap || !(lengthM > 0)) return NaN;
  const a = tEnPct(lap, sFrom / lengthM, lengthM);
  // El final de la vuelta vale timeS, no la última muestra: el remuestreo
  // puede acabar un poco antes de la meta y la diferencia debe cuadrar.
  const b = sTo >= lengthM ? tiempoVuelta(lap) : tEnPct(lap, sTo / lengthM, lengthM);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  if (sTo >= sFrom) return b - a;
  const total = tiempoVuelta(lap);
  if (!Number.isFinite(total)) return NaN;
  return total - a + b;
}

function perdidaTramo(lap, ref, sFrom, sTo, lengthM) {
  const a = tiempoTramo(lap, sFrom, sTo, lengthM);
  const b = tiempoTramo(ref, sFrom, sTo, lengthM);
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
}

function diferencia(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
}

function distancias(lap, lengthM) {
  if (!lap) return null;
  if (esMuestras(lap.dist)) return lap.dist;
  if (esMuestras(lap.pct)) {
    let total = 0;
    if (esNumero(lengthM) && lengthM > 0) total = lengthM;
    else if (esNumero(lap.lengthM) && lap.lengthM > 0) total = lap.lengthM;
    if (!(total > 0)) return null;
    const out = new Float64Array(lap.pct.length);
    for (let i = 0; i < out.length; i++) out[i] = lap.pct[i] * total;
    return out;
  }
  return null;
}

// ¿El canal supera `umbral` de forma sostenida al menos `durS` segundos?
// Si la vuelta no trae tiempos, no se puede exigir la duración y basta con el
// punto actual (degradación explícita, nunca una excepción).
function sostenido(valores, tiempos, desde, durS, umbral) {
  if (!esMuestras(valores) || desde < 0 || desde >= valores.length) return false;
  if (!(valores[desde] > umbral)) return false;
  if (!esMuestras(tiempos) || tiempos.length !== valores.length) return true;
  const t0 = tiempos[desde];
  if (!Number.isFinite(t0)) return true;
  const n = valores.length;
  let j = desde;
  for (; j < n && tiempos[j] - t0 < durS; j++) {
    if (!(valores[j] > umbral)) return false;
  }
  return tiempos[n - 1] - t0 >= durS;
}

// Media móvil centrada de `puntos` muestras (con 3 y paso de 2 m son 6 m).
function mediaMovil(valores, puntos) {
  const n = valores.length;
  const out = new Float64Array(n);
  const mitad = Math.floor(puntos / 2);
  for (let i = 0; i < n; i++) {
    let suma = 0;
    let cuenta = 0;
    for (let k = i - mitad; k <= i + mitad; k++) {
      if (k < 0 || k >= n) continue;
      suma += valores[k];
      cuenta += 1;
    }
    out[i] = cuenta > 0 ? suma / cuenta : NaN;
  }
  return out;
}

// ---------- ventana de cada curva ----------

// Metros que la ventana se adelanta a la frenada de la guía. Así entran las
// frenadas reales que empiezan antes que la referencia (un piloto puede
// frenar 20-40 m antes), pero sin invadir la ventana de la curva anterior.
const MARGEN_FRENADA_M = 150;

// Mitad de la recta que llega a la curva: punto medio entre la salida de la
// curva anterior y la entrada de esta. Es también donde acaba la ventana de la
// curva anterior, de modo que las ventanas no se solapan.
function medioRectaAnterior(corners, i, lengthM) {
  const n = corners.length;
  const c = corners[i] || {};
  const prev = corners[(i - 1 + n) % n] || {};
  if (!esNumero(c.sStart) || !esNumero(prev.sEnd)) return 0;
  const desde = modulo(prev.sEnd, lengthM);
  const hasta = modulo(c.sStart, lengthM);
  const avance = relDist(hasta, desde, lengthM);
  return modulo(desde + avance / 2, lengthM);
}

// Punto donde empieza la ventana de la curva. Sin frenada de la guía, la
// entrada de la curva. Con frenada, se adelanta hasta 150 m antes de la
// frenada, salvo que eso invada la ventana anterior: entonces empieza en la
// mitad de la recta (nunca antes).
function inicioVentana(corners, i, lengthM) {
  const c = corners[i] || {};
  const frena = c.brake && c.brake.intensity && c.brake.intensity !== 'none' &&
    esNumero(c.brake.sFrom) && c.brake.sFrom > 0 &&
    esNumero(c.sApex) && c.brake.sFrom < c.sApex;
  const sStart = esNumero(c.sStart) ? c.sStart : 0;
  const base = frena ? Math.min(sStart, c.brake.sFrom) : sStart;
  if (!frena) return modulo(base, lengthM);

  const previo = medioRectaAnterior(corners, i, lengthM);
  const candidato = modulo(c.brake.sFrom - MARGEN_FRENADA_M, lengthM);
  const desdePrevioABase = relDist(modulo(base, lengthM), previo, lengthM);
  const desdePrevioACandidato = relDist(candidato, previo, lengthM);
  // Si la recta no es un tramo razonable (menos de media vuelta y con la base
  // por delante), no se adelanta la ventana: se queda en la entrada de la curva.
  if (!(desdePrevioABase > 0 && desdePrevioABase < lengthM / 2)) {
    return modulo(base, lengthM);
  }
  // Solo se adelanta si el candidato cae dentro de la recta (entre la mitad de
  // la recta y la entrada de la curva).
  if (desdePrevioACandidato > 1e-9 && desdePrevioACandidato <= desdePrevioABase) {
    return candidato;
  }
  return previo;
}

// Regla de la ventana (contrato + ampliación): empieza en la mitad de la recta
// anterior, adelantándose hasta 150 m antes de la frenada de la guía sin
// solapar la ventana previa (ver inicioVentana), y acaba a mitad de camino
// entre sEnd y la entrada de la curva siguiente. La otra mitad de esa recta
// queda libre para el reparto de pérdidas, que así no cuenta dos veces el
// mismo tramo. Las distancias son circulares: la primera curva hereda la
// vuelta desde la meta y la última puede acabar cruzando la línea de meta.
function ventanaCurva(corners, i, lengthM) {
  const n = corners.length;
  const c = corners[i];
  const next = corners[(i + 1) % n];
  const start = inicioVentana(corners, i, lengthM);
  const nextStart = inicioVentana(corners, (i + 1) % n, lengthM);
  const desde = modulo(c.sEnd, lengthM);
  const hasta = modulo(next.sStart, lengthM);
  const avance = hasta >= desde ? hasta - desde : hasta + lengthM - desde;
  let end = modulo(desde + avance / 2, lengthM);
  // Si la frenada de la curva siguiente empieza antes de esa mitad, la ventana
  // termina donde empieza ella para no solaparse.
  const hastaFin = relDist(end, start, lengthM);
  const hastaSiguiente = relDist(nextStart, start, lengthM);
  if (hastaSiguiente > 0 && hastaFin > hastaSiguiente) end = nextStart;
  return { start, end };
}

// Índices de la ventana en orden de marcha, con su distancia relativa al
// inicio. Sirve igual para ventanas que cruzan la meta.
function indicesVentana(dist, start, end, lengthM) {
  const largo = relDist(end, start, lengthM);
  const out = [];
  for (let i = 0; i < dist.length; i++) {
    const rel = relDist(dist[i], start, lengthM);
    if (rel <= largo + 1e-9) out.push({ i, rel });
  }
  out.sort((a, b) => a.rel - b.rel);
  return out;
}

function metricaVacia(id) {
  return {
    id,
    brakeStartM: null,
    brakePeak: null,
    minSpeedKmh: null,
    minSpeedAtM: null,
    throttleOnM: null,
    gearMin: null,
    timeInCornerS: null
  };
}

// ---------- API del contrato ----------

// bestLap(laps) → Lap válida con el timeS más bajo, o null.
export function bestLap(laps) {
  if (!Array.isArray(laps)) return null;
  let mejor = null;
  for (const lap of laps) {
    if (!lap || typeof lap !== 'object') continue;
    if (lap.valid !== true) continue;
    if (!esNumero(lap.timeS) || lap.timeS <= 0) continue;
    if (mejor === null || lap.timeS < mejor.timeS) mejor = lap;
  }
  return mejor;
}

// deltaByDistance(lap, ref) → Float32Array con t(lap) − t(ref) en cada punto
// de ref. La alineación se hace por ref.pct (o por ref.dist / lengthM si la
// referencia no trae pct), interpolando el tiempo de lap en ese pct.
export function deltaByDistance(lap, ref) {
  const eje = ref ? ejePctVuelta(ref) : null;
  if (!lap || !ref || !eje || !esMuestras(ref.t) || ref.t.length !== eje.length) {
    return new Float32Array(0);
  }
  const out = new Float32Array(eje.length);
  for (let i = 0; i < eje.length; i++) {
    const enMeta = eje[i] >= 1 - 1e-9;
    const tLap = enMeta ? tiempoVuelta(lap) : tEnPct(lap, eje[i]);
    const tRef = enMeta ? tiempoVuelta(ref) : ref.t[i];
    out[i] = Number.isFinite(tLap) && Number.isFinite(tRef) ? tLap - tRef : NaN;
  }
  return out;
}

// cornerMetrics(lap, corners, lengthM) → una métrica por curva, en el orden de
// corners. Si la vuelta no trae un canal, sus campos quedan a null.
export function cornerMetrics(lap, corners, lengthM) {
  if (!Array.isArray(corners)) return [];
  if (!lap || !(lengthM > 0)) return corners.map((c) => metricaVacia(c && c.id));

  const dist = distancias(lap, lengthM);
  if (!dist) return corners.map((c) => metricaVacia(c && c.id));
  const n = dist.length;
  // La media móvil de la velocidad se calcula una vez para toda la vuelta.
  const suave = esMuestras(lap.speed) && lap.speed.length === n
    ? mediaMovil(lap.speed, SPEED_SMOOTH_POINTS)
    : null;

  return corners.map((c, i) => {
    const metrica = metricaVacia(c && c.id);
    if (!c || !esNumero(c.sApex)) return metrica;

    const win = ventanaCurva(corners, i, lengthM);
    const idxs = indicesVentana(dist, win.start, win.end, lengthM);
    if (idxs.length === 0) return metrica;
    const relApex = relDist(c.sApex, win.start, lengthM);

    // Frenada: primer punto con brake > 0,05 sostenido 0,1 s antes del vértice.
    if (esMuestras(lap.brake) && lap.brake.length === n) {
      metrica.brakePeak = 0;
      for (const { i: k, rel } of idxs) {
        if (rel > relApex + 1e-9) break;
        const v = lap.brake[k];
        if (!Number.isFinite(v)) continue;
        if (v > metrica.brakePeak) metrica.brakePeak = v;
        if (metrica.brakeStartM === null && v > BRAKE_ON_THRESHOLD &&
          sostenido(lap.brake, lap.t, k, BRAKE_SUSTAIN_S, BRAKE_ON_THRESHOLD)) {
          metrica.brakeStartM = dist[k];
        }
      }
    }

    // Velocidad mínima con media móvil de 3 puntos (6 m con paso de 2 m).
    if (suave) {
      let minimo = Infinity;
      let posMin = -1;
      for (const { i: k } of idxs) {
        const v = suave[k];
        if (Number.isFinite(v) && v < minimo) {
          minimo = v;
          posMin = k;
        }
      }
      if (posMin >= 0) {
        metrica.minSpeedKmh = minimo;
        metrica.minSpeedAtM = dist[posMin];
      }
    }

    // Apertura de gas: primer punto tras el vértice con throttle > 0,9
    // sostenido 0,2 s.
    if (esMuestras(lap.throttle) && lap.throttle.length === n) {
      for (const { i: k, rel } of idxs) {
        if (rel <= relApex + 1e-9) continue;
        if (lap.throttle[k] > THROTTLE_ON_THRESHOLD &&
          sostenido(lap.throttle, lap.t, k, THROTTLE_SUSTAIN_S, THROTTLE_ON_THRESHOLD)) {
          metrica.throttleOnM = dist[k];
          break;
        }
      }
    }

    // Marcha mínima dentro de la ventana (se ignoran 0 y negativas de boxes).
    if (esMuestras(lap.gear) && lap.gear.length === n) {
      for (const { i: k } of idxs) {
        const g = lap.gear[k];
        if (Number.isInteger(g) && g >= 1 && (metrica.gearMin === null || g < metrica.gearMin)) {
          metrica.gearMin = g;
        }
      }
    }

    // Tiempo de la sección de curva: de sStart a sEnd.
    const tiempo = tiempoTramo(lap, c.sStart, c.sEnd, lengthM);
    metrica.timeInCornerS = Number.isFinite(tiempo) ? tiempo : null;

    return metrica;
  });
}

// compareCorners(lap, ref, corners, lengthM) → por curva
// {id, lossS, brakeDiffM, minSpeedDiffKmh, throttleDiffM, valid}. Las
// diferencias son lap − ref: negativas en frenada y velocidad significan que
// lap frena antes o pasa más lento; positiva en gas significa que abre más
// tarde. Valid es falso si alguna de las dos vueltas no es válida.
export function compareCorners(lap, ref, corners, lengthM) {
  if (!Array.isArray(corners)) return [];
  const mLap = cornerMetrics(lap, corners, lengthM);
  const mRef = cornerMetrics(ref, corners, lengthM);
  const porId = new Map(mRef.map((m) => [m.id, m]));
  const validas = !!lap && !!ref && lap.valid !== false && ref.valid !== false;

  return corners.map((c, i) => {
    const id = c && c.id;
    const a = mLap[i] || metricaVacia(id);
    const b = porId.get(id) || metricaVacia(id);
    const win = ventanaCurva(corners, i, lengthM);
    const lossS = perdidaTramo(lap, ref, win.start, win.end, lengthM);
    return {
      id,
      lossS,
      brakeDiffM: diferencia(a.brakeStartM, b.brakeStartM),
      minSpeedDiffKmh: diferencia(a.minSpeedKmh, b.minSpeedKmh),
      throttleDiffM: diferencia(a.throttleOnM, b.throttleOnM),
      valid: validas
    };
  });
}

// compareWithGuide(metrics, corners) → por curva {id, gearDiff, brakeVsGuideM}.
// gearDiff = marcha mínima medida − marcha de la guía (positivo: más larga).
// brakeVsGuideM = inicio de frenada medido − sFrom de la guía (negativo:
// frena antes que la guía). null si falta el dato en cualquiera de los dos.
export function compareWithGuide(metrics, corners) {
  if (!Array.isArray(metrics) || !Array.isArray(corners)) return [];
  const guia = new Map();
  for (const c of corners) {
    if (c && c.id !== undefined) guia.set(c.id, c);
  }
  return metrics.map((m) => {
    const id = m && m.id !== undefined ? m.id : null;
    const c = m ? guia.get(m.id) : null;
    if (!c) return { id, gearDiff: null, brakeVsGuideM: null };
    const gearDiff = Number.isInteger(m.gearMin) && Number.isInteger(c.gear)
      ? m.gearMin - c.gear
      : null;
    const frena = c.brake && c.brake.intensity && c.brake.intensity !== 'none' &&
      esNumero(c.brake.sFrom) && c.brake.sFrom > 0;
    const brakeVsGuideM = frena && Number.isFinite(m.brakeStartM)
      ? m.brakeStartM - c.brake.sFrom
      : null;
    return { id, gearDiff, brakeVsGuideM };
  });
}

// tipsFor(cornerCompare, guideCompare, opciones) → por curva {id, tips}.
// Cada consejo es {kind, text, value, threshold, unit}: text en castellano y
// la magnitud medida con su umbral. Con lapValid/refValid falsos (o con
// valid: false en la fila) no se da ningún consejo.
export function tipsFor(cornerCompare, guideCompare, opciones = {}) {
  if (!Array.isArray(cornerCompare)) return [];
  const guia = new Map();
  if (Array.isArray(guideCompare)) {
    for (const g of guideCompare) {
      if (g && g.id !== undefined) guia.set(g.id, g);
    }
  }
  const validas = opciones.lapValid !== false && opciones.refValid !== false;

  return cornerCompare.map((cc) => {
    const id = cc && cc.id !== undefined ? cc.id : null;
    const tips = [];
    const filaValida = validas && !!cc && cc.valid !== false;

    if (filaValida && Number.isFinite(cc.brakeDiffM) && cc.brakeDiffM < -BRAKE_DIFF_THRESHOLD_M) {
      const valor = Math.round(Math.abs(cc.brakeDiffM));
      tips.push({
        kind: 'brake',
        value: valor,
        threshold: BRAKE_DIFF_THRESHOLD_M,
        unit: 'm',
        text: `Frenas ${valor} m antes que en tu mejor vuelta.`
      });
    }
    if (filaValida && Number.isFinite(cc.minSpeedDiffKmh) &&
      cc.minSpeedDiffKmh < -SPEED_DIFF_THRESHOLD_KMH) {
      const valor = Math.round(Math.abs(cc.minSpeedDiffKmh));
      tips.push({
        kind: 'speed',
        value: valor,
        threshold: SPEED_DIFF_THRESHOLD_KMH,
        unit: 'km/h',
        text: `Pasas ${valor} km/h más lento por el vértice.`
      });
    }
    if (filaValida && Number.isFinite(cc.throttleDiffM) &&
      cc.throttleDiffM > THROTTLE_DIFF_THRESHOLD_M) {
      const valor = Math.round(cc.throttleDiffM);
      tips.push({
        kind: 'throttle',
        value: valor,
        threshold: THROTTLE_DIFF_THRESHOLD_M,
        unit: 'm',
        text: `Abres gas ${valor} m más tarde.`
      });
    }

    const g = guia.get(id);
    if (filaValida && g && Number.isInteger(g.gearDiff) &&
      Math.abs(g.gearDiff) >= GEAR_DIFF_THRESHOLD) {
      const valor = Math.abs(g.gearDiff);
      const texto = g.gearDiff > 0
        ? (valor === 1 ? 'Vas una marcha más larga que la guía.' : `Vas ${valor} marchas más largas que la guía.`)
        : (valor === 1 ? 'Vas una marcha más corta que la guía.' : `Vas ${valor} marchas más cortas que la guía.`);
      tips.push({
        kind: 'gear',
        value: valor,
        threshold: GEAR_DIFF_THRESHOLD,
        unit: 'marchas',
        text: texto
      });
    }

    return { id, tips };
  });
}

// ---------- tiempos de referencia ----------

function filasReferencia(byX, claves, etiqueta) {
  const src = byX && typeof byX === 'object' ? byX : {};
  return claves.map((key) => {
    const celda = src[key];
    // Una celda con mediana 0 (o sin mediana) cuenta como ausente: los
    // tiempos válidos van de 30000 a 600000 ms.
    if (!celda || typeof celda !== 'object' || !Number.isInteger(celda.median) || celda.median <= 0) {
      return { key, label: etiqueta(key), median: null, p25: null, delta: null, n: null, current: false };
    }
    return {
      key,
      label: etiqueta(key),
      median: celda.median,
      p25: Number.isInteger(celda.p25) && celda.p25 > 0 ? celda.p25 : null,
      delta: null,
      n: Number.isInteger(celda.n) ? celda.n : null,
      current: false
    };
  });
}

function nivelDe(rows, lapTimeMs) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].median !== null && lapTimeMs <= rows[i].median) {
      rows[i].current = true;
      return i;
    }
  }
  return -1;
}

// El siguiente paso: si ya encajas en un nivel, el inmediatamente más rápido
// (los tramos más rápidos tienen menos mediana); si no encajas en ninguno, el
// nivel más lento disponible. null si ya estás en el más rápido.
function siguienteNivel(rows, idx, lapTimeMs) {
  let objetivo = null;
  if (idx > 0) {
    // El siguiente más rápido con datos; si hay huecos en las celdas, se
    // salta los niveles sin mediana en vez de rendirse.
    for (let i = idx - 1; i >= 0; i--) {
      if (rows[i].median !== null) {
        objetivo = rows[i];
        break;
      }
    }
  } else if (idx < 0) {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].median !== null) {
        objetivo = rows[i];
        break;
      }
    }
  }
  if (!objetivo || objetivo.median === null) return null;
  const gapMs = lapTimeMs - objetivo.median;
  return {
    key: objetivo.key,
    label: objetivo.label,
    median: objetivo.median,
    gapMs,
    gapS: gapMs / 1000
  };
}

// compareWithReference(lapTimeMs, refTimesForCarTrack) →
// {byLicense, byDivision, nextLevel}. refTimesForCarTrack es la entrada de
// data/reference-times.json de ese circuito y coche (la que devuelve
// findEntry). current marca el nivel en el que encaja tu vuelta, y nextLevel
// da el nivel siguiente con lo que le falta en ms y en segundos.
export function compareWithReference(lapTimeMs, refTimesForCarTrack) {
  const vacio = { byLicense: [], byDivision: [], nextLevel: null };
  if (!Number.isInteger(lapTimeMs) || lapTimeMs <= 0) return vacio;
  if (!refTimesForCarTrack || typeof refTimesForCarTrack !== 'object') return vacio;

  const byLicense = filasReferencia(refTimesForCarTrack.byLicense, LICENCIAS, (k) => k);
  const byDivision = filasReferencia(refTimesForCarTrack.byDivision, DIVISIONES, (k) => `División ${k}`);
  const hayLicencias = byLicense.some((r) => r.median !== null);
  const hayDivisiones = byDivision.some((r) => r.median !== null);
  if (!hayLicencias && !hayDivisiones) return vacio;

  for (const r of byLicense) {
    if (r.median !== null) r.delta = lapTimeMs - r.median;
  }
  for (const r of byDivision) {
    if (r.median !== null) r.delta = lapTimeMs - r.median;
  }

  const idxLicencia = nivelDe(byLicense, lapTimeMs);
  const idxDivision = nivelDe(byDivision, lapTimeMs);

  return {
    byLicense,
    byDivision,
    nextLevel: {
      byLicense: siguienteNivel(byLicense, idxLicencia, lapTimeMs),
      byDivision: siguienteNivel(byDivision, idxDivision, lapTimeMs)
    }
  };
}

// ---------- reparto de pérdidas (curvas + rectas) ----------

function deltaVuelta(lap, ref) {
  const a = tiempoVuelta(lap);
  const b = tiempoVuelta(ref);
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : NaN;
}

// lossBreakdown(lap, ref, corners, lengthM) → reparto completo de la pérdida:
// {corners: [{id, lossS}], straights: [{sFrom, sTo, lossS}], cornerLossS,
//  straightLossS, totalLossS, lapDeltaS}. Las ventanas de curva y las rectas
// que quedan entre ellas parten la vuelta entera, así que la suma de pérdidas
// coincide con lap.timeS − ref.timeS (la página puede comprobarlo en tests).
export function lossBreakdown(lap, ref, corners, lengthM) {
  const vacio = {
    corners: [],
    straights: [],
    cornerLossS: 0,
    straightLossS: 0,
    totalLossS: 0,
    lapDeltaS: NaN
  };
  if (!Array.isArray(corners) || corners.length === 0) return vacio;
  if (!lap || !ref || !(lengthM > 0)) return vacio;

  const ventanas = corners.map((c, i) => ventanaCurva(corners, i, lengthM));
  const bordes = [0, lengthM];
  for (const w of ventanas) {
    bordes.push(modulo(w.start, lengthM));
    bordes.push(modulo(w.end, lengthM));
  }
  bordes.sort((a, b) => a - b);
  const unicos = [];
  for (const b of bordes) {
    if (unicos.length === 0 || b - unicos[unicos.length - 1] > 1e-9) unicos.push(b);
  }
  if (unicos.length < 2) return vacio;
  unicos[0] = 0;
  unicos[unicos.length - 1] = lengthM;

  const perdidas = new Map();
  for (let i = 0; i < ventanas.length; i++) perdidas.set(i, 0);
  const rectas = [];
  let sumaCurvas = 0;
  let sumaRectas = 0;

  for (let k = 0; k < unicos.length - 1; k++) {
    const a = unicos[k];
    const b = unicos[k + 1];
    if (!(b > a)) continue;
    const perdida = perdidaTramo(lap, ref, a, b, lengthM);
    const valor = Number.isFinite(perdida) ? perdida : 0;
    const medio = a + (b - a) / 2;
    let duena = -1;
    for (let i = 0; i < ventanas.length; i++) {
      const w = ventanas[i];
      const largo = relDist(w.end, w.start, lengthM);
      if (relDist(medio, w.start, lengthM) <= largo + 1e-9) {
        duena = i;
        break;
      }
    }
    if (duena >= 0) {
      perdidas.set(duena, perdidas.get(duena) + valor);
      sumaCurvas += valor;
    } else {
      rectas.push({ sFrom: a, sTo: b, lossS: valor });
      sumaRectas += valor;
    }
  }

  return {
    corners: corners.map((c, i) => ({ id: c.id, lossS: perdidas.get(i) })),
    straights: rectas,
    cornerLossS: sumaCurvas,
    straightLossS: sumaRectas,
    totalLossS: sumaCurvas + sumaRectas,
    lapDeltaS: deltaVuelta(lap, ref)
  };
}
