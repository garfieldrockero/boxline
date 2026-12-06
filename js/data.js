// Carga y validación de los JSON de data/. Todo lo externo es hostil:
// se valida entero y, si algo no cuadra, se rechaza el fichero.

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB

const encoder = new TextEncoder();

// Tamaño real en bytes (UTF-8) de un texto. El límite de 2 MB se mide en
// bytes, no en caracteres: con texto multibyte, length() engaña a la baja.
export function byteLength(text) {
  if (typeof text !== 'string') return 0;
  return encoder.encode(text).length;
}

export class DataError extends Error {
  constructor(message, file = '') {
    super(message);
    this.name = 'DataError';
    this.file = file;
  }
}

function fail(msg, file = '') {
  throw new DataError(msg, file);
}

const ID_RE = /^[a-z0-9-]{1,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Nada de HTML ni Markdown en los textos. Desde la revisión de seguridad 6
// (B-4) se rechaza cualquier apertura de etiqueta, aunque no traiga «>»:
// `<img src=x onerror=...` ya no pasa la validación. El texto plano con un
// «<» suelto («3 < 4») sigue siendo válido.
const MARKUP_RE = /<\/?[a-z]|`|\*\*/i;
// Marca de glosario en un texto (CONTRATO §1): [[texto visible|id]].
// Ojo: es global; con .test() habría que vigilar lastIndex, así que solo
// se usa con .match() y .replace().
const MARK_RE = /\[\[([^\[\]|]{1,60})\|([a-z0-9-]{1,32})\]\]/g;
// Número de curva: "1", "10" o "10a". Nada de rangos ni texto libre.
// Número de curva o complejo: "1", "10a", "1-2", "8-8a", "10-12".
const NUMBER_RE = /^[0-9]{1,2}[a-z]?(?:-[0-9]{1,2}[a-z]?)?$/;
// Nada de caracteres de control (C0 y DEL) en los textos visibles: son
// invisibles y solo traen sorpresas (observación de la revisión 3).
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ¿Tiene el objeto exactamente estas claves, ni más ni menos? Se usa en el
// índice v3 para no dejar pasar campos inesperados.
function tieneClavesExactas(obj, claves) {
  const propias = Object.keys(obj);
  if (propias.length !== claves.length) return false;
  return claves.every((clave) => Object.prototype.hasOwnProperty.call(obj, clave));
}

function reqString(value, label, max, file) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`"${label}" debe ser un texto no vacío.`, file);
  }
  if (value.length > max) {
    fail(`"${label}" supera los ${max} caracteres (tiene ${value.length}).`, file);
  }
  if (MARKUP_RE.test(value)) {
    fail(`"${label}" no puede llevar HTML ni Markdown.`, file);
  }
  if (CONTROL_RE.test(value)) {
    fail(`"${label}" no puede llevar caracteres de control.`, file);
  }
  // Las marcas de glosario solo se permiten en los campos de consejos que
  // pasan por reqMarkedText(): en el resto son un error de datos.
  if (value.includes('[[') || value.includes(']]')) {
    fail(`"${label}" no puede llevar marcas de glosario ([[ ]]).`, file);
  }
  return value;
}

function reqInt(value, min, max, label, file) {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`"${label}" debe ser un entero entre ${min} y ${max}.`, file);
  }
  return value;
}

function reqPositiveNumber(value, label, file) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    fail(`"${label}" debe ser un número mayor que cero.`, file);
  }
  return value;
}

// Número real (no necesariamente entero) dentro de un rango.
function reqNumber(value, min, max, label, file) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    fail(`${label} debe ser un número entre ${min} y ${max}.`, file);
  }
  return value;
}

// Texto de consejo que puede llevar marcas de glosario, [[texto visible|id]]
// (CONTRATO §1). Reglas: fuera de las marcas válidas no puede quedar "[[",
// "]]" ni "|"; el HTML/Markdown se comprueba sobre el texto visible; los
// límites de longitud se cuentan también sobre el texto visible, sin las
// marcas; y, si se pasa el glosario (idsGlosario, un Set), el id de cada
// marca tiene que existir en él. Con idsGlosario null solo se comprueba la
// sintaxis (la página carga el glosario aparte y puede no existir aún).
function reqMarkedText(value, label, max, file, idsGlosario) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`"${label}" debe ser un texto no vacío.`, file);
  }
  // El control se hace sobre el texto entero: las marcas válidas solo
  // contienen corchetes, barra y el id, así que un carácter de control
  // siempre acaba en el texto visible.
  if (CONTROL_RE.test(value)) {
    fail(`"${label}" no puede llevar caracteres de control.`, file);
  }
  const marcas = value.match(MARK_RE) || [];
  const ids = [];
  for (const marca of marcas) {
    const m = /^\[\[([^\[\]|]{1,60})\|([a-z0-9-]{1,32})\]\]$/.exec(marca);
    if (m !== null) ids.push(m[2]);
  }
  const visible = value.replace(MARK_RE, '$1');
  if (visible.includes('[[') || visible.includes(']]') || visible.includes('|')) {
    fail(`"${label}" tiene una marca de glosario mal formada: fuera de las marcas no puede haber "[[", "]]" ni "|".`, file);
  }
  if (visible.length > max) {
    fail(`"${label}" supera los ${max} caracteres contando solo el texto visible (tiene ${visible.length}).`, file);
  }
  if (MARKUP_RE.test(visible)) {
    fail(`"${label}" no puede llevar HTML ni Markdown.`, file);
  }
  if (idsGlosario !== null) {
    for (const id of ids) {
      if (!idsGlosario.has(id)) {
        fail(`"${label}" enlaza el término "${id}", que no existe en data/glossary.json.`, file);
      }
    }
  }
  return value;
}

// ---------- circuits.json (versión 2: geometría métrica real) ----------

const DIRECTIONS = ['cw', 'ccw'];
const CORNER_TYPES = ['hairpin', 'slow', 'medium', 'fast', 'chicane', 'kink'];
const INTENSITIES = ['heavy', 'medium', 'light', 'lift', 'none'];

// Guía por clase de coche (CONTRATO §1, «Guía por clase de coche»): lista
// cerrada de ids. La comparten js/data.js y js/storage.js (clave
// claseCircuito de irapp:v1), para no duplicarla.
export const CLASS_IDS = [
  'gt3', 'gt4', 'tcr', 'porsche-cup', 'mx5', 'gr86', 'f4', 'formula-vee',
  'ff1600', 'usf2000-pro', 'f3-fr', 'super-formula', 'indycar', 'f1', 'lmp2',
  'lmp3-radical', 'gtp', 'supercars', 'cup-nextgen', 'xfinity', 'trucks',
  'arca', 'late-model', 'modified', 'street-stock', 'legends', 'sprint-car',
  'dirt-late-model', 'dirt-modified', 'rallycross', 'offroad'
];
const MAX_CLASSES = 5;
const MAX_CLASS_LABEL = 24;
const MAX_CLASS_SERIES = 4;
const MAX_CLASS_SERIES_TEXT = 60;
const MAX_CLASS_CAR_TEXT = 60;
const MAX_CLASS_MARKER = 160;
const MAX_CLASS_LINE = 200;
const CLASS_KEYS = ['id', 'label', 'series', 'car'];
const BYCLASS_KEYS = ['gear', 'speedKmh', 'brake', 'line'];
const BYCLASS_BRAKE_KEYS = ['intensity', 'marker'];
const SIDES = ['left', 'right'];
const ZONE_TYPES = ['throttle', 'relief'];
const ZONE_INTENSITIES = ['strong', 'medium', 'mild'];
const ATTRIBUTION_V2 = '© colaboradores de OpenStreetMap';
const CIRCUITS_FILE = 'data/circuits.json';
// Índice v3 (un fichero por circuito): claves exactas de cada entrada.
// "aliases" es opcional (ronda ux-9, CONTRATO §3): de 0 a 4 textos de 1 a 40
// caracteres, sin marcas de glosario ni "|" y sin duplicados.
const INDEX_KEYS = ['id', 'name', 'country', 'layout', 'lengthKm', 'turns', 'direction', 'file'];
const INDEX_KEYS_CON_ALIASES = [...INDEX_KEYS, 'aliases'];
const MAX_ALIASES = 4;
const MAX_ALIAS = 40;
const MIN_PUNTOS_GEOMETRIA = 60;
const MAX_PUNTOS_GEOMETRIA = 1200;

function distancia2(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return dx * dx + dy * dy;
}

// Área con signo (shoelace) del polígono cerrado, con cierre implícito.
// Con y hacia abajo, un circuito horario la tiene positiva.
function areaConSigno(points) {
  let suma = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    suma += a[0] * b[1] - b[0] * a[1];
  }
  return suma / 2;
}

function validarGeometria(g, lengthKm, direction, label, conCruce) {
  if (!isObj(g)) fail(`${label}.geometry debe ser un objeto.`, CIRCUITS_FILE);
  reqNumber(g.originLat, -90, 90, `${label}.geometry.originLat`, CIRCUITS_FILE);
  reqNumber(g.originLon, -180, 180, `${label}.geometry.originLon`, CIRCUITS_FILE);
  reqNumber(g.widthM, 6, 30, `${label}.geometry.widthM`, CIRCUITS_FILE);
  // 300 m es el mínimo del contrato para los óvalos cortos (Slinger ronda
  // 0,4 km; Martinsville y Stafford, 0,8 km). El resto de comprobaciones de
  // longitud (curvas, zonas y s) son rangos abiertos hasta lengthM y no
  // impiden validar un circuito de 300-500 m.
  reqNumber(g.lengthM, 300, 30000, `${label}.geometry.lengthM`, CIRCUITS_FILE);
  // Geometría sin estirar (CONTRATO, 06-12-2026): lengthM es la longitud real
  // del anillo de OSM y lengthKm, la oficial que se muestra. Por eso se admite
  // una diferencia del 8 % de la oficial, con 50 m de mínimo para los óvalos
  // cortos (donde el 8 % serían pocos metros).
  const margenLongitud = Math.max(50, lengthKm * 1000 * 0.08);
  const diferenciaLongitud = Math.abs(g.lengthM - lengthKm * 1000);
  if (diferenciaLongitud > margenLongitud) {
    fail(`${label}: geometry.lengthM no cuadra con lengthKm (${Math.round(diferenciaLongitud)} m de diferencia; el margen es ${Math.round(margenLongitud)} m).`, CIRCUITS_FILE);
  }
  if (!Array.isArray(g.points) || g.points.length < MIN_PUNTOS_GEOMETRIA
    || g.points.length > MAX_PUNTOS_GEOMETRIA) {
    fail(`${label}.geometry.points debe tener entre ${MIN_PUNTOS_GEOMETRIA} y ${MAX_PUNTOS_GEOMETRIA} puntos.`, CIRCUITS_FILE);
  }
  for (let i = 0; i < g.points.length; i++) {
    const p = g.points[i];
    if (!Array.isArray(p) || p.length !== 2) {
      fail(`${label}.geometry.points[${i}] debe ser un par [x, y].`, CIRCUITS_FILE);
    }
    for (const coord of p) {
      if (typeof coord !== 'number' || !Number.isFinite(coord) || Math.abs(coord) > 40000) {
        fail(`${label}.geometry.points[${i}] tiene una coordenada que no es un número finito de ±40000.`, CIRCUITS_FILE);
      }
    }
    if (i > 0 && distancia2(g.points[i - 1], p) < 1) {
      fail(`${label}.geometry.points: los puntos ${i - 1} y ${i} están a menos de 1 m.`, CIRCUITS_FILE);
    }
  }
  if (distancia2(g.points[0], g.points[g.points.length - 1]) < 1) {
    fail(`${label}.geometry.points: el último punto repite al primero (el cierre es implícito).`, CIRCUITS_FILE);
  }
  const area = areaConSigno(g.points);
  if (Math.abs(area) <= 1000) {
    fail(`${label}.geometry: el área encerrada es demasiado pequeña (${Math.round(Math.abs(area))} m²).`, CIRCUITS_FILE);
  }
  // Con un cruce (un ocho con puente, MAPA-V2 A5) el signo del área no
  // significa nada y la comprobación no se aplica.
  if (!conCruce) {
    const horario = area > 0;
    if (direction === 'cw' && !horario) {
      fail(`${label}: direction es "cw" pero los puntos van en sentido antihorario.`, CIRCUITS_FILE);
    }
    if (direction === 'ccw' && horario) {
      fail(`${label}: direction es "ccw" pero los puntos van en sentido horario.`, CIRCUITS_FILE);
    }
  }
  return g;
}

// crossing (MAPA-V2 A5): null (o ausente, mientras se añade el campo a los
// seis circuitos) o {sOver, sUnder} con ambos s en [0, lengthM).
function validarCruce(crossing, lengthM, label) {
  if (crossing === null || crossing === undefined) return null;
  if (!isObj(crossing)) {
    fail(`${label}.crossing debe ser null o un objeto {sOver, sUnder}.`, CIRCUITS_FILE);
  }
  for (const clave of ['sOver', 'sUnder']) {
    const s = crossing[clave];
    if (typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s >= lengthM) {
      fail(`${label}.crossing.${clave} debe ser un número dentro de [0, lengthM).`, CIRCUITS_FILE);
    }
  }
  return crossing;
}

// elevation (MAPA-V2 A6): desnivel estimado para el futuro modo 3D. null
// (o ausente, mientras los datos v2 nacen sin el campo) o
// {estimate: true, points: [{s, z}, ...]}. El mapa 2D lo ignora: aquí
// solo se valida.
const MIN_PUNTOS_ELEVACION = 4;
const MAX_PUNTOS_ELEVACION = 40;
const Z_MAX = 300;

function validarElevacion(elevation, lengthM, label) {
  if (elevation === null || elevation === undefined) return null;
  if (!isObj(elevation)) {
    fail(`${label}.elevation debe ser null o un objeto {estimate, points}.`, CIRCUITS_FILE);
  }
  for (const clave of Object.keys(elevation)) {
    if (clave !== 'estimate' && clave !== 'points') {
      fail(`${label}.elevation no admite la clave "${clave}" (solo "estimate" y "points").`, CIRCUITS_FILE);
    }
  }
  if (elevation.estimate !== true) {
    fail(`${label}.elevation.estimate debe ser true (el desnivel es siempre una estimación).`, CIRCUITS_FILE);
  }
  if (!Array.isArray(elevation.points)) {
    fail(`${label}.elevation.points debe ser una lista de puntos {s, z}.`, CIRCUITS_FILE);
  }
  if (elevation.points.length < MIN_PUNTOS_ELEVACION || elevation.points.length > MAX_PUNTOS_ELEVACION) {
    fail(`${label}.elevation.points debe tener entre ${MIN_PUNTOS_ELEVACION} y ${MAX_PUNTOS_ELEVACION} puntos (tiene ${elevation.points.length}).`, CIRCUITS_FILE);
  }
  let sAnterior = 0;
  for (let i = 0; i < elevation.points.length; i++) {
    const p = elevation.points[i];
    const etiqueta = `${label}.elevation.points[${i}]`;
    if (!isObj(p)) fail(`${etiqueta} debe ser un objeto {s, z}.`, CIRCUITS_FILE);
    for (const clave of Object.keys(p)) {
      if (clave !== 's' && clave !== 'z') {
        fail(`${etiqueta} no admite la clave "${clave}" (solo "s" y "z").`, CIRCUITS_FILE);
      }
    }
    if (typeof p.s !== 'number' || !Number.isFinite(p.s)) {
      fail(`${etiqueta}.s debe ser un número finito.`, CIRCUITS_FILE);
    }
    if (typeof p.z !== 'number' || !Number.isFinite(p.z)) {
      fail(`${etiqueta}.z debe ser un número finito.`, CIRCUITS_FILE);
    }
    if (p.z < -Z_MAX || p.z > Z_MAX) {
      fail(`${etiqueta}.z debe estar entre -${Z_MAX} y ${Z_MAX} m (tiene ${p.z}).`, CIRCUITS_FILE);
    }
    if (i === 0) {
      if (p.s !== 0) {
        fail(`${etiqueta}.s: el primer punto debe valer 0 (tiene ${p.s}).`, CIRCUITS_FILE);
      }
    } else {
      if (!(p.s > sAnterior)) {
        fail(`${etiqueta}.s: los valores de s deben ir en orden estrictamente creciente.`, CIRCUITS_FILE);
      }
      if (p.s >= lengthM) {
        fail(`${etiqueta}.s debe ser menor que lengthM (${lengthM} m; tiene ${p.s}).`, CIRCUITS_FILE);
      }
    }
    sAnterior = p.s;
  }
  return elevation;
}

// Devuelve el sApex (para comprobar que las curvas van ordenadas).
function validarCurva(corner, label, lengthM, apexAnterior, ids, idsGlosario) {
  if (!isObj(corner)) fail(`${label} debe ser un objeto.`, CIRCUITS_FILE);
  if (typeof corner.id !== 'string' || !ID_RE.test(corner.id)) fail(`${label}.id no es válido.`, CIRCUITS_FILE);
  if (ids.has(corner.id)) fail(`El id de curva "${corner.id}" está repetido.`, CIRCUITS_FILE);
  ids.add(corner.id);
  if (typeof corner.number !== 'string' || !NUMBER_RE.test(corner.number)) {
    fail(`${label}.number debe ser un número de curva ("1", "10", "10a", "1-2").`, CIRCUITS_FILE);
  }
  if (MARKUP_RE.test(corner.number)) {
    fail(`${label}.number no puede llevar HTML ni Markdown.`, CIRCUITS_FILE);
  }
  reqString(corner.name, `${label}.name`, 120, CIRCUITS_FILE);
  if (!SIDES.includes(corner.side)) fail(`${label}.side debe ser "left" o "right".`, CIRCUITS_FILE);
  if (!CORNER_TYPES.includes(corner.type)) fail(`${label}.type no es un tipo válido.`, CIRCUITS_FILE);
  reqInt(corner.gear, 1, 7, `${label}.gear`, CIRCUITS_FILE);
  reqInt(corner.speedKmh, 30, 350, `${label}.speedKmh`, CIRCUITS_FILE);
  reqNumber(corner.sStart, 0, lengthM, `${label}.sStart`, CIRCUITS_FILE);
  reqNumber(corner.sApex, 0, lengthM, `${label}.sApex`, CIRCUITS_FILE);
  reqNumber(corner.sEnd, 0, lengthM, `${label}.sEnd`, CIRCUITS_FILE);
  if (!(corner.sStart < corner.sApex) || !(corner.sApex < corner.sEnd)) {
    fail(`${label}: debe cumplirse 0 ≤ sStart < sApex < sEnd ≤ lengthM.`, CIRCUITS_FILE);
  }
  const largo = corner.sEnd - corner.sStart;
  if (largo < 10 || largo > 1200) {
    fail(`${label}: sEnd − sStart debe estar entre 10 y 1200 m (tiene ${Math.round(largo)} m).`, CIRCUITS_FILE);
  }
  if (apexAnterior !== null && corner.sApex <= apexAnterior) {
    fail(`${label}: las curvas deben ir ordenadas por sApex ascendente.`, CIRCUITS_FILE);
  }
  if (!isObj(corner.brake)) fail(`${label}.brake debe ser un objeto.`, CIRCUITS_FILE);
  if (!INTENSITIES.includes(corner.brake.intensity)) {
    fail(`${label}.brake.intensity no es válido.`, CIRCUITS_FILE);
  }
  if (typeof corner.brake.marker !== 'string') fail(`${label}.brake.marker debe ser un texto.`, CIRCUITS_FILE);
  // M-2 (revisión de seguridad 3): brake.marker también admite marcas de
  // glosario (CONTRATO §1). El límite de 120 cuenta solo el texto visible
  // y el id de cada marca tiene que existir en data/glossary.json.
  if (corner.brake.marker.length > 0) {
    reqMarkedText(corner.brake.marker, `${label}.brake.marker`, 120, CIRCUITS_FILE, idsGlosario);
  }
  if (corner.brake.intensity === 'none') {
    if (corner.brake.sFrom !== 0 || corner.brake.sTo !== 0) {
      fail(`${label}.brake: con intensity "none", sFrom y sTo valen 0.`, CIRCUITS_FILE);
    }
  } else {
    reqNumber(corner.brake.sFrom, 0, lengthM, `${label}.brake.sFrom`, CIRCUITS_FILE);
    reqNumber(corner.brake.sTo, 0, lengthM, `${label}.brake.sTo`, CIRCUITS_FILE);
    if (!(corner.brake.sFrom < corner.sApex)) {
      fail(`${label}.brake.sFrom debe ser anterior al vértice.`, CIRCUITS_FILE);
    }
    if (Math.abs(corner.brake.sTo - corner.sApex) > 1) {
      fail(`${label}.brake.sTo debe coincidir con sApex (±1 m).`, CIRCUITS_FILE);
    }
  }
  reqMarkedText(corner.apex, `${label}.apex`, 280, CIRCUITS_FILE, idsGlosario);
  reqMarkedText(corner.exit, `${label}.exit`, 280, CIRCUITS_FILE, idsGlosario);
  reqMarkedText(corner.push, `${label}.push`, 280, CIRCUITS_FILE, idsGlosario);
  reqMarkedText(corner.mistakes, `${label}.mistakes`, 280, CIRCUITS_FILE, idsGlosario);
  reqMarkedText(corner.kerbs, `${label}.kerbs`, 280, CIRCUITS_FILE, idsGlosario);
  return corner.sApex;
}

// ---------- guía por clase de coche (CONTRATO §1) ----------
// Es un bloque opcional: si "classes" o algún "byClass" no cuadra, se
// descarta el bloque entero (classes y todos los byClass) y el circuito
// sigue siendo válido con sus valores base. Nunca se lanza por esto.

// Quita el bloque de clases de un circuito ya validado.
function descartarClases(circuito) {
  delete circuito.classes;
  if (!Array.isArray(circuito.corners)) return;
  for (const corner of circuito.corners) {
    if (isObj(corner)) delete corner.byClass;
  }
}

// Claves exactas de un objeto de clase: solo se admiten las del contrato.
function comprobarClavesExactas(obj, permitidas, label) {
  for (const clave of Object.keys(obj)) {
    if (!permitidas.includes(clave)) {
      fail(`${label} no admite la clave "${clave}".`, CIRCUITS_FILE);
    }
  }
}

// La guía por clase no admite ningún "<" en sus textos (ni suelto): son
// descripciones cortas y no hay motivo para comparar magnitudes.
function comprobarSinMenorQue(value, label) {
  if (value.includes('<')) fail(`${label} no puede llevar "<".`, CIRCUITS_FILE);
}

// byClass de una curva: { "<classId>": {gear?, speedKmh?, brake?, line?} }.
// Solo se aceptan ids declarados en "classes"; el resto descarta el bloque.
function validarByClass(byClass, idsClases, label, idsGlosario) {
  if (!isObj(byClass)) fail(`${label} debe ser un objeto de clases.`, CIRCUITS_FILE);
  for (const claseId of Object.keys(byClass)) {
    const etiqueta = `${label}.${claseId}`;
    if (!idsClases.has(claseId)) {
      fail(`${etiqueta}: la clase "${claseId}" no está declarada en "classes".`, CIRCUITS_FILE);
    }
    const valores = byClass[claseId];
    if (!isObj(valores)) fail(`${etiqueta} debe ser un objeto.`, CIRCUITS_FILE);
    comprobarClavesExactas(valores, BYCLASS_KEYS, etiqueta);
    if (valores.gear !== undefined) reqInt(valores.gear, 1, 7, `${etiqueta}.gear`, CIRCUITS_FILE);
    if (valores.speedKmh !== undefined) {
      reqInt(valores.speedKmh, 20, 400, `${etiqueta}.speedKmh`, CIRCUITS_FILE);
    }
    if (valores.brake !== undefined) {
      const frenada = valores.brake;
      if (!isObj(frenada)) fail(`${etiqueta}.brake debe ser un objeto.`, CIRCUITS_FILE);
      comprobarClavesExactas(frenada, BYCLASS_BRAKE_KEYS, `${etiqueta}.brake`);
      if (!INTENSITIES.includes(frenada.intensity)) {
        fail(`${etiqueta}.brake.intensity no es válido.`, CIRCUITS_FILE);
      }
      if (frenada.marker !== undefined) {
        if (typeof frenada.marker !== 'string') {
          fail(`${etiqueta}.brake.marker debe ser un texto.`, CIRCUITS_FILE);
        }
        if (frenada.marker.length > 0) {
          comprobarSinMenorQue(frenada.marker, `${etiqueta}.brake.marker`);
          reqMarkedText(frenada.marker, `${etiqueta}.brake.marker`, MAX_CLASS_MARKER, CIRCUITS_FILE, idsGlosario);
        }
      }
    }
    if (valores.line !== undefined) {
      if (typeof valores.line !== 'string') {
        fail(`${etiqueta}.line debe ser un texto.`, CIRCUITS_FILE);
      }
      if (valores.line.length > 0) {
        comprobarSinMenorQue(valores.line, `${etiqueta}.line`);
        reqMarkedText(valores.line, `${etiqueta}.line`, MAX_CLASS_LINE, CIRCUITS_FILE, idsGlosario);
      }
    }
  }
}

// Valida "classes" y los "byClass" de todas las curvas. Si algo falla, se
// descarta el bloque entero y se sigue: el circuito se queda con sus datos
// base, como si la guía por clase no existiera.
function validarClasesYByClass(circuito, idsGlosario) {
  if (circuito.classes === undefined || circuito.classes === null) {
    descartarClases(circuito);
    return;
  }
  try {
    const clases = circuito.classes;
    if (!Array.isArray(clases) || clases.length < 1 || clases.length > MAX_CLASSES) {
      fail(`"classes" debe tener entre 1 y ${MAX_CLASSES} entradas.`, CIRCUITS_FILE);
    }
    const idsClases = new Set();
    for (let i = 0; i < clases.length; i++) {
      const clase = clases[i];
      const label = `classes[${i}]`;
      if (!isObj(clase)) fail(`${label} debe ser un objeto.`, CIRCUITS_FILE);
      comprobarClavesExactas(clase, CLASS_KEYS, label);
      if (typeof clase.id !== 'string' || !CLASS_IDS.includes(clase.id)) {
        fail(`${label}.id no está en la lista cerrada de clases.`, CIRCUITS_FILE);
      }
      if (idsClases.has(clase.id)) {
        fail(`La clase "${clase.id}" está repetida en "classes".`, CIRCUITS_FILE);
      }
      idsClases.add(clase.id);
      reqString(clase.label, `${label}.label`, MAX_CLASS_LABEL, CIRCUITS_FILE);
      comprobarSinMenorQue(clase.label, `${label}.label`);
      if (!Array.isArray(clase.series)) fail(`${label}.series debe ser una lista.`, CIRCUITS_FILE);
      if (clase.series.length > MAX_CLASS_SERIES) {
        fail(`${label}.series no puede pasar de ${MAX_CLASS_SERIES} textos.`, CIRCUITS_FILE);
      }
      clase.series.forEach((serie, j) => {
        reqString(serie, `${label}.series[${j}]`, MAX_CLASS_SERIES_TEXT, CIRCUITS_FILE);
        comprobarSinMenorQue(serie, `${label}.series[${j}]`);
      });
      reqString(clase.car, `${label}.car`, MAX_CLASS_CAR_TEXT, CIRCUITS_FILE);
      comprobarSinMenorQue(clase.car, `${label}.car`);
    }
    for (let i = 0; i < circuito.corners.length; i++) {
      const corner = circuito.corners[i];
      if (corner.byClass === undefined) continue;
      validarByClass(corner.byClass, idsClases, `corners[${i}].byClass`, idsGlosario);
    }
  } catch (err) {
    // Solo se descarta por un fallo de esquema: si es otro error, se propaga.
    if (!(err instanceof DataError)) throw err;
    descartarClases(circuito);
  }
}

function validarRacingLine(rl, lengthM, label) {
  if (!isObj(rl)) fail(`${label}.racingLine debe ser un objeto.`, CIRCUITS_FILE);
  reqNumber(rl.stepM, 5, 25, `${label}.racingLine.stepM`, CIRCUITS_FILE);
  if (!Array.isArray(rl.offsets)) fail(`${label}.racingLine.offsets debe ser una lista.`, CIRCUITS_FILE);
  if (rl.offsets.length > MAX_PUNTOS_GEOMETRIA) {
    fail(`${label}.racingLine.offsets supera las ${MAX_PUNTOS_GEOMETRIA} muestras.`, CIRCUITS_FILE);
  }
  const esperadas = Math.ceil(lengthM / rl.stepM);
  if (rl.offsets.length !== esperadas) {
    fail(`${label}.racingLine.offsets debe tener ${esperadas} muestras (ceil(lengthM/stepM)); tiene ${rl.offsets.length}.`, CIRCUITS_FILE);
  }
  for (let i = 0; i < rl.offsets.length; i++) {
    const o = rl.offsets[i];
    if (typeof o !== 'number' || !Number.isFinite(o) || o < -1 || o > 1) {
      fail(`${label}.racingLine.offsets[${i}] debe estar entre -1 y 1.`, CIRCUITS_FILE);
    }
  }
  return rl;
}

function validarZonas(zonas, lengthM, label) {
  if (!Array.isArray(zonas)) fail(`${label}.zones debe ser una lista.`, CIRCUITS_FILE);
  if (zonas.length > 80) fail(`${label}.zones no puede pasar de 80 entradas.`, CIRCUITS_FILE);
  for (let i = 0; i < zonas.length; i++) {
    const z = zonas[i];
    const etiqueta = `${label}.zones[${i}]`;
    if (!isObj(z)) fail(`${etiqueta} debe ser un objeto.`, CIRCUITS_FILE);
    if (!ZONE_TYPES.includes(z.type)) fail(`${etiqueta}.type debe ser "throttle" o "relief".`, CIRCUITS_FILE);
    if (!ZONE_INTENSITIES.includes(z.intensity)) fail(`${etiqueta}.intensity no es válido.`, CIRCUITS_FILE);
    reqNumber(z.sFrom, 0, lengthM, `${etiqueta}.sFrom`, CIRCUITS_FILE);
    reqNumber(z.sTo, 0, lengthM, `${etiqueta}.sTo`, CIRCUITS_FILE);
    if (!(z.sFrom < z.sTo)) fail(`${etiqueta}: debe cumplirse 0 ≤ sFrom < sTo ≤ lengthM.`, CIRCUITS_FILE);
    if (z.sTo - z.sFrom < 5) fail(`${etiqueta}: el tramo debe medir al menos 5 m.`, CIRCUITS_FILE);
  }
  return zonas;
}

// Set con los ids de los términos del glosario (null si no hay glosario).
function glosarioIds(glossary) {
  if (!isObj(glossary) || !Array.isArray(glossary.terms)) return null;
  const ids = new Set();
  for (const t of glossary.terms) {
    if (isObj(t) && typeof t.id === 'string') ids.add(t.id);
  }
  return ids;
}

// Valida una entrada de circuito completa: es el objeto de un circuito tal y
// como va en cada elemento de un data/circuits.json v2 y en su propio fichero
// data/circuits/<id>.json (índice v3). «ids» acumula los ids ya vistos para
// rechazar duplicados y «idsGlosario» es el set de ids del glosario, o null
// cuando se valida sin glosario (solo sintaxis de las marcas).
function validarEntradaCircuito(c, label, ids, idsGlosario) {
  if (!isObj(c)) fail(`${label} debe ser un objeto.`, CIRCUITS_FILE);
  if (typeof c.id !== 'string' || !ID_RE.test(c.id)) fail(`${label}.id no es válido.`, CIRCUITS_FILE);
  if (ids.has(c.id)) fail(`El id de circuito "${c.id}" está repetido.`, CIRCUITS_FILE);
  ids.add(c.id);
  reqString(c.name, `${label}.name`, 120, CIRCUITS_FILE);
  reqString(c.layout, `${label}.layout`, 120, CIRCUITS_FILE);
  reqString(c.country, `${label}.country`, 120, CIRCUITS_FILE);
  if (typeof c.lengthKm !== 'number' || !Number.isFinite(c.lengthKm) || c.lengthKm <= 0 || c.lengthKm > 100) {
    fail(`${label}.lengthKm debe ser un número entre 0 y 100.`, CIRCUITS_FILE);
  }
  if (!DIRECTIONS.includes(c.direction)) fail(`${label}.direction debe ser "cw" o "ccw".`, CIRCUITS_FILE);
  const conCruce = c.crossing !== null && c.crossing !== undefined;
  validarGeometria(c.geometry, c.lengthKm, c.direction, label, conCruce);
  validarCruce(c.crossing, c.geometry.lengthM, label);
  validarElevacion(c.elevation, c.geometry.lengthM, label);
  if (typeof c.startFinishS !== 'number' || !Number.isFinite(c.startFinishS)
    || c.startFinishS < 0 || c.startFinishS >= c.geometry.lengthM) {
    fail(`${label}.startFinishS debe cumplir 0 ≤ s < lengthM.`, CIRCUITS_FILE);
  }
  reqMarkedText(c.summary, `${label}.summary`, 120, CIRCUITS_FILE, idsGlosario);
  if (!Array.isArray(c.generalTips) || c.generalTips.length < 1) {
    fail(`${label}.generalTips debe tener al menos un consejo.`, CIRCUITS_FILE);
  }
  c.generalTips.forEach((tip, j) => reqMarkedText(tip, `${label}.generalTips[${j}]`, 280, CIRCUITS_FILE, idsGlosario));
  if (!Array.isArray(c.corners) || c.corners.length < 2 || c.corners.length > 25) {
    fail(`${label}.corners debe tener entre 2 y 25 curvas.`, CIRCUITS_FILE);
  }
  const cornerIds = new Set();
  let apexAnterior = null;
  c.corners.forEach((corner, j) => {
    apexAnterior = validarCurva(corner, `${label}.corners[${j}]`, c.geometry.lengthM, apexAnterior, cornerIds, idsGlosario);
  });
  validarClasesYByClass(c, idsGlosario);
  validarRacingLine(c.racingLine, c.geometry.lengthM, label);
  validarZonas(c.zones, c.geometry.lengthM, label);
  return c;
}

// Un circuito suelto (el contenido de data/circuits/<id>.json), con las
// mismas reglas que cada entrada de la versión 2.
export function validateCircuit(circuit, glossary = null) {
  validarEntradaCircuito(circuit, 'circuit', new Set(), glosarioIds(glossary));
  return circuit;
}

export function validateCircuits(data, glossary = null) {
  if (!isObj(data)) fail('El fichero de circuitos debe ser un objeto JSON.');
  if (data.version !== 2) fail('"version" debe ser 2 (la 1 ya no se acepta).');
  if (typeof data.attribution !== 'string' || data.attribution !== ATTRIBUTION_V2) {
    fail(`"attribution" debe ser exactamente "${ATTRIBUTION_V2}".`);
  }
  if (!Array.isArray(data.circuits) || data.circuits.length === 0) {
    fail('"circuits" debe ser una lista con al menos un circuito.');
  }
  const ids = new Set();
  const idsGlosario = glosarioIds(glossary);
  for (let i = 0; i < data.circuits.length; i++) {
    validarEntradaCircuito(data.circuits[i], `circuits[${i}]`, ids, idsGlosario);
  }
  return data;
}

// ---------- índice de circuitos (versión 3: un fichero por circuito) ----------

// data/circuits.json v3: {"version": 3, "circuits": [{id, name, country,
// layout, lengthKm, turns, direction, file}]}. Cada entrada lleva solo lo
// que pinta la tarjeta del circuito. "file" es siempre exactamente
// "circuits/<id>.json": nunca se acepta otra ruta (nada de "../", rutas
// absolutas ni el fichero de otro circuito). El objeto completo se valida
// aparte con validateCircuit al leer cada fichero.
// "aliases" (opcional, ronda ux-9): lista de 0 a 4 textos de 1 a 40
// caracteres, sin marcas de glosario ("[[", "]]"), sin "|" y sin duplicados.
function validarAliases(aliases, label) {
  if (!Array.isArray(aliases)) {
    fail(`${label}.aliases debe ser una lista de textos.`, CIRCUITS_FILE);
  }
  if (aliases.length > MAX_ALIASES) {
    fail(`${label}.aliases no puede pasar de ${MAX_ALIASES} textos.`, CIRCUITS_FILE);
  }
  const vistos = new Set();
  for (let i = 0; i < aliases.length; i++) {
    const alias = aliases[i];
    reqString(alias, `${label}.aliases[${i}]`, MAX_ALIAS, CIRCUITS_FILE);
    if (alias.includes('|')) {
      fail(`${label}.aliases[${i}] no puede llevar "|".`, CIRCUITS_FILE);
    }
    if (vistos.has(alias)) {
      fail(`${label}.aliases tiene el texto "${alias}" repetido.`, CIRCUITS_FILE);
    }
    vistos.add(alias);
  }
  return aliases;
}

export function validateCircuitIndex(data) {
  if (!isObj(data)) fail('El índice de circuitos debe ser un objeto JSON.', CIRCUITS_FILE);
  if (data.version !== 3) fail('"version" del índice debe ser 3.', CIRCUITS_FILE);
  if (!tieneClavesExactas(data, ['version', 'circuits'])) {
    fail('El índice de circuitos debe tener exactamente "version" y "circuits".', CIRCUITS_FILE);
  }
  if (!Array.isArray(data.circuits) || data.circuits.length === 0) {
    fail('"circuits" del índice debe ser una lista con al menos un circuito.', CIRCUITS_FILE);
  }
  const ids = new Set();
  for (let i = 0; i < data.circuits.length; i++) {
    const entrada = data.circuits[i];
    const label = `circuits[${i}]`;
    if (!isObj(entrada)) fail(`${label} del índice debe ser un objeto.`, CIRCUITS_FILE);
    if (!tieneClavesExactas(entrada, INDEX_KEYS_CON_ALIASES)
      && !tieneClavesExactas(entrada, INDEX_KEYS)) {
      fail(`${label} del índice debe tener exactamente las claves ${INDEX_KEYS.join(', ')} (y, opcionalmente, "aliases").`, CIRCUITS_FILE);
    }
    if (typeof entrada.id !== 'string' || !ID_RE.test(entrada.id)) {
      fail(`${label}.id del índice no es válido.`, CIRCUITS_FILE);
    }
    if (ids.has(entrada.id)) {
      fail(`El id de circuito "${entrada.id}" está repetido en el índice.`, CIRCUITS_FILE);
    }
    ids.add(entrada.id);
    const etiqueta = `${label} (${entrada.id})`;
    reqString(entrada.name, `${etiqueta}.name`, 120, CIRCUITS_FILE);
    reqString(entrada.country, `${etiqueta}.country`, 120, CIRCUITS_FILE);
    reqString(entrada.layout, `${etiqueta}.layout`, 120, CIRCUITS_FILE);
    reqNumber(entrada.lengthKm, 0, 100, `${etiqueta}.lengthKm`, CIRCUITS_FILE);
    if (!(entrada.lengthKm > 0)) {
      fail(`${etiqueta}.lengthKm debe ser mayor que cero.`, CIRCUITS_FILE);
    }
    reqInt(entrada.turns, 2, 25, `${etiqueta}.turns`, CIRCUITS_FILE);
    if (!DIRECTIONS.includes(entrada.direction)) {
      fail(`${etiqueta}.direction debe ser "cw" o "ccw".`, CIRCUITS_FILE);
    }
    if (Object.prototype.hasOwnProperty.call(entrada, 'aliases')) {
      validarAliases(entrada.aliases, etiqueta);
    }
    const esperado = `circuits/${entrada.id}.json`;
    if (entrada.file !== esperado) {
      fail(`${etiqueta}.file debe ser exactamente "${esperado}".`, CIRCUITS_FILE);
    }
  }
  return data;
}

// ---------- cars.json (v1 completa) y coches v2 (índice con un fichero por coche) ----------

export const CAR_CATEGORIES = [
  'sports', 'touring', 'gt4', 'gt3', 'gte', 'prototype',
  'formula', 'oval', 'dirt', 'rallycross', 'offroad'
];
export const CAR_SILHOUETTES = [
  'roadster', 'hatch', 'saloon', 'gt', 'prototype',
  'formula', 'stockcar', 'pickup', 'sprint', 'modified'
];
const CAR_LICENSES = ['R', 'D', 'C', 'B', 'A'];
const DRIVETRAINS = ['RWD', 'FWD', 'AWD'];
const AEROS = ['low', 'medium', 'high'];
const TIP_KEYS = ['driving', 'braking', 'tyres', 'setup', 'fuel'];
const CARS_FILE = 'data/cars.json';

// Silueta de la v1 (ese formato no lleva el campo): se deduce de la categoría.
// Las categorías que no están en la tabla solo existen en la v2 y allí la
// silueta es obligatoria.
const SILUETAS_V1 = {
  sports: 'roadster',
  gt4: 'gt',
  gt3: 'gt',
  gte: 'gt',
  formula: 'formula'
};

// Claves exactas de una entrada del índice v2: todo menos traits y tips.
const CAR_INDEX_KEYS = [
  'id', 'name', 'category', 'license', 'drivetrain', 'powerHp', 'weightKg',
  'aero', 'abs', 'tc', 'summary', 'silhouette', 'file'
];

// Claves exactas de un coche completo de la v2: las de la v1 más silhouette.
const CAR_FILE_KEYS = [
  'id', 'name', 'category', 'license', 'drivetrain', 'powerHp', 'weightKg',
  'aero', 'abs', 'tc', 'summary', 'traits', 'tips', 'silhouette'
];

// Valida un coche completo. En la v1 la silueta es opcional y, si falta, se
// deduce de la categoría; en la v2 es obligatoria. Devuelve el coche con la
// silueta ya resuelta (en la v1 se añade al objeto).
function validarCoche(car, label, ids, idsGlosario, esV1) {
  if (!isObj(car)) fail(`${label} debe ser un objeto.`, CARS_FILE);
  // B-4 (revisión de seguridad 8): el coche completo de la v2 no puede llevar
  // claves fuera del contrato. La v1 mantiene su comportamiento (la silueta
  // es opcional y se deduce de la categoría).
  if (!esV1 && !tieneClavesExactas(car, CAR_FILE_KEYS)) {
    fail(`${label} debe tener exactamente las claves ${CAR_FILE_KEYS.join(', ')}.`, CARS_FILE);
  }
  if (typeof car.id !== 'string' || !ID_RE.test(car.id)) fail(`${label}.id no es válido.`, CARS_FILE);
  if (ids.has(car.id)) fail(`El id de coche "${car.id}" está repetido.`, CARS_FILE);
  ids.add(car.id);
  reqString(car.name, `${label}.name`, 120, CARS_FILE);
  if (!CAR_CATEGORIES.includes(car.category)) fail(`${label}.category no es válido.`, CARS_FILE);
  if (!CAR_LICENSES.includes(car.license)) fail(`${label}.license no es válido.`, CARS_FILE);
  if (!DRIVETRAINS.includes(car.drivetrain)) fail(`${label}.drivetrain no es válido.`, CARS_FILE);
  reqPositiveNumber(car.powerHp, `${label}.powerHp`, CARS_FILE);
  reqPositiveNumber(car.weightKg, `${label}.weightKg`, CARS_FILE);
  if (!AEROS.includes(car.aero)) fail(`${label}.aero no es válido.`, CARS_FILE);
  if (typeof car.abs !== 'boolean') fail(`${label}.abs debe ser booleano.`, CARS_FILE);
  if (typeof car.tc !== 'boolean') fail(`${label}.tc debe ser booleano.`, CARS_FILE);
  reqMarkedText(car.summary, `${label}.summary`, 120, CARS_FILE, idsGlosario);
  if (!Array.isArray(car.traits)) fail(`${label}.traits debe ser una lista.`, CARS_FILE);
  if (car.traits.length > 16) fail(`${label}.traits no puede pasar de 16 rasgos.`, CARS_FILE);
  car.traits.forEach((trait, j) => reqMarkedText(trait, `${label}.traits[${j}]`, 120, CARS_FILE, idsGlosario));
  if (!isObj(car.tips)) fail(`${label}.tips debe ser un objeto.`, CARS_FILE);
  for (const key of TIP_KEYS) {
    if (!Array.isArray(car.tips[key]) || car.tips[key].length < 1 || car.tips[key].length > 8) {
      fail(`${label}.tips.${key} debe tener entre 1 y 8 consejos.`, CARS_FILE);
    }
    car.tips[key].forEach((tip, j) => reqMarkedText(tip, `${label}.tips.${key}[${j}]`, 280, CARS_FILE, idsGlosario));
  }
  for (const key of Object.keys(car.tips)) {
    if (!TIP_KEYS.includes(key)) fail(`${label}.tips tiene un grupo desconocido ("${key}").`, CARS_FILE);
  }
  if (car.silhouette === undefined) {
    if (!esV1) {
      fail(`${label}.silhouette es obligatoria en la v2 (${CAR_SILHOUETTES.join(', ')}).`, CARS_FILE);
    }
    const deducida = SILUETAS_V1[car.category];
    if (deducida === undefined) {
      fail(`${label}.silhouette falta y no se puede deducir de la categoría "${car.category}".`, CARS_FILE);
    }
    car.silhouette = deducida;
  }
  if (!CAR_SILHOUETTES.includes(car.silhouette)) {
    fail(`${label}.silhouette no es válida (${CAR_SILHOUETTES.join(', ')}).`, CARS_FILE);
  }
  return car;
}

// data/cars.json v1: lista completa de coches. Al validarla se añade a cada
// coche la silueta deducida de su categoría (contrato, «Coches v2»).
export function validateCars(data, glossary = null) {
  if (!isObj(data)) fail('El fichero de coches debe ser un objeto JSON.', CARS_FILE);
  if (data.version !== 1) fail('"version" debe ser 1.', CARS_FILE);
  if (!Array.isArray(data.cars) || data.cars.length === 0) {
    fail('"cars" debe ser una lista con al menos un coche.', CARS_FILE);
  }
  const ids = new Set();
  const idsGlosario = glosarioIds(glossary);
  data.cars.forEach((car, i) => {
    validarCoche(car, `cars[${i}]`, ids, idsGlosario, true);
  });
  return data;
}

// data/cars.json v2: índice con una entrada por coche. Cada entrada lleva
// exactamente las claves del contrato (sin traits ni tips) y file es siempre
// "data/cars/<id>.json"; nunca se acepta otra ruta.
export function validateCarIndex(data) {
  if (!isObj(data)) fail('El índice de coches debe ser un objeto JSON.', CARS_FILE);
  if (data.version !== 2) fail('"version" del índice de coches debe ser 2.', CARS_FILE);
  if (!tieneClavesExactas(data, ['version', 'cars'])) {
    fail('El índice de coches debe tener exactamente "version" y "cars".', CARS_FILE);
  }
  if (!Array.isArray(data.cars) || data.cars.length === 0) {
    fail('"cars" del índice debe ser una lista con al menos un coche.', CARS_FILE);
  }
  const ids = new Set();
  for (let i = 0; i < data.cars.length; i++) {
    const entrada = data.cars[i];
    const label = `cars[${i}]`;
    if (!isObj(entrada)) fail(`${label} del índice debe ser un objeto.`, CARS_FILE);
    if (!tieneClavesExactas(entrada, CAR_INDEX_KEYS)) {
      fail(`${label} del índice debe tener exactamente las claves ${CAR_INDEX_KEYS.join(', ')}.`, CARS_FILE);
    }
    if (typeof entrada.id !== 'string' || !ID_RE.test(entrada.id)) {
      fail(`${label}.id del índice no es válido.`, CARS_FILE);
    }
    if (ids.has(entrada.id)) {
      fail(`El id de coche "${entrada.id}" está repetido en el índice.`, CARS_FILE);
    }
    ids.add(entrada.id);
    const etiqueta = `${label} (${entrada.id})`;
    reqString(entrada.name, `${etiqueta}.name`, 120, CARS_FILE);
    if (!CAR_CATEGORIES.includes(entrada.category)) fail(`${etiqueta}.category no es válido.`, CARS_FILE);
    if (!CAR_LICENSES.includes(entrada.license)) fail(`${etiqueta}.license no es válido.`, CARS_FILE);
    if (!DRIVETRAINS.includes(entrada.drivetrain)) fail(`${etiqueta}.drivetrain no es válido.`, CARS_FILE);
    reqPositiveNumber(entrada.powerHp, `${etiqueta}.powerHp`, CARS_FILE);
    reqPositiveNumber(entrada.weightKg, `${etiqueta}.weightKg`, CARS_FILE);
    if (!AEROS.includes(entrada.aero)) fail(`${etiqueta}.aero no es válido.`, CARS_FILE);
    if (typeof entrada.abs !== 'boolean') fail(`${etiqueta}.abs debe ser booleano.`, CARS_FILE);
    if (typeof entrada.tc !== 'boolean') fail(`${etiqueta}.tc debe ser booleano.`, CARS_FILE);
    reqMarkedText(entrada.summary, `${etiqueta}.summary`, 120, CARS_FILE, null);
    if (!CAR_SILHOUETTES.includes(entrada.silhouette)) {
      fail(`${etiqueta}.silhouette no es válida (${CAR_SILHOUETTES.join(', ')}).`, CARS_FILE);
    }
    const esperado = `data/cars/${entrada.id}.json`;
    if (entrada.file !== esperado) {
      fail(`${etiqueta}.file debe ser exactamente "${esperado}".`, CARS_FILE);
    }
  }
  return data;
}

// data/cars/<id>.json: {"version": 1, "car": {…coche completo…}}. Se valida el
// coche entero (con silhouette obligatoria) y se exige que el id coincida con
// el del fichero pedido.
export function validateCarFile(data, id, glossary = null) {
  if (!isObj(data)) fail('El fichero de coche debe ser un objeto JSON.', CARS_FILE);
  if (!tieneClavesExactas(data, ['version', 'car'])) {
    fail('El fichero de coche debe tener exactamente "version" y "car".', CARS_FILE);
  }
  if (data.version !== 1) fail('"version" del fichero de coche debe ser 1.', CARS_FILE);
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    const texto = typeof id === 'string' ? id.slice(0, 40) : typeof id;
    fail(`El id de coche "${texto}" no es válido.`, CARS_FILE);
  }
  const car = validarCoche(data.car, 'car', new Set(), glosarioIds(glossary), false);
  if (car.id !== id) {
    fail(`El fichero declara el coche "${car.id}" y se pidió "${id}".`, CARS_FILE);
  }
  return data;
}

// ---------- reference-times.json ----------

const SOURCES = ['estimate', 'iracing-api'];
const REF_LICENSES = ['R', 'D', 'C', 'B', 'A', 'P'];
const REF_DIVISIONS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
const SEASON_RE = /^\d{4}S[1-4]$/;
const REF_FILE = 'data/reference-times.json';

function checkDate(value, label, file) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) fail(`${label} debe tener el formato AAAA-MM-DD.`, file);
  const parts = value.split('-');
  const mes = Number(parts[1]);
  const dia = Number(parts[2]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) fail(`${label} no es una fecha válida.`, file);
}

function validateCell(cell, label) {
  if (!isObj(cell)) fail(`${label} debe ser un objeto.`, REF_FILE);
  reqInt(cell.median, 30000, 600000, `${label}.median`, REF_FILE);
  reqInt(cell.p25, 30000, 600000, `${label}.p25`, REF_FILE);
  if (cell.p25 > cell.median) fail(`${label}: p25 no puede ser mayor que la mediana.`, REF_FILE);
  reqInt(cell.n, 0, Number.MAX_SAFE_INTEGER, `${label}.n`, REF_FILE);
}

export function validateReference(data) {
  if (!isObj(data)) fail('El fichero de tiempos de referencia debe ser un objeto JSON.');
  if (data.version !== 1) fail('"version" debe ser 1.');
  if (!SOURCES.includes(data.source)) fail('"source" debe ser "estimate" o "iracing-api".');
  checkDate(data.generated, '"generated"', REF_FILE);
  if (data.season !== null) {
    if (typeof data.season !== 'string' || !SEASON_RE.test(data.season)) {
      fail('"season" debe ser null o un texto como "2026S4".', REF_FILE);
    }
  }
  reqString(data.note, '"note"', 120, REF_FILE);
  if (!Array.isArray(data.entries) || data.entries.length === 0) {
    fail('"entries" debe ser una lista con al menos una entrada.');
  }
  const pares = new Set();
  data.entries.forEach((entry, i) => {
    const label = `entries[${i}]`;
    if (!isObj(entry)) fail(`${label} debe ser un objeto.`, REF_FILE);
    if (typeof entry.circuit !== 'string' || !ID_RE.test(entry.circuit)) fail(`${label}.circuit no es válido.`, REF_FILE);
    if (typeof entry.car !== 'string' || !ID_RE.test(entry.car)) fail(`${label}.car no es válido.`, REF_FILE);
    const clave = `${entry.circuit}/${entry.car}`;
    if (pares.has(clave)) fail(`El par circuito×coche "${clave}" está repetido.`, REF_FILE);
    pares.add(clave);
    if (!isObj(entry.byLicense)) fail(`${label}.byLicense debe ser un objeto.`, REF_FILE);
    for (const key of Object.keys(entry.byLicense)) {
      if (!REF_LICENSES.includes(key)) fail(`${label}.byLicense tiene una licencia desconocida ("${key}").`, REF_FILE);
      validateCell(entry.byLicense[key], `${label}.byLicense.${key}`);
    }
    if (!isObj(entry.byDivision)) fail(`${label}.byDivision debe ser un objeto.`, REF_FILE);
    for (const key of Object.keys(entry.byDivision)) {
      if (!REF_DIVISIONS.includes(key)) fail(`${label}.byDivision tiene una división desconocida ("${key}").`, REF_FILE);
      validateCell(entry.byDivision[key], `${label}.byDivision.${key}`);
    }
  });
  return data;
}

// ---------- glossary.json (glosario de simracing) ----------

const GLOSSARY_FILE = 'data/glossary.json';
const MIN_TERMINOS = 20;
const MAX_TERMINOS = 120;

export function validateGlossary(data) {
  if (!isObj(data)) fail('El fichero del glosario debe ser un objeto JSON.');
  if (data.version !== 1) fail('"version" debe ser 1.', GLOSSARY_FILE);
  if (!Array.isArray(data.terms)) fail('"terms" debe ser una lista de términos.', GLOSSARY_FILE);
  if (data.terms.length < MIN_TERMINOS || data.terms.length > MAX_TERMINOS) {
    fail(`"terms" debe tener entre ${MIN_TERMINOS} y ${MAX_TERMINOS} términos (hay ${data.terms.length}).`, GLOSSARY_FILE);
  }
  // Primera pasada: ids válidos y únicos. Los "see" pueden apuntar a un
  // término que venga más abajo en la lista, así que se comprueban después.
  const ids = new Set();
  for (let i = 0; i < data.terms.length; i++) {
    const t = data.terms[i];
    const label = `terms[${i}]`;
    if (!isObj(t)) fail(`${label} debe ser un objeto.`, GLOSSARY_FILE);
    if (typeof t.id !== 'string' || !ID_RE.test(t.id)) fail(`${label}.id no es válido.`, GLOSSARY_FILE);
    if (ids.has(t.id)) fail(`El id de término "${t.id}" está repetido.`, GLOSSARY_FILE);
    ids.add(t.id);
  }
  // Segunda pasada: textos, longitudes y referencias. "long" y "see" son
  // listas de 0 a N según el contrato: si el dato omite la clave (así
  // viene data/glossary.json), cuenta como lista vacía; lo que sí se
  // rechaza es que esté presente y no sea una lista.
  for (let i = 0; i < data.terms.length; i++) {
    const t = data.terms[i];
    const label = `terms[${i}]`;
    reqString(t.term, `${label}.term`, 60, GLOSSARY_FILE);
    reqString(t.short, `${label}.short`, 200, GLOSSARY_FILE);
    const longs = t.long === undefined ? [] : t.long;
    if (!Array.isArray(longs)) fail(`${label}.long debe ser una lista de párrafos.`, GLOSSARY_FILE);
    if (longs.length > 4) fail(`${label}.long no puede pasar de 4 párrafos.`, GLOSSARY_FILE);
    longs.forEach((p, j) => reqString(p, `${label}.long[${j}]`, 400, GLOSSARY_FILE));
    const sees = t.see === undefined ? [] : t.see;
    if (!Array.isArray(sees)) fail(`${label}.see debe ser una lista de ids.`, GLOSSARY_FILE);
    if (sees.length > 6) fail(`${label}.see no puede pasar de 6 ids.`, GLOSSARY_FILE);
    sees.forEach((id, j) => {
      if (typeof id !== 'string' || !ID_RE.test(id)) fail(`${label}.see[${j}] no es un id válido.`, GLOSSARY_FILE);
      if (!ids.has(id)) fail(`${label}.see[${j}] apunta al término "${id}", que no existe en el glosario.`, GLOSSARY_FILE);
    });
  }
  // Orden alfabético por "term" según el collator de "es".
  for (let i = 1; i < data.terms.length; i++) {
    if (data.terms[i - 1].term.localeCompare(data.terms[i].term, 'es') > 0) {
      fail(`"terms" debe estar ordenado por "term": "${data.terms[i - 1].term}" va antes que "${data.terms[i].term}".`, GLOSSARY_FILE);
    }
  }
  return data;
}

// ---------- carga con caché ----------

const FILES = {
  reference: { path: 'data/reference-times.json', validate: validateReference },
  glossary: { path: 'data/glossary.json', validate: validateGlossary }
};

const cache = new Map();

// El documento de circuitos (índice v3 o el circuits.json v2 de siempre) se
// descarga una sola vez por página; después cada circuito se pide aparte.
let circuitsDoc = null;

function reviver(key, value) {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new SyntaxError(`clave no permitida: ${key}`);
  }
  return value;
}

function parseJson(text, file) {
  try {
    return JSON.parse(text, reviver);
  } catch {
    throw new DataError(`El fichero ${file} no es un JSON válido.`, file);
  }
}

// Descarga y parsea un JSON del mismo origen, con las mismas comprobaciones
// de tamaño y tipo de contenido para todos los ficheros de data/.
async function fetchDocument(path) {
  let res = null;
  try {
    res = await fetch(path, { credentials: 'omit', cache: 'no-cache', referrerPolicy: 'no-referrer' });
  } catch {
    throw new DataError(`No se ha podido cargar ${path}.`, path);
  }
  if (!res.ok) {
    throw new DataError(`No se ha podido cargar ${path} (HTTP ${res.status}).`, path);
  }
  const ctype = res.headers.get('content-type') || '';
  if (!ctype.toLowerCase().includes('application/json')) {
    throw new DataError(`${path} no llega como JSON (content-type: ${ctype || 'desconocido'}).`, path);
  }
  const declarado = Number(res.headers.get('content-length'));
  if (Number.isFinite(declarado) && declarado > MAX_BYTES) {
    throw new DataError(`${path} supera el límite de 2 MB.`, path);
  }
  const text = await res.text();
  if (byteLength(text) > MAX_BYTES) {
    throw new DataError(`${path} supera el límite de 2 MB.`, path);
  }
  return parseJson(text, path);
}

function contextoCircuitos(err) {
  if (err instanceof DataError) {
    return new DataError(`Datos inválidos en ${CIRCUITS_FILE}: ${err.message}`, CIRCUITS_FILE);
  }
  return err;
}

// data/circuits.json solo puede ser el índice v3 o el documento v2 de
// siempre. Cualquier otra versión se rechaza con un motivo claro.
function comprobarVersionCircuitos(raw) {
  if (!isObj(raw)) return;
  if (raw.version === 2 || raw.version === 3) return;
  throw new DataError(
    `Datos inválidos en ${CIRCUITS_FILE}: "version" debe ser 3 (índice con un fichero por circuito) o 2 (el formato anterior).`,
    CIRCUITS_FILE);
}

function loadCircuitsDoc() {
  if (circuitsDoc === null) {
    circuitsDoc = fetchDocument(CIRCUITS_FILE);
    // Si falla, se quita de la caché para que un reintento vuelva a intentar.
    circuitsDoc.catch(() => { circuitsDoc = null; });
  }
  return circuitsDoc;
}

// Guarda en la caché la promesa de una carga; si falla, se borra para que un
// reintento vuelva a intentarlo (igual que antes con loadModule).
function cachear(clave, crear) {
  if (!cache.has(clave)) {
    const promesa = crear();
    promesa.catch(() => cache.delete(clave));
    cache.set(clave, promesa);
  }
  return cache.get(clave);
}

// B-6 (revisión de seguridad 9): una carga hecha sin glosario no puede
// compartir caché con otra que sí lo lleva. Sin este sufijo, una llamada a
// loadCars()/loadCar() sin glosario dejaría el documento cacheado sin comprobar
// las marcas [[texto|id]] para el resto de la sesión. ":g" indica que la
// validación se hizo con glosario (glosarioIds distinto de null).
function claveDeCarga(clave, glossary) {
  return glosarioIds(glossary) === null ? clave : `${clave}:g`;
}

async function fetchModule(name, glossary = null) {
  const { path, validate } = FILES[name];
  const data = await fetchDocument(path);
  try {
    return validate(data, glossary);
  } catch (err) {
    if (err instanceof DataError) throw new DataError(`Datos inválidos en ${path}: ${err.message}`, path);
    throw err;
  }
}

function loadModule(name, glossary = null) {
  return cachear(name, () => fetchModule(name, glossary));
}

// Índice de circuitos normalizado, tanto con el formato nuevo (v3, un
// fichero por circuito) como con el v2 de siempre. Cada entrada lleva id,
// name, country, layout, lengthKm, turns, direction y file.
function indiceDesdeV2(data) {
  return {
    version: data.version,
    circuits: data.circuits.map((c) => ({
      id: c.id,
      name: c.name,
      country: c.country,
      layout: c.layout,
      lengthKm: c.lengthKm,
      turns: c.corners.length,
      direction: c.direction,
      file: `circuits/${c.id}.json`
    }))
  };
}

export function loadCircuitIndex(glossary = null) {
  return cachear('circuits-index', async () => {
    const raw = await loadCircuitsDoc();
    if (isObj(raw) && raw.version === 3) {
      try {
        return validateCircuitIndex(raw);
      } catch (err) {
        throw contextoCircuitos(err);
      }
    }
    // Compatibilidad: un data/circuits.json v2 sigue funcionando como antes.
    comprobarVersionCircuitos(raw);
    let v2 = null;
    try {
      v2 = validateCircuits(raw, glossary);
    } catch (err) {
      throw contextoCircuitos(err);
    }
    return indiceDesdeV2(v2);
  });
}

// Carga y valida el fichero data/circuits/<id>.json de un circuito del
// índice. La ruta se construye solo con el id (ya comprobado contra ID_RE y
// contra el índice): del campo "file" nunca se toma texto libre.
async function cargarCircuitoV3(id, glossary) {
  const ruta = `data/circuits/${id}.json`;
  const data = await fetchDocument(ruta);
  try {
    validateCircuit(data, glossary);
  } catch (err) {
    if (err instanceof DataError) {
      throw new DataError(`Datos inválidos en ${ruta}: ${err.message}`, ruta);
    }
    throw err;
  }
  if (!isObj(data) || data.id !== id) {
    const trae = isObj(data) && typeof data.id === 'string' ? data.id : 'otro id';
    throw new DataError(`El fichero ${ruta} declara el circuito "${trae}" y se pidió "${id}".`, ruta);
  }
  return data;
}

export function loadCircuit(id, glossary = null) {
  return cachear(`circuit:${id}`, async () => {
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      const texto = typeof id === 'string' ? id.slice(0, 40) : typeof id;
      throw new DataError(`El id de circuito "${texto}" no es válido.`, CIRCUITS_FILE);
    }
    const raw = await loadCircuitsDoc();
    if (!isObj(raw) || !Array.isArray(raw.circuits)) {
      throw new DataError(`Datos inválidos en ${CIRCUITS_FILE}: no hay una lista de circuitos.`, CIRCUITS_FILE);
    }
    if (raw.version === 3) {
      let indice = null;
      try {
        indice = validateCircuitIndex(raw);
      } catch (err) {
        throw contextoCircuitos(err);
      }
      if (!indice.circuits.some((e) => e.id === id)) {
        throw new DataError(`El circuito "${id}" no está en el índice.`, CIRCUITS_FILE);
      }
      return cargarCircuitoV3(id, glossary);
    }
    comprobarVersionCircuitos(raw);
    let v2 = null;
    try {
      v2 = validateCircuits(raw, glossary);
    } catch (err) {
      throw contextoCircuitos(err);
    }
    const circuito = v2.circuits.find((c) => c.id === id);
    if (!circuito) throw new DataError(`El circuito "${id}" no está en el índice.`, CIRCUITS_FILE);
    return circuito;
  });
}

// Compatibilidad con el contrato anterior: devuelve todos los circuitos
// completos, estén en un fichero v2 o repartidos en el índice v3.
export function loadCircuits(glossary = null) {
  return cachear('circuits', async () => {
    const raw = await loadCircuitsDoc();
    if (isObj(raw) && raw.version === 3) {
      let indice = null;
      try {
        indice = validateCircuitIndex(raw);
      } catch (err) {
        throw contextoCircuitos(err);
      }
      const circuits = [];
      for (const entrada of indice.circuits) {
        circuits.push(await loadCircuit(entrada.id, glossary));
      }
      return { version: 3, circuits };
    }
    comprobarVersionCircuitos(raw);
    try {
      return validateCircuits(raw, glossary);
    } catch (err) {
      throw contextoCircuitos(err);
    }
  });
}

// data/cars.json puede ser la v1 (lista completa) o la v2 (índice). Se
// descarga una sola vez por página; con la v2, cada coche se pide aparte.
let carsDoc = null;

function loadCarsDoc() {
  if (carsDoc === null) {
    carsDoc = fetchDocument(CARS_FILE);
    // Si falla, se quita de la caché para que un reintento vuelva a intentar.
    carsDoc.catch(() => { carsDoc = null; });
  }
  return carsDoc;
}

function contextoCoches(err) {
  if (err instanceof DataError) {
    return new DataError(`Datos inválidos en ${CARS_FILE}: ${err.message}`, CARS_FILE);
  }
  return err;
}

// B-3 (revisión de seguridad 8): con el índice v2, las marcas [[texto|id]] de
// cada summary tienen que apuntar a términos del glosario. Se valida en la
// carga para no cambiar la firma de validateCarIndex: sin glosario solo se
// comprueba la sintaxis, como antes.
function validarGlosarioIndiceCoches(indice, glossary) {
  const idsGlosario = glosarioIds(glossary);
  if (idsGlosario === null) return indice;
  for (let i = 0; i < indice.cars.length; i++) {
    const entrada = indice.cars[i];
    const etiqueta = `cars[${i}] (${entrada.id})`;
    reqMarkedText(entrada.summary, `${etiqueta}.summary`, 120, CARS_FILE, idsGlosario);
  }
  return indice;
}

export function loadCars(glossary = null) {
  return cachear(claveDeCarga('cars-index', glossary), async () => {
    const raw = await loadCarsDoc();
    if (isObj(raw) && raw.version === 2) {
      try {
        return validarGlosarioIndiceCoches(validateCarIndex(raw), glossary);
      } catch (err) {
        throw contextoCoches(err);
      }
    }
    if (isObj(raw) && raw.version === 1) {
      try {
        return validateCars(raw, glossary);
      } catch (err) {
        throw contextoCoches(err);
      }
    }
    throw new DataError(
      `Datos inválidos en ${CARS_FILE}: "version" debe ser 1 (lista completa) o 2 (índice con un fichero por coche).`,
      CARS_FILE);
  });
}

// Carga y valida data/cars/<id>.json. La ruta se construye solo con el id (ya
// comprobado con ID_RE y con el índice): del campo "file" nunca se toma texto
// libre.
async function cargarCocheV2(id, glossary) {
  const ruta = `data/cars/${id}.json`;
  const data = await fetchDocument(ruta);
  try {
    validateCarFile(data, id, glossary);
  } catch (err) {
    if (err instanceof DataError) {
      throw new DataError(`Datos inválidos en ${ruta}: ${err.message}`, ruta);
    }
    throw err;
  }
  return data.car;
}

export function loadCar(id, glossary = null) {
  return cachear(claveDeCarga(`car:${id}`, glossary), async () => {
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      const texto = typeof id === 'string' ? id.slice(0, 40) : typeof id;
      throw new DataError(`El id de coche "${texto}" no es válido.`, CARS_FILE);
    }
    const raw = await loadCarsDoc();
    if (!isObj(raw) || !Array.isArray(raw.cars)) {
      throw new DataError(`Datos inválidos en ${CARS_FILE}: no hay una lista de coches.`, CARS_FILE);
    }
    if (raw.version === 2) {
      let indice = null;
      try {
        // B-6: igual que loadCars, el summary del índice se revalida contra el
        // glosario cuando se pasa. El coche completo lo valida validateCarFile
        // en cargarCocheV2(), también con el glosario.
        indice = validarGlosarioIndiceCoches(validateCarIndex(raw), glossary);
      } catch (err) {
        throw contextoCoches(err);
      }
      if (!indice.cars.some((e) => e.id === id)) {
        throw new DataError(`El coche "${id}" no está en el índice.`, CARS_FILE);
      }
      return cargarCocheV2(id, glossary);
    }
    if (raw.version !== 1) {
      throw new DataError(
        `Datos inválidos en ${CARS_FILE}: "version" debe ser 1 (lista completa) o 2 (índice con un fichero por coche).`,
        CARS_FILE);
    }
    let v1 = null;
    try {
      // En la v1, validateCars valida todos los coches completos (summary,
      // traits y tips) contra el glosario cuando se pasa.
      v1 = validateCars(raw, glossary);
    } catch (err) {
      throw contextoCoches(err);
    }
    const coche = v1.cars.find((c) => c.id === id);
    if (!coche) throw new DataError(`El coche "${id}" no está en la lista.`, CARS_FILE);
    return coche;
  });
}

export function loadReferenceTimes() {
  return loadModule('reference');
}

export function loadGlossary() {
  return loadModule('glossary');
}

// Solo para js/tests.js: vacía las cachés para poder servir datos distintos
// con un fetch falso. Las páginas nunca la llaman.
export function clearDataCache() {
  cache.clear();
  circuitsDoc = null;
  carsDoc = null;
}

// El id de la URL solo si está en la lista blanca.
export function idFromUrl(param, allowedIds) {
  if (typeof param !== 'string' || !Array.isArray(allowedIds)) return null;
  let valor = null;
  try {
    valor = new URLSearchParams(window.location.search).get(param);
  } catch {
    return null;
  }
  if (typeof valor !== 'string' || valor.length === 0) return null;
  return allowedIds.includes(valor) ? valor : null;
}

// La entrada de referencia para un par circuito×coche, o null.
export function findEntry(ref, circuitId, carId) {
  if (!isObj(ref) || !Array.isArray(ref.entries)) return null;
  const entry = ref.entries.find((e) => isObj(e) && e.circuit === circuitId && e.car === carId);
  return entry || null;
}
