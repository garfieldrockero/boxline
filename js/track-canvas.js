// Pintado del mapa en Canvas 2D con los tokens del HUD (css/styles.css):
// asfalto, borde, trazada, selección, coche y rejilla.
//
// Orden de pintado (de abajo arriba): asfalto con su borde de 1 px a cada
// lado, pianos, la trazada (coloreada por tramos según lo que se hace), la
// línea de meta, el puente del cruce, la selección y el coche. Las insignias
// van en el SVG, por encima de todo.
//
// La trazada es la única que lleva color de datos y cada estado tiene el suyo
// (decisión de la persona del 06-12-2026): frenada fuerte en rojo y media en
// naranja, continuas; ligera en amarillo a trazos largos; solo levantar en azul
// a puntos y alivio en verde a trazos; a fondo o sin zona, blanca. Donde se
// solapan, manda la frenada. El resto del mapa es gris.
// El color nunca es la única diferencia: cada estado tiene además su forma
// (continuo, trazos o puntos), y con menos movimiento o sin color sigue
// leyéndose por la forma.
//
// Todos los grosores escalan con el lado corto del área del mapa en px CSS
// (L): en un mapa grande hay espacio y la trazada se ve; en uno pequeño se
// queda en el mínimo. Las fórmulas están en grosoresMapa(L). Nunca falla por
// un color que no se sepa parsear: se degrada a blanco, negro o gris neutro.

import { linePointAtS } from './track-geometry.js';

const TOKENS = {
  asphalt: '--map-asphalt',
  edge: '--map-edge',
  line: '--map-line',
  brakeHard: '--map-brake-hard',
  brakeMid: '--map-brake-mid',
  brakeLight: '--map-brake-light',
  lift: '--map-lift',
  relief: '--map-relief',
  gas: '--map-gas',
  selected: '--map-selected',
  car: '--map-car',
  grid: '--map-grid',
  deltaGain: '--delta-gana',
  deltaLoss: '--delta-pierde'
};

// Respaldo en blanco y negro si el token aún no existe en el CSS. La forma
// (banda sólida, guion, punto o raya) distingue los datos aunque el color
// falte.
const RESPALDOS = {
  asphalt: [0, 0, 0],
  edge: [255, 255, 255],
  line: [255, 255, 255],
  brakeHard: [255, 255, 255],
  brakeMid: [200, 200, 200],
  // Grises distintos para los estados nuevos: sin los tokens del CSS, la
  // forma (continuo, puntos o trazos) y el tono los separan entre sí.
  brakeLight: [150, 150, 150],
  lift: [110, 110, 110],
  relief: [170, 170, 170],
  gas: [255, 255, 255],
  selected: [255, 255, 255],
  car: [255, 255, 255],
  grid: [128, 128, 128],
  // Sin tokens --delta-gana/--delta-pierde, el delta se pinta en verde y
  // rojo de datos; la forma (trazo encima de la trazada) no depende del color.
  deltaGain: [62, 224, 122],
  deltaLoss: [255, 77, 94]
};

const GRIS = [128, 128, 128];
const PASOS_REJILLA = [25, 50, 100, 200, 500];

// Medidas de pantalla en px CSS. El lado corto del área del mapa (L) marca
// todos los grosores: asfalto = clamp(L × 0,045, 12, 36); de él sale la
// trazada y el resto, proporcionales. Con zoom del mapa todos los grosores se
// multiplican por √z (la pista se ve más gruesa al acercar, sin volverse
// enorme): lo aplica paintBase con view.z, que pone track-map.js.
const LADO_MAPA_POR_DEFECTO = 340;
const ASFALTO_PROPORCION = 0.045;
const ASFALTO_MIN_PX = 12;
const ASFALTO_MAX_PX = 36;
const ANCHO_BORDE_ASFALTO_PX = 2; // 1 px visible a cada lado del asfalto
const TRAZADA_PROPORCION = 0.45;
const TRAZADA_MIN_PX = 5;
const TRAZADA_MAX_PX = 14;
const ASFALTO_FACTOR_BASE_PX = 12; // factor 1 con el asfalto mínimo
const FACTOR_MAX = ASFALTO_MAX_PX / ASFALTO_FACTOR_BASE_PX;
const PIANO_BASE_PX = 1.5;
const SELECCION_BASE_PX = 2; // medida de referencia de la selección (grosoresMapa)
const PUENTE_BASE_PX = 8; // ancho extra de la sombra del puente
const META_BASE_PX = 2.5;
const DELTA_BASE_PX = 4; // trazo coloreado del delta sobre la trazada
const DELTA_NEUTRO_S = 0.005; // |Δt| por debajo de esto no se colorea

// Orden de referencia del pintado, de abajo arriba. Lo usa tests.html para
// comprobar que la trazada va sobre el asfalto y los pianos, y que el puente,
// la selección y el coche quedan encima.
export const ORDEN_PINTADO = [
  'asfalto', 'pianos', 'trazada', 'meta', 'puente', 'seleccion', 'coche'
];

// ---------- paleta ----------

// Divide por las comas de nivel 0 (respetando paréntesis anidados).
function separarComas(texto) {
  const partes = [];
  let profundidad = 0;
  let actual = '';
  for (const ch of texto) {
    if (ch === '(') {
      profundidad += 1;
      actual += ch;
    } else if (ch === ')') {
      profundidad = Math.max(0, profundidad - 1);
      actual += ch;
    } else if (ch === ',' && profundidad === 0) {
      partes.push(actual);
      actual = '';
    } else {
      actual += ch;
    }
  }
  if (actual.trim() !== '') partes.push(actual);
  return partes;
}

function colorDeHex(hex) {
  if (hex.length === 3) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16)
    ];
  }
  if (hex.length === 6) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16)
    ];
  }
  return null;
}

// Acepta #rgb/#rrggbb (con o sin alfa) y rgb()/rgba(). El light-dark() que
// algunos navegadores devuelven sin resolver se despacha aquí: se toma el
// color claro u oscuro según el tema activo.
function colorDeTexto(valor) {
  if (typeof valor !== 'string') return null;
  let texto = valor.trim().toLowerCase();
  if (texto.startsWith('light-dark(') && texto.endsWith(')')) {
    const partes = separarComas(texto.slice('light-dark('.length, -1));
    if (partes.length !== 2) return null;
    const claro = document.documentElement.getAttribute('data-theme') === 'light';
    texto = (claro ? partes[0] : partes[1]).trim();
  }
  if (texto.startsWith('#')) {
    let hex = texto.slice(1);
    if (hex.length === 8) hex = hex.slice(0, 6); // alfa ignorada
    return colorDeHex(hex);
  }
  const m = /^rgba?\(([^)]*)\)$/.exec(texto);
  if (!m) return null;
  const crudo = m[1].replace(/\//g, ' ');
  const partes = crudo.split(/[\s,]+/).filter((x) => x.length > 0);
  if (partes.length < 3) return null;
  const nums = [];
  for (let i = 0; i < 3; i++) {
    const n = Number(partes[i]);
    if (!Number.isFinite(n)) return null;
    nums.push(Math.max(0, Math.min(255, Math.round(n))));
  }
  return nums;
}

// readPalette() lee los tokens del documento. Si un token no existe o no se
// puede parsear se usa su respaldo en blanco y negro (asfalto negro, el resto
// blanco o gris): pintar, nunca fallar.
export function readPalette() {
  let estilo = null;
  try {
    estilo = getComputedStyle(document.documentElement);
  } catch {
    estilo = null;
  }
  const paleta = {};
  for (const [nombre, token] of Object.entries(TOKENS)) {
    let crudo = '';
    if (estilo) {
      try {
        crudo = estilo.getPropertyValue(token);
      } catch {
        crudo = '';
      }
    }
    paleta[nombre] = colorDeTexto(crudo) || RESPALDOS[nombre] || GRIS;
  }
  return paleta;
}

// [r, g, b] + alfa → cadena rgba().
export function rgba(c, a) {
  const canal = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 128);
  const col = Array.isArray(c) ? c : GRIS;
  const alfa = Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
  return `rgba(${canal(col[0])}, ${canal(col[1])}, ${canal(col[2])}, ${alfa})`;
}

// ---------- medidas y helpers puros ----------

function acotar(valor, minimo, maximo) {
  return Math.max(minimo, Math.min(maximo, valor));
}

// Lado corto del área del mapa en px CSS. Sin dato válido se usa el mínimo,
// que deja todos los grosores en su suelo.
function ladoMapa(ladoMapaPx) {
  return Number.isFinite(ladoMapaPx) && ladoMapaPx > 0 ? ladoMapaPx : LADO_MAPA_POR_DEFECTO;
}

// Asfalto pintado de partida para un mapa de `ladoMapaPx` px CSS. Función
// pura: sin DOM y sin estado.
function asfaltoVisible(anchoAsfaltoPx) {
  return Number.isFinite(anchoAsfaltoPx) && anchoAsfaltoPx > 0
    ? anchoAsfaltoPx
    : ASFALTO_MIN_PX;
}

export function grosorAsfaltoMapa(ladoMapaPx) {
  return acotar(ladoMapa(ladoMapaPx) * ASFALTO_PROPORCION, ASFALTO_MIN_PX, ASFALTO_MAX_PX);
}

function factorDesdeAsfalto(anchoAsfaltoPx) {
  return acotar(asfaltoVisible(anchoAsfaltoPx) / ASFALTO_FACTOR_BASE_PX, 1, FACTOR_MAX);
}

// Ancho del asfalto en px de pantalla: el mayor entre el mínimo que marca el
// tamaño del mapa (clamp(L × 0,045, 12, 36)) y el ancho real escalado. Sin
// datos válidos, queda el mínimo. El zoom no entra aquí: paintBase multiplica
// el resultado por √z.
export function anchoAsfaltoPantalla(anchoM, escala, ladoMapaPx) {
  const base = grosorAsfaltoMapa(ladoMapaPx);
  const ancho = Number(anchoM);
  const k = Number(escala);
  const real = Number.isFinite(ancho) && ancho > 0 && Number.isFinite(k) && k > 0
    ? ancho * k
    : 0;
  return Math.max(base, real);
}

// Trazada: clamp(asfalto × 0,45, 5, 14) px. Es la protagonista del mapa
// después del cambio del 04-12-2026: lleva el color de datos por tramos.
export function grosorTrazada(anchoAsfaltoPx) {
  return acotar(
    asfaltoVisible(anchoAsfaltoPx) * TRAZADA_PROPORCION,
    TRAZADA_MIN_PX,
    TRAZADA_MAX_PX
  );
}

// Todos los grosores del mapa para un lado corto `L` en px CSS. Devuelve las
// medidas de base (la trazada usa luego el asfalto real, que puede crecer con
// el zoom) y el factor común de selección, piano, puente, meta y delta.
export function grosoresMapa(ladoMapaPx) {
  const lado = ladoMapa(ladoMapaPx);
  const asfalto = grosorAsfaltoMapa(lado);
  const factor = factorDesdeAsfalto(asfalto);
  return {
    lado,
    asfalto,
    borde: ANCHO_BORDE_ASFALTO_PX,
    trazada: grosorTrazada(asfalto),
    factor,
    piano: PIANO_BASE_PX * factor,
    seleccion: SELECCION_BASE_PX * factor,
    puente: PUENTE_BASE_PX * factor,
    meta: META_BASE_PX * factor,
    delta: DELTA_BASE_PX * factor
  };
}

// ---------- utilidades de pintado ----------

// Tamaño CSS del canvas: el respaldo está en px físicos y la transformación
// del contexto lleva el devicePixelRatio.
function medidasCanvas(ctx) {
  let dpr = 1;
  if (typeof ctx.getTransform === 'function') {
    try {
      const t = ctx.getTransform();
      if (Number.isFinite(t.a) && t.a > 0) dpr = t.a;
    } catch {
      dpr = 1;
    }
  }
  const w = ctx.canvas ? ctx.canvas.width : 0;
  const h = ctx.canvas ? ctx.canvas.height : 0;
  return [w / dpr, h / dpr];
}

// Proyector con la rotación trigonométrica precalculada (px CSS).
function proyector(view) {
  const c = Math.cos(view.angle);
  const sn = Math.sin(view.angle);
  const k = view.scale;
  return function proy(x, y) {
    const rx = x * c + y * sn;
    const ry = -x * sn + y * c;
    return [rx * k + view.dx, ry * k + view.dy];
  };
}

function trazarAbierta(ctx, puntos) {
  if (puntos.length < 2) return;
  ctx.moveTo(puntos[0][0], puntos[0][1]);
  for (let i = 1; i < puntos.length; i++) ctx.lineTo(puntos[i][0], puntos[i][1]);
}

function trazarCerrada(ctx, puntos) {
  trazarAbierta(ctx, puntos);
  if (puntos.length > 2) ctx.closePath();
}

// Traza la polilínea solo hasta `fraccion` (0..1) del recorrido, interpolando
// el último punto para que el trazo avance con suavidad. El revelado de la
// trazada usa esta variante abierta; al acabar se pinta la cerrada de siempre
// y el aspecto final es idéntico.
function trazarParcial(ctx, puntos, fraccion) {
  const n = puntos.length;
  if (n < 2) return;
  const corte = Math.max(0, Math.min(1, fraccion)) * (n - 1);
  const entero = Math.floor(corte);
  const resto = corte - entero;
  ctx.moveTo(puntos[0][0], puntos[0][1]);
  for (let i = 1; i <= entero; i++) {
    ctx.lineTo(puntos[i][0], puntos[i][1]);
  }
  if (entero < n - 1 && resto > 0) {
    const a = puntos[entero];
    const b = puntos[entero + 1];
    ctx.lineTo(a[0] + (b[0] - a[0]) * resto, a[1] + (b[1] - a[1]) * resto);
  }
}

// Centro y normales izquierdas (unitarias) de la línea central ya proyectados
// a px. Todo el pintado lateral se hace en pantalla: así el ancho de pantalla
// del asfalto se cumple en todo el trazado sin que el recorte anti-pliegues de
// la geometría (pensado para metros) vuelva a estrecharlo.
function pantallaDe(model, proj) {
  const n = Array.isArray(model.pts) ? model.pts.length : 0;
  const centro = new Array(n);
  for (let i = 0; i < n; i++) {
    centro[i] = proj(model.pts[i][0], model.pts[i][1]);
  }
  const nrms = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = centro[(i - 1 + n) % n];
    const b = centro[(i + 1) % n];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const d = Math.hypot(tx, ty);
    if (d > 1e-9) {
      tx /= d;
      ty /= d;
    } else {
      tx = 1;
      ty = 0;
    }
    nrms[i] = [ty, -tx];
  }
  return { centro, nrms };
}

// Anillo del asfalto como Path2D: un solo polígono que recorre el borde
// izquierdo hacia delante (con una vuelta extra a la primera sección para
// cerrar la costura de la meta) y el derecho hacia atrás. El relleno es la
// banda completa, sin la cuña que dejaría el corte entre la última y la
// primera muestra.
function anilloPantalla(pantalla, anchoPx) {
  const path = new Path2D();
  const centro = pantalla.centro;
  const nrms = pantalla.nrms;
  const n = centro.length;
  if (n < 3) return path;
  const mitad = (Number.isFinite(anchoPx) && anchoPx > 0 ? anchoPx : ASFALTO_MIN_PX) / 2;
  const m = n + 1;
  path.moveTo(centro[0][0] + nrms[0][0] * mitad, centro[0][1] + nrms[0][1] * mitad);
  for (let i = 1; i < m; i++) {
    const k = i % n;
    path.lineTo(centro[k][0] + nrms[k][0] * mitad, centro[k][1] + nrms[k][1] * mitad);
  }
  for (let i = m - 1; i >= 0; i--) {
    const k = i % n;
    path.lineTo(centro[k][0] - nrms[k][0] * mitad, centro[k][1] - nrms[k][1] * mitad);
  }
  path.closePath();
  return path;
}

// Punto de la pantalla en la distancia s, desplazado `offPx` px hacia la
// izquierda del sentido de marcha (negativo = derecha). s envuelve.
function puntoPantallaEnS(model, pantalla, s, offPx) {
  const centro = pantalla.centro;
  const nrms = pantalla.nrms;
  const n = centro.length;
  const L = Number(model.lengthM) > 0 ? Number(model.lengthM) : 1;
  let v = Number(s);
  if (!Number.isFinite(v)) v = 0;
  v = v % L;
  if (v < 0) v += L;
  const idx = (v / L) * n;
  const i0 = Math.floor(idx) % n;
  const f = idx - Math.floor(idx);
  const a = centro[i0];
  const b = centro[(i0 + 1) % n];
  const na = nrms[i0];
  const nb = nrms[(i0 + 1) % n];
  let nx = na[0] + (nb[0] - na[0]) * f;
  let ny = na[1] + (nb[1] - na[1]) * f;
  const d = Math.hypot(nx, ny);
  if (d > 1e-9) {
    nx /= d;
    ny /= d;
  } else {
    nx = na[0];
    ny = na[1];
  }
  const off = Number.isFinite(offPx) ? offPx : 0;
  return [
    a[0] + (b[0] - a[0]) * f + nx * off,
    a[1] + (b[1] - a[1]) * f + ny * off
  ];
}

// Muestreo de una banda paralela en pantalla entre dos valores de s. Tope
// duro de 2048 muestras por tramo (B-1 de la revisión de seguridad 3): un
// tramo gigante no puede disparar el coste de un repintado.
function puntosPantallaRango(model, pantalla, sFrom, sTo, pasoS, offPx) {
  const total = sTo - sFrom;
  const paso = Number.isFinite(pasoS) && pasoS > 0 ? pasoS : 2;
  const n = Math.min(Math.max(2, Math.ceil(total / paso) + 1), 2048);
  const puntos = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = sFrom + (total * i) / (n - 1);
    puntos[i] = puntoPantallaEnS(model, pantalla, s, offPx);
  }
  return puntos;
}

// Los guiones del estilo, escalados con el grosor y con un mínimo en píxeles
// de pantalla: por debajo de 2,5-3 px los trazos se confunden entre sí (UX A2).
// Los tramos cortos (1) usan el mínimo de 2,5 px para leerse como puntos; el
// resto nunca baja de 3 px.
const GUION_MIN_PX = 3;
const GUION_MIN_CORTO_PX = 2.5;

function guionesEnPantalla(dash, factor) {
  if (!Array.isArray(dash) || dash.length === 0) return [];
  const k = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return dash.map((v) => Math.max(v < 3 ? GUION_MIN_CORTO_PX : GUION_MIN_PX, v * k));
}

// Banda a lo largo de una polilínea, con el patrón de guiones del estilo.
function pintarBanda(ctx, puntos, estilo, anchoPx, dash) {
  ctx.beginPath();
  trazarAbierta(ctx, puntos);
  ctx.strokeStyle = estilo;
  ctx.lineWidth = anchoPx;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

function pasoRejilla(maxDimM) {
  for (const c of PASOS_REJILLA) {
    if (maxDimM / c <= 20) return c;
  }
  return PASOS_REJILLA[PASOS_REJILLA.length - 1];
}

// ---------- revelado progresivo de la trazada ----------

// La trazada se dibuja progresivamente en 1,2 s cuando el mapa entra en la
// vista; con movimiento reducido se pinta entera de golpe. Solo el trazo de la
// trazada va parcial: el resto de la base (asfalto, pianos, meta) está
// completo desde el primer píxel.
//
// Garantía: la trazada nunca queda invisible. Si el mapa ya está a la vista al
// montarse, el revelado arranca en el acto con algo de ventaja (para que el
// primer fotograma ya muestre línea). Mientras se espera al observador se pinta
// completa, y si en 1,5 s el observador no ha avisado se da por terminada. Un
// repintado por zoom, tema o tamaño reutiliza el mismo estado y no lo reinicia.
export const DURACION_DIBUJO_MS = 1200;

// Tope de espera antes de dar el revelado por hecho: si el
// IntersectionObserver no avisa (navegador que no lo entrega a tiempo, figura
// que nunca llega a intersectar), la trazada se pinta entera igualmente.
const ESPERA_REVELADO_MS = 1500;

// El primer fotograma del revelado arranca con este adelanto: la línea se ve
// desde el primer pintado y no se queda en un fotograma a cero que una captura
// pueda pillar.
const VENTAJA_INICIAL_MS = 180;

// Fracción (0..1) de la trazada que toca pintar según el tiempo transcurrido.
// Función pura y acotada: 0 antes de empezar y 1 en cuanto se cumple la
// duración. Curva easeOutQuad: arranca decidida y frena al final.
export function fraccionDibujo(transcurrido, duracion = DURACION_DIBUJO_MS) {
  const total = Number.isFinite(duracion) && duracion > 0 ? duracion : DURACION_DIBUJO_MS;
  const t = Number.isFinite(transcurrido) ? Math.max(0, transcurrido) : 0;
  if (t >= total) return 1;
  const x = t / total;
  return 1 - (1 - x) * (1 - x);
}

function menosMovimiento() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function ahoraMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

// ¿El canvas se ve ahora mismo? Se mide en el acto, sin esperar al
// observador, para poder arrancar el revelado en el primer pintado cuando el
// mapa ya está en pantalla. Sin medidas fiables se responde que no y decide el
// observador (o el tope de espera).
function enVistaAhora(canvas) {
  if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return false;
  try {
    const rect = canvas.getBoundingClientRect();
    const ancho = Number(window.innerWidth)
      || (document.documentElement ? document.documentElement.clientWidth : 0) || 0;
    const alto = Number(window.innerHeight)
      || (document.documentElement ? document.documentElement.clientHeight : 0) || 0;
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    return rect.bottom > 0 && rect.right > 0 && rect.top < alto && rect.left < ancho;
  } catch {
    return false;
  }
}

// Un estado por canvas: argumentos del último pintado, fase y el rAF en
// curso. Los canvas que no están en el documento (tests, figuras sueltas) no
// se animan: se pintan enteros y no dejan observadores colgando.
const REVELADOS = new WeakMap();

function estadoDeRevelado(ctx) {
  const canvas = ctx && ctx.canvas;
  if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) return null;
  let estado = REVELADOS.get(canvas);
  if (!estado) {
    estado = {
      ctx,
      args: null,
      fase: 'hecho',
      inicio: 0,
      raf: 0,
      observador: null,
      temporizador: 0
    };
    REVELADOS.set(canvas, estado);
    prepararRevelado(estado);
  }
  return estado;
}

function repintarRevelado(estado, progreso) {
  const a = estado.args;
  if (!a) return;
  pintarBaseCon(a.ctx, a.model, a.view, a.layers, a.palette, a.sel, progreso);
}

// Corta lo que quede pendiente (temporizador de espera y observador) para que
// un cambio de fase no deje callbacks sueltos que reinicien el revelado.
function cancelarEspera(estado) {
  if (estado.temporizador) {
    clearTimeout(estado.temporizador);
    estado.temporizador = 0;
  }
  if (estado.observador) {
    estado.observador.disconnect();
    estado.observador = null;
  }
}

function terminarRevelado(estado) {
  estado.fase = 'hecho';
  cancelarEspera(estado);
  if (estado.raf) {
    cancelAnimationFrame(estado.raf);
    estado.raf = 0;
  }
  repintarRevelado(estado, 1);
}

function pasoRevelado(estado) {
  estado.raf = 0;
  if (estado.fase !== 'animando') return;
  if (menosMovimiento()) {
    terminarRevelado(estado);
    return;
  }
  const progreso = fraccionDibujo(ahoraMs() - estado.inicio, DURACION_DIBUJO_MS);
  repintarRevelado(estado, progreso);
  if (progreso >= 1) {
    estado.fase = 'hecho';
    return;
  }
  estado.raf = requestAnimationFrame(() => pasoRevelado(estado));
}

function iniciarRevelado(estado) {
  if (estado.fase !== 'espera') return;
  cancelarEspera(estado);
  estado.fase = 'animando';
  estado.inicio = ahoraMs() - VENTAJA_INICIAL_MS;
  if (typeof requestAnimationFrame === 'function') {
    estado.raf = requestAnimationFrame(() => pasoRevelado(estado));
  } else {
    terminarRevelado(estado);
  }
}

function observarEntrada(estado) {
  if (typeof IntersectionObserver !== 'function') {
    iniciarRevelado(estado);
    return;
  }
  if (estado.observador) return;
  const canvas = estado.ctx.canvas;
  const observador = new IntersectionObserver((entradas) => {
    let visible = false;
    for (const entrada of entradas) {
      if (entrada.isIntersecting) visible = true;
    }
    if (!visible) return;
    observador.disconnect();
    estado.observador = null;
    iniciarRevelado(estado);
  });
  estado.observador = observador;
  observador.observe(canvas);
}

// Decide cómo empieza el revelado de un canvas recién pintado. Nunca deja la
// trazada oculta: o anima desde el primer fotograma con ventaja, o se pinta
// completa mientras espera, con tope de 1,5 s.
function prepararRevelado(estado) {
  if (menosMovimiento()) {
    estado.fase = 'hecho';
    return;
  }
  estado.fase = 'espera';
  if (enVistaAhora(estado.ctx.canvas)) {
    iniciarRevelado(estado);
    return;
  }
  observarEntrada(estado);
  if (estado.fase !== 'espera') return;
  estado.temporizador = setTimeout(() => {
    estado.temporizador = 0;
    if (estado.fase !== 'espera') return;
    if (estado.observador) {
      estado.observador.disconnect();
      estado.observador = null;
    }
    terminarRevelado(estado);
  }, ESPERA_REVELADO_MS);
}

// ---------- trazada coloreada por tramos ----------

// Un estilo por estado, con un color distinto para cada uno (decisión de la
// persona del 06-12-2026): rojo (fuerte), naranja (media), amarillo (ligera),
// azul (levantar) y verde (alivio). El color nunca va solo: continuo, trazos o
// puntos distinguen los estados aunque el color no se vea. La frenada ligera
// conserva el patrón largo 12/5 (ux-20): con el amarillo casi tan luminoso como
// la base, era la única forma de seguir distinguiéndola del blanco. La tabla es
// pública para que la leyenda del mapa describa los mismos patrones que se
// pintan (UX A2). Los guiones se escalan con el grosor en pintarTrazada, con un
// mínimo en píxeles de pantalla; «lift» lleva extremos redondos para leerse
// como puntos. El gas a fondo no se colorea (decisión de la persona del
// 04-12-2026): se queda en la base blanca, como el tramo sin zona.
export const ESTILO_TRAZADA = {
  brakeHard: { color: 'brakeHard', dash: [] },
  brakeMid: { color: 'brakeMid', dash: [] },
  brakeLight: { color: 'brakeLight', dash: [12, 5] },
  lift: { color: 'lift', dash: [1, 5], cap: 'round' },
  relief: { color: 'relief', dash: [6, 4] }
};

// Prioridad de las frenadas cuando dos se solapan: manda la más fuerte.
const PRIORIDAD_FRENADA = { heavy: 4, medium: 3, light: 2, lift: 1 };

// Estilo de la trazada en una s: la frenada manda sobre el alivio y, entre
// frenadas que se pisan, la más fuerte. Sin frenada ni alivio, null (blanco):
// el gas a fondo y el tramo sin zona se quedan en la base.
function estiloTrazadaEnS(model, s) {
  let frenada = null;
  let prioridad = 0;
  for (const corner of model.corners || []) {
    const brake = corner ? corner.brake : null;
    if (!brake || !PRIORIDAD_FRENADA[brake.intensity]) continue;
    const desde = Number(brake.sFrom);
    const hasta = Number(brake.sTo);
    if (!Number.isFinite(desde) || !Number.isFinite(hasta)) continue;
    if (!(s >= desde && s < hasta)) continue;
    const p = PRIORIDAD_FRENADA[brake.intensity];
    if (p > prioridad) {
      prioridad = p;
      frenada = brake.intensity;
    }
  }
  if (frenada === 'heavy') return 'brakeHard';
  if (frenada === 'medium') return 'brakeMid';
  if (frenada === 'light') return 'brakeLight';
  if (frenada === 'lift') return 'lift';

  for (const zona of model.zones || []) {
    if (!zona || zona.type !== 'relief') continue;
    const desde = Number(zona.sFrom);
    const hasta = Number(zona.sTo);
    if (!Number.isFinite(desde) || !Number.isFinite(hasta)) continue;
    if (s >= desde && s < hasta) return 'relief';
  }
  return null;
}

// Tramos de la trazada con el mismo estilo. Se recorre el anillo desde la
// primera transición para que un tramo que cruza la meta no se parta en dos.
// `indices` recorren linePts; un único tramo cubre todo el anillo (cerrado).
function tramosTrazada(model) {
  const pts = model.linePts;
  const n = Array.isArray(pts) ? pts.length : 0;
  if (n < 2) return [];
  const L = Number(model.lengthM);
  if (!(L > 0)) return [];
  const estilos = new Array(n);
  for (let j = 0; j < n; j++) {
    estilos[j] = estiloTrazadaEnS(model, (j * L) / n);
  }
  let inicio = -1;
  for (let j = 0; j < n; j++) {
    if (estilos[j] !== estilos[(j - 1 + n) % n]) {
      inicio = j;
      break;
    }
  }
  if (inicio === -1) {
    const indices = new Array(n);
    for (let j = 0; j < n; j++) indices[j] = j;
    return [{ estilo: estilos[0], indices, cerrado: true }];
  }
  const tramos = [];
  let estilo = estilos[inicio];
  let indices = [inicio];
  for (let k = 1; k < n; k++) {
    const idx = (inicio + k) % n;
    if (estilos[idx] === estilo) {
      indices.push(idx);
    } else {
      tramos.push({ estilo, indices, cerrado: false });
      estilo = estilos[idx];
      indices = [idx];
    }
  }
  tramos.push({ estilo, indices, cerrado: false });
  return tramos;
}

// Pinta la trazada: una base blanca continua y encima los tramos de color
// (frenadas y alivio; el gas a fondo no se colorea y se queda en la base).
// Con 'brake-zones' desactivada (la casilla ahora significa «colorear la
// trazada»), se queda toda en --map-line. El revelado progresivo recorta
// también los tramos de color al mismo avance que la base.
function pintarTrazada(ctx, model, proj, palette, anchoPx, colorear, avance) {
  const pts = model.linePts;
  if (!Array.isArray(pts) || pts.length < 2) return;
  const puntos = pts.map((p) => proj(p[0], p[1]));
  const factorDash = Math.max(1, anchoPx / 4);
  const completo = avance >= 1;
  const limite = completo ? pts.length : Math.max(0, Math.ceil(avance * pts.length));
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  ctx.beginPath();
  if (completo) trazarCerrada(ctx, puntos);
  else trazarParcial(ctx, puntos, avance);
  ctx.setLineDash([]);
  ctx.strokeStyle = rgba(palette.line, 1);
  ctx.lineWidth = anchoPx;
  ctx.stroke();
  if (colorear) {
    for (const tramo of tramosTrazada(model)) {
      if (tramo.estilo === null) continue;
      const def = ESTILO_TRAZADA[tramo.estilo];
      if (!def) continue;
      const indices = [];
      // El primer vértice de un tramo también cierra el segmento anterior:
      // se incluye para que no quede un hueco blanco de una muestra en el
      // cambio de color. En el revelado parcial no se adelanta nada.
      if (completo && !tramo.cerrado) {
        indices.push((tramo.indices[0] - 1 + pts.length) % pts.length);
      }
      for (const idx of tramo.indices) {
        if (idx < limite) indices.push(idx);
      }
      if (indices.length < 2) continue;
      // Una frenada puede medir muy pocos metros (La Source, 6,4 m): en
      // pantalla queda por debajo del grosor del trazo y se confundiría con
      // la base blanca. Los tramos más cortos que su propio grosor se rematan
      // con extremos redondos para que el color se vea; el resto, rectos.
      let largoTramo = 0;
      for (let i = 1; i < indices.length; i++) {
        const p = puntos[indices[i - 1]];
        const q = puntos[indices[i]];
        largoTramo += Math.hypot(q[0] - p[0], q[1] - p[1]);
      }
      ctx.beginPath();
      ctx.moveTo(puntos[indices[0]][0], puntos[indices[0]][1]);
      for (let i = 1; i < indices.length; i++) {
        const q = puntos[indices[i]];
        ctx.lineTo(q[0], q[1]);
      }
      if (completo && tramo.cerrado) ctx.closePath();
      ctx.strokeStyle = rgba(palette[def.color], 1);
      ctx.lineWidth = anchoPx;
      const corto = largoTramo < anchoPx;
      ctx.lineCap = def.cap === 'round' || corto ? 'round' : 'butt';
      ctx.setLineDash(guionesEnPantalla(def.dash, factorDash));
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

// ---------- capa base ----------

// paintBase(ctx, model, view, layers, palette, sel): model es el Track de
// buildTrack más corners y zones; layers lleva las capas conmutables
// ('racing-line', 'brake-zones', que ahora colorea la trazada); sel es el id
// de la curva seleccionada. La trazada se revela progresivamente la primera
// vez que el mapa entra en la vista; el resto se pinta completo desde el
// principio.
export function paintBase(ctx, model, view, layers, palette, sel) {
  const estado = estadoDeRevelado(ctx);
  if (!estado) {
    pintarBaseCon(ctx, model, view, layers, palette, sel, 1);
    return;
  }
  estado.args = { ctx, model, view, layers, palette, sel };
  if (estado.fase === 'espera') {
    // Mientras se espera al observador, la traza se pinta entera: así nunca
    // queda invisible si el aviso tarda o no llega. El revelado, cuando
    // arranca, es un efecto de entrada y no un requisito para verla.
    pintarBaseCon(ctx, model, view, layers, palette, sel, 1);
    observarEntrada(estado);
    return;
  }
  if (estado.fase === 'animando') {
    pintarBaseCon(ctx, model, view, layers, palette, sel,
      fraccionDibujo(ahoraMs() - estado.inicio, DURACION_DIBUJO_MS));
    return;
  }
  pintarBaseCon(ctx, model, view, layers, palette, sel, 1);
}

function pintarBaseCon(ctx, model, view, layers, palette, sel, progreso) {
  if (!ctx || !model || !view) return;
  if (!Array.isArray(model.pts) || model.pts.length < 3) return;
  const avance = Number.isFinite(progreso) ? Math.max(0, Math.min(1, progreso)) : 1;
  const capas = layers || {};
  const medidas = medidasCanvas(ctx);
  const W = medidas[0];
  const H = medidas[1];
  if (!(W > 0) || !(H > 0)) return;
  const proj = proyector(view);
  const escala = Number(view.scale);
  ctx.clearRect(0, 0, W, H);

  // 1. Rejilla HUD en metros: cada celda mide lo mismo sobre la pantalla.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of model.pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const maxDim = Math.max(maxX - minX, maxY - minY);
  const celda = pasoRejilla(maxDim) * escala;
  if (Number.isFinite(celda) && celda >= 2) {
    const origen = proj(0, 0);
    ctx.save();
    ctx.strokeStyle = rgba(palette.grid, 0.22);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = origen[0] + Math.ceil((0 - origen[0]) / celda) * celda; x <= W; x += celda) {
      if (x < 0) continue;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = origen[1] + Math.ceil((0 - origen[1]) / celda) * celda; y <= H; y += celda) {
      if (y < 0) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // L es el lado corto del área del mapa en px CSS: de él salen todos los
  // grosores. Con el zoom del mapa (view.z, 1..8) todos los grosores se
  // multiplican por √z: al acercar la pista se ve más gruesa sin volverse
  // enorme. Se calcula el grosor base sin zoom (escala / z) y se aplica √z.
  const L = Math.min(W, H);
  const zoomMapa = Number.isFinite(view.z) && view.z > 1 ? Math.min(8, view.z) : 1;
  const factorZoom = Math.sqrt(zoomMapa);
  const escalaMapa = escala / zoomMapa;
  const asfaltoPx = anchoAsfaltoPantalla(model.widthM, escalaMapa, L) * factorZoom;
  const factor = factorDesdeAsfalto(asfaltoPx);
  const pantalla = pantallaDe(model, proj);
  const anillo = anilloPantalla(pantalla, asfaltoPx);
  const pasoS = Math.max(1, (model.RS || 4) / 2);

  // 2. Asfalto: primero un anillo 2 px más ancho en --map-edge (1 px visible
  // por fuera a cada lado) y encima el asfalto con su ancho de pantalla.
  ctx.fillStyle = rgba(palette.edge, 1);
  ctx.fill(anilloPantalla(pantalla, asfaltoPx + ANCHO_BORDE_ASFALTO_PX));
  ctx.fillStyle = rgba(palette.asphalt, 1);
  ctx.fill(anillo);

  // 3. Pianos: solo el borde interior de cada curva, alternando cada 4 m de s.
  // En blanco y negro se alternan dos opacidades del borde, sin color.
  for (const corner of model.corners || []) {
    pintarPianos(ctx, model, pantalla, corner, palette, pasoS, asfaltoPx, factor);
  }

  // 4. Trazada (capa conmutable): clamp(asfalto × 0,45, 5, 14) px, más
  // gruesa que antes. La base es blanca continua y encima van los tramos de
  // color (frenada y alivio); sin la capa 'brake-zones' se queda blanca.
  // Durante el revelado se pinta el tramo ya recorrido.
  if (capas['racing-line'] !== false && Array.isArray(model.linePts) && model.linePts.length > 1
      && avance > 0) {
    pintarTrazada(ctx, model, proj, palette, grosorTrazada(asfaltoPx),
      capas['brake-zones'] !== false, avance);
  }

  // 4b. Delta de la vuelta comparada (analizador): encima de la trazada y
  // con los tokens de datos --delta-gana/--delta-pierde. Sin datos, nada.
  pintarDeltaTrace(ctx, model, view, palette, factor);

  // 5. Línea de meta: del borde izquierdo al derecho del asfalto pintado.
  const sMeta = Number(model.startFinishS);
  if (Number.isFinite(sMeta)) {
    const a = puntoPantallaEnS(model, pantalla, sMeta, asfaltoPx / 2);
    const b = puntoPantallaEnS(model, pantalla, sMeta, -asfaltoPx / 2);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = rgba(palette.edge, 1);
    ctx.lineWidth = META_BASE_PX * factor;
    ctx.setLineDash([4 * factor, 4 * factor]);
    ctx.stroke();
    ctx.restore();
  }

  // 6. Puente del cruce (A5): el último asfalto en pintar, para que el tramo
  // de abajo (trazada y meta) quede tapado por el tramo de arriba.
  if (model.crossing) pintarPuente(ctx, model, palette, pasoS, asfaltoPx, pantalla, factor);

  // 7. Curva seleccionada: un velo suave con --map-selected y poca opacidad,
  // recortado al asfalto. Sin bordes opacos: la trazada de color se sigue
  // leyendo por debajo. El coche va en su canvas animado, más arriba.
  const seleccionada = typeof sel === 'string'
    ? (model.corners || []).find((c) => c && c.id === sel) || null
    : null;
  if (seleccionada) {
    const sSelFrom = Number(seleccionada.sStart);
    const sSelTo = Number(seleccionada.sEnd);
    if (Number.isFinite(sSelFrom) && Number.isFinite(sSelTo) && sSelTo > sSelFrom) {
      ctx.save();
      ctx.clip(anillo);
      const puntos = puntosPantallaRango(model, pantalla, sSelFrom, sSelTo, pasoS, 0);
      // Ancho del asfalto y opacidad baja: solo tiñe la pista de la curva.
      pintarBanda(ctx, puntos, rgba(palette.selected, 0.12), asfaltoPx, []);
      ctx.restore();
    }
  }
}

// Delta de la vuelta comparada sobre la trazada. model.deltaTrace lleva
// {s:[], delta:[]} en las mismas muestras (s de nuestra pista, delta en
// segundos: positivo = pierdes, negativo = ganas). Los tramos casi neutros no
// se pintan y dejan ver la trazada de debajo. El salto de la meta
// (s que vuelve a 0) corta el trazo en vez de cruzar el mapa entero.
function pintarDeltaTrace(ctx, model, view, palette, factor) {
  const traza = model && model.deltaTrace;
  if (!traza || !traza.s || !traza.delta) return;
  if (typeof traza.s.length !== 'number' || typeof traza.delta.length !== 'number') return;
  const total = Math.min(traza.s.length, traza.delta.length);
  if (total < 2) return;
  const L = Number(model.lengthM);
  if (!(L > 0)) return;
  const proj = proyector(view);
  const gana = new Path2D();
  const pierde = new Path2D();
  let hayGana = false;
  let hayPierde = false;
  let previo = null;
  for (let i = 0; i < total; i++) {
    const s = Number(traza.s[i]);
    const delta = Number(traza.delta[i]);
    if (!Number.isFinite(s) || !Number.isFinite(delta)) {
      previo = null;
      continue;
    }
    const p = linePointAtS(model, s);
    const q = proj(p[0], p[1]);
    if (previo !== null) {
      const paso = Math.abs(s - previo.s);
      if (paso > 0 && paso < L / 2) {
        if (delta > DELTA_NEUTRO_S) {
          pierde.moveTo(previo.q[0], previo.q[1]);
          pierde.lineTo(q[0], q[1]);
          hayPierde = true;
        } else if (delta < -DELTA_NEUTRO_S) {
          gana.moveTo(previo.q[0], previo.q[1]);
          gana.lineTo(q[0], q[1]);
          hayGana = true;
        }
      }
    }
    previo = { s, q };
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = DELTA_BASE_PX * factor;
  if (hayGana) {
    ctx.strokeStyle = rgba(palette.deltaGain, 1);
    ctx.stroke(gana);
  }
  if (hayPierde) {
    ctx.strokeStyle = rgba(palette.deltaLoss, 1);
    ctx.stroke(pierde);
  }
  ctx.restore();
}

// Pianos del borde interior de la curva: banda proporcional al factor pegada
// al borde del asfalto pintado, alternando dos opacidades del borde
// (blanco/negro) cada 4 m de s. Se rellena como polígono para no mezclarse
// con el trazo de la trazada en las pruebas por grosor y guiones.
function pintarPianos(ctx, model, pantalla, corner, palette, pasoS, asfaltoPx, factor) {
  const mitad = asfaltoPx / 2;
  if (!(mitad > 2)) return;
  const sStart = Number(corner.sStart);
  const sEnd = Number(corner.sEnd);
  if (!Number.isFinite(sStart) || !Number.isFinite(sEnd) || sEnd <= sStart) return;
  const haciaIzquierda = corner.side !== 'right'; // side = lado del vértice
  const banda = Math.min(PIANO_BASE_PX * factor, Math.max(1, mitad / 4));
  const offExterno = haciaIzquierda ? mitad : -mitad;
  const offInterior = haciaIzquierda ? mitad - banda : -(mitad - banda);
  const bloques = Math.max(1, Math.ceil((sEnd - sStart) / 4));
  for (let b = 0; b < bloques; b++) {
    const sA = sStart + b * 4;
    const sB = Math.min(sEnd, sA + 4);
    if (!(sB > sA)) continue;
    const exterior = puntosPantallaRango(model, pantalla, sA, sB, pasoS, offExterno);
    const interior = puntosPantallaRango(model, pantalla, sA, sB, pasoS, offInterior);
    const path = new Path2D();
    path.moveTo(exterior[0][0], exterior[0][1]);
    for (let i = 1; i < exterior.length; i++) {
      path.lineTo(exterior[i][0], exterior[i][1]);
    }
    for (let i = interior.length - 1; i >= 0; i--) {
      path.lineTo(interior[i][0], interior[i][1]);
    }
    path.closePath();
    ctx.fillStyle = rgba(palette.edge, b % 2 === 0 ? 1 : 0.35);
    ctx.fill(path);
  }
}

// ---------- puente (MAPA-V2 A5) ----------

// En un circuito que se cruza a sí mismo (un ocho con puente, como Suzuka),
// el tramo sOver ± 40 m se pinta otra vez encima: primero una sombra fina
// que marca el puente y después el asfalto con su borde, de forma que la
// trazada del tramo de abajo queda tapada.
const PUENTE_MEDIO_M = 40; // m a cada lado del cruce

function pintarPuente(ctx, model, palette, pasoS, asfaltoPx, pantalla, factor) {
  const crossing = model.crossing;
  if (!isObjPuro(crossing)) return;
  const sOver = Number(crossing.sOver);
  const L = Number(model.lengthM);
  if (!Number.isFinite(sOver) || !Number.isFinite(L) || L <= 0) return;
  const centro = puntosPantallaRango(model, pantalla, sOver - PUENTE_MEDIO_M,
    sOver + PUENTE_MEDIO_M, pasoS, 0);
  const izq = puntosPantallaRango(model, pantalla, sOver - PUENTE_MEDIO_M,
    sOver + PUENTE_MEDIO_M, pasoS, asfaltoPx / 2);
  const der = puntosPantallaRango(model, pantalla, sOver - PUENTE_MEDIO_M,
    sOver + PUENTE_MEDIO_M, pasoS, -asfaltoPx / 2);
  // 1. Sombra fina: banda algo más ancha que el asfalto bajo el puente.
  ctx.save();
  ctx.beginPath();
  trazarAbierta(ctx, centro);
  ctx.strokeStyle = rgba(palette.edge, 0.35);
  ctx.lineWidth = asfaltoPx + PUENTE_BASE_PX * factor;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
  // 2. Asfalto del puente con su borde (el contorno cierra en los dos
  // extremos: aquí el tramo es local y sí conviene tapar los cortes).
  ctx.beginPath();
  ctx.moveTo(izq[0][0], izq[0][1]);
  for (let i = 1; i < izq.length; i++) ctx.lineTo(izq[i][0], izq[i][1]);
  for (let i = der.length - 1; i >= 0; i--) ctx.lineTo(der[i][0], der[i][1]);
  ctx.closePath();
  ctx.fillStyle = rgba(palette.asphalt, 1);
  ctx.fill();
  ctx.strokeStyle = rgba(palette.edge, 1);
  ctx.lineWidth = ANCHO_BORDE_ASFALTO_PX * factor;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function isObjPuro(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------- coche ----------

// paintCar(ctx, model, view, palette, sCar): círculo de 5 px sobre la
// trazada, con --map-car y un borde del color del asfalto para separarlo del
// fondo. El canvas dinámico lo limpia quien lo llama (un clearRect por frame).
export function paintCar(ctx, model, view, palette, sCar) {
  if (!ctx || !model || !view) return;
  const proj = proyector(view);
  const p = linePointAtS(model, Number.isFinite(sCar) ? sCar : 0);
  const q = proj(p[0], p[1]);
  ctx.save();
  ctx.beginPath();
  ctx.arc(q[0], q[1], 5, 0, Math.PI * 2);
  ctx.fillStyle = rgba(palette.car, 1);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(palette.asphalt, 1);
  ctx.stroke();
  ctx.restore();
}
