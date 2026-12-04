// Geometría del circuito: módulo puro, sin DOM y sin imports (testeable desde
// tests.html sin Canvas). Limpieza de la línea central, suavizado Chaikin,
// remuestreo uniforme por longitud de arco, normales, bordes con límite
// anti-pliegues, trazada por offsets y encaje uniforme en pantalla.
// Coordenadas en metros: x hacia el este, y hacia el sur (norte arriba).

export const RS = 4; // m de muestreo interno
export const CHAIKIN_PASOS = 2;
export const MAX_PTOS = 8192;

function esPar(p) {
  return Array.isArray(p) && p.length >= 2
    && typeof p[0] === 'number' && Number.isFinite(p[0])
    && typeof p[1] === 'number' && Number.isFinite(p[1]);
}

// ---------- limpieza ----------

// Quita puntos duplicados y tramos de menos de 1 m. El cierre del anillo es
// implícito: si el último punto repitiera al primero, también fuera.
export function cleanCenterline(points) {
  const limpios = [];
  if (!Array.isArray(points)) return limpios;
  for (const p of points) {
    if (!esPar(p)) continue;
    const prev = limpios[limpios.length - 1];
    if (prev) {
      const dx = p[0] - prev[0];
      const dy = p[1] - prev[1];
      if (dx * dx + dy * dy < 1) continue; // duplicado o tramo < 1 m
    }
    limpios.push([p[0], p[1]]);
  }
  while (limpios.length > 3) {
    const a = limpios[0];
    const b = limpios[limpios.length - 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    if (dx * dx + dy * dy >= 1) break;
    limpios.pop();
  }
  return limpios;
}

// ---------- suavizado ----------

// Chaikin sobre un polígono cerrado (recorte de esquinas 1/4-3/4): nunca
// sobrepasa la envolvente de sus vecinos, así que no crea autointersecciones.
export function chaikin(points, pasos = CHAIKIN_PASOS) {
  if (!Array.isArray(points) || points.length === 0) return [];
  let actuales = points.filter(esPar).map((p) => [p[0], p[1]]);
  const vueltas = Math.max(0, Math.min(6, Math.floor(Number(pasos) || 0)));
  for (let vuelta = 0; vuelta < vueltas; vuelta++) {
    const n = actuales.length;
    if (n < 3) break;
    const salida = new Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = actuales[i];
      const b = actuales[(i + 1) % n];
      salida[i * 2] = [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25];
      salida[i * 2 + 1] = [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75];
    }
    actuales = salida;
  }
  return actuales;
}

// ---------- remuestreo ----------

// Remuestreo uniforme por longitud de arco de un polígono cerrado (cierre
// implícito). Devuelve { pts, s, lengthM }: s[i] = i · espaciado, con lo que
// s → índice es trivial, y lengthM es la longitud real del anillo de entrada.
export function resampleByDistance(points, paso = RS) {
  if (!Array.isArray(points) || points.length < 3) {
    throw new Error('resampleByDistance necesita al menos 3 puntos.');
  }
  const rs = Number(paso);
  if (!Number.isFinite(rs) || rs <= 0) {
    throw new Error('resampleByDistance necesita un paso positivo.');
  }
  const n = points.length;
  const cum = new Array(n + 1);
  cum[0] = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const L = cum[n];
  if (!(L > 0)) throw new Error('resampleByDistance: el anillo mide 0 m.');
  let N = Math.max(3, Math.round(L / rs));
  if (N > MAX_PTOS) N = MAX_PTOS;
  const espaciado = L / N;
  const pts = new Array(N);
  const s = new Array(N);
  pts[0] = [points[0][0], points[0][1]];
  s[0] = 0;
  let seg = 0;
  for (let i = 1; i < N; i++) {
    const objetivo = i * espaciado;
    while (seg < n - 1 && cum[seg + 1] < objetivo) seg++;
    const largo = cum[seg + 1] - cum[seg];
    const f = largo > 0 ? (objetivo - cum[seg]) / largo : 0;
    const a = points[seg];
    const b = points[(seg + 1) % n];
    pts[i] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    s[i] = objetivo;
  }
  return { pts, s, lengthM: L };
}

// ---------- normales y bordes ----------

// Normal izquierda por punto (con envoltura). T = normalize(P[i+1] − P[i−1]),
// L = (T.y, −T.x) en coordenadas de pantalla (y hacia abajo): marchando al
// este, la izquierda queda al norte.
export function leftNormals(pts) {
  const n = pts.length;
  const nrms = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const d = Math.hypot(tx, ty);
    if (d > 1e-12) {
      tx /= d;
      ty /= d;
    } else {
      tx = 1;
      ty = 0;
    }
    nrms[i] = [ty, -tx];
  }
  return nrms;
}

// Cambio angular entre dos direcciones (magnitud, 0..π).
function deltaAngulo(u, v) {
  const dot = u[0] * v[0] + u[1] * v[1];
  const cruz = u[0] * v[1] - u[1] * v[0];
  return Math.atan2(Math.abs(cruz), dot);
}

// Límite de offset por punto (anti-pliegues): en curvas cerradas el borde
// interior se pliega cuando el radio local baja de widthM/2.
// offsetMax[i] = min(widthM/2, 0.9 · RS / max(Δφ[i−1], Δφ[i], 1e-6)).
export function offsetMax(pts, nrms, widthM) {
  const n = pts.length;
  const mitad = widthM / 2;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = nrms[(i - 1 + n) % n];
    const next = nrms[(i + 1) % n];
    const dPrev = deltaAngulo(nrms[i], prev);
    const dNext = deltaAngulo(nrms[i], next);
    const denom = Math.max(dPrev, dNext, 1e-6);
    out[i] = Math.min(mitad, (0.9 * RS) / denom);
  }
  return out;
}

// Desplazamiento lateral por punto: off[i] en metros, positivo hacia la
// izquierda del sentido de marcha (borde izquierdo = +widthM/2). El último
// parámetro (offsetMax) recorta los pliegues; es opcional.
export function offsetPoints(pts, nrms, off, limites) {
  const n = pts.length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const lim = limites ? Math.abs(limites[i]) : Infinity;
    const o = Math.max(-lim, Math.min(lim, Number.isFinite(off[i]) ? off[i] : 0));
    out[i] = [pts[i][0] + nrms[i][0] * o, pts[i][1] + nrms[i][1] * o];
  }
  return out;
}

// ---------- encaje en pantalla ----------

// Encaje uniforme de todos los puntos en [pad, W−pad] × [pad, H−pad]:
// rotación por el eje principal (PCA de la covarianza), escala uniforme y
// traslación al centro. Si la tangente de meta girada apunta a −x, se suma
// π (la meta queda a la izquierda de la vista).
export function fitTransform(pts, startTan, W, H, pad) {
  if (!Array.isArray(pts) || pts.length < 2) {
    throw new Error('fitTransform necesita al menos 2 puntos.');
  }
  const anchoV = Number(W);
  const altoV = Number(H);
  const margen = Math.max(0, Number(pad) || 0);
  if (!Number.isFinite(anchoV) || anchoV <= 2 * margen
    || !Number.isFinite(altoV) || altoV <= 2 * margen) {
    throw new Error('fitTransform: el recuadro es más pequeño que el margen.');
  }
  const n = pts.length;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    const dx = p[0] - mx;
    const dy = p[1] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  let theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  if (Array.isArray(startTan)
    && Number.isFinite(startTan[0]) && Number.isFinite(startTan[1])) {
    const d = Math.hypot(startTan[0], startTan[1]);
    if (d > 1e-12) {
      const tx = startTan[0] / d;
      const ty = startTan[1] / d;
      const rx = tx * Math.cos(theta) + ty * Math.sin(theta);
      if (rx < 0) theta += Math.PI;
    }
  }
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    const qx = p[0] * c + p[1] * sn;
    const qy = -p[0] * sn + p[1] * c;
    if (qx < minX) minX = qx;
    if (qx > maxX) maxX = qx;
    if (qy < minY) minY = qy;
    if (qy > maxY) maxY = qy;
  }
  const ancho = Math.max(maxX - minX, 1e-9);
  const alto = Math.max(maxY - minY, 1e-9);
  let escala = Math.min((anchoV - 2 * margen) / ancho, (altoV - 2 * margen) / alto);
  if (!Number.isFinite(escala) || escala <= 0) escala = 1e-6;
  const dx = anchoV / 2 - escala * (minX + maxX) / 2;
  const dy = altoV / 2 - escala * (minY + maxY) / 2;
  return { angle: theta, scale: escala, dx, dy };
}

// Aplica la vista a un punto del mundo: rotar por −θ alrededor del origen,
// escalar y trasladar. Canvas y SVG usan esta única vista.
export function toScreen(view, x, y) {
  const c = Math.cos(view.angle);
  const sn = Math.sin(view.angle);
  const rx = x * c + y * sn;
  const ry = -x * sn + y * c;
  return [rx * view.scale + view.dx, ry * view.scale + view.dy];
}

// ---------- acceso por s ----------

function normS(track, s) {
  const L = track.lengthM;
  let v = Number(s);
  if (!Number.isFinite(v)) v = 0;
  v = v % L;
  if (v < 0) v += L;
  return v;
}

function idxEnS(track, sNorm) {
  return (sNorm / track.lengthM) * track.pts.length;
}

function interpPar(lista, i0, f) {
  const a = lista[i0];
  const b = lista[(i0 + 1) % lista.length];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

function interpNumero(lista, i0, f) {
  const a = lista[i0];
  const b = lista[(i0 + 1) % lista.length];
  return a + (b - a) * f;
}

function normalEnS(track, idx) {
  const n = track.pts.length;
  const i0 = Math.floor(idx) % n;
  const f = idx - Math.floor(idx);
  const a = track.nrms[i0];
  const b = track.nrms[(i0 + 1) % n];
  let nx = a[0] + (b[0] - a[0]) * f;
  let ny = a[1] + (b[1] - a[1]) * f;
  const d = Math.hypot(nx, ny);
  if (d > 1e-9) {
    nx /= d;
    ny /= d;
  } else {
    nx = a[0];
    ny = a[1];
  }
  return [nx, ny];
}

// Punto de la línea central en la distancia s (metros, envolviendo).
export function pointAtS(track, s) {
  const n = track.pts.length;
  if (n === 0) return [0, 0];
  const idx = idxEnS(track, normS(track, s));
  const i0 = Math.floor(idx) % n;
  return interpPar(track.pts, i0, idx - Math.floor(idx));
}

// Desplazamiento lateral en s: off en metros, positivo a la izquierda del
// sentido de marcha, recortado al límite anti-pliegues interpolado.
// (edgePointAtS es el caso particular off = ±widthM/2.)
export function offsetPointAtS(track, s, off) {
  const n = track.pts.length;
  if (n === 0) return [0, 0];
  const idx = idxEnS(track, normS(track, s));
  const i0 = Math.floor(idx) % n;
  const f = idx - Math.floor(idx);
  const base = interpPar(track.pts, i0, f);
  const nrm = normalEnS(track, idx);
  const lim = Math.abs(interpNumero(track.offsetMax, i0, f));
  const o = Math.max(-lim, Math.min(lim, Number.isFinite(off) ? off : 0));
  return [base[0] + nrm[0] * o, base[1] + nrm[1] * o];
}

// Punto en un borde: side = 'left' (borde izquierdo) o 'right'.
export function edgePointAtS(track, s, side) {
  const off = side === 'left' ? track.widthM / 2 : -track.widthM / 2;
  return offsetPointAtS(track, s, off);
}

// Punto en la trazada (offsets de −1 a 1) en la distancia s.
export function linePointAtS(track, s) {
  if (!Array.isArray(track.linePts) || track.linePts.length === 0) {
    return pointAtS(track, s);
  }
  const M = track.linePts.length;
  const paso = track.stepM > 0 ? track.stepM : track.lengthM / M;
  const idx = normS(track, s) / paso;
  const i0 = Math.floor(idx) % M;
  return interpPar(track.linePts, i0, idx - Math.floor(idx));
}

// ---------- composición ----------

// buildTrack(circuit) compone el pipeline entero y se calcula una sola vez
// por circuito: limpieza → Chaikin → remuestreo a RS → normales → límites →
// bordes → trazada. lengthM es el del dato (el canónico de curvas y zonas).
export function buildTrack(circuit) {
  const g = circuit && circuit.geometry ? circuit.geometry : null;
  if (!g || !Array.isArray(g.points) || g.points.length < 3) {
    throw new Error('buildTrack: el circuito no tiene geometría.');
  }
  const widthM = Number(g.widthM);
  if (!Number.isFinite(widthM) || widthM <= 0) {
    throw new Error('buildTrack: geometry.widthM no es válido.');
  }
  const limpios = cleanCenterline(g.points);
  if (limpios.length < 3) {
    throw new Error('buildTrack: la línea central se queda sin puntos.');
  }
  const suaves = chaikin(limpios, CHAIKIN_PASOS);
  const res = resampleByDistance(suaves, RS);
  const declarado = Number(g.lengthM);
  const lengthM = Number.isFinite(declarado) && declarado > 0 ? declarado : res.lengthM;
  const pts = res.pts;
  const n = pts.length;
  // s se reparametriza al lengthM canónico (el de las curvas y zonas).
  const s = new Array(n);
  for (let i = 0; i < n; i++) s[i] = (i * lengthM) / n;
  const nrms = leftNormals(pts);
  const limites = offsetMax(pts, nrms, widthM);
  const mitad = widthM / 2;
  const left = offsetPoints(pts, nrms, new Array(n).fill(mitad), limites);
  const right = offsetPoints(pts, nrms, new Array(n).fill(-mitad), limites);

  const track = {
    RS,
    lengthM,
    widthM,
    pts,
    nrms,
    left,
    right,
    s,
    offsetMax: limites,
    linePts: null,
    stepM: 0,
    startFinishS: 0
  };

  // Trazada: la muestra k de los datos aplica su offset normalizado en
  // s = k · stepM (MAPA-V2 §1.2). linePts se muestrea aquí sobre la MISMA
  // rejilla del eje (un punto por vértice pts[j], en s = j · lengthM/n) y
  // con la misma fase: el offset de datos se interpola linealmente en s y
  // se aplica sobre el vértice y su normal, no sobre el punto de cuerda.
  // Los vértices de la trazada no heredan así la hundida de la cuerda del
  // eje, y las dos polilíneas no pueden apilar sus sagittas cuando las
  // rejillas de stepM y de RS desfasan (prueba-5 midió hasta
  // widthM/2 + 0,11 m con la rejilla de stepM). Con rejilla y fase
  // compartidas, la distancia eje↔trazada entre muestras es
  // mitad·(forma de cuerda) ≤ mitad, y con offset ±1 sin clamp los
  // vértices de la trazada son literalmente los del borde (left/right):
  // la línea pintada nunca sale del asfalto por construcción.
  const rl = circuit.racingLine;
  if (rl && Number.isFinite(Number(rl.stepM)) && rl.stepM > 0
    && Array.isArray(rl.offsets) && rl.offsets.length > 0) {
    const stepM = rl.stepM;
    const muestras = rl.offsets.length;
    const linePts = new Array(n);
    for (let j = 0; j < n; j++) {
      // Offset de datos en s = j·(lengthM/n), lineal entre las muestras k y
      // k+1; el último tramo se corta en la vuelta, como el cierre de §1.2.
      const sj = (j * lengthM) / n;
      let k = Math.floor(sj / stepM);
      if (k > muestras - 1) k = muestras - 1;
      const f = (sj - k * stepM) / stepM;
      const oa = Number(rl.offsets[k]);
      const ob = Number(rl.offsets[(k + 1) % muestras]);
      const va = Number.isFinite(oa) ? oa : 0;
      const o = va + ((Number.isFinite(ob) ? ob : va) - va) * f;
      // −1 = borde izquierdo, +1 = borde derecho (off positivo = izquierda),
      // recortado por el límite anti-pliegues del vértice (MAPA-V2 §2.5).
      const lim = Math.abs(limites[j]);
      const offM = Math.max(-lim, Math.min(lim, -o * mitad));
      linePts[j] = [pts[j][0] + nrms[j][0] * offM, pts[j][1] + nrms[j][1] * offM];
    }
    track.linePts = linePts;
    // linePointAtS usa stepM como paso entre muestras de linePts: ahora es
    // el paso de la rejilla del eje, no el stepM de los datos (que solo
    // sirve, interpolado, para calcular los offsets de arriba).
    track.stepM = lengthM / n;
  }

  const sf = Number(circuit.startFinishS);
  track.startFinishS = Number.isFinite(sf) && sf >= 0 && sf < lengthM ? sf : 0;
  return track;
}
