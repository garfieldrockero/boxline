// Mapa del circuito v2 (híbrido Canvas + SVG): los dos canvas estáticos los
// pone el HTML dentro de #mapa (.track-canvas--base y --anim); aquí se leen,
// se pinta la base y el coche en Canvas y se crea encima un único SVG con los
// marcadores de curva (coordenadas en px reales, sin viewBox, sin <title>).
// La API pública del mapa sigue siendo { select, setLayer }; además exporta
// los ayudantes puros de la insignia, de la colocación de etiquetas, del
// toque, de la proporción de la figura, de la vista con zoom y de la leyenda
// para tests.html.
//
// Zoom (vista con escala z y desplazamiento): z de 1 a 8. La vista se guarda
// como { z, ox, oy } sobre el encaje sin zoom: un punto de pantalla q del
// encaje base se pinta en C + z·(q − C) + (ox, oy), con C el centro del
// canvas. Así el zoom y el arrastre se aplican igual al Canvas, al SVG y al
// coche, y las funciones puras de abajo no necesitan conocer el ángulo.

import { h, s } from './dom.js';
import { etiquetaCurva, nombreConNumero } from './corner-label.js';
import { showStatus } from './ui.js';
import { buildTrack, fitTransform, pointAtS, edgePointAtS, linePointAtS, toScreen } from './track-geometry.js';
import { readPalette, paintBase, paintCar, rgba, DURACION_DIBUJO_MS } from './track-canvas.js';

const DURACION_VUELTA = 24000; // ms de animación por vuelta
const PAD_VISTA = 48; // px de aire del encaje alrededor del trazado
// Proporción ancho/alto de la figura (--map-ratio). El recuadro fijo 4:3
// dejaba media caja vacía en circuitos anchos como Suzuka: se acota para no
// pasar de un mapa muy apaisado (los marcadores quedarían apiñados) ni a una
// caja más alta que ancha (el trazado ya se gira para quedar horizontal).
const RATIO_MIN = 1.1;
const RATIO_MAX = 2.2;

// Zoom del mapa: z en [1, 8]. La vista normalizada { z, ox, oy } desplaza el
// centro del encaje sin zoom (ox, oy en px) y escala alrededor del centro del
// canvas. Al menos una fracción del recuadro del trazado queda siempre dentro
// de la vista (limitarVista): no se puede perder la pista del todo.
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;
const ZOOM_PASO = 1.25; // cada pulsación de + o −, y cada muesca de rueda
const FRACCION_VISTA_MINIMA = 0.25; // parte del recuadro base que sigue visible
const DURACION_ZOOM_MS = 250; // transición al acercar a una curva o al resetear
const MARGEN_ZOOM_CURVA = 36; // px alrededor de la ventana de la curva
const UMBRAL_ARRASTRE = 4; // px de movimiento antes de considerar que se arrastra

// Insignia del número de curva (A1 de ux-5): un rectángulo redondeado que
// crece con el rótulo en vez de un disco fijo. El alto es fijo y el rx es la
// mitad del alto, así que un solo dígito sigue pareciendo un círculo.
const ALTO_INSIGNIA = 22;
const RADIO_INSIGNIA = ALTO_INSIGNIA / 2;
const ANCHO_MINIMO_INSIGNIA = 22;
// Modo compacto (decisión de la persona, 05-12-2026): en pantallas estrechas
// o cuando las etiquetas con nombre no caben, la insignia se queda en el
// número y no tapa la pista. 24×24 px de diana visible; la zona de toque real
// sigue siendo el círculo invisible de 44 px (.corner-hit). No se agranda la
// insignia a lo bruto.
const ALTO_INSIGNIA_COMPACTA = 24;
const ANCHO_MINIMO_INSIGNIA_COMPACTA = 24;
const UMBRAL_ANCHO_COMPACTO = 640; // px CSS de ancho del mapa sin zoom
// Superficie de las insignias con nombre sobre el área del mapa (ux-14, A-2):
// por encima del 30 % el mapa se pasa a compacto. Antes bastaba una etiqueta
// desplazada, y en escritorio una sola horquilla apretada quitaba todos los
// nombres; ahora el disparador es solo el ancho o esta proporción.
const FRACCION_MAXIMA_INSIGNIAS = 0.30;
// Rótulo del número (B-2 de ux-14): 12 px en el mapa normal y 13 px en modo
// compacto, donde la insignia mide 24 px y hay margen. Se fija en cada
// reposición según el modo, no al crear el marcador.
const FUENTE_NUMERO = 12;
const FUENTE_NUMERO_COMPACTA = 13;
const RELLENO_INSIGNIA = 6; // px de relleno a cada lado del texto
const PX_POR_CARACTER = 7.5; // estimación si getComputedTextLength no sirve
const PX_MIN_PAR = 30; // suelo de separación entre centros de insignias
const UMBRAL_TOQUE = 30; // px de pantalla para elegir la curva más cercana
// Etiqueta de la insignia: «número + nombre», recortado a 22 caracteres con
// «…». La política de cuándo se muestra el nombre vive en colocarEtiquetas:
// con sitio se ven todas; en modo compacto solo el número, salvo la curva
// seleccionada o enfocada, que conserva su nombre. El nombre completo sigue
// en la aria-label y en el title del marcador.
const MAX_NOMBRE_INSIGNIA = 22;
const GAP_ETIQUETA = 4;
// D1: margen mínimo entre la etiqueta y el borde del área del mapa. La figura
// recorta lo que se sale, así que la etiqueta entera tiene que caber siempre
// dentro.
const MARGEN_INSIGNIA = 6;

// Colocación de etiquetas (función pura colocarEtiquetas): 8 direcciones
// alrededor del punto de la curva, primero la de fuera (según la dirección
// exterior real), y distancias crecientes. La distancia base va del punto de
// la curva al borde de la etiqueta en la dirección elegida; por encima de ella
// se dibuja una guía.
const DISTANCIA_BASE = 18; // px del punto de la curva al borde de la etiqueta
const PASOS_DISTANCIA = [1, 1.5, 2, 3, 4]; // multiplicadores de la distancia base
const SEPARACION_ETIQUETAS = 2; // px mínimos entre dos etiquetas
const PASO_REJILLA = 8; // px de la rejilla de reserva si no cabe en ningún lado
// Orden canónico de las 8 direcciones (arriba y luego en sentido horario), para
// que la colocación sea determinista con cualquier empate.
const DIRECCIONES_ETIQUETA = [
  [0, -1],
  [Math.SQRT1_2, -Math.SQRT1_2],
  [1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [0, 1],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, -Math.SQRT1_2]
];

function apiVacia() {
  return {
    select() {},
    setLayer() {},
    setCursors() {},
    setDeltaTrace() {},
    zoomTo() {},
    resetZoom() {}
  };
}

// UX A1: el aviso del mapa no puede quedarse solo en #estado (en el analizador
// queda a media página). Si la figura trae su propio párrafo de estado, se
// escribe ahí también. Se oculta cuando el mapa se monta bien para no dejar
// un mensaje de espera sobre un mapa que ya está dibujado.
function escribirAvisoFigura(container, mensaje) {
  if (!(container instanceof Element)) return;
  const aviso = container.querySelector('.track-map-figure__status');
  if (!(aviso instanceof HTMLElement)) return;
  aviso.textContent = mensaje;
  aviso.hidden = false;
}

function limpiarAvisoFigura(container) {
  if (!(container instanceof Element)) return;
  const aviso = container.querySelector('.track-map-figure__status');
  if (!(aviso instanceof HTMLElement)) return;
  aviso.textContent = '';
  aviso.hidden = true;
}

function falloMapa(container, mensaje) {
  showStatus(mensaje, 'error');
  escribirAvisoFigura(container, mensaje);
}

// Lista de números: array normal o Float32Array/Float64Array del encaje.
// (Array.isArray no reconoce las vistas tipadas que devuelve track-match.)
function esListaNumeros(valor) {
  if (Array.isArray(valor)) return true;
  return typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(valor)
    && !(typeof DataView !== 'undefined' && valor instanceof DataView);
}

// Estilo de cada cursor de vuelta (analizador). La forma (trazo del halo) y
// el color de datos distinguen las vueltas; el número va en la lista HTML.
const ESTILOS_CURSOR = {
  ref: { clase: 'ref', color: 'car', radio: 4, dash: [] },
  a: { clase: 'a', color: 'brakeMid', radio: 3.5, dash: [5, 3] },
  b: { clase: 'b', color: 'gas', radio: 3.5, dash: [2, 3] },
  c: { clase: 'c', color: 'brakeHard', radio: 3.5, dash: [8, 3, 2, 3] }
};

// Todos los puntos que encaja el mapa: la línea central y los dos bordes.
// Es la misma lista que ve fitTransform, para que la proporción de la figura
// y el encaje hablen del mismo bbox.
function puntosDelTrazado(track) {
  const todos = [];
  for (const arr of [track.pts, track.left, track.right]) {
    for (const p of arr) todos.push(p);
  }
  return todos;
}

// Proporción ancho/alto del recuadro que necesita el trazado: bbox del
// trazado girado con el mismo ángulo que usa el encaje (eje principal por
// PCA; el giro de π de la tangente de meta no cambia el bbox) más el mismo
// margen a cada lado (PAD_VISTA en la web). Función pura: sin DOM, sin
// estado, y devuelve el valor ya acotado a [RATIO_MIN, RATIO_MAX]. Sin dos
// puntos válidos devuelve 1 (sin información).
export function proporcionMapa(pts, pad = 0) {
  const lista = [];
  if (Array.isArray(pts)) {
    for (const p of pts) {
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
        lista.push([p[0], p[1]]);
      }
    }
  }
  if (lista.length < 2) return 1;

  let mx = 0;
  let my = 0;
  for (const p of lista) {
    mx += p[0];
    my += p[1];
  }
  mx /= lista.length;
  my /= lista.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of lista) {
    const dx = p[0] - mx;
    const dy = p[1] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  // Mismo ángulo inicial que fitTransform; allí solo se le suma π según la
  // tangente de meta, y eso deja el bbox igual.
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const c = Math.cos(theta);
  const sn = Math.sin(theta);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of lista) {
    const qx = p[0] * c + p[1] * sn;
    const qy = -p[0] * sn + p[1] * c;
    if (qx < minX) minX = qx;
    if (qx > maxX) maxX = qx;
    if (qy < minY) minY = qy;
    if (qy > maxY) maxY = qy;
  }
  const ancho = maxX - minX;
  const alto = maxY - minY;
  const margen = Number.isFinite(pad) && pad > 0 ? pad : 0;
  // El encaje deja `margen` a cada lado, así que el recuadro completo mide
  // bbox + 2·margen en los dos ejes.
  const anchoCaja = ancho + 2 * margen;
  const altoCaja = alto + 2 * margen;
  if (!(anchoCaja > 0) || !(altoCaja > 0)) return 1;
  const r = anchoCaja / altoCaja;
  if (!Number.isFinite(r)) return 1;
  return Math.min(RATIO_MAX, Math.max(RATIO_MIN, r));
}

// ---------- vista con zoom (funciones puras) ----------

// Vista normalizada del zoom: { z, ox, oy }. El encaje sin zoom pinta un
// punto q en C + z·(q − C) + (ox, oy), con C el centro del canvas. limitarVista
// acota z a [1, 8] y el desplazamiento para que al menos una fracción del
// recuadro base (el que ocupa el trazado entero) siga dentro de la vista: la
// pista no puede desaparecer del todo por arrastrar. Función pura.
export function limitarVista(vista, ancho, alto) {
  const W = Number(ancho);
  const H = Number(alto);
  const anchoV = Number.isFinite(W) && W > 0 ? W : 1;
  const altoV = Number.isFinite(H) && H > 0 ? H : 1;
  const v = vista && typeof vista === 'object' ? vista : {};
  const zNum = Number(v.z);
  const z = Number.isFinite(zNum)
    ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zNum))
    : ZOOM_MIN;
  // El recuadro base transformado mide z·W × z·H y queda centrado en
  // C + (ox, oy). Se permite desplazarlo hasta dejar visible la fracción
  // mínima en cada eje: |ox| ≤ z·W/2 + W·(1/2 − fracción).
  const extraW = anchoV * (0.5 - FRACCION_VISTA_MINIMA);
  const extraH = altoV * (0.5 - FRACCION_VISTA_MINIMA);
  const maxOx = (z * anchoV) / 2 + extraW;
  const maxOy = (z * altoV) / 2 + extraH;
  const oxNum = Number(v.ox);
  const oyNum = Number(v.oy);
  const ox = Number.isFinite(oxNum) ? Math.max(-maxOx, Math.min(maxOx, oxNum)) : 0;
  const oy = Number.isFinite(oyNum) ? Math.max(-maxOy, Math.min(maxOy, oyNum)) : 0;
  return { z, ox, oy };
}

// Lee un punto del rango: acepta { s, x, y } y también [x, y, s].
function puntoDeRango(p) {
  if (Array.isArray(p)) {
    return { s: Number(p[2]), x: Number(p[0]), y: Number(p[1]) };
  }
  if (p && typeof p === 'object') {
    return { s: Number(p.s), x: Number(p.x), y: Number(p.y) };
  }
  return null;
}

// Vista que encuadra el tramo [sFrom, sTo] con margen. `puntos` son puntos
// del encaje SIN zoom (px de pantalla) con su s: {s, x, y} (o [x, y, s]).
// Devuelve una vista normalizada { z, ox, oy } ya acotada por limitarVista:
// z en [1, 8] y el centro del tramo en el centro del canvas cuando cabe. Sin
// puntos válidos en el rango devuelve la vista entera (z = 1).
export function vistaParaRango(puntos, sFrom, sTo, ancho, alto, margen) {
  const base = { z: 1, ox: 0, oy: 0 };
  const W = Number(ancho);
  const H = Number(alto);
  const anchoV = Number.isFinite(W) && W > 0 ? W : 1;
  const altoV = Number.isFinite(H) && H > 0 ? H : 1;
  const desde = Number(sFrom);
  const hasta = Number(sTo);
  if (!(Number.isFinite(desde) && Number.isFinite(hasta) && hasta > desde)) return base;
  const m = Number(margen);
  const margenV = Number.isFinite(m) && m > 0 ? m : 0;
  const disponibleW = Math.max(1, anchoV - 2 * margenV);
  const disponibleH = Math.max(1, altoV - 2 * margenV);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let encontrados = 0;
  for (const crudo of Array.isArray(puntos) ? puntos : []) {
    const p = puntoDeRango(crudo);
    if (!p) continue;
    if (!Number.isFinite(p.s) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.s < desde || p.s > hasta) continue;
    encontrados += 1;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (encontrados === 0) return base;
  const anchoTramo = Math.max(1, maxX - minX);
  const altoTramo = Math.max(1, maxY - minY);
  const zBruto = Math.min(disponibleW / anchoTramo, disponibleH / altoTramo, ZOOM_MAX);
  const z = Math.max(ZOOM_MIN, zBruto);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return limitarVista({
    z,
    ox: -z * (cx - anchoV / 2),
    oy: -z * (cy - altoV / 2)
  }, anchoV, altoV);
}

// Escribe en la figura la proporción del trazado (--map-ratio) para que el
// CSS dimensione el recuadro antes del primer encaje. Se hace con CSSOM
// (style.setProperty), que la CSP permite: no se pone ningún atributo de
// estilo en el marcado.
function fijarProporcion(container, track) {
  if (!(container instanceof Element)) return;
  const r = proporcionMapa(puntosDelTrazado(track), PAD_VISTA);
  container.style.setProperty('--map-ratio', String(r));
}

// Ancho de la insignia a partir del rótulo. `medir` es una función que
// devuelve la longitud real del texto (getComputedTextLength) o cualquier
// cosa; si no existe, falla o da 0, se estima a 7,5 px por carácter. El
// ancho nunca baja del mínimo (22 px normal, 24 px en modo compacto) y suma
// 12 px de relleno.
export function anchoInsignia(texto, medir, minimo = ANCHO_MINIMO_INSIGNIA) {
  const etiqueta = texto === null || texto === undefined ? '' : String(texto);
  const suelo = Number.isFinite(minimo) && minimo > 0 ? minimo : ANCHO_MINIMO_INSIGNIA;
  let largo = 0;
  if (typeof medir === 'function') {
    try {
      const valor = Number(medir());
      if (Number.isFinite(valor) && valor > 0) largo = valor;
    } catch {
      largo = 0;
    }
  }
  if (!(largo > 0)) largo = etiqueta.length * PX_POR_CARACTER;
  return Math.max(suelo, Math.ceil(largo + 2 * RELLENO_INSIGNIA));
}

// Nombre visible de la insignia: recortado a ~22 caracteres, contando puntos
// de código (no parte un carácter compuesto) y con «…» si no cabe. El nombre
// completo sigue en la aria-label y en el title del marcador. Función pura.
export function nombreInsignia(nombre) {
  const texto = typeof nombre === 'string' ? nombre.trim() : '';
  const caracteres = Array.from(texto);
  if (caracteres.length <= MAX_NOMBRE_INSIGNIA) return texto;
  return `${caracteres.slice(0, MAX_NOMBRE_INSIGNIA - 1).join('').trimEnd()}…`;
}

// Nombre visible de la insignia, sin repetir el número: en los óvalos el
// nombre ya es «Curva 1» o «Curvas 1 y 2» y la insignia ya pinta el número
// delante, así que solo se muestra ese número (ux-13, N-2). El nombre
// accesible completo sigue en la aria-label y en el title del marcador.
// Cuándo se enseña este nombre (modo compacto, curva seleccionada) lo decide
// colocarEtiquetas.
function nombreEnInsignia(nombre) {
  if (nombreConNumero(nombre)) return '';
  return nombreInsignia(nombre);
}

// Separación mínima entre dos insignias: semiancho A + semiancho B + 4 px.
// Se mantiene el suelo de 30 px para no apretar más que antes las curvas de
// un solo dígito.
export function separacionMinima(anchoA, anchoB) {
  const a = Number.isFinite(anchoA) && anchoA > 0 ? anchoA : ANCHO_MINIMO_INSIGNIA;
  const b = Number.isFinite(anchoB) && anchoB > 0 ? anchoB : ANCHO_MINIMO_INSIGNIA;
  return Math.max(PX_MIN_PAR, a / 2 + b / 2 + 4);
}

// ---------- colocación de etiquetas (función pura) ----------

// Ancho medido de un texto o 0 si la medida no es válida. Se separa para que
// un `medir` que lance no rompa la colocación.
function medirAncho(texto, medir) {
  if (typeof medir !== 'function') return 0;
  try {
    const valor = Number(medir(texto));
    return Number.isFinite(valor) && valor > 0 ? valor : 0;
  } catch {
    return 0;
  }
}

// Valor numérico de un número de curva para ordenar («10a» va después de
// «9», y «1-2» cuenta como 1). Sin dígitos iniciales va al final. Función pura.
function valorNumero(numero) {
  const texto = typeof numero === 'string' ? numero.trim() : '';
  const encontrado = /^([0-9]+)/.exec(texto);
  return encontrado ? Number(encontrado[1]) : Number.POSITIVE_INFINITY;
}

// Las 8 direcciones ordenadas de más a menos alineadas con la dirección
// exterior de la curva. Los empates se rompen por el orden canónico, así que
// el resultado es siempre el mismo. Función pura.
function direccionesOrdenadas(fx, fy) {
  const orden = DIRECCIONES_ETIQUETA.map((dir, i) => ({
    dir,
    punto: dir[0] * fx + dir[1] * fy,
    i
  }));
  orden.sort((a, b) => {
    if (b.punto !== a.punto) return b.punto - a.punto;
    return a.i - b.i;
  });
  return orden.map((entrada) => entrada.dir);
}

// ¿Cabe la etiqueta entera dentro del mapa con el margen de la insignia?
function cabeEnMapa(izquierda, arriba, ancho, alto, mapaW, mapaH) {
  if (!(izquierda >= MARGEN_INSIGNIA)) return false;
  if (!(arriba >= MARGEN_INSIGNIA)) return false;
  if (!(izquierda + ancho <= mapaW - MARGEN_INSIGNIA)) return false;
  if (!(arriba + alto <= mapaH - MARGEN_INSIGNIA)) return false;
  return true;
}

// ¿Choca el rectángulo con alguna etiqueta ya colocada? Se exige además la
// separación mínima entre etiquetas para que no queden pegadas.
function solapaEtiqueta(izquierda, arriba, ancho, alto, colocadas) {
  for (const otra of colocadas) {
    if (izquierda < otra.izquierda + otra.ancho + SEPARACION_ETIQUETAS
      && otra.izquierda < izquierda + ancho + SEPARACION_ETIQUETAS
      && arriba < otra.arriba + otra.alto + SEPARACION_ETIQUETAS
      && otra.arriba < arriba + alto + SEPARACION_ETIQUETAS) {
      return true;
    }
  }
  return false;
}

// ¿El rectángulo tapa el punto de alguna curva? Se usa como preferencia (no
// tapar la trazada en lo posible) antes de aceptar una etiqueta encima.
function cubrePunto(izquierda, arriba, ancho, alto, puntos) {
  for (const punto of puntos) {
    if (punto[0] >= izquierda && punto[0] <= izquierda + ancho
      && punto[1] >= arriba && punto[1] <= arriba + alto) {
      return true;
    }
  }
  return false;
}

// Último recurso si ninguna dirección y distancia deja hueco: se barre una
// rejilla fija desde el margen (determinista) y, si no hay ningún hueco, se
// acota al borde del mapa.
function huecoDeReserva(ancho, alto, mapaW, mapaH, colocadas) {
  const maxX = Math.max(MARGEN_INSIGNIA, mapaW - MARGEN_INSIGNIA - ancho);
  const maxY = Math.max(MARGEN_INSIGNIA, mapaH - MARGEN_INSIGNIA - alto);
  for (let y = MARGEN_INSIGNIA; y <= maxY; y += PASO_REJILLA) {
    for (let x = MARGEN_INSIGNIA; x <= maxX; x += PASO_REJILLA) {
      if (!solapaEtiqueta(x, y, ancho, alto, colocadas)) {
        return { izquierda: x, arriba: y, centroX: x + ancho / 2, centroY: y + alto / 2 };
      }
    }
  }
  const x = Math.min(Math.max(0, MARGEN_INSIGNIA), Math.max(0, mapaW - ancho));
  const y = Math.min(Math.max(0, MARGEN_INSIGNIA), Math.max(0, mapaH - alto));
  return { izquierda: x, arriba: y, centroX: x + ancho / 2, centroY: y + alto / 2 };
}

// Línea guía desde el punto de la curva hasta el borde de su etiqueta. Solo
// hay guía cuando el borde de la etiqueta queda a más de DISTANCIA_BASE del
// punto (es decir, cuando hizo falta alejarla). Devuelve {x1, y1, x2, y2} o
// null. Función pura.
function guiaEtiqueta(curva, colocada) {
  // Si el punto quedó dentro del rectángulo (solo posible en la reserva), no
  // hay guía: no habría borde al que unir.
  if (curva.x > colocada.izquierda && curva.x < colocada.izquierda + curva.ancho
    && curva.y > colocada.arriba && curva.y < colocada.arriba + curva.alto) {
    return null;
  }
  const vx = curva.x - colocada.centroX;
  const vy = curva.y - colocada.centroY;
  const largo = Math.hypot(vx, vy);
  if (!(largo > 1e-6)) return null;
  // Distancia que tendría el centro a la distancia base en esa misma
  // dirección. Si el centro está más lejos, la etiqueta se tuvo que alejar y
  // lleva guía.
  const esperado = DISTANCIA_BASE
    + (Math.abs(vx / largo) * curva.ancho + Math.abs(vy / largo) * curva.alto) / 2;
  if (!(largo > esperado + 0.5)) return null;
  const tx = Math.abs(vx) > 1e-9 ? (curva.ancho / 2) / Math.abs(vx) : Infinity;
  const ty = Math.abs(vy) > 1e-9 ? (curva.alto / 2) / Math.abs(vy) : Infinity;
  const t = Math.min(tx, ty);
  if (!(t > 0) || !(t <= 1)) return null;
  const bx = colocada.centroX + vx * t;
  const by = colocada.centroY + vy * t;
  return { x1: curva.x, y1: curva.y, x2: bx, y2: by };
}

// Colocación determinista de las etiquetas de curva (política compacta).
//
// Entrada:
//  - `curvas`: [{ id, number, name, x, y, fuera }], con x/y el punto de la
//    curva en px del mapa y `fuera` un vector [dx, dy] opcional hacia el
//    exterior de la curva (si falta se usa [1, 0]).
//  - `ancho`, `alto`: tamaño del área del mapa en px.
//  - `medir(texto)`: longitud real del texto en px (si falta o da 0, se
//    estima a 7,5 px por carácter).
//  - `seleccionId`: la curva seleccionada (o enfocada con el teclado) se
//    coloca primero, muestra siempre su nombre y el resto va por número.
//  - `opciones.escala`: escala de zoom actual (1 sin zoom). El umbral de
//    ancho solo se aplica sin zoom: al acercar, las anclas se separan y los
//    nombres vuelven si caben (misma regla de solapes y de superficie).
//
// Política (decisión de la persona, 05-12-2026; ux-14, A-2):
//  - Con nombres: las curvas muestran «número + nombre» (salvo los óvalos,
//    cuyo nombre ya es «Curva N»).
//  - Modo compacto: si (sin zoom) el ancho del mapa es menor de 640 px CSS,
//    o si la superficie de las insignias con nombre supera el 30 % del área
//    del mapa. Una etiqueta desplazada ya no basta para pasar a compacto: en
//    escritorio se sigue viendo «número + nombre» aunque alguna etiqueta tenga
//    que apartarse. Con zoom, el umbral de ancho no se aplica y solo cuenta la
//    superficie, para que los nombres vuelvan si caben.
//  - La curva seleccionada conserva su nombre completo también en compacto.
//  - La línea guía solo aparece cuando la insignia se separa de su curva.
//
// Para cada curva se prueban 8 direcciones (primero la de fuera) a la
// distancia base y, si no hay hueco, a 1,5, 2, 3 y 4 veces la distancia base.
// Nunca se sale del mapa y nunca se solapa con otra etiqueta. Devuelve, en
// orden de colocación, [{ id, izquierda, arriba, ancho, alto, centro, guia,
// compacto, mostrarNombre, nombre, anchoNumero }], con `guia` la línea al
// punto de la curva cuando la etiqueta se alejó.
export function colocarEtiquetas(curvas, ancho, alto, medir, seleccionId = null, opciones = {}) {
  const W = Number(ancho);
  const H = Number(alto);
  const mapaW = Number.isFinite(W) && W > 0 ? W : 1;
  const mapaH = Number.isFinite(H) && H > 0 ? H : 1;
  const medida = typeof medir === 'function' ? medir : () => 0;
  const seleccion = typeof seleccionId === 'string' ? seleccionId : null;
  const lista = prepararEtiquetas(curvas, medida, seleccion);
  const puntos = lista.map((curva) => [curva.x, curva.y]);

  const escalaBruta = opciones && typeof opciones === 'object' ? Number(opciones.escala) : 1;
  const escala = Number.isFinite(escalaBruta) && escalaBruta > 0
    ? Math.max(1, escalaBruta)
    : 1;
  const areaMapa = mapaW * mapaH;

  // Sin zoom, un mapa estrecho pasa directo a compacto. Con zoom manda el
  // encaje real de las etiquetas (misma regla de solapes y superficie), porque
  // las anclas se separan y los nombres pueden volver a caber.
  let compacto = escala <= 1 && mapaW < UMBRAL_ANCHO_COMPACTO;
  let conNombres = null;
  if (!compacto) {
    // Si el ancho no obliga (o hay zoom), se prueba el mapa con nombres (el
    // de siempre). Solo si esas insignias ocupan más del 30 % del área se
    // replanifica en compacto (ux-14, A-2: una etiqueta desplazada ya no
    // dispara el modo compacto en escritorio).
    conNombres = planificarEtiquetas(lista, false, seleccion, mapaW, mapaH, puntos);
    let superficie = 0;
    for (const colocada of conNombres) {
      superficie += colocada.ancho * colocada.alto;
    }
    const fraccion = areaMapa > 0 ? superficie / areaMapa : 1;
    compacto = fraccion > FRACCION_MAXIMA_INSIGNIAS;
  }

  return compacto
    ? planificarEtiquetas(lista, true, seleccion, mapaW, mapaH, puntos)
    : conNombres;
}

// Normaliza las curvas de entrada y calcula los anchos de la insignia con
// número y con número + nombre. Función interna de colocarEtiquetas.
function prepararEtiquetas(curvas, medir, seleccion) {
  const lista = [];
  const entradas = Array.isArray(curvas) ? curvas : [];
  for (const corner of entradas) {
    if (!corner || typeof corner !== 'object') continue;
    const x = Number(corner.x);
    const y = Number(corner.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const id = typeof corner.id === 'string' ? corner.id : null;
    const numero = corner.number === null || corner.number === undefined
      ? ''
      : String(corner.number);
    const nombre = nombreEnInsignia(corner.name);
    const anchoNumero = anchoInsignia(numero, () => medirAncho(numero, medir));
    const anchoNumeroCompacto = anchoInsignia(
      numero,
      () => medirAncho(numero, medir),
      ANCHO_MINIMO_INSIGNIA_COMPACTA
    );
    const anchoNombre = nombre.length > 0
      ? anchoInsignia(nombre, () => medirAncho(nombre, medir))
      : 0;
    let fx = 0;
    let fy = 0;
    if (Array.isArray(corner.fuera)) {
      fx = Number(corner.fuera[0]);
      fy = Number(corner.fuera[1]);
    }
    const largo = Math.hypot(fx, fy);
    if (Number.isFinite(largo) && largo > 1e-6) {
      fx /= largo;
      fy /= largo;
    } else {
      fx = 1;
      fy = 0;
    }
    lista.push({ id, numero, nombre, x, y, fx, fy, anchoNumero, anchoNumeroCompacto, anchoNombre });
  }

  lista.sort((a, b) => {
    const aSel = a.id !== null && a.id === seleccion ? 0 : 1;
    const bSel = b.id !== null && b.id === seleccion ? 0 : 1;
    if (aSel !== bSel) return aSel - bSel;
    const va = valorNumero(a.numero);
    const vb = valorNumero(b.numero);
    if (va !== vb) return va - vb;
    if (a.numero !== b.numero) return a.numero < b.numero ? -1 : 1;
    const ida = a.id === null ? '' : a.id;
    const idb = b.id === null ? '' : b.id;
    if (ida === idb) return 0;
    return ida < idb ? -1 : 1;
  });
  return lista;
}

// Coloca una lista ya preparada en modo normal o compacto. Devuelve las
// etiquetas colocadas. Función interna de colocarEtiquetas.
function planificarEtiquetas(lista, compacto, seleccion, mapaW, mapaH, puntos) {
  const colocadas = [];
  const salida = [];

  for (const curva of lista) {
    // En compacto solo conserva el nombre la curva seleccionada o enfocada.
    const esSeleccion = curva.id !== null && curva.id === seleccion;
    const mostrarNombre = curva.nombre.length > 0
      && (!compacto || esSeleccion);
    // B-1 de ux-14: en compacto la zona del número es de 24 px también para
    // la curva seleccionada, que lleva nombre; si no, su píldora quedaba más
    // estrecha por la izquierda que las demás.
    const anchoNumero = compacto
      ? curva.anchoNumeroCompacto
      : curva.anchoNumero;
    const ancho = anchoNumero + (mostrarNombre ? GAP_ETIQUETA + curva.anchoNombre : 0);
    const alto = compacto ? ALTO_INSIGNIA_COMPACTA : ALTO_INSIGNIA;
    const direcciones = direccionesOrdenadas(curva.fx, curva.fy);
    let elegida = null;
    for (let pi = 0; pi < PASOS_DISTANCIA.length && elegida === null; pi++) {
      const paso = PASOS_DISTANCIA[pi];
      // Primero se prefiere no tapar el punto de ninguna curva; si no hay
      // hueco así, se acepta taparlo antes que alejar más la etiqueta.
      for (const exigirLibre of [true, false]) {
        for (const dir of direcciones) {
          const soporte = (Math.abs(dir[0]) * ancho + Math.abs(dir[1]) * alto) / 2;
          const distancia = DISTANCIA_BASE * paso + soporte;
          const centroX = curva.x + dir[0] * distancia;
          const centroY = curva.y + dir[1] * distancia;
          const izquierda = centroX - ancho / 2;
          const arriba = centroY - alto / 2;
          if (!cabeEnMapa(izquierda, arriba, ancho, alto, mapaW, mapaH)) continue;
          if (solapaEtiqueta(izquierda, arriba, ancho, alto, colocadas)) continue;
          if (exigirLibre && cubrePunto(izquierda, arriba, ancho, alto, puntos)) {
            continue;
          }
          elegida = { izquierda, arriba, centroX, centroY };
          break;
        }
        if (elegida !== null) break;
      }
    }
    if (elegida === null) {
      elegida = huecoDeReserva(ancho, alto, mapaW, mapaH, colocadas);
    }
    const colocada = {
      id: curva.id,
      izquierda: elegida.izquierda,
      arriba: elegida.arriba,
      ancho,
      alto,
      anchoNumero,
      centro: [elegida.centroX, elegida.centroY],
      guia: guiaEtiqueta({ x: curva.x, y: curva.y, ancho, alto }, elegida),
      compacto,
      mostrarNombre,
      nombre: mostrarNombre ? curva.nombre : ''
    };
    colocadas.push(colocada);
    salida.push(colocada);
  }
  return salida;
}

// Curva cuyo marcador está más cerca de `punto` ([x, y] en px del SVG, que
// coinciden con px CSS) dentro del umbral de toque. Devuelve el id o null.
export function curvaMasCercana(punto, marcadores, umbral) {
  const px = Array.isArray(punto) ? Number(punto[0]) : NaN;
  const py = Array.isArray(punto) ? Number(punto[1]) : NaN;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const limite = Number.isFinite(umbral) && umbral >= 0 ? umbral : UMBRAL_TOQUE;
  let mejorId = null;
  let mejorDist = Infinity;
  const lista = Array.isArray(marcadores) ? marcadores : [];
  for (const marcador of lista) {
    if (!marcador || typeof marcador.id !== 'string') continue;
    const x = Number(marcador.x);
    const y = Number(marcador.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const d = Math.hypot(x - px, y - py);
    if (d < mejorDist) {
      mejorDist = d;
      mejorId = marcador.id;
    }
  }
  return mejorId !== null && mejorDist <= limite ? mejorId : null;
}

// Insignia colocada cuyo rectángulo contiene `punto` ([x, y] en px del SVG,
// que coinciden con px CSS). Devuelve su id o null. Se recorre la lista al
// revés porque la última insignia pintada es la que se ve encima (B-3 de
// ux-14: un toque sobre una insignia desplazada no debe caer en la curva más
// cercana del círculo de toque de otro marcador). Función pura.
export function insigniaEnPunto(punto, insignias) {
  const px = Array.isArray(punto) ? Number(punto[0]) : NaN;
  const py = Array.isArray(punto) ? Number(punto[1]) : NaN;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  const lista = Array.isArray(insignias) ? insignias : [];
  for (let i = lista.length - 1; i >= 0; i--) {
    const caja = lista[i];
    if (!caja || typeof caja.id !== 'string') continue;
    const izquierda = Number(caja.izquierda);
    const arriba = Number(caja.arriba);
    const ancho = Number(caja.ancho);
    const alto = Number(caja.alto);
    if (!Number.isFinite(izquierda) || !Number.isFinite(arriba)) continue;
    if (!Number.isFinite(ancho) || !(ancho > 0)) continue;
    if (!Number.isFinite(alto) || !(alto > 0)) continue;
    if (px >= izquierda && px <= izquierda + ancho
      && py >= arriba && py <= arriba + alto) {
      return caja.id;
    }
  }
  return null;
}

// Distancia s de la línea central más cercana a un punto del mundo (metros
// locales, no px). Recorre los segmentos del anillo y proyecta sobre cada uno:
// sirve para el clic o toque en la pista del analizador. Devuelve null si el
// trazado no tiene puntos.
export function sCercana(track, x, y) {
  if (!track || !Array.isArray(track.pts) || track.pts.length < 3) return null;
  const px = Number(x);
  const py = Number(y);
  const L = Number(track.lengthM);
  if (!Number.isFinite(px) || !Number.isFinite(py) || !(L > 0)) return null;
  const pts = track.pts;
  const n = pts.length;
  const paso = L / n;
  let mejorS = null;
  let mejorD = Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const largo2 = dx * dx + dy * dy;
    let t = largo2 > 0 ? ((px - a[0]) * dx + (py - a[1]) * dy) / largo2 : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = a[0] + dx * t;
    const qy = a[1] + dy * t;
    const ex = px - qx;
    const ey = py - qy;
    const d = ex * ex + ey * ey;
    if (d < mejorD) {
      mejorD = d;
      mejorS = (i + t) * paso;
    }
  }
  if (mejorS === null) return null;
  if (mejorS >= L) mejorS -= L;
  if (mejorS < 0) mejorS += L;
  return mejorS;
}

// Entradas de la leyenda del mapa que dependen de los datos del circuito, con
// el sufijo de su muestra (.map-legend__sample--…). Las tres de referencia («A
// fondo o sin zona», «Curva seleccionada» y «Coche») no están: se ven siempre.
const ESTADOS_LEYENDA = ['brake-heavy', 'brake-medium', 'brake-light', 'lift', 'relief'];

// estadosDeLeyenda(corners, zones): conjunto con los estados de la trazada que
// el circuito pinta de verdad, para ocultar de la leyenda los que no aparecen
// (ux-20). La frenada sale de corners[].brake.intensity (y «lift» es una de
// ellas) y el alivio de zones[].type === 'relief'. Devuelve un Set, o null si
// los datos no permiten decidirlo (no son listas o una curva no trae brake
// válido): en ese caso la leyenda se queda entera. Función pura.
export function estadosDeLeyenda(corners, zones) {
  if (!Array.isArray(corners)) return null;
  const listaZonas = zones === undefined || zones === null ? [] : zones;
  if (!Array.isArray(listaZonas)) return null;
  const estados = new Set();
  for (const corner of corners) {
    if (!corner || typeof corner !== 'object') return null;
    const brake = corner.brake;
    if (!brake || typeof brake !== 'object') return null;
    const intensidad = brake.intensity;
    if (intensidad === 'none') continue;
    if (intensidad === 'heavy') estados.add('brake-heavy');
    else if (intensidad === 'medium') estados.add('brake-medium');
    else if (intensidad === 'light') estados.add('brake-light');
    else if (intensidad === 'lift') estados.add('lift');
    else return null;
  }
  for (const zona of listaZonas) {
    if (!zona || typeof zona !== 'object') return null;
    if (zona.type === 'relief') estados.add('relief');
    else if (zona.type !== 'throttle') return null;
  }
  return estados;
}

// Aplica estadosDeLeyenda a la leyenda que ya trae el HTML: cada entrada se
// localiza por la clase de su muestra y se oculta con el atributo hidden si el
// circuito no pinta ese estado. Si no se puede decidir, se muestran todas.
function ajustarLeyendaMapa(leyenda, corners, zones) {
  if (!(leyenda instanceof Element)) return;
  const estados = estadosDeLeyenda(corners, zones);
  for (const estado of ESTADOS_LEYENDA) {
    const muestra = leyenda.querySelector(`.map-legend__sample--${estado}`);
    const entrada = muestra instanceof Element ? muestra.closest('li') : null;
    if (entrada instanceof HTMLElement) {
      entrada.hidden = estados !== null && !estados.has(estado);
    }
  }
}

// Vista previa de portada (MAPA-V2 A4): pinta solo el canvas (asfalto,
// pianos y la trazada coloreada, todas las capas a la vista), sin SVG de
// marcadores ni teclado. El coche se dibuja una sola vez, quieto en la meta,
// en cuanto termina el revelado de la trazada: no hay bucle ni animación que
// pausar (M-7 de ux-6). Devuelve una API vacía.
function renderPreview(container, circuit) {
  const api = apiVacia();
  if (!(container instanceof Element)) return api;
  container.classList.remove('is-loading');
  limpiarAvisoFigura(container);
  if (!circuit || !Array.isArray(circuit.corners)) return api;
  const canvasBase = container.querySelector('canvas.track-canvas--base');
  const canvasAnim = container.querySelector('canvas.track-canvas--anim');
  if (!(canvasBase instanceof HTMLCanvasElement) || !(canvasAnim instanceof HTMLCanvasElement)) {
    return api;
  }
  const ctxBase = canvasBase.getContext('2d');
  const ctxAnim = canvasAnim.getContext('2d');
  if (!ctxBase || !ctxAnim) return api;

  let track = null;
  try {
    track = buildTrack(circuit);
  } catch {
    // La figura queda vacía pero el enlace de la portada sigue funcionando.
    escribirAvisoFigura(container, 'La geometría del circuito no se puede procesar.');
    return api;
  }
  const model = {
    ...track,
    corners: circuit.corners,
    zones: Array.isArray(circuit.zones) ? circuit.zones : [],
    crossing: circuit.crossing === undefined ? null : circuit.crossing
  };

  // La figura adopta la proporción del trazado antes de medir nada: el
  // primer encaje ya ve el recuadro bueno y no una caja 4:3 con bandas.
  fijarProporcion(container, track);

  let view = null;
  let cssW = 0;
  let cssH = 0;
  let palette = readPalette();
  const capas = { 'racing-line': true, 'brake-zones': true };
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  let rafPintado = false;
  function pedirRepintadoBase() {
    if (rafPintado) return;
    rafPintado = true;
    requestAnimationFrame(() => {
      rafPintado = false;
      if (view) paintBase(ctxBase, model, view, capas, palette, null);
    });
  }

  function redimensionar() {
    // La figura tiene borde de 1 px (box-sizing: border-box), así que su
    // getBoundingClientRect() mide 2 px más que la caja que ocupan el canvas y
    // el SVG (inset: 0 sobre la caja de contenido). Se mide el propio canvas:
    // el encaje y el pintado comparten entonces el mismo recuadro y los
    // márgenes de arriba y abajo salen iguales.
    const rect = canvasBase.getBoundingClientRect();
    const ancho = Math.max(1, Math.round(rect.width));
    const alto = Math.max(1, Math.round(rect.height));
    if (ancho === cssW && alto === cssH) return;
    cssW = ancho;
    cssH = alto;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasBase.width = Math.max(1, Math.round(ancho * dpr));
    canvasBase.height = Math.max(1, Math.round(alto * dpr));
    canvasAnim.width = Math.max(1, Math.round(ancho * dpr));
    canvasAnim.height = Math.max(1, Math.round(alto * dpr));
    ctxBase.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxAnim.setTransform(dpr, 0, 0, dpr, 0, 0);

    const todos = puntosDelTrazado(track);
    try {
      view = fitTransform(todos, [1, 0], ancho, alto, PAD_VISTA);
    } catch {
      return; // figura sin tamaño aún: el ResizeObserver traerá uno de verdad
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of todos) {
      const q = toScreen(view, p[0], p[1]);
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    const horizontal = maxX - minX >= maxY - minY;
    container.classList.toggle('track-map-figure--wide', horizontal);
    container.classList.toggle('track-map-figure--tall', !horizontal);

    pedirRepintadoBase();
    refrescarCoche();
  }

  // ----- coche quieto en la meta -----

  const sCoche = track.startFinishS;
  let cocheVisible = false;
  let temporizadorCoche = 0;

  function refrescarCoche() {
    if (!cocheVisible || !view) return;
    ctxAnim.clearRect(0, 0, cssW, cssH);
    paintCar(ctxAnim, model, view, palette, sCoche);
  }

  function pintarCocheQuieto() {
    cocheVisible = true;
    if (temporizadorCoche) {
      clearTimeout(temporizadorCoche);
      temporizadorCoche = 0;
    }
    refrescarCoche();
  }

  // El coche aparece al terminar el revelado de la trazada (dura lo mismo que
  // DURACION_DIBUJO_MS en track-canvas.js). Con menos movimiento se pinta de
  // inmediato y sin espera: no hay animación que detener.
  function programarCoche() {
    if (cocheVisible || temporizadorCoche) return;
    if (mqReduced.matches) {
      pintarCocheQuieto();
      return;
    }
    temporizadorCoche = setTimeout(pintarCocheQuieto, DURACION_DIBUJO_MS);
  }

  // ----- observadores -----

  if (typeof ResizeObserver === 'function') {
    const observadorTam = new ResizeObserver(redimensionar);
    observadorTam.observe(container);
  } else {
    window.addEventListener('resize', redimensionar);
  }

  if (typeof MutationObserver === 'function') {
    const observadorTema = new MutationObserver((registros) => {
      for (const registro of registros) {
        if (registro.attributeName !== 'data-theme') continue;
        palette = readPalette();
        pedirRepintadoBase();
        refrescarCoche();
      }
    });
    observadorTema.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  // Si la preferencia de movimiento cambia a «reducido» antes de que llegue el
  // temporizador, el coche se pinta en el acto (sin animación que respetar).
  if (typeof mqReduced.addEventListener === 'function') {
    mqReduced.addEventListener('change', () => {
      if (mqReduced.matches) programarCoche();
    });
  }

  // ----- arranque -----

  redimensionar();
  // El coche se programa cuando la figura entra en la vista, igual que el
  // revelado de la trazada: así aparece al terminar el trazo y no antes.
  if (typeof IntersectionObserver === 'function') {
    const observadorVista = new IntersectionObserver((entradas) => {
      for (const entrada of entradas) {
        if (!entrada.isIntersecting) continue;
        observadorVista.disconnect();
        programarCoche();
      }
    });
    observadorVista.observe(container);
  } else {
    programarCoche();
  }

  return api;
}

// renderTrackMap(container, circuit, { onSelect, preview, onZoomChange }) →
// { select(cornerId, opciones), setLayer(name, visible), zoomTo(sFrom, sTo),
// resetZoom() }. select() selecciona sin acercar (preselección); con
// { acercar: true } encuadra la curva, como las elecciones de la persona.
// Capas: racing-line, brake-zones (colorea la trazada), corner-numbers y car.
// Con preview: true pinta la vista previa de portada (A4) y devuelve la
// API vacía.
export function renderTrackMap(container, circuit, options = {}) {
  if (options && options.preview === true) {
    return renderPreview(container, circuit);
  }
  const onSelect = options && typeof options.onSelect === 'function' ? options.onSelect : null;
  const onScrub = options && typeof options.onScrub === 'function' ? options.onScrub : null;
  const onZoomChange = options && typeof options.onZoomChange === 'function' ? options.onZoomChange : null;
  if (!(container instanceof Element) || !circuit || !Array.isArray(circuit.corners)) {
    falloMapa(container, 'El mapa no se puede dibujar con estos datos.');
    return apiVacia();
  }
  const canvasBase = container.querySelector('canvas.track-canvas--base');
  const canvasAnim = container.querySelector('canvas.track-canvas--anim');
  if (!(canvasBase instanceof HTMLCanvasElement) || !(canvasAnim instanceof HTMLCanvasElement)) {
    falloMapa(container, 'El mapa necesita sus dos canvas y no los encuentra en la página.');
    return apiVacia();
  }
  const ctxBase = canvasBase.getContext('2d');
  const ctxAnim = canvasAnim.getContext('2d');
  if (!ctxBase || !ctxAnim) {
    falloMapa(container, 'Este navegador no soporta el dibujo del mapa (Canvas 2D).');
    return apiVacia();
  }

  // Capa SVG nueva: fuera cualquier resto de una llamada anterior. Se quitan
  // todas, no solo la primera: dos capas superpuestas dejarían dos insignias
  // por curva (una número suelto encima y la etiqueta debajo).
  for (const previa of container.querySelectorAll('.track-overlay')) previa.remove();
  container.classList.remove('is-loading');

  let track = null;
  try {
    track = buildTrack(circuit);
  } catch {
    falloMapa(container, 'La geometría del circuito no se puede procesar.');
    return apiVacia();
  }
  limpiarAvisoFigura(container);

  // B-2 de ux-14: en modo compacto las insignias son solo números y el mapa
  // no lo decía en texto visible (el aria-label solo llega a lectores de
  // pantalla). El aviso se crea una vez en la leyenda que ya existe bajo el
  // mapa (circuito.html y analizador.html la traen) y solo se ve en compacto;
  // lo muestra y lo esconde actualizarAvisoCompacto().
  let avisoCompacto = null;
  const leyendaMapa = container.parentElement instanceof Element
    ? container.parentElement.querySelector('.map-legend')
    : null;
  if (leyendaMapa) {
    // ux-20: la leyenda anuncia los seis estados de la trazada, pero un
    // circuito sin frenada ligera, sin levantar o sin alivio no los pinta. Se
    // ocultan esas entradas (las de referencia se quedan siempre); con datos
    // que no permiten decidirlo, se muestran todas.
    ajustarLeyendaMapa(leyendaMapa, circuit.corners, circuit.zones);
    const previo = leyendaMapa.querySelector('.map-hint--compact');
    if (previo instanceof HTMLElement) {
      avisoCompacto = previo;
    } else {
      avisoCompacto = h('p', { class: 'map-hint map-hint--compact', hidden: true },
        'Toca un número para ver la curva');
      leyendaMapa.prepend(avisoCompacto);
    }
  }
  let mapaCompacto = false;

  const model = {
    ...track,
    corners: circuit.corners,
    zones: Array.isArray(circuit.zones) ? circuit.zones : [],
    crossing: circuit.crossing === undefined ? null : circuit.crossing,
    // Lo rellena setDeltaTrace() desde el analizador; null = sin delta.
    deltaTrace: null
  };

  // Proporción de la figura antes del primer encaje: canvas y SVG se
  // dimensionan ya con el recuadro bueno (en un circuito ancho, sin la
  // media caja vacía que dejaba el 4:3 fijo).
  fijarProporcion(container, track);

  // vistaBase es el encaje sin zoom (fitTransform). La vista que se pinta y
  // se usa para los marcadores es vistaAhora(): el encaje base transformado
  // por el zoom normalizado { z, ox, oy }.
  let vistaBase = null;
  let zoom = { z: 1, ox: 0, oy: 0 };
  let ultimoZoomAvisado = 1;
  let focoPendienteId = null;
  // Solo la navegación con las flechas del propio mapa devuelve el foco al
  // marcador cuando el zoom termina. Cualquier puntero cancela ese foco
  // pendiente: tras un toque, el marcador no debe quedarse con el anillo de
  // foco (06-12-2026).
  let focoPorTeclado = false;
  let cssW = 0;
  let cssH = 0;
  let palette = readPalette();
  let seleccion = null;
  const capas = { 'racing-line': true, 'brake-zones': true };
  const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  // UX M5: por debajo de 48rem elegir una curva en el mapa no acerca la vista;
  // el acercamiento se queda en los botones de zoom. Así no hay que volver a
  // «Ver todo» por cada curva en pantallas estrechas.
  const mqEstrecha = window.matchMedia('(max-width: 48rem)');

  // Vista efectiva: el encaje sin zoom escala z alrededor del centro del
  // canvas y se desplaza (ox, oy). Devuelve null mientras no haya tamaño.
  function vistaAhora() {
    if (!vistaBase) return null;
    const z = zoom.z;
    const cx = cssW / 2;
    const cy = cssH / 2;
    return {
      angle: vistaBase.angle,
      scale: vistaBase.scale * z,
      dx: cx + z * (vistaBase.dx - cx) + zoom.ox,
      dy: cy + z * (vistaBase.dy - cy) + zoom.oy,
      z
    };
  }

  // ----- marcadores (SVG) -----

  const cornerById = new Map();
  const markerById = new Map();
  const partes = []; // { corner, hit, vis, num, nombreTxt, guia, punto, centroToque, … }
  // Rectángulos de las insignias visibles en px del SVG, en orden de pintado.
  // Los usa el clic para resolver un toque sobre una insignia desplazada
  // antes de caer en el círculo de toque de otro marcador (B-3 de ux-14).
  const insigniasVisibles = [];

  // Selección comprometida: solo cambia con clic, toque, foco o teclado, y
  // siempre avisa a la página para que detalle y anuncio queden
  // sincronizados. No hay previsualización por hover (A-1 de ux-6): el mapa y
  // el detalle no pueden contradecirse.
  //
  // `acercar` solo es true cuando la elección la hace la persona (clic, toque o
  // teclado). La preselección de carga y la de la URL llaman a select() sin
  // opciones: se selecciona la curva pero se sigue viendo el circuito completo.
  function aplicarSeleccion(cornerId, acercar) {
    const id = typeof cornerId === 'string' ? cornerId : null;
    if (focoPendienteId !== null && focoPendienteId !== id) focoPendienteId = null;
    seleccion = id;
    for (const [marcadorId, marker] of markerById) {
      const activo = marcadorId === seleccion;
      marker.classList.toggle('is-selected', activo);
      marker.setAttribute('aria-pressed', activo ? 'true' : 'false');
      // Tabindex móvil y visibilidad: solo el marcador activo entra en el
      // orden de tabulación, y los que quedan fuera del área visible con el
      // zoom tampoco son enfocables.
      const fuera = marker.classList.contains('is-hidden');
      marker.setAttribute('tabindex', activo && !fuera ? '0' : '-1');
    }
    // La etiqueta de la curva seleccionada se coloca primero (por si hay que
    // buscarle hueco) y se destaca con .is-selected.
    reposicionarMarcadores();
    pedirRepintadoBase();
    const corner = cornerById.get(seleccion) || null;
    if (corner !== null) {
      // Acercar a la ventana de la curva (de su frenada a su salida) si la
      // casilla data-layer="zoom-curva" está marcada. Sin casilla se asume
      // que sí: es el comportamiento por defecto del mapa.
      if (acercar === true) {
        const casilla = container.querySelector('input[data-layer="zoom-curva"]')
          || document.querySelector('input[data-layer="zoom-curva"]');
        const quiereZoom = !(casilla instanceof HTMLInputElement) || casilla.checked;
        if (quiereZoom) zoomACurva(corner);
      }
      if (onSelect !== null) onSelect(corner);
    }
  }

  // Elección hecha por la persona desde el propio mapa: además de seleccionar,
  // acerca a la curva como antes, salvo en pantallas estrechas (UX M5).
  function seleccionarDesdeMapa(cornerId) {
    aplicarSeleccion(cornerId, !mqEstrecha.matches);
  }

  function select(cornerId, opciones) {
    const acercar = Boolean(opciones && opciones.acercar === true);
    // Una selección pedida desde fuera del mapa (carga, URL, tabla) no
    // devuelve el foco al marcador: solo lo hace la navegación con flechas.
    cancelarFocoPendiente();
    aplicarSeleccion(cornerId, acercar);
  }

  const markers = circuit.corners.map((corner, i) => {
    const hit = s('circle', { class: 'corner-hit', cx: '0', cy: '0', r: '22' });
    // Insignia del tamaño del texto (A1). B8: el número del mapa va fijado a
    // 12 px y no escala con el zoom de texto a propósito: el dato completo
    // está también en el detalle, que sí escala, y agrandar el rótulo
    // rompería la geometría del mapa.
    // El fondo es un solo rect (número + nombre) que hereda fill/stroke de
    // .corner-badge, como pide el CSS del HUD.
    const vis = s('rect',
      {
        class: 'corner-badge__bg',
        x: '0',
        y: '0',
        width: String(ANCHO_MINIMO_INSIGNIA),
        height: String(ALTO_INSIGNIA)
      });
    // rx/ry no están en la lista blanca de s() (docs/CONTRATO.md §2): se
    // fijan aquí con una constante, sin datos externos.
    vis.setAttribute('rx', String(RADIO_INSIGNIA));
    vis.setAttribute('ry', String(RADIO_INSIGNIA));
    const num = s('text',
      {
        class: 'corner-number',
        x: '0',
        y: '0',
        'text-anchor': 'middle',
        'font-size': String(FUENTE_NUMERO)
      },
      corner.number);
    // Etiqueta HUD con el nombre, dentro de la misma insignia y con la clase
    // que estiliza el CSS (.corner-badge__name). Se crea siempre y se mide
    // aunque esté oculta (visibility, no display) al colocar; el nombre
    // accesible completo vive en la aria-label del marcador.
    const nombreCorto = nombreEnInsignia(corner.name);
    const nombreTxt = s('text',
      {
        class: 'corner-badge__name',
        x: '0',
        y: '0',
        'text-anchor': 'start',
        'font-size': '11'
      },
      nombreCorto);
    nombreTxt.setAttribute('visibility', 'hidden');
    // Línea guía fina desde el punto de la curva hasta la etiqueta cuando esta
    // se aleja. Va dentro del marcador, detrás de la insignia y sin recibir
    // punteros: el toque y el clic siguen siendo del marcador y del mapa.
    const guia = s('line',
      {
        class: 'corner-badge__leader',
        x1: '0',
        y1: '0',
        x2: '0',
        y2: '0'
      });
    guia.setAttribute('visibility', 'hidden');
    guia.setAttribute('pointer-events', 'none');
    guia.setAttribute('stroke', rgba(palette.line, 0.55));
    guia.setAttribute('stroke-width', '1');
    guia.setAttribute('stroke-dasharray', '3 3');
    // Punto pequeño en la pista: solo aparece cuando la etiqueta se ha tenido
    // que alejar y lleva línea guía. Es la única marca que queda sobre la
    // trazada; el número y, cuando toca, el nombre viven dentro de la insignia.
    // Se pinta con un <rect> redondeado, no con un <circle>: el CSS del mapa
    // estiliza cualquier círculo del marcador como insignia y convertiría el
    // punto en un segundo número.
    const dot = s('rect',
      {
        class: 'corner-badge__dot',
        x: '0',
        y: '0',
        width: '5',
        height: '5',
        'aria-hidden': 'true'
      });
    dot.setAttribute('rx', '2.5');
    dot.setAttribute('ry', '2.5');
    dot.setAttribute('visibility', 'hidden');
    dot.setAttribute('pointer-events', 'none');
    dot.setAttribute('fill', rgba(palette.line, 1));
    dot.setAttribute('stroke', rgba(palette.asphalt, 1));
    dot.setAttribute('stroke-width', '1');
    const badge = s('g', { class: 'corner-badge', 'aria-hidden': 'true' }, vis, num, nombreTxt);
    // Nombre accesible sin repetir el número cuando el nombre ya lo trae
    // («Curva 1» en los óvalos): ux-12, A-2.
    const etiqueta = etiquetaCurva(corner);
    const marker = s('g',
      {
        class: 'corner-marker',
        role: 'button',
        tabindex: i === 0 ? '0' : '-1',
        'aria-pressed': 'false',
        'aria-label': etiqueta,
        'data-corner-id': corner.id
      },
      hit, guia, dot, badge);
    marker.setAttribute('title', etiqueta);
    partes.push({
      corner,
      hit,
      vis,
      num,
      nombreCorto,
      nombreTxt,
      badge,
      guia,
      dot,
      punto: [0, 0],
      fuera: [1, 0],
      centroToque: [0, 0],
      visible: true,
      ancho: anchoInsignia(corner.number, null),
      anchoNombre: 0
    });
    cornerById.set(corner.id, corner);
    markerById.set(corner.id, marker);
    marker.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        seleccionarDesdeMapa(corner.id);
        return;
      }
      // Flechas: recorren las curvas en orden (con vuelta alrededor).
      let delta = 0;
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') delta = 1;
      else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') delta = -1;
      if (delta === 0) return;
      ev.preventDefault();
      // El foco que se devuelve tras el zoom es siempre la continuación de
      // esta navegación con teclado, nunca de un toque o un clic.
      focoPorTeclado = true;
      const total = markers.length;
      const destino = total > 0 ? markers[(i + delta + total) % total] : null;
      if (destino) {
        if (destino.classList.contains('is-hidden')) {
          // Oculto por el zoom: se selecciona (la vista lo trae) y el foco
          // llega al terminar la transición, cuando ya es enfocable.
          focoPendienteId = destino.getAttribute('data-corner-id');
          seleccionarDesdeMapa(focoPendienteId);
        } else {
          destino.focus();
        }
      }
    });
    // UX M2: enfocar un marcador solo lo selecciona y muestra su detalle; no
    // acerca la vista (WCAG 3.2.1, On Focus). Solo acerca una activación
    // explícita: clic, toque, Intro/Espacio o la lista/tabla.
    marker.addEventListener('focus', () => aplicarSeleccion(corner.id, false));
    return marker;
  });

  const grupoMarcadores = s('g', { class: 'corner-markers' }, markers);

  // El SVG es un grupo con nombre (nunca role="img": dejaría los marcadores
  // sin nombre) y no lleva <title>: el nombre accesible va en aria-label y el
  // nombre completo de cada curva, en el title del marcador. Sin curvas (mapa
  // de GPS del analizador) no se promete seleccionar nada.
  const etiquetaMapa = circuit.corners.length === 0
    ? `${circuit.name}: vista del trazado sin guía de curvas`
    : `${circuit.name}: selecciona una curva; recorre los marcadores con las flechas`;
  const svg = s('svg',
    {
      class: 'track-overlay',
      role: 'group',
      'aria-label': etiquetaMapa
    },
    grupoMarcadores);
  container.appendChild(svg);
  // El CSS deja el SVG transparente al puntero (solo los marcadores lo
  // reciben). Con onScrub, el analizador necesita clics en toda la pista:
  // se activa aquí, sin tocar el CSS ni el resto de páginas.
  if (onScrub !== null) {
    svg.style.pointerEvents = 'auto';
    svg.style.cursor = 'crosshair';
  }

  // ----- zoom (vista con z y desplazamiento) -----

  let puntosBaseCache = null;
  let rafZoomAnim = 0;
  const punteros = new Map();
  let arrastre = null;
  let pinza = null;
  let arrastrado = false;

  // Puntos del encaje SIN zoom con su s: { s, x, y }. Se cachean hasta el
  // siguiente redimensionado; los usa vistaParaRango para encuadrar curvas.
  function puntosBase() {
    if (puntosBaseCache) return puntosBaseCache;
    if (!vistaBase || !Array.isArray(track.s) || !Array.isArray(track.pts)) {
      puntosBaseCache = [];
      return puntosBaseCache;
    }
    const lista = new Array(track.pts.length);
    for (let i = 0; i < track.pts.length; i++) {
      const q = toScreen(vistaBase, track.pts[i][0], track.pts[i][1]);
      lista[i] = { s: track.s[i], x: q[0], y: q[1] };
    }
    puntosBaseCache = lista;
    return puntosBaseCache;
  }

  // Punto del evento en px CSS del canvas/SVG (1 unidad = 1 px).
  function puntoPantalla(ev) {
    if (!ev) return null;
    const rect = canvasBase.getBoundingClientRect();
    const x = Number(ev.clientX) - rect.left;
    const y = Number(ev.clientY) - rect.top;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return [x, y];
  }

  function tocarAction() {
    // En z = 1 un dedo sigue haciendo scroll de la página (pan-y); con zoom
    // el mapa se queda los gestos para arrastrar y pellizcar.
    container.style.touchAction = zoom.z > 1 ? 'none' : 'pan-y';
    // UX B2: el CSS usa .is-zoomed para mostrar que se puede arrastrar
    // (cursor grab y touch-action). La clase sigue al zoom real.
    container.classList.toggle('is-zoomed', zoom.z > ZOOM_MIN);
  }

  // Aplica una vista (se acota antes), actualiza canvas, SVG y coche y avisa.
  function aplicarZoom(nueva) {
    if (!(cssW > 0) || !(cssH > 0)) return;
    zoom = limitarVista(nueva, cssW, cssH);
    tocarAction();
    actualizarVistaZoom();
  }

  function actualizarVistaZoom() {
    if (!vistaBase) return;
    reposicionarMarcadores();
    pintarCursores();
    pedirRepintadoBase();
    if (!animando) pintarCoche(sCoche);
    if (onZoomChange !== null) {
      const z = Number(zoom.z.toFixed(3));
      if (z !== ultimoZoomAvisado) {
        ultimoZoomAvisado = z;
        onZoomChange(z);
      }
    }
  }

  // Transición de 250 ms con rAF; con prefers-reduced-motion, salto directo.
  function enfocarPendiente() {
    if (focoPendienteId === null) return;
    const id = focoPendienteId;
    focoPendienteId = null;
    // El foco programático solo continúa una navegación con flechas. Si antes
    // hubo un toque, un clic o una selección de la página, el marcador se
    // pinta sin devolverle el foco.
    if (!focoPorTeclado) return;
    focoPorTeclado = false;
    const marcador = markerById.get(id);
    if (marcador && !marcador.classList.contains('is-hidden')
      && typeof marcador.focus === 'function') {
      marcador.focus();
    }
  }

  // Cancela el foco pendiente cuando la entrada no viene del teclado (toque,
  // clic o selección de la página): el marcador no debe quedar enfocado.
  function cancelarFocoPendiente() {
    focoPendienteId = null;
    focoPorTeclado = false;
  }

  function animarZoomA(destino) {
    if (!(cssW > 0) || !(cssH > 0)) return;
    const objetivo = limitarVista(destino, cssW, cssH);
    if (rafZoomAnim) {
      cancelAnimationFrame(rafZoomAnim);
      rafZoomAnim = 0;
    }
    if (mqReduced.matches || typeof requestAnimationFrame !== 'function') {
      aplicarZoom(objetivo);
      enfocarPendiente();
      return;
    }
    const inicio = { z: zoom.z, ox: zoom.ox, oy: zoom.oy };
    const t0 = performance.now();
    function paso(t) {
      const f = Math.max(0, Math.min(1, (t - t0) / DURACION_ZOOM_MS));
      const e = 1 - (1 - f) * (1 - f); // easeOutQuad
      aplicarZoom({
        z: inicio.z + (objetivo.z - inicio.z) * e,
        ox: inicio.ox + (objetivo.ox - inicio.ox) * e,
        oy: inicio.oy + (objetivo.oy - inicio.oy) * e
      });
      if (f < 1) {
        rafZoomAnim = requestAnimationFrame(paso);
      } else {
        rafZoomAnim = 0;
        aplicarZoom(objetivo);
        enfocarPendiente();
      }
    }
    rafZoomAnim = requestAnimationFrame(paso);
  }

  // Zoom inmediato manteniendo quieto el punto de pantalla `p` (rueda,
  // pellizco o botones). p0 es el punto del encaje base bajo p.
  function zoomConAncla(nuevoZ, p) {
    if (!p) return;
    const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(nuevoZ)));
    if (!Number.isFinite(z)) return;
    const cx = cssW / 2;
    const cy = cssH / 2;
    const p0x = cx + (p[0] - cx - zoom.ox) / zoom.z;
    const p0y = cy + (p[1] - cy - zoom.oy) / zoom.z;
    aplicarZoom({
      z,
      ox: p[0] - cx - z * (p0x - cx),
      oy: p[1] - cy - z * (p0y - cy)
    });
  }

  function zoomACurva(corner) {
    if (!corner || !vistaBase || !(cssW > 0)) return;
    const frena = corner.brake && corner.brake.intensity !== 'none';
    const frenada = frena ? Number(corner.brake.sFrom) : NaN;
    const apex = Number(corner.sApex);
    const desde = Number.isFinite(frenada) && (!Number.isFinite(apex) || frenada < apex)
      ? frenada
      : Number(corner.sStart);
    const hasta = Number(corner.sEnd);
    if (!Number.isFinite(desde) || !Number.isFinite(hasta) || !(hasta > desde)) return;
    encuadrarRango(desde, hasta);
  }

  function volverAVistaEntera() {
    animarZoomA({ z: 1, ox: 0, oy: 0 });
  }

  // zoomTo encuadra el tramo [sFrom, sTo] de la pista con un margen para que
  // las insignias no queden pegadas al borde. La API pública conserva el
  // nombre zoomTo.
  function encuadrarRango(sFrom, sTo) {
    const desde = Number(sFrom);
    const hasta = Number(sTo);
    if (!Number.isFinite(desde) || !Number.isFinite(hasta) || !(hasta > desde)) return;
    if (!vistaBase || !(cssW > 0)) return;
    const destino = vistaParaRango(puntosBase(), desde, hasta, cssW, cssH, MARGEN_ZOOM_CURVA);
    animarZoomA(destino);
  }

  tocarAction();

  // Rueda: con Ctrl (o pellizco de trackpad) siempre; sin Ctrl, solo cuando
  // ya hay zoom. Sin zoom se deja el scroll normal de la página.
  container.addEventListener('wheel', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.map-zoom')) return;
    if (!ev.ctrlKey && zoom.z <= ZOOM_MIN) return;
    if (ev.deltaY === 0) return;
    ev.preventDefault();
    const punto = puntoPantalla(ev);
    if (!punto) return;
    const factor = ev.deltaY < 0 ? ZOOM_PASO : 1 / ZOOM_PASO;
    zoomConAncla(zoom.z * factor, punto);
  }, { passive: false });

  function distanciaPinza() {
    const lista = [...punteros.values()];
    if (lista.length < 2) return 0;
    return Math.hypot(lista[0].x - lista[1].x, lista[0].y - lista[1].y);
  }

  function centroPinza() {
    const lista = [...punteros.values()];
    if (lista.length < 2) return null;
    return [(lista[0].x + lista[1].x) / 2, (lista[0].y + lista[1].y) / 2];
  }

  function empezarPinza() {
    if (punteros.size < 2) return;
    const d = distanciaPinza();
    const p = centroPinza();
    if (!(d > 0) || !p) return;
    arrastre = null;
    const cx = cssW / 2;
    const cy = cssH / 2;
    pinza = {
      d0: d,
      z0: zoom.z,
      p0: [cx + (p[0] - cx - zoom.ox) / zoom.z, cy + (p[1] - cy - zoom.oy) / zoom.z]
    };
  }

  container.addEventListener('pointerdown', (ev) => {
    // Un toque o un clic nunca devuelve el foco a un marcador: se descarta el
    // foco que hubiera pendiente de la navegación con flechas antes de que
    // llegue el clic que selecciona.
    cancelarFocoPendiente();
    if (ev.target instanceof Element && ev.target.closest('.map-zoom')) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    // Un arrastre que empieza en una insignia no debe comerse su clic.
    if (ev.target instanceof Element && ev.target.closest('.corner-marker')) return;
    const punto = puntoPantalla(ev);
    if (!punto) return;
    arrastrado = false;
    punteros.set(ev.pointerId, { x: punto[0], y: punto[1] });
    // Solo se captura el puntero cuando hay algo que arrastrar o pellizcar:
    // en z = 1, un dedo debe seguir haciendo scroll de la página.
    if ((zoom.z > ZOOM_MIN || punteros.size >= 2)
      && typeof container.setPointerCapture === 'function') {
      try {
        container.setPointerCapture(ev.pointerId);
        if (punteros.size >= 2) {
          for (const id of punteros.keys()) {
            if (id !== ev.pointerId) container.setPointerCapture(id);
          }
        }
      } catch {
        // Sin captura el gesto sigue funcionando mientras el puntero siga encima.
      }
    }
    if (punteros.size >= 2) {
      empezarPinza();
      return;
    }
    if (zoom.z > ZOOM_MIN) {
      arrastre = {
        id: ev.pointerId,
        x: punto[0],
        y: punto[1],
        ox: zoom.ox,
        oy: zoom.oy
      };
    }
  });

  container.addEventListener('pointermove', (ev) => {
    if (!punteros.has(ev.pointerId)) return;
    const punto = puntoPantalla(ev);
    if (!punto) return;
    punteros.set(ev.pointerId, { x: punto[0], y: punto[1] });
    if (punteros.size >= 2) {
      if (!pinza) empezarPinza();
      if (!pinza || !(pinza.d0 > 0)) return;
      const d = distanciaPinza();
      const p = centroPinza();
      if (!(d > 0) || !p) return;
      const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pinza.z0 * (d / pinza.d0)));
      const cx = cssW / 2;
      const cy = cssH / 2;
      arrastrado = true;
      aplicarZoom({
        z,
        ox: p[0] - cx - z * (pinza.p0[0] - cx),
        oy: p[1] - cy - z * (pinza.p0[1] - cy)
      });
      return;
    }
    if (!arrastre || arrastre.id !== ev.pointerId) return;
    const dx = punto[0] - arrastre.x;
    const dy = punto[1] - arrastre.y;
    if (Math.hypot(dx, dy) > UMBRAL_ARRASTRE) arrastrado = true;
    aplicarZoom({ z: zoom.z, ox: arrastre.ox + dx, oy: arrastre.oy + dy });
  });

  function terminarPuntero(ev) {
    punteros.delete(ev.pointerId);
    if (arrastre && arrastre.id === ev.pointerId) arrastre = null;
    if (punteros.size < 2) pinza = null;
    // El clic posterior a un arrastre no debe mover el cursor del analizador.
    // Se limpia en el siguiente turno por si ese clic no llega (captura).
    if (arrastrado) {
      setTimeout(() => {
        arrastrado = false;
      }, 0);
    }
  }

  container.addEventListener('pointerup', terminarPuntero);
  container.addEventListener('pointercancel', terminarPuntero);

  // Teclado con el foco en el mapa (o en uno de sus marcadores): + y −
  // acercan y alejan, 0 vuelve a verlo entero.
  container.addEventListener('keydown', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.map-zoom')) return;
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const centro = [cssW / 2, cssH / 2];
    if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      zoomConAncla(zoom.z * ZOOM_PASO, centro);
    } else if (ev.key === '-' || ev.key === '_') {
      ev.preventDefault();
      zoomConAncla(zoom.z / ZOOM_PASO, centro);
    } else if (ev.key === '0') {
      ev.preventDefault();
      volverAVistaEntera();
    }
  });

  // Botones .map-zoom (los pone web-ui dentro de #mapa). Se conectan solo si
  // existen; sus clics no llegan a la selección ni al arrastre del mapa.
  const cajaZoom = container.querySelector('.map-zoom');
  if (cajaZoom) {
    cajaZoom.addEventListener('click', (ev) => {
      const boton = ev.target instanceof Element
        ? ev.target.closest('button[data-zoom]')
        : null;
      if (!boton || !cajaZoom.contains(boton)) return;
      ev.preventDefault();
      ev.stopPropagation();
      const accion = boton.getAttribute('data-zoom');
      const centro = [cssW / 2, cssH / 2];
      if (accion === 'in') zoomConAncla(zoom.z * ZOOM_PASO, centro);
      else if (accion === 'out') zoomConAncla(zoom.z / ZOOM_PASO, centro);
      else if (accion === 'reset') volverAVistaEntera();
    });
  }

  // El mapa entero se puede enfocar para usar +, − y 0; los marcadores
  // conservan su propio orden de tabulación dentro del SVG.
  if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '0');
  if (!container.hasAttribute('aria-label')) {
    container.setAttribute('aria-label',
      'Mapa del circuito. Con + y − acercas o alejas; con 0 vuelves a verlo entero.');
  }

  // Cursores del analizador: un punto por vuelta en la posición del cursor.
  // Van por encima de los marcadores, no reciben toques y no se anuncian
  // (la lectura accesible vive en HTML en #trazas-lectura).
  const grupoCursores = s('g', { class: 'map-cursors', 'aria-hidden': 'true' });
  grupoCursores.setAttribute('pointer-events', 'none');
  svg.appendChild(grupoCursores);
  let cursores = [];

  // M2: un único manejador en el SVG resuelve el toque por proximidad. Los
  // marcadores no llevan click propio, así que dos zonas de 44 px solapadas
  // ya no hacen ganar siempre a la curva posterior en el DOM.
  svg.addEventListener('click', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.map-zoom')) return;
    if (arrastrado) {
      arrastrado = false;
      return;
    }
    // Un clic sintético (teclado o producto de apoyo) llega sin coordenadas
    // útiles: se resuelve por el marcador que lo emitió.
    if (ev.detail === 0) {
      const origen = ev.target instanceof Element ? ev.target.closest('.corner-marker') : null;
      const id = origen ? origen.getAttribute('data-corner-id') : null;
      if (typeof id === 'string' && id !== '') {
        seleccionarDesdeMapa(id);
        return;
      }
      // Clic sintético sin marcador: no hay coordenadas de puntero fiables.
      return;
    }
    // El fondo de la insignia (número + nombre) se extiende más allá del
    // umbral de proximidad: pulsarlo selecciona su propia curva. El círculo de
    // toque invisible sigue resolviéndose por cercanía para no romper el toque
    // de zonas solapadas.
    const badgePulsado = ev.target instanceof Element
      ? ev.target.closest('.corner-badge')
      : null;
    if (badgePulsado) {
      const marcador = badgePulsado.closest('.corner-marker');
      const idBadge = marcador ? marcador.getAttribute('data-corner-id') : null;
      if (typeof idBadge === 'string' && idBadge !== '') {
        seleccionarDesdeMapa(idBadge);
        return;
      }
    }
    const punto = puntoDeEvento(ev);
    if (punto === null) return;
    // B-3 de ux-14: si el punto cae dentro del rectángulo de una insignia
    // colocada, se elige esa. Es determinista y evita que un toque sobre un
    // número desplazado seleccione la curva del círculo de toque vecino. Con
    // la capa de números oculta no hay insignias que resolver.
    if (!grupoMarcadores.classList.contains('is-hidden')) {
      const idInsignia = insigniaEnPunto(punto, insigniasVisibles);
      if (idInsignia !== null) {
        seleccionarDesdeMapa(idInsignia);
        return;
      }
    }
    const id = curvaMasCercana(punto, partes.filter((parte) => parte.visible).map((parte) => ({
      id: parte.corner.id,
      x: parte.centroToque[0],
      y: parte.centroToque[1]
    })), UMBRAL_TOQUE);
    if (id !== null) {
      seleccionarDesdeMapa(id);
      return;
    }
    // Clic o toque en la pista (fuera de los marcadores): mueve el cursor del
    // analizador a la s más cercana. Solo si la página lo ha pedido.
    if (onScrub !== null && vistaBase !== null) {
      const mundo = mundoDeEvento(ev);
      if (mundo !== null) {
        const sPista = sCercana(track, mundo[0], mundo[1]);
        if (sPista !== null) onScrub(sPista);
      }
    }
  });

  // Con captura de puntero, un clic corto en el mapa puede llegar al
  // contenedor en vez de al SVG: se resuelve ahí el mismo scrub del analizador
  // (sin duplicarlo cuando el clic sí nace en el SVG).
  container.addEventListener('click', (ev) => {
    if (onScrub === null || arrastrado) return;
    if (ev.target instanceof Element
      && (ev.target.closest('.track-overlay') || ev.target.closest('.corner-marker')
        || ev.target.closest('.map-zoom'))) return;
    if (ev.detail === 0) return;
    const mundo = mundoDeEvento(ev);
    if (mundo === null) return;
    const sPista = sCercana(track, mundo[0], mundo[1]);
    if (sPista !== null) onScrub(sPista);
  });

  // ----- posición de los marcadores -----

  // Convierte las coordenadas de pantalla de un evento a px del SVG (sin
  // viewBox: 1 unidad = 1 px CSS). Devuelve null si el navegador no expone
  // createSVGPoint / getScreenCTM.
  function puntoDeEvento(ev) {
    if (!ev || typeof svg.createSVGPoint !== 'function' || typeof svg.getScreenCTM !== 'function') {
      return null;
    }
    const ctm = svg.getScreenCTM();
    if (!ctm || typeof ctm.inverse !== 'function') return null;
    const x = Number(ev.clientX);
    const y = Number(ev.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    try {
      const p = svg.createSVGPoint();
      p.x = x;
      p.y = y;
      const local = p.matrixTransform(ctm.inverse());
      if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;
      return [local.x, local.y];
    } catch {
      return null;
    }
  }

  // Inversa de toScreen: de px del SVG a metros locales del mundo. Se usa
  // para convertir el clic en la pista a una s de la línea central.
  function mundoDeEvento(ev) {
    const punto = puntoDeEvento(ev);
    const vista = vistaAhora();
    if (punto === null || vista === null) return null;
    const escala = Number(vista.scale);
    if (!(escala > 0)) return null;
    const rx = (punto[0] - vista.dx) / escala;
    const ry = (punto[1] - vista.dy) / escala;
    const c = Math.cos(vista.angle);
    const sn = Math.sin(vista.angle);
    return [rx * c - ry * sn, rx * sn + ry * c];
  }

  // Redibuja un punto por vuelta en la s del cursor, sobre la trazada. El
  // halo lleva el guion de cada vuelta (continua, discontinua, punteada) y el
  // centro su color de datos, para no depender solo del color.
  function pintarCursores() {
    grupoCursores.replaceChildren();
    const vista = vistaAhora();
    if (vista === null || cursores.length === 0) return;
    for (const cursor of cursores) {
      // Ojo: la variable no puede llamarse `s`, que es la función de dom.js
      // que crea los nodos SVG de dos líneas más abajo (la tapaba y el
      // analizador se quedaba sin cursores).
      const sCursor = Number(cursor.s);
      if (!Number.isFinite(sCursor)) continue;
      const estilo = cursor && typeof cursor.estilo === 'string' ? cursor.estilo : 'ref';
      const def = ESTILOS_CURSOR[estilo] || ESTILOS_CURSOR.ref;
      const punto = linePointAtS(track, sCursor);
      const q = toScreen(vista, punto[0], punto[1]);
      const cx = q[0].toFixed(1);
      const cy = q[1].toFixed(1);
      const g = s('g', { class: `map-cursor map-cursor--${def.clase}` });
      const halo = s('circle', {
        class: 'map-cursor-halo',
        cx,
        cy,
        r: '8'
      });
      halo.setAttribute('fill', rgba(palette.asphalt, 0.9));
      halo.setAttribute('stroke', rgba(palette.line, 0.95));
      halo.setAttribute('stroke-width', '1.5');
      halo.setAttribute('stroke-dasharray', def.dash.join(' '));
      const centro = s('circle', {
        class: 'map-cursor-dot',
        cx,
        cy,
        r: String(def.radio)
      });
      centro.setAttribute('fill', rgba(palette[def.color], 1));
      centro.setAttribute('stroke', rgba(palette.asphalt, 1));
      centro.setAttribute('stroke-width', '1');
      g.append(halo, centro);
      grupoCursores.appendChild(g);
    }
  }

  // Visibilidad del aviso «Toca un número para ver la curva» (B-2): solo en
  // compacto, con la capa de números a la vista y alguna insignia colocada.
  function actualizarAvisoCompacto() {
    if (!avisoCompacto) return;
    const numerosVisibles = !grupoMarcadores.classList.contains('is-hidden');
    const algunaVisible = partes.some((parte) => parte.visible === true);
    avisoCompacto.hidden = !(mapaCompacto && numerosVisibles && algunaVisible);
  }

  // Etiqueta de cada curva: número + nombre cuando hay sitio; en compacto,
  // solo el número salvo la curva seleccionada o enfocada (05-12-2026).
  // colocarEtiquetas busca hueco alrededor del punto de la curva (primero
  // hacia fuera) y devuelve el rectángulo, la posición y la línea guía cuando
  // hizo falta alejarla. El círculo de toque se queda en el punto real de la
  // pista y la etiqueta también es pulsable.
  function reposicionarMarcadores() {
    const vista = vistaAhora();
    if (!vista) return;

    // Medidas reales del texto por texto: se reutilizan en la colocación para
    // que el ancho que se prueba sea el que se pinta. `visibility: hidden`
    // también se puede medir.
    const medidas = new Map();
    function medirTexto(texto) {
      const valor = medidas.get(texto);
      return Number.isFinite(valor) && valor > 0 ? valor : 0;
    }
    function medirNodo(nodo, texto) {
      if (!nodo || typeof nodo.getComputedTextLength !== 'function') return;
      try {
        const valor = Number(nodo.getComputedTextLength());
        if (Number.isFinite(valor) && valor > 0) medidas.set(texto, valor);
      } catch {
        // Sin medida fiable, anchoInsignia estima por caracteres.
      }
    }

    const dentro = [];
    for (const parte of partes) {
      const numero = String(parte.corner.number);
      medirNodo(parte.num, numero);
      if (parte.nombreCorto.length > 0) medirNodo(parte.nombreTxt, parte.nombreCorto);
      parte.ancho = anchoInsignia(numero, () => medirTexto(numero));
      parte.anchoNombre = parte.nombreCorto.length > 0
        ? anchoInsignia(parte.nombreCorto, () => medirTexto(parte.nombreCorto))
        : 0;

      const sApex = Number(parte.corner.sApex);
      if (!Number.isFinite(sApex)) {
        parte.punto = [0, 0];
        parte.fuera = [1, 0];
        continue;
      }
      const ladoFuera = parte.corner.side === 'left' ? 'right' : 'left';
      const pBorde = edgePointAtS(track, sApex, ladoFuera);
      const pEje = pointAtS(track, sApex);
      const pB = toScreen(vista, pBorde[0], pBorde[1]);
      const pE = toScreen(vista, pEje[0], pEje[1]);
      let dx = pB[0] - pE[0];
      let dy = pB[1] - pE[1];
      const d = Math.hypot(dx, dy);
      if (d > 1e-6) {
        dx /= d;
        dy /= d;
      } else {
        dx = 1;
        dy = 0;
      }
      // Punto real de la curva en la pista: es el ancla de la etiqueta, el
      // centro del toque y el punto pequeño que queda cuando la etiqueta se
      // aleja con línea guía.
      parte.punto = [pE[0], pE[1]];
      parte.fuera = [dx, dy];
      if (pE[0] >= -26 && pE[0] <= cssW + 26 && pE[1] >= -26 && pE[1] <= cssH + 26) {
        dentro.push(parte);
      }
    }

    // La curva seleccionada se coloca primero y el resto por número. La
    // etiqueta se busca alrededor del punto real de la curva, nunca de un
    // número suelto: no hay dos insignias por curva.
    const curvas = dentro.map((parte) => ({
      id: parte.corner.id,
      number: parte.corner.number,
      name: parte.corner.name,
      x: parte.punto[0],
      y: parte.punto[1],
      fuera: parte.fuera
    }));
    const seleccionId = typeof seleccion === 'string' ? seleccion : null;
    const colocadas = colocarEtiquetas(curvas, cssW, cssH, medirTexto, seleccionId, {
      escala: zoom.z
    });
    const porId = new Map();
    for (const colocada of colocadas) porId.set(colocada.id, colocada);
    // Rectángulos del clic (B-3) y modo compacto del aviso (B-2).
    insigniasVisibles.length = 0;
    mapaCompacto = colocadas.some((colocada) => colocada.compacto === true);

    for (const parte of partes) {
      const marcador = markerById.get(parte.corner.id) || null;
      const colocada = porId.get(parte.corner.id) || null;
      if (colocada === null || colocada === undefined) {
        // Fuera del área visible con el zoom: etiqueta oculta y sin foco.
        parte.centroToque = parte.punto;
        parte.visible = false;
        parte.nombreTxt.setAttribute('visibility', 'hidden');
        parte.guia.setAttribute('visibility', 'hidden');
        parte.dot.setAttribute('visibility', 'hidden');
        if (marcador) {
          marcador.classList.add('is-hidden');
          marcador.setAttribute('tabindex', '-1');
        }
        continue;
      }
      const izquierda = colocada.izquierda;
      const arriba = colocada.arriba;
      const anchoTotal = colocada.ancho;
      const altoInsignia = Number.isFinite(colocada.alto) && colocada.alto > 0
        ? colocada.alto
        : ALTO_INSIGNIA;
      const anchoNumero = Number.isFinite(colocada.anchoNumero) && colocada.anchoNumero > 0
        ? colocada.anchoNumero
        : parte.ancho;
      const centroY = arriba + altoInsignia / 2;
      const centroX = izquierda + anchoNumero / 2;
      // El círculo de toque se queda en el punto real de la curva en la pista.
      parte.centroToque = parte.punto;
      parte.visible = true;
      parte.hit.setAttribute('cx', parte.punto[0].toFixed(1));
      parte.hit.setAttribute('cy', parte.punto[1].toFixed(1));
      // Un único fondo para número y nombre: hereda fill/stroke de
      // .corner-badge, así el seleccionado se pinta con --map-selected. Las
      // esquinas se redondean a la mitad del alto, también en compacto.
      parte.vis.setAttribute('x', izquierda.toFixed(1));
      parte.vis.setAttribute('y', arriba.toFixed(1));
      parte.vis.setAttribute('width', String(anchoTotal));
      parte.vis.setAttribute('height', String(altoInsignia));
      parte.vis.setAttribute('rx', String(altoInsignia / 2));
      parte.vis.setAttribute('ry', String(altoInsignia / 2));
      parte.num.setAttribute('x', centroX.toFixed(1));
      parte.num.setAttribute('y', (centroY + 4.2).toFixed(1));
      // B-2 de ux-14: el número crece a 13 px en compacto, donde la insignia
      // mide 24 px. Se cambia aquí, cuando ya se sabe el modo; el mínimo de
      // 24 px absorbe la diferencia en la siguiente medida del texto.
      parte.num.setAttribute('font-size',
        String(colocada.compacto === true ? FUENTE_NUMERO_COMPACTA : FUENTE_NUMERO));
      // Rectángulo de la insignia para resolver el toque (B-3), en el mismo
      // orden en que se pinta (el último de la lista queda encima).
      insigniasVisibles.push({
        id: parte.corner.id,
        izquierda,
        arriba,
        ancho: anchoTotal,
        alto: altoInsignia
      });
      // En compacto el nombre solo se pinta en la curva seleccionada o
      // enfocada; el resto se queda en el número.
      if (parte.anchoNombre > 0 && colocada.mostrarNombre === true) {
        parte.nombreTxt.setAttribute('x',
          (izquierda + anchoNumero + GAP_ETIQUETA + RELLENO_INSIGNIA).toFixed(1));
        parte.nombreTxt.setAttribute('y', (centroY + 4).toFixed(1));
        parte.nombreTxt.setAttribute('visibility', 'visible');
      } else {
        parte.nombreTxt.setAttribute('visibility', 'hidden');
      }
      // Línea guía fina y punto en la pista solo si la etiqueta se alejó de su
      // curva. El punto es pequeño y no lleva número: el número está en la
      // etiqueta y no se repite sobre la trazada.
      if (colocada.guia) {
        parte.guia.setAttribute('x1', colocada.guia.x1.toFixed(1));
        parte.guia.setAttribute('y1', colocada.guia.y1.toFixed(1));
        parte.guia.setAttribute('x2', colocada.guia.x2.toFixed(1));
        parte.guia.setAttribute('y2', colocada.guia.y2.toFixed(1));
        parte.guia.setAttribute('stroke', rgba(palette.line, 0.55));
        parte.guia.setAttribute('visibility', 'visible');
        parte.dot.setAttribute('x', (parte.punto[0] - 2.5).toFixed(1));
        parte.dot.setAttribute('y', (parte.punto[1] - 2.5).toFixed(1));
        parte.dot.setAttribute('fill', rgba(palette.line, 1));
        parte.dot.setAttribute('stroke', rgba(palette.asphalt, 1));
        parte.dot.setAttribute('visibility', 'visible');
      } else {
        parte.guia.setAttribute('visibility', 'hidden');
        parte.dot.setAttribute('visibility', 'hidden');
      }
      // .corner-badge.is-selected destaca el nombre de la curva elegida.
      parte.badge.classList.toggle('is-selected', seleccion === parte.corner.id);
      if (marcador) {
        const numerosVisibles = !grupoMarcadores.classList.contains('is-hidden');
        const activo = seleccion !== null
          ? seleccion
          : (partes.length > 0 ? partes[0].corner.id : null);
        marcador.classList.remove('is-hidden');
        marcador.setAttribute('tabindex',
          numerosVisibles && activo === parte.corner.id ? '0' : '-1');
      }
    }
    actualizarAvisoCompacto();
  }

  // ----- repintado agrupado por rAF -----

  let rafPintado = false;
  function pedirRepintadoBase() {
    if (rafPintado) return;
    rafPintado = true;
    requestAnimationFrame(() => {
      rafPintado = false;
      const vista = vistaAhora();
      if (vista) paintBase(ctxBase, model, vista, capas, palette, seleccion);
    });
  }

  // ----- tamaño, dpr y vista -----

  function tangenteMeta() {
    const eps = Math.min(1, track.lengthM / 1000);
    const a = pointAtS(track, track.startFinishS - eps);
    const b = pointAtS(track, track.startFinishS + eps);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const d = Math.hypot(dx, dy);
    return d > 1e-9 ? [dx / d, dy / d] : [1, 0];
  }

  function redimensionar() {
    // La figura tiene borde de 1 px (box-sizing: border-box), así que su
    // getBoundingClientRect() mide 2 px más que la caja que ocupan el canvas y
    // el SVG (inset: 0 sobre la caja de contenido). Se mide el propio canvas:
    // el encaje y el pintado comparten entonces el mismo recuadro y los
    // márgenes de arriba y abajo salen iguales.
    const rect = canvasBase.getBoundingClientRect();
    const ancho = Math.max(1, Math.round(rect.width));
    const alto = Math.max(1, Math.round(rect.height));
    if (ancho === cssW && alto === cssH) return;
    cssW = ancho;
    cssH = alto;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasBase.width = Math.max(1, Math.round(ancho * dpr));
    canvasBase.height = Math.max(1, Math.round(alto * dpr));
    canvasAnim.width = Math.max(1, Math.round(ancho * dpr));
    canvasAnim.height = Math.max(1, Math.round(alto * dpr));
    ctxBase.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxAnim.setTransform(dpr, 0, 0, dpr, 0, 0);
    svg.setAttribute('width', String(ancho));
    svg.setAttribute('height', String(alto));

    // Encaje sobre todos los puntos (bordes incluidos) con la misma vista
    // para canvas y SVG. El zoom se guarda aparte (vistaAhora lo aplica).
    const todos = puntosDelTrazado(track);
    try {
      vistaBase = fitTransform(todos, tangenteMeta(), ancho, alto, PAD_VISTA);
    } catch {
      // Cuadro demasiado pequeño (figura escondida o sin CSS): se
      // recalculará en cuanto el ResizeObserver traiga un tamaño de verdad.
      return;
    }
    puntosBaseCache = null;
    zoom = limitarVista(zoom, ancho, alto);
    tocarAction();

    // Aspecto de la figura según el bbox girado: el eje largo, horizontal.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of todos) {
      const q = toScreen(vistaBase, p[0], p[1]);
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    const horizontal = maxX - minX >= maxY - minY;
    container.classList.toggle('track-map-figure--wide', horizontal);
    container.classList.toggle('track-map-figure--tall', !horizontal);

    reposicionarMarcadores();
    pintarCursores();
    pedirRepintadoBase();
    if (!animando) pintarCoche(sCoche);
  }

  // ----- coche -----

  let animando = false;
  let rafCoche = 0;
  let tCoche = 0;
  let cocheActivo = true;
  let mapaVisible = true;
  let sCoche = track.startFinishS;

  function pintarCoche(valorS) {
    const vista = vistaAhora();
    if (!vista) return;
    ctxAnim.clearRect(0, 0, cssW, cssH);
    if (cocheActivo) paintCar(ctxAnim, model, vista, palette, valorS);
  }

  function frameCoche(t) {
    const avance = (((t - tCoche) / DURACION_VUELTA) * track.lengthM) % track.lengthM;
    sCoche = avance < 0 ? avance + track.lengthM : avance;
    pintarCoche(sCoche);
    rafCoche = requestAnimationFrame(frameCoche);
  }

  function startCoche() {
    if (animando || !cocheActivo || !mapaVisible || document.hidden || mqReduced.matches) return;
    animando = true;
    // Al reanudar, el coche sigue donde estaba: no vuelve a la meta.
    tCoche = performance.now() - (sCoche / track.lengthM) * DURACION_VUELTA;
    rafCoche = requestAnimationFrame(frameCoche);
  }

  function stopCoche() {
    animando = false;
    if (rafCoche) cancelAnimationFrame(rafCoche);
    rafCoche = 0;
  }

  // ----- observadores -----

  // Tamaño: el ResizeObserver avisa nada más empezar a observar, así que
  // también corrige un primer cálculo hecho con el contenedor a medias.
  if (typeof ResizeObserver === 'function') {
    const observadorTam = new ResizeObserver(redimensionar);
    observadorTam.observe(container);
  } else {
    window.addEventListener('resize', redimensionar);
  }

  // Tema: repintar la base cuando cambia data-theme en <html>.
  if (typeof MutationObserver === 'function') {
    const observadorTema = new MutationObserver((registros) => {
      for (const registro of registros) {
        if (registro.attributeName !== 'data-theme') continue;
        palette = readPalette();
        pintarCursores();
        // Las guías de las etiquetas llevan el color del texto del tema.
        reposicionarMarcadores();
        pedirRepintadoBase();
        if (!animando) pintarCoche(sCoche);
      }
    });
    observadorTema.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCoche();
    else startCoche();
  });

  // El coche se pausa cuando el mapa no está a la vista.
  if (typeof IntersectionObserver === 'function') {
    const observadorVista = new IntersectionObserver((entradas) => {
      for (const entrada of entradas) mapaVisible = entrada.isIntersecting;
      if (mapaVisible) startCoche();
      else stopCoche();
    });
    observadorVista.observe(container);
  }

  if (typeof mqReduced.addEventListener === 'function') {
    mqReduced.addEventListener('change', () => {
      if (mqReduced.matches) {
        // Menos movimiento: el coche se queda parado en la meta.
        stopCoche();
        sCoche = track.startFinishS;
        pintarCoche(sCoche);
      } else {
        startCoche();
      }
    });
  }

  // ----- arranque -----

  redimensionar();
  pintarCoche(sCoche);
  startCoche();

  // ----- API -----

  return {
    // select(cornerId): selecciona sin mover la vista (preselección de carga o
    // de la URL). select(cornerId, { acercar: true }): además acerca a la
    // curva, como cuando la persona la elige en el mapa. Es una opción
    // compatible: la firma de siempre, select(cornerId), sigue valiendo.
    select(cornerId, opciones) {
      select(cornerId, opciones);
    },
    setLayer(name, visible) {
      const visto = Boolean(visible);
      if (name === 'racing-line' || name === 'brake-zones') {
        capas[name] = visto;
        pedirRepintadoBase();
      } else if (name === 'corner-numbers') {
        grupoMarcadores.classList.toggle('is-hidden', !visto);
        // B6: sin números no queda un grupo con nombre y nada que enfocar:
        // se oculta a la tecnología de apoyo y el SVG pasa a una etiqueta
        // neutra. Al volver a marcarlo se restaura todo.
        if (visto) {
          grupoMarcadores.removeAttribute('aria-hidden');
          svg.setAttribute('aria-label', etiquetaMapa);
          // Al volver a la vista, el texto ya se puede medir: se ajusta la
          // insignia al rótulo real.
          reposicionarMarcadores();
        } else {
          grupoMarcadores.setAttribute('aria-hidden', 'true');
          svg.setAttribute('aria-label', 'Mapa del circuito');
          for (const marker of markerById.values()) marker.setAttribute('tabindex', '-1');
        }
        actualizarAvisoCompacto();
      } else if (name === 'car') {
        cocheActivo = visto;
        if (visto) {
          startCoche();
        } else {
          stopCoche();
          ctxAnim.clearRect(0, 0, cssW, cssH);
        }
      }
    },
    // Un cursor por vuelta: [{s, estilo}], estilo 'ref' | 'a' | 'b' | 'c'.
    setCursors(lista) {
      const permitidos = new Set(['ref', 'a', 'b', 'c']);
      const limpia = [];
      if (Array.isArray(lista)) {
        for (const cursor of lista.slice(0, 4)) {
          if (!cursor || !Number.isFinite(Number(cursor.s))) continue;
          const estilo = permitidos.has(cursor.estilo) ? cursor.estilo : 'ref';
          limpia.push({ s: Number(cursor.s), estilo });
        }
      }
      cursores = limpia;
      pintarCursores();
    },
    // Colorea la trazada con el delta de la vuelta comparada (segundos:
    // positivo = pierdes). Sin arrays válidos se quita el color.
    setDeltaTrace(sArr, deltaArr) {
      if (esListaNumeros(sArr) && esListaNumeros(deltaArr) && sArr.length > 0
          && deltaArr.length > 0) {
        model.deltaTrace = { s: sArr, delta: deltaArr };
      } else {
        model.deltaTrace = null;
      }
      pedirRepintadoBase();
    },
    // Encuadra un tramo de la pista (por s, en metros) con una transición de
    // 250 ms; con prefers-reduced-motion, salto directo. Sigue la API del
    // módulo: { select, setLayer, zoomTo, resetZoom, ... }.
    zoomTo(sFrom, sTo) {
      // Un encuadre pedido desde la página no devuelve el foco a un marcador.
      cancelarFocoPendiente();
      encuadrarRango(sFrom, sTo);
    },
    resetZoom() {
      cancelarFocoPendiente();
      volverAVistaEntera();
    }
  };
}
