// Encaje de una vuelta de iRacing en nuestra línea central de OSM.
// Módulo puro, sin DOM y sin estado: proyecta lat/lon al plano local del
// contrato del mapa (docs/MAPA-V2.md §1.2), construye la línea central con
// la meta en s = 0 y encaja cada muestra por GPS con una ventana local y una
// s que solo avanza.
//
// Las curvas de data/ miden su s desde points[0], mientras que aquí s = 0 cae
// en startFinishS (la meta). Para pasar de una s de curva a la s encajada:
//   sEncajada = (sCurva - circuit.startFinishS + lengthM) % lengthM
// y al revés, sumando startFinishS. Normalmente startFinishS vale 0.
//
// La proyección es EXACTAMENTE la de tools/osm_to_v2.py → proyecta():
//   x = (lon - originLon) · 111320 · cos(originLat · π/180)
//   y = (originLat - lat) · 110574
// x hacia el este e y hacia el sur (norte arriba), en metros. No se redondea:
// el redondeo a 0,1 m es cosa de los datos, no del encaje.

import { buildTrack, pointAtS } from './track-geometry.js';

// Si la mediana del error lateral supera esto, el encaje no es fiable: lo
// más probable es que el .ibt sea de otro trazado del mismo circuito y no se
// deban dar consejos por curva (docs/IBT.md).
export const MATCH_MAX_ERR_M = 25;

// Media ventana de búsqueda por delante de la s anterior, en metros. En un
// cruce como el de Suzuka los dos tramos están a más de 150 m de s, así que
// no se puede saltar al equivocado.
export const MATCH_WINDOW_M = 150;

// Cuánto puede mirar la búsqueda local por detrás de la s anterior. Es poco a
// propósito: en el cruce el otro tramo queda a media vuelta y no entra; y si
// el GPS da un salto atrás, la s se queda donde estaba en vez de perderse.
export const MATCH_BACK_M = 20;

// Tope de muestras por vuelta (B-1 de la revisión de seguridad 6). Las vueltas
// de js/ibt.js no pasan de 50 001 puntos; con más, el resultado sería una
// reserva desproporcionada, así que matchLap lanza un error controlado antes
// de crear los arrays.
export const MATCH_MAX_MUESTRAS = 200000;

// Diferencia de distancia (en metros) dentro de la cual dos proyecciones se
// consideran casi empatadas. Con la s esperada, entre ellas gana la que se
// acerca más a ella; sin ella, gana la más cercana de verdad.
const MATCH_TIE_M = 5;

// Separación mínima de s (metros) para considerar que dos proyecciones casi
// empatadas están en otra parte de la vuelta (un cruce o la meta vista desde
// los dos extremos del anillo) y no en la misma recta.
const MATCH_SALTO_M = 50;

const METROS_GRADO_LON = 111320;
const METROS_GRADO_LAT = 110574;
const DOS_PI = Math.PI * 2;

function numero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function envuelve(s, lengthM) {
  const v = s % lengthM;
  return v < 0 ? v + lengthM : v;
}

function modulo(k, n) {
  return ((k % n) + n) % n;
}

function origenValido(geometry) {
  return geometry !== null && typeof geometry === 'object'
    && numero(geometry.originLat) && geometry.originLat >= -90 && geometry.originLat <= 90
    && numero(geometry.originLon) && geometry.originLon >= -180 && geometry.originLon <= 180;
}

// Proyección equirectangular local a metros. Con lat/lon no válidas devuelve
// {x: NaN, y: NaN} para que el encaje pueda saltarse la muestra; con una
// geometría sin origen lanza, porque sin origen no hay proyección posible.
export function projectLatLon(lat, lon, geometry) {
  if (!origenValido(geometry)) {
    throw new Error('projectLatLon: la geometría no tiene un origen válido.');
  }
  if (!numero(lat) || !numero(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { x: NaN, y: NaN };
  }
  const latRad = (geometry.originLat * Math.PI) / 180;
  const x = (lon - geometry.originLon) * METROS_GRADO_LON * Math.cos(latRad);
  const y = (geometry.originLat - lat) * METROS_GRADO_LAT;
  return { x, y };
}

// Línea central cerrada con s uniforme y s = 0 en la línea de meta.
// Reutiliza buildTrack (limpieza, Chaikin, remuestreo, s canónica) y
// pointAtS para recolocar el origen en startFinishS sin copiar geometría.
// Devuelve { pts, s, lengthM, step, widthM, startFinishS }.
export function buildCenterline(circuit) {
  if (circuit === null || typeof circuit !== 'object' || !circuit.geometry) {
    throw new Error('buildCenterline: el circuito no tiene geometría.');
  }
  const track = buildTrack(circuit);
  const n = track.pts.length;
  const lengthM = track.lengthM;
  if (!Number.isFinite(lengthM) || lengthM <= 0 || n < 3) {
    throw new Error('buildCenterline: la línea central no es válida.');
  }
  const step = lengthM / n;
  const inicio = Number.isFinite(track.startFinishS) ? track.startFinishS : 0;
  const pts = new Array(n);
  const s = new Array(n);
  for (let i = 0; i < n; i++) {
    pts[i] = pointAtS(track, inicio + i * step);
    s[i] = i * step;
  }
  return { pts, s, lengthM, step, widthM: track.widthM, startFinishS: 0 };
}

// Proyecta (x, y) al tramo de la línea central que cae en la ventana
// [uLo, uHi] de s (sin envolver). Devuelve {s, lateral, dist} con la s
// continua, el lateral con signo (+ a la izquierda del sentido de marcha) y
// la distancia euclídea al punto proyectado, o null si no hay tramos.
//
// `esperada` es opcional. En la primera muestra (sin s anterior) se usa para
// desempatar entre proyecciones casi igual de cercanas (a menos de
// MATCH_TIE_M) que caen en otra parte de la vuelta, como el cruce del ocho o
// la meta vista desde los dos extremos del anillo: gana la s más cercana a la
// distancia de iRacing. Sin ella gana siempre la proyección más cercana.
function proyectaEnVentana(center, x, y, uLo, uHi, esperada) {
  const pts = center.pts;
  const n = pts.length;
  const step = center.step;
  // La longitud de la vuelta sale del propio centro: antes se usaba una
  // `lengthM` suelta que no existía en este ámbito (ReferenceError en las
  // pruebas de encaje).
  const lengthM = Number(center.lengthM);
  const kLo = Math.floor(uLo / step);
  const kHi = Math.floor(uHi / step);
  const desempata = numero(esperada);
  const cercania = (s) => (desempata ? Math.abs(s - esperada) : 0);
  let mejor = null;
  const candidatos = desempata ? [] : null;
  for (let k = kLo; k <= kHi; k++) {
    const i = modulo(k, n);
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const largo2 = dx * dx + dy * dy;
    if (!(largo2 > 0)) continue;
    // Recorta el parámetro al trozo del segmento que cae en la ventana.
    const tMin = Math.max(0, (uLo - k * step) / step);
    const tMax = Math.min(1, (uHi - k * step) / step);
    if (tMin > tMax) continue;
    let t = ((x - a[0]) * dx + (y - a[1]) * dy) / largo2;
    if (t < tMin) t = tMin;
    else if (t > tMax) t = tMax;
    const qx = a[0] + dx * t;
    const qy = a[1] + dy * t;
    const ex = x - qx;
    const ey = y - qy;
    const dist = Math.hypot(ex, ey);
    const largo = Math.sqrt(largo2);
    const tx = dx / largo;
    const ty = dy / largo;
    // Normal izquierda = (ty, −tx), igual que leftNormals de track-geometry.
    const dot = ex * ty - ey * tx;
    const candidato = {
      s: k * step + t * step,
      lateral: dot < 0 ? -dist : dist,
      dist
    };
    if (candidatos !== null) {
      candidatos.push(candidato);
    } else if (mejor === null || dist < mejor.dist - 1e-9) {
      mejor = candidato;
    }
  }

  if (candidatos === null) return mejor;
  if (candidatos.length === 0) return null;

  // Primera muestra: primero la proyección más cercana de verdad. Después,
  // entre las que están casi a la misma distancia (MATCH_TIE_M) pero en otra
  // parte de la vuelta —el cruce o la meta vista desde los dos extremos del
  // anillo—, gana la más cercana a la s esperada. No se cambia por unos metros
  // en la misma recta, para no correr la s de la primera muestra.
  let minima = Infinity;
  let masCercana = null;
  for (const c of candidatos) {
    if (c.dist < minima) {
      minima = c.dist;
      masCercana = c;
    }
  }
  let elegido = masCercana;
  const saltoMin = Number.isFinite(lengthM) && lengthM > 0
    ? Math.min(MATCH_SALTO_M, lengthM / 4)
    : MATCH_SALTO_M;
  for (const c of candidatos) {
    if (c.dist > minima + MATCH_TIE_M) continue;
    if (Math.abs(c.s - masCercana.s) < saltoMin) continue;
    if (cercania(c.s) < cercania(elegido.s)) elegido = c;
  }
  return elegido;
}

// Lateral con signo de (x, y) respecto al punto de la central en la s
// continua u. Se usa cuando la s monótona se queda en la anterior.
function lateralEnS(center, u, x, y) {
  const pts = center.pts;
  const n = pts.length;
  const step = center.step;
  const uu = envuelve(u, center.lengthM);
  const indice = uu / step;
  let k = Math.floor(indice);
  const f = indice - k;
  if (k >= n) k = n - 1;
  if (k < 0) k = 0;
  const a = pts[modulo(k, n)];
  const b = pts[(k + 1) % n];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const qx = a[0] + dx * f;
  const qy = a[1] + dy * f;
  const ex = x - qx;
  const ey = y - qy;
  const dist = Math.hypot(ex, ey);
  const largo = Math.hypot(dx, dy);
  if (!(largo > 0)) return dist;
  const dot = ex * (dy / largo) - ey * (dx / largo);
  return dot < 0 ? -dist : dist;
}

function mediana(valores) {
  if (valores.length === 0) return Infinity;
  const orden = valores.slice().sort((a, b) => a - b);
  const mitad = Math.floor(orden.length / 2);
  if (orden.length % 2 === 1) return orden[mitad];
  return (orden[mitad - 1] + orden[mitad]) / 2;
}

// Media circular de las diferencias (s − d) en metros, para que un desfase
// cerca de lengthM no se convierta en una media disparatada.
function mediaCircular(diferencias, lengthM) {
  if (diferencias.length === 0) return 0;
  let coseno = 0;
  let seno = 0;
  for (const d of diferencias) {
    const angulo = (DOS_PI * d) / lengthM;
    coseno += Math.cos(angulo);
    seno += Math.sin(angulo);
  }
  if (coseno === 0 && seno === 0) return 0;
  return (Math.atan2(seno, coseno) * lengthM) / DOS_PI;
}

// Encaja una vuelta en el circuito.
//
// lap es la vuelta de js/ibt.js: dist (metros desde la meta de iRacing) y,
// si existe, lat/lon alineadas. También se acepta pct (0-1) como respaldo de
// dist. Devuelve:
//   s        Float32Array, metros desde NUESTRA meta, en [0, lengthM)
//   lateral  Float32Array, metros con signo (+ a la izquierda), NaN si la
//            muestra no se pudo encajar por GPS
//   offsetM  desfase medio (s − dist) entre la meta de iRacing y la nuestra
//   quality  { medianErrM, maxErrM, matchedPct }
//
// Si la vuelta no trae lat/lon utilizables, s sale de dist + offsetM con
// offsetM = 0 (no hay forma de calibrarlo), lateral queda NaN y matchedPct 0.
// Sin muestras GPS, medianErrM y maxErrM valen Infinity: no se puede medir el
// error y el encaje no debe darse por fiable.
//
// Lanza un error si la vuelta trae más de MATCH_MAX_MUESTRAS muestras
// (200 000): es una API exportada y no debe reservar memoria sin tope (B-1).
export function matchLap(lap, circuit) {
  const center = buildCenterline(circuit);
  const lengthM = center.lengthM;

  const dist = lap !== null && typeof lap === 'object'
    && lap.dist !== null && typeof lap.dist === 'object'
    && typeof lap.dist.length === 'number' ? lap.dist : null;
  const pct = lap !== null && typeof lap === 'object'
    && lap.pct !== null && typeof lap.pct === 'object'
    && typeof lap.pct.length === 'number' ? lap.pct : null;
  const lat = lap !== null && typeof lap === 'object'
    && lap.lat !== null && typeof lap.lat === 'object'
    && typeof lap.lat.length === 'number' ? lap.lat : null;
  const lon = lap !== null && typeof lap === 'object'
    && lap.lon !== null && typeof lap.lon === 'object'
    && typeof lap.lon.length === 'number' ? lap.lon : null;

  let total = 0;
  if (dist !== null) total = dist.length;
  else if (pct !== null) total = pct.length;
  else if (lat !== null) total = lat.length;
  total = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;

  // Antes de reservar nada: una vuelta con más muestras de las previstas no se
  // encaja y se avisa con un error controlado.
  if (total > MATCH_MAX_MUESTRAS) {
    throw new Error(`matchLap: la vuelta trae ${total} muestras y el máximo es ${MATCH_MAX_MUESTRAS}.`);
  }

  const s = new Float32Array(total);
  const lateral = new Float32Array(total);
  for (let i = 0; i < total; i++) lateral[i] = NaN;

  if (total === 0) {
    return {
      s,
      lateral,
      offsetM: 0,
      quality: { medianErrM: Infinity, maxErrM: Infinity, matchedPct: 0 }
    };
  }

  // Distancia de la muestra a la meta de iRacing, en metros.
  const distanciaIracing = (i) => {
    if (dist !== null && i < dist.length) {
      const v = Number(dist[i]);
      if (numero(v)) return v;
    }
    if (pct !== null && i < pct.length) {
      const v = Number(pct[i]);
      if (numero(v)) return v * lengthM;
    }
    return NaN;
  };

  const gps = (i) => {
    if (lat === null || lon === null || i >= lat.length || i >= lon.length) return null;
    const la = Number(lat[i]);
    const lo = Number(lon[i]);
    if (!numero(la) || !numero(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
      return null;
    }
    return [la, lo];
  };

  const diferencias = [];
  let encajadas = 0;
  let uPrevia = NaN;
  let hayPrevia = false;

  for (let i = 0; i < total; i++) {
    const punto = gps(i);
    if (punto === null) continue;
    const p = projectLatLon(punto[0], punto[1], circuit.geometry);
    if (!numero(p.x) || !numero(p.y)) continue;

    let candidato;
    if (!hayPrevia) {
      // Primera muestra: no hay s anterior, así que se busca en toda la pista.
      // Si hay un cruce o la meta aparece por los dos extremos, desempata la
      // distancia de iRacing (pct × longitud con desfase 0): la vuelta empieza
      // donde empieza, no al final del anillo.
      const esperada = distanciaIracing(i);
      candidato = proyectaEnVentana(center, p.x, p.y, 0, lengthM, esperada);
    } else {
      // Búsqueda local acotada hacia delante: el otro tramo de un cruce queda
      // fuera, y la s no puede retroceder más de MATCH_BACK_M.
      candidato = proyectaEnVentana(
        center, p.x, p.y, uPrevia - MATCH_BACK_M, uPrevia + MATCH_WINDOW_M);
    }
    if (candidato === null) continue;

    let u = candidato.s;
    let latM = candidato.lateral;
    if (hayPrevia && u < uPrevia) {
      // La s no retrocede: se queda en la anterior y se recalcula el lateral.
      u = uPrevia;
      latM = lateralEnS(center, u, p.x, p.y);
    }
    uPrevia = u;
    hayPrevia = true;
    const sEncajada = envuelve(u, lengthM);
    s[i] = sEncajada;
    // Float32 puede redondear al entero lengthM justo en la meta: allí 0 es
    // la misma posición y mantiene s dentro de [0, lengthM).
    if (s[i] >= lengthM) s[i] = 0;
    lateral[i] = latM;
    encajadas++;

    const d = distanciaIracing(i);
    if (numero(d)) diferencias.push(s[i] - d);
  }

  const offsetM = mediaCircular(diferencias, lengthM);

  // Muestras sin GPS válido: se rellenan con la distancia de iRacing más el
  // desfase medio. Sin muestras encajadas el desfase es 0.
  for (let i = 0; i < total; i++) {
    if (Number.isFinite(lateral[i])) continue;
    const d = distanciaIracing(i);
    if (!numero(d)) {
      s[i] = 0;
      continue;
    }
    const sRelleno = envuelve(d + offsetM, lengthM);
    s[i] = sRelleno;
    if (s[i] >= lengthM) s[i] = 0;
  }

  const errores = [];
  let maxErrM = 0;
  for (let i = 0; i < total; i++) {
    if (!Number.isFinite(lateral[i])) continue;
    const e = Math.abs(lateral[i]);
    errores.push(e);
    if (e > maxErrM) maxErrM = e;
  }
  if (errores.length === 0) maxErrM = Infinity;
  const medianErrM = mediana(errores);
  const matchedPct = total > 0 ? (encajadas * 100) / total : 0;

  return {
    s,
    lateral,
    offsetM,
    quality: { medianErrM, maxErrM, matchedPct }
  };
}
