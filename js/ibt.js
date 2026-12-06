// Lector de telemetría de iRacing (.ibt).
//
// El fichero es hostil: cada desplazamiento, longitud y recuento se comprueba
// contra el tamaño real y los límites del contrato docs/IBT.md antes de leer.
// Nunca sale del navegador y del YAML de la sesión solo se extraen el
// circuito, la configuración, la longitud y el coche del piloto: no se leen
// nombres, UserID, CustID ni equipos de nadie.
//
// Sin Web Worker (la CSP con Trusted Types lo bloquea): se lee por bloques de
// unos 4 MiB con Blob.slice() y se cede el hilo entre bloques con await.

const MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1 GiB
const MAX_NUM_VARS = 512;
const MAX_SESSION_INFO_BYTES = 1024 * 1024; // 1 MiB
const MAX_BUF_LEN = 64 * 1024;
const MAX_RECORDS = 2000000;
// Vueltas retenidas como máximo. Al llegar al tope no se aborta el fichero:
// se conservan las válidas más rápidas, se descartan las peores y el resultado
// lleva un aviso en `warnings` (B-8 de la revisión de seguridad 7).
const MAX_LAPS = 100;
// Muestras por segmento de vuelta. 250 000 a 360 Hz son más de once minutos de
// vuelta, así que una vuelta real nunca llega. Se comprueba antes de cada push:
// un segmento mayor se descarta con un aviso y el fichero se sigue leyendo
// (B-6 de la revisión de seguridad 7).
const MAX_SEG_SAMPLES = 250000;
// Valores distintos de vuelta que se acumulan por segmento para votar el
// número de vuelta: acotado para no guardar una entrada por muestra (B-6).
const MAX_LAP_VOTES = 8;
// Lista de conductores del YAML: con 64 sobra para cualquier sesión de iRacing
// y un YAML fabricado no puede llenar la memoria con miles de entradas (B-3).
const MAX_DRIVERS = 64;

const HEADER_BYTES = 144; // 112 de cabecera + 32 de subcabecera de disco
const VAR_HEADER_BYTES = 144;
const CHUNK_BYTES = 4 * 1024 * 1024;

// Tamaño en bytes de cada tipo de variable (irsdk_defines.h).
const TYPE_SIZE = [1, 1, 4, 4, 4, 8];

const MANDATORY_CHANNELS = ['Lap', 'LapDistPct', 'Speed', 'Throttle', 'Brake', 'Gear', 'SessionTime'];

const STEP_M = 2; // remuestreo cada 2 m
const EPS = 1e-6;
const START_PCT_MAX = 0.001; // solo se arranca una vuelta al principio si está prácticamente en meta
const WRAP_PREV_MIN = 0.75;
const WRAP_CUR_MAX = 0.25;
const MAX_BACKWARD_M = 20;
const MAX_OFF_TRACK_S = 1;

// Enum irsdk_TrkLoc, que es lo que publica el canal PlayerTrackSurface (no es
// irsdk_TrkSurf): -1 NotInWorld, 0 OffTrack, 1 InPitStall, 2 AproachingPits
// y 3 OnTrack. Solo el 0 cuenta como fuera de pista; 1 y 2 son boxes.
const TRKLOC_NOT_IN_WORLD = -1;
const TRKLOC_OFF_TRACK = 0;
const TRKLOC_IN_PIT_STALL = 1;
const TRKLOC_APPROACHING_PITS = 2;
const TRKLOC_ON_TRACK = 3;
const LAST_TIME_MIN_S = 5;
const LAST_TIME_MAX_S = 3600;
const LAST_TIME_TOLERANCE_S = 0.005;
const MIN_LENGTH_M = 10;
const MAX_LENGTH_M = 100000;
const MAX_RESAMPLE_POINTS = 200000;
// Presupuesto total de puntos remuestreados de todo el fichero: un .ibt
// fabricado no puede pedir memoria sin límite vuelta a vuelta (M-1 de la
// revisión de seguridad 6). 4 M de puntos son unos 180 MB en el peor caso,
// con GPS; 100 vueltas de 4 km gastan unas 200 000. Al llenarse no se aborta:
// se descartan las vueltas peores y se avisa en `warnings` (B-8).
const MAX_TOTAL_POINTS = 4000000;
// Ninguna vuelta real promedia más de 432 km/h. Si la longitud declarada
// dividida por el tiempo de cruce pasa de ahí, el YAML o el reloj mienten y
// la vuelta se descarta antes de reservar nada.
const MAX_AVG_SPEED_MPS = 120;

export class IbtError extends Error {
  constructor(message) {
    super(message);
    this.name = 'IbtError';
  }
}

function fail(msg) {
  throw new IbtError(msg);
}

function isDataView(v) {
  return typeof DataView !== 'undefined' && v instanceof DataView;
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function limitar01(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function informar(onProgress, valor) {
  if (typeof onProgress !== 'function') return;
  const limpio = Number.isFinite(valor) ? Math.max(0, Math.min(1, valor)) : 0;
  try {
    onProgress(limpio);
  } catch {
    // El progreso es solo informativo: si el consumidor falla, no se rompe la lectura.
  }
}

// ---------- cabecera ----------

export function parseHeader(dataView) {
  if (!isDataView(dataView)) {
    fail('No se ha recibido una vista de datos del fichero .ibt.');
  }
  if (dataView.byteLength < HEADER_BYTES) {
    fail('La cabecera del .ibt está incompleta: el fichero no llega a los 144 bytes de cabecera y subcabecera.');
  }

  const ver = dataView.getInt32(0, true);
  const tickRate = dataView.getInt32(8, true);
  const sessionInfoLen = dataView.getInt32(16, true);
  const sessionInfoOffset = dataView.getInt32(20, true);
  const numVars = dataView.getInt32(24, true);
  const varHeaderOffset = dataView.getInt32(28, true);
  const numBuf = dataView.getInt32(32, true);
  const bufLen = dataView.getInt32(36, true);
  const bufOffset = dataView.getInt32(52, true);
  const lapCount = dataView.getInt32(136, true);
  const recordCount = dataView.getInt32(140, true);

  if (!Number.isInteger(ver) || ver < 0) {
    fail(`La versión del .ibt no es válida (${ver}).`);
  }
  if (!Number.isInteger(tickRate) || tickRate < 1 || tickRate > 1000) {
    fail(`La frecuencia de muestreo del .ibt no es válida (${tickRate} Hz).`);
  }
  if (!Number.isInteger(sessionInfoLen) || sessionInfoLen < 0 || sessionInfoLen > MAX_SESSION_INFO_BYTES) {
    fail(`La información de sesión no puede ocupar ${sessionInfoLen} bytes (límite: 1 MiB).`);
  }
  if (!Number.isInteger(sessionInfoOffset) || sessionInfoOffset < 0) {
    fail('El desplazamiento de la información de sesión no es válido.');
  }
  if (!Number.isInteger(numVars) || numVars < 0 || numVars > MAX_NUM_VARS) {
    fail(`El .ibt declara ${numVars} canales; el máximo es ${MAX_NUM_VARS}.`);
  }
  if (!Number.isInteger(varHeaderOffset) || varHeaderOffset < 0) {
    fail('El desplazamiento de la tabla de canales no es válido.');
  }
  if (!Number.isInteger(numBuf) || numBuf < 1) {
    fail('El .ibt no declara ningún búfer de telemetría.');
  }
  if (!Number.isInteger(bufLen) || bufLen < 1 || bufLen > MAX_BUF_LEN) {
    fail(`Cada registro del .ibt ocupa ${bufLen} bytes; debe estar entre 1 y ${MAX_BUF_LEN}.`);
  }
  if (!Number.isInteger(bufOffset) || bufOffset < 0) {
    fail('El desplazamiento de los registros no es válido.');
  }
  if (!Number.isInteger(recordCount) || recordCount < 0 || recordCount > MAX_RECORDS) {
    fail(`El .ibt declara ${recordCount} registros; el máximo es ${MAX_RECORDS}.`);
  }
  if (!Number.isInteger(lapCount) || lapCount < 0 || lapCount > MAX_RECORDS) {
    fail(`El .ibt declara un número de vueltas no válido (${lapCount}).`);
  }

  return {
    ver,
    tickRate,
    sessionInfoLen,
    sessionInfoOffset,
    numVars,
    varHeaderOffset,
    bufLen,
    bufOffset,
    recordCount,
    lapCount
  };
}

// ---------- cabeceras de variable ----------

function leerNombre(view, inicio, max) {
  let fin = inicio;
  while (fin < inicio + max && view.getUint8(fin) !== 0) fin++;
  if (fin === inicio) return '';
  let nombre = '';
  for (let i = inicio; i < fin; i++) {
    const b = view.getUint8(i);
    if (b < 0x20 || b > 0x7e) return '';
    nombre += String.fromCharCode(b);
  }
  return nombre;
}

export function parseVarHeaders(dataView, header) {
  if (!isDataView(dataView)) {
    fail('No se ha recibido una vista de datos de la tabla de canales.');
  }
  if (!isObj(header)) {
    fail('Falta la cabecera para leer la tabla de canales.');
  }
  const numVars = header.numVars;
  const inicio = header.varHeaderOffset;
  const bufLen = header.bufLen;

  if (!Number.isInteger(numVars) || numVars < 0 || numVars > MAX_NUM_VARS) {
    fail(`Número de canales no válido (${numVars}).`);
  }
  if (!Number.isInteger(inicio) || inicio < 0) {
    fail('Desplazamiento de la tabla de canales no válido.');
  }
  if (!Number.isInteger(bufLen) || bufLen < 1 || bufLen > MAX_BUF_LEN) {
    fail(`Longitud de registro no válida (${bufLen}).`);
  }

  const fin = inicio + numVars * VAR_HEADER_BYTES;
  if (fin > dataView.byteLength) {
    fail(`La tabla de ${numVars} canales no cabe en los datos del fichero.`);
  }

  const canales = new Map();
  for (let i = 0; i < numVars; i++) {
    const base = inicio + i * VAR_HEADER_BYTES;
    const tipo = dataView.getInt32(base, true);
    const offset = dataView.getInt32(base + 4, true);
    const count = dataView.getInt32(base + 8, true);

    if (!Number.isInteger(tipo) || tipo < 0 || tipo > 5) {
      fail(`El canal ${i + 1} tiene un tipo desconocido (${tipo}).`);
    }
    if (!Number.isInteger(count) || count < 1 || count > MAX_BUF_LEN) {
      fail(`El canal ${i + 1} tiene un recuento no válido (${count}).`);
    }
    if (!Number.isInteger(offset) || offset < 0) {
      fail(`El canal ${i + 1} tiene un desplazamiento no válido (${offset}).`);
    }
    const tamano = TYPE_SIZE[tipo] * count;
    if (offset + tamano > bufLen) {
      fail(`El canal ${i + 1} se sale del registro: ocupa ${tamano} bytes desde ${offset} y el registro mide ${bufLen}.`);
    }

    const nombre = leerNombre(dataView, base + 16, 32);
    if (nombre.length === 0) {
      fail(`El canal ${i + 1} no tiene un nombre válido.`);
    }
    if (!canales.has(nombre)) {
      canales.set(nombre, { type: tipo, offset, count });
    }
  }
  return canales;
}

// ---------- información de sesión (YAML mínimo) ----------

function escalarYaml(valor) {
  let s = String(valor).trim();
  if (s.length >= 2) {
    const q = s[0];
    if ((q === '"' || q === "'") && s[s.length - 1] === q) {
      s = s.slice(1, -1);
      if (q === '"') {
        s = s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      } else {
        s = s.replace(/''/g, "'");
      }
    }
  }
  return s;
}

function limpiarTexto(valor, max) {
  if (typeof valor !== 'string') return null;
  let s = valor.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length === 0) return null;
  if (s.length > max) s = s.slice(0, max).trim();
  return s.length > 0 ? s : null;
}

function parseEntero(valor) {
  if (typeof valor !== 'string') return null;
  const s = valor.trim();
  if (!/^[+-]?[0-9]{1,10}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function parseLongitudKm(valor) {
  if (typeof valor !== 'string') return null;
  const s = valor.trim();
  const m = /^([0-9]+(?:[.,][0-9]+)?)\s*(km|m)?$/i.exec(s);
  if (m === null) return null;
  let n = Number(m[1].replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  if ((m[2] || '').toLowerCase() === 'm') n = n / 1000;
  if (n <= 0 || n > 1000) return null;
  return n;
}

function asignarConductor(entrada, clave, valorBruto) {
  if (clave === 'CarIdx') {
    if (entrada.carIdx !== null) return;
    const n = parseEntero(escalarYaml(valorBruto));
    if (n !== null) entrada.carIdx = n;
    return;
  }
  if (clave === 'CarScreenName') {
    if (entrada.carName !== null) return;
    entrada.carName = limpiarTexto(escalarYaml(valorBruto), 120);
    return;
  }
  if (clave === 'CarID') {
    if (entrada.carId !== null) return;
    const n = parseEntero(escalarYaml(valorBruto));
    if (n !== null) entrada.carId = n;
  }
  // UserName, UserID, CustID, TeamName y cualquier otra clave: no se guarda.
}

export function parseSessionInfo(text) {
  const salida = {
    trackName: null,
    trackDisplayName: null,
    trackConfig: null,
    trackLengthKm: null,
    trackId: null,
    carName: null,
    carId: null
  };
  if (typeof text !== 'string' || text.length === 0) return salida;

  const limpio = text.split('\u0000')[0];
  const lineas = limpio.replace(/\r\n?/g, '\n').split('\n');

  let seccion = '';
  let driverCarIdx = null;
  let conductores = [];
  let entrada = null;
  const weekend = Object.create(null);

  for (const linea of lineas) {
    if (linea.length === 0) continue;

    let sangria = 0;
    while (sangria < linea.length && (linea[sangria] === ' ' || linea[sangria] === '\t')) sangria++;
    const resto = linea.slice(sangria);

    if (sangria === 0) {
      const m = /^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(resto);
      seccion = m !== null ? m[1] : '';
      entrada = null;
      continue;
    }

    if (seccion === 'WeekendInfo') {
      const m = /^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(resto);
      if (m === null) continue;
      const clave = m[1];
      if (clave !== 'TrackName' && clave !== 'TrackDisplayName' && clave !== 'TrackConfigName'
        && clave !== 'TrackLength' && clave !== 'TrackID') {
        continue;
      }
      if (weekend[clave] !== undefined) continue;
      weekend[clave] = escalarYaml(m[2]);
      continue;
    }

    if (seccion === 'DriverInfo') {
      if (resto.startsWith('-')) {
        // Los conductores de más se descartan sin error: solo interesa el del
        // piloto y la lista no puede crecer sin tope (B-3).
        if (conductores.length >= MAX_DRIVERS) {
          entrada = null;
          continue;
        }
        entrada = { carIdx: null, carName: null, carId: null };
        conductores.push(entrada);
        const trasGuion = resto.slice(1).trim();
        const m = /^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(trasGuion);
        if (m !== null) asignarConductor(entrada, m[1], m[2]);
        continue;
      }

      const m = /^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/.exec(resto);
      if (m === null) continue;
      const clave = m[1];

      if (clave === 'DriverCarIdx') {
        if (driverCarIdx === null) driverCarIdx = parseEntero(escalarYaml(m[2]));
        continue;
      }
      if (clave === 'Drivers' && m[2].trim() === '') {
        entrada = null;
        continue;
      }
      if (entrada !== null && sangria > 1) {
        asignarConductor(entrada, clave, m[2]);
      }
    }
  }

  const nombreCircuito = weekend.TrackName;
  const nombreVisible = weekend.TrackDisplayName;
  const nombreConfig = weekend.TrackConfigName;
  const longitud = weekend.TrackLength;
  const idCircuito = weekend.TrackID;

  salida.trackName = limpiarTexto(nombreCircuito, 120);
  salida.trackDisplayName = limpiarTexto(nombreVisible, 120);
  salida.trackConfig = limpiarTexto(nombreConfig, 120);
  salida.trackLengthKm = parseLongitudKm(longitud);
  salida.trackId = parseEntero(idCircuito);

  if (driverCarIdx !== null) {
    const coche = conductores.find((c) => c.carIdx === driverCarIdx);
    if (coche !== undefined) {
      salida.carName = coche.carName;
      salida.carId = coche.carId;
    }
  }

  return salida;
}

// ---------- identificación del circuito de la sesión (helpers puros) ----------
//
// No son parte del contrato original del lector, pero viven aquí para poder
// probarlos desde tests-ibt.js sin importar la página del analizador (que
// arranca la interfaz al importarse). Solo leen `session` y el índice ya
// validado de data/circuits.json: no hacen fetch ni tocan el DOM.

export const TOLERANCIA_TRAZADO = 0.03; // 3 % de diferencia de longitud
const TOLERANCIA_LONGITUD_KM = 0.25;

// Palabras que no distinguen un circuito de otro. Se comparan ya
// normalizadas (sin acentos).
const PALABRAS_SIN_VALOR = new Set([
  'circuit', 'circuito', 'raceway', 'speedway', 'motor', 'motorsport', 'motorpark',
  'park', 'parque', 'international', 'internacional', 'the', 'la', 'el', 'los', 'las',
  'de', 'del', 'of', 'and', 'y', 'racing', 'race', 'course', 'track', 'grand', 'prix',
  'gp', 'sports', 'sport', 'club', 'autodromo', 'autodrome'
]);

function normalizaNombre(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Lista corta de alias de un circuito: solo textos, normalizados y sin
// repetir. Un índice fabricado no puede hacer recorrer miles de alias.
function aliasDeCircuito(extra, maximo = 8) {
  const salida = [];
  if (!Array.isArray(extra)) return salida;
  for (const valor of extra) {
    if (typeof valor !== 'string') continue;
    const limpio = normalizaNombre(valor);
    if (limpio.length === 0 || salida.includes(limpio)) continue;
    salida.push(limpio);
    if (salida.length >= maximo) break;
  }
  return salida;
}

function palabrasSignificativas(nombre) {
  const salida = [];
  const vistos = new Set();
  for (const palabra of normalizaNombre(nombre).split(' ')) {
    if (palabra.length < 2) continue;
    if (/^[0-9]+$/.test(palabra)) continue;
    if (PALABRAS_SIN_VALOR.has(palabra)) continue;
    if (vistos.has(palabra)) continue;
    vistos.add(palabra);
    salida.push(palabra);
    if (salida.length >= 8) break;
  }
  return salida;
}

function palabraEnTexto(texto, compacto, palabra) {
  if (texto === palabra
    || texto.startsWith(palabra + ' ')
    || texto.endsWith(' ' + palabra)
    || texto.includes(' ' + palabra + ' ')) {
    return true;
  }
  // Nombres internos de iRacing sin espacios («roadatlanta»): solo se
  // aceptan palabras de 4 letras o más para no disparar falsos positivos.
  return palabra.length >= 4 && compacto.includes(palabra);
}

function desempatarPorLongitud(candidatos, session) {
  const largo = Number(session && session.trackLengthKm);
  if (!Number.isFinite(largo) || largo <= 0) return candidatos.length === 1 ? candidatos[0] : null;

  const cerca = candidatos.filter((c) => {
    const km = Number(c && c.lengthKm);
    return Number.isFinite(km) && km > 0 && Math.abs(km - largo) <= TOLERANCIA_LONGITUD_KM;
  });
  // Con un solo candidato se devuelve aunque la longitud no cuadre: así la
  // página puede avisar de que es otro trazado (Oulton Island Historic).
  if (candidatos.length === 1) return candidatos[0];
  if (cerca.length === 0) return null;
  if (cerca.length === 1) return cerca[0];
  const lista = cerca;

  let mejor = null;
  let mejorDiferencia = Infinity;
  let empatado = false;
  for (const c of lista) {
    const km = Number(c && c.lengthKm);
    if (!Number.isFinite(km) || km <= 0) continue;
    const diferencia = Math.abs(km - largo);
    if (diferencia < mejorDiferencia - 1e-9) {
      mejor = c;
      mejorDiferencia = diferencia;
      empatado = false;
    } else if (Math.abs(diferencia - mejorDiferencia) <= 1e-9) {
      empatado = true;
    }
  }
  if (mejor !== null && !empatado) return mejor;
  return null;
}

// reconocerCircuito(session, circuits, aliasMap?) → circuito del índice o null.
// Capas, de la más fiable a la más laxa:
//   (a) alias explícitos: id, name y aliasMap[id] contra TrackName o
//       TrackDisplayName;
//   (b) nombre visible normalizado igual al name o a un alias del índice;
//   (c) todas las palabras significativas del name del índice contenidas en
//       TrackDisplayName + TrackName.
// Con varios candidatos desempata la longitud de la sesión (|Δ| ≤ 0,25 km).
export function reconocerCircuito(session, circuits, aliasMap = null) {
  if (!session || typeof session !== 'object') return null;
  if (!Array.isArray(circuits) || circuits.length === 0) return null;

  const display = normalizaNombre(session.trackDisplayName);
  const track = normalizaNombre(session.trackName);
  if (display.length < 3 && track.length < 3) return null;
  const texto = `${display} ${track}`.trim();
  const compacto = texto.replace(/ /g, '');
  const extra = aliasMap && typeof aliasMap === 'object' ? aliasMap : null;

  const aliasExplicitos = (c) => {
    const lista = [];
    if (!c || typeof c !== 'object') return lista;
    const id = normalizaNombre(c.id);
    const nombre = normalizaNombre(c.name);
    if (id.length > 0) lista.push(id);
    if (nombre.length > 0) lista.push(nombre);
    if (extra !== null) {
      for (const alias of aliasDeCircuito(extra[c.id])) {
        if (!lista.includes(alias)) lista.push(alias);
      }
    }
    return lista;
  };

  const aliasDelIndice = (c) => {
    const lista = aliasDeCircuito(c && c.aliases);
    const nombre = normalizaNombre(c && c.name);
    if (nombre.length > 0 && !lista.includes(nombre)) lista.push(nombre);
    return lista;
  };

  let candidatos = circuits.filter((c) => {
    const propios = aliasExplicitos(c);
    if (track.length >= 3 && propios.includes(track)) return true;
    return display.length >= 3 && propios.includes(display);
  });

  if (candidatos.length === 0 && display.length >= 3) {
    candidatos = circuits.filter((c) => aliasDelIndice(c).includes(display));
  }

  if (candidatos.length === 0 && texto.length > 0) {
    candidatos = circuits.filter((c) => {
      const palabras = palabrasSignificativas(c && c.name);
      if (palabras.length === 0) return false;
      for (const palabra of palabras) {
        if (!palabraEnTexto(texto, compacto, palabra)) return false;
      }
      return true;
    });
  }

  if (candidatos.length === 0) return null;
  return desempatarPorLongitud(candidatos, session);
}

// ¿El circuito de la web es un trazado distinto del que trae el .ibt? Se
// compara la longitud declarada por iRacing con la del índice: más de un 3 %
// de diferencia ya no es el mismo trazado. Sin longitud en la sesión no se
// puede afirmar nada y se devuelve false.
export function trazadoDistinto(session, circuit) {
  if (!circuit || typeof circuit !== 'object') return false;
  const sesionKm = Number(session && session.trackLengthKm);
  const guiaKm = Number(circuit.lengthKm);
  if (!Number.isFinite(sesionKm) || sesionKm <= 0) return false;
  if (!Number.isFinite(guiaKm) || guiaKm <= 0) return false;
  return Math.abs(guiaKm - sesionKm) / guiaKm > TOLERANCIA_TRAZADO;
}

function formatearKm(valor) {
  const km = Number(valor);
  if (!Number.isFinite(km) || km <= 0) return '—';
  return km.toFixed(3).replace('.', ',');
}

// Aviso para la persona cuando el circuito se reconoce pero el trazado no es
// el de la guía. Texto plano: la página lo pinta con textContent/h().
export function textoAvisoTrazado(session, circuit) {
  const display = limpiarTexto(session && session.trackDisplayName, 120)
    || limpiarTexto(session && session.trackName, 120)
    || 'un circuito sin nombre';
  const config = limpiarTexto(session && session.trackConfig, 120) || 'sin configuración';
  const nombreGuia = limpiarTexto(circuit && circuit.name, 120) || 'el circuito de la web';
  const layout = limpiarTexto(circuit && circuit.layout, 120) || 'sin trazado';
  return `Tu .ibt es de ${display} · ${config} (${formatearKm(session && session.trackLengthKm)} km). `
    + `Box Line tiene ${nombreGuia} · ${layout} (${formatearKm(circuit && circuit.lengthKm)} km): `
    + 'sin guía de curvas para este trazado.';
}

// ---------- lectura del fichero ----------

function latin1DesdeBytes(bytes) {
  let texto = '';
  const bloque = 0x8000;
  for (let i = 0; i < bytes.length; i += bloque) {
    texto += String.fromCharCode.apply(null, bytes.subarray(i, i + bloque));
  }
  return texto;
}

function leerCanal(view, base, def) {
  const p = base + def.offset;
  switch (def.type) {
    case 0:
      return view.getUint8(p);
    case 1:
      return view.getUint8(p);
    case 2:
      return view.getInt32(p, true);
    case 3:
      return view.getUint32(p, true);
    case 4:
      return view.getFloat32(p, true);
    case 5:
      return view.getFloat64(p, true);
    default:
      return NaN;
  }
}

function leerMuestra(view, base, ch) {
  const pctBruto = leerCanal(view, base, ch.pct);
  if (!Number.isFinite(pctBruto) || pctBruto < -0.01 || pctBruto > 1.01) return null;

  const tiempo = leerCanal(view, base, ch.time);
  if (!Number.isFinite(tiempo)) return null;

  const velocidad = leerCanal(view, base, ch.speed);
  const acelerador = leerCanal(view, base, ch.throttle);
  const freno = leerCanal(view, base, ch.brake);
  const marcha = leerCanal(view, base, ch.gear);
  const vuelta = leerCanal(view, base, ch.lap);

  let distancia = null;
  if (ch.dist !== null) {
    distancia = leerCanal(view, base, ch.dist);
    if (!Number.isFinite(distancia)) return null;
    if (distancia < 0) distancia = 0;
  }

  let direccion = null;
  if (ch.steer !== null) {
    direccion = leerCanal(view, base, ch.steer);
    if (!Number.isFinite(direccion)) direccion = 0;
  }
  let latitud = null;
  if (ch.lat !== null) {
    latitud = leerCanal(view, base, ch.lat);
    if (!Number.isFinite(latitud)) latitud = 0;
  }
  let longitud = null;
  if (ch.lon !== null) {
    longitud = leerCanal(view, base, ch.lon);
    if (!Number.isFinite(longitud)) longitud = 0;
  }

  return {
    pct: limitar01(pctBruto),
    time: tiempo,
    speed: Number.isFinite(velocidad) ? velocidad : 0,
    throttle: limitar01(acelerador),
    brake: limitar01(freno),
    gear: Number.isFinite(marcha) ? Math.max(-128, Math.min(127, Math.round(marcha))) : 0,
    lap: Number.isFinite(vuelta) ? Math.trunc(vuelta) : null,
    dist: distancia,
    steer: direccion,
    lat: latitud,
    lon: longitud,
    last: ch.last !== null ? leerCanal(view, base, ch.last) : null,
    pit: ch.pit !== null ? leerCanal(view, base, ch.pit) > 0.5 : false,
    surface: ch.surface !== null ? leerCanal(view, base, ch.surface) : null
  };
}

// Si existe OnPitRoad manda su valor; si no, se deduce del 1 y el 2 de
// PlayerTrackSurface (box y entrada a boxes).
function enBoxes(muestra, ch) {
  if (ch.pit !== null) return muestra.pit === true;
  if (ch.surface !== null) {
    return muestra.surface === TRKLOC_IN_PIT_STALL || muestra.surface === TRKLOC_APPROACHING_PITS;
  }
  return false;
}

function esSalto(prevPct, pct) {
  return prevPct > WRAP_PREV_MIN && pct < WRAP_CUR_MAX && (prevPct - pct) > 0.5;
}

function interpolar(a, b, f) {
  return a + (b - a) * f;
}

function calcularCruce(prev, cur, ch) {
  const a = 1 - prev.pct;
  const b = cur.pct;
  const den = a + b;
  const f = den > 0 ? a / den : 0.5;
  return {
    time: interpolar(prev.time, cur.time, f),
    speed: interpolar(prev.speed, cur.speed, f),
    throttle: limitar01(interpolar(prev.throttle, cur.throttle, f)),
    brake: limitar01(interpolar(prev.brake, cur.brake, f)),
    gear: prev.gear,
    steer: ch.steer !== null ? interpolar(prev.steer, cur.steer, f) : null,
    lat: ch.lat !== null ? interpolar(prev.lat, cur.lat, f) : null,
    lon: ch.lon !== null ? interpolar(prev.lon, cur.lon, f) : null
  };
}

// Voto de la vuelta acotado a MAX_LAP_VOTES valores distintos: un canal Lap
// ruidoso no puede crear una entrada por muestra. Con los valores de una
// vuelta real (uno, más algún pico) sobra (B-6).
function votarVuelta(seg, valor) {
  if (!Number.isInteger(valor) || valor < 0) return;
  const cuenta = seg.lapVotes.get(valor);
  if (cuenta === undefined) {
    if (seg.lapVotes.size >= MAX_LAP_VOTES) return;
    seg.lapVotes.set(valor, 1);
    return;
  }
  seg.lapVotes.set(valor, cuenta + 1);
}

function vueltaGanadora(seg) {
  let mejor = null;
  let maximo = 0;
  for (const [valor, cuenta] of seg.lapVotes) {
    if (valor > 0 && cuenta > maximo) {
      maximo = cuenta;
      mejor = valor;
    }
  }
  return mejor;
}

function crearSegmento(cruz, v, ch, conDist) {
  const seg = {
    times: [cruz.time],
    pcts: [0],
    dists: conDist ? [0] : null,
    speeds: [cruz.speed],
    throttles: [cruz.throttle],
    brakes: [cruz.brake],
    gears: [cruz.gear],
    steers: ch.steer !== null ? [cruz.steer] : null,
    lats: ch.lat !== null ? [cruz.lat] : null,
    lons: ch.lon !== null ? [cruz.lon] : null,
    startCrossTime: cruz.time,
    maxPct: 0,
    maxDist: 0,
    backPct: 0,
    backDist: 0,
    onPit: enBoxes(v, ch),
    offTrackS: 0,
    demasiadoGrande: false,
    lapVotes: new Map()
  };
  return seg;
}

function crearSegmentoInicial(v, ch, conDist) {
  const seg = {
    times: [v.time],
    pcts: [0],
    dists: conDist ? [0] : null,
    speeds: [v.speed],
    throttles: [v.throttle],
    brakes: [v.brake],
    gears: [v.gear],
    steers: ch.steer !== null ? [v.steer] : null,
    lats: ch.lat !== null ? [v.lat] : null,
    lons: ch.lon !== null ? [v.lon] : null,
    startCrossTime: v.time,
    maxPct: 0,
    maxDist: 0,
    backPct: 0,
    backDist: 0,
    onPit: enBoxes(v, ch),
    offTrackS: 0,
    demasiadoGrande: false,
    lapVotes: new Map()
  };
  return seg;
}

function retrocede(seg, v, conDist) {
  if (v.pct < seg.maxPct - EPS) return true;
  if (conDist && v.dist < seg.maxDist - EPS) return true;
  return false;
}

function agregarSiAvance(seg, v, ch, conDist) {
  if (seg.demasiadoGrande) return false;
  if (v.pct <= seg.maxPct + EPS) return false;
  if (conDist && v.dist <= seg.maxDist + EPS) return false;
  if (seg.times.length >= MAX_SEG_SAMPLES) {
    // El segmento se deja como está y se descarta al cerrar la vuelta con un
    // aviso: el fichero se sigue leyendo (B-6).
    seg.demasiadoGrande = true;
    return false;
  }

  seg.times.push(v.time);
  seg.pcts.push(v.pct);
  if (conDist) seg.dists.push(v.dist);
  seg.speeds.push(v.speed);
  seg.throttles.push(v.throttle);
  seg.brakes.push(v.brake);
  seg.gears.push(v.gear);
  if (ch.steer !== null) seg.steers.push(v.steer);
  if (ch.lat !== null) seg.lats.push(v.lat);
  if (ch.lon !== null) seg.lons.push(v.lon);

  seg.maxPct = v.pct;
  if (conDist) seg.maxDist = v.dist;
  votarVuelta(seg, v.lap);
  return true;
}

function longitudVuelta(seg, sessionLengthM, conDist, cruz) {
  let L = sessionLengthM;
  if (!Number.isFinite(L) || L < MIN_LENGTH_M || L > MAX_LENGTH_M) {
    L = null;

    if (conDist) {
      for (let i = seg.pcts.length - 1; i >= 0 && i >= seg.pcts.length - 8; i--) {
        if (seg.pcts[i] > 0.5 && seg.dists[i] > 0) {
          const estimada = seg.dists[i] / seg.pcts[i];
          if (Number.isFinite(estimada) && estimada > 0) {
            L = estimada;
            break;
          }
        }
      }
      if (L === null) {
        const ultima = seg.dists[seg.dists.length - 1];
        if (Number.isFinite(ultima) && ultima > 0) L = ultima;
      }
    }

    if (L === null) {
      let acumulado = 0;
      for (let i = 1; i < seg.times.length; i++) {
        const dt = seg.times[i] - seg.times[i - 1];
        if (Number.isFinite(dt) && dt > 0) {
          const v0 = Math.max(0, seg.speeds[i - 1]);
          const v1 = Math.max(0, seg.speeds[i]);
          acumulado += (v0 + v1) * 0.5 * dt;
        }
      }
      const ultimoTiempo = seg.times[seg.times.length - 1];
      const dtFinal = cruz.time - ultimoTiempo;
      if (Number.isFinite(dtFinal) && dtFinal > 0) {
        const v0 = Math.max(0, seg.speeds[seg.speeds.length - 1]);
        const v1 = Math.max(0, cruz.speed);
        acumulado += (v0 + v1) * 0.5 * dtFinal;
      }
      if (acumulado > 0) L = acumulado;
    }
  }

  if (L === null || !Number.isFinite(L)) return null;

  const ultimaDist = conDist
    ? seg.dists[seg.dists.length - 1]
    : seg.pcts[seg.pcts.length - 1] * L;
  if (Number.isFinite(ultimaDist) && ultimaDist > L) L = ultimaDist;

  return L;
}

// Rejilla del remuestreo: un punto cada STEP_M desde 0 y el cierre exacto en
// L si la longitud no cae justo en la rejilla. Se calcula también antes de
// reservar, para comprobar el presupuesto sin gastar memoria.
function rejillaRemuestreo(L) {
  const nBase = Math.floor(L / STEP_M) + 1;
  const exacto = Math.abs((nBase - 1) * STEP_M - L) < 1e-6;
  return { nBase, nPts: exacto ? nBase : nBase + 1 };
}

function remuestrear(seg, L, cruz, ch, crossTimeS) {
  const conDist = seg.dists !== null;
  const conSteer = seg.steers !== null;
  const conLat = seg.lats !== null;
  const conLon = seg.lons !== null;

  const rx = [];
  const rt = [];
  const rp = [];
  const rs = [];
  const rth = [];
  const rb = [];
  const rg = [];
  const rst = [];
  const rla = [];
  const rlo = [];

  for (let i = 0; i < seg.pcts.length; i++) {
    let d = conDist ? seg.dists[i] : seg.pcts[i] * L;
    if (!Number.isFinite(d)) continue;
    if (d < 0) d = 0;
    if (d > L) d = L;
    if (rx.length > 0 && d <= rx[rx.length - 1] + EPS) continue;
    if (d >= L - EPS) continue;

    rx.push(d);
    rt.push(seg.times[i] - seg.startCrossTime);
    rp.push(seg.pcts[i]);
    rs.push(seg.speeds[i]);
    rth.push(seg.throttles[i]);
    rb.push(seg.brakes[i]);
    rg.push(seg.gears[i]);
    if (conSteer) rst.push(seg.steers[i]);
    if (conLat) rla.push(seg.lats[i]);
    if (conLon) rlo.push(seg.lons[i]);
  }

  rx.push(L);
  rt.push(crossTimeS);
  rp.push(1);
  rs.push(cruz.speed);
  rth.push(cruz.throttle);
  rb.push(cruz.brake);
  rg.push(cruz.gear);
  if (conSteer) rst.push(cruz.steer);
  if (conLat) rla.push(cruz.lat);
  if (conLon) rlo.push(cruz.lon);

  const { nBase, nPts } = rejillaRemuestreo(L);
  if (nPts < 2 || nPts > MAX_RESAMPLE_POINTS) return null;

  const dist = new Float32Array(nPts);
  const pct = new Float32Array(nPts);
  const speed = new Float32Array(nPts);
  const throttle = new Float32Array(nPts);
  const brake = new Float32Array(nPts);
  const gear = new Int8Array(nPts);
  const t = new Float32Array(nPts);
  const steer = conSteer ? new Float32Array(nPts) : null;
  const lat = conLat ? new Float64Array(nPts) : null;
  const lon = conLon ? new Float64Array(nPts) : null;

  let j = 0;
  let tPrevio = 0;

  for (let k = 0; k < nPts; k++) {
    let d = k < nBase ? k * STEP_M : L;
    if (d > L) d = L;

    while (j < rx.length - 2 && rx[j + 1] <= d + EPS) j++;

    let i0 = j;
    let i1 = j;
    let u = 0;

    if (d <= rx[0] + EPS) {
      i0 = 0;
      i1 = 0;
    } else if (j >= rx.length - 1 || d >= rx[rx.length - 1] - EPS) {
      i0 = rx.length - 1;
      i1 = i0;
    } else {
      i0 = j;
      i1 = j + 1;
      const x0 = rx[i0];
      const x1 = rx[i1];
      u = x1 > x0 ? (d - x0) / (x1 - x0) : 0;
      if (u < 0) u = 0;
      if (u > 1) u = 1;
    }

    const lerp = (arr) => arr[i0] + (arr[i1] - arr[i0]) * u;

    dist[k] = d;
    pct[k] = limitar01(lerp(rp));
    speed[k] = lerp(rs) * 3.6;
    throttle[k] = limitar01(lerp(rth));
    brake[k] = limitar01(lerp(rb));
    gear[k] = Math.max(-128, Math.min(127, Math.round(rg[i0])));

    if (conSteer) steer[k] = lerp(rst);
    if (conLat) lat[k] = lerp(rla);
    if (conLon) lon[k] = lerp(rlo);

    let tv = lerp(rt);
    if (!Number.isFinite(tv)) tv = tPrevio;
    if (tv < tPrevio) tv = tPrevio;
    t[k] = tv;
    tPrevio = tv;
  }

  return { dist, pct, speed, throttle, brake, gear, steer, t, lat, lon };
}

// Puntos remuestreados que ocupa una vuelta ya retenida: el número de puntos
// de su rejilla (todas las series de la vuelta miden lo mismo).
function puntosDeVuelta(lap) {
  return lap.dist instanceof Float32Array ? lap.dist.length : 0;
}

// Preferencia de conservación: primero las válidas y, dentro de cada grupo,
// las más rápidas.
function esMejorVuelta(a, b) {
  if (a.valid !== b.valid) return a.valid;
  return a.timeS < b.timeS;
}

function indicePeorVuelta(laps, saltadas) {
  let peor = -1;
  for (let i = 0; i < laps.length; i++) {
    if (saltadas !== undefined && saltadas.has(i)) continue;
    if (peor === -1 || esMejorVuelta(laps[peor], laps[i])) peor = i;
  }
  return peor;
}

// Decide qué vueltas se retiran para hacer sitio a la nueva. Devuelve los
// índices a quitar (de mayor a menor, para poder hacer splice) o null si la
// nueva no mejora a ninguna de las peores y se descarta (B-8).
function planRetencion(laps, presupuesto, vuelta, nPts) {
  const fuera = new Set();
  let puntos = presupuesto.puntos;
  let total = laps.length;

  while (total >= MAX_LAPS || puntos + nPts > MAX_TOTAL_POINTS) {
    const peor = indicePeorVuelta(laps, fuera);
    if (peor === -1 || !esMejorVuelta(vuelta, laps[peor])) return null;
    fuera.add(peor);
    puntos -= puntosDeVuelta(laps[peor]);
    total -= 1;
  }

  return Array.from(fuera).sort((a, b) => b - a);
}

// Aplica el plan y guarda la vuelta. Las que se quitaron para hacer sitio
// también cuentan como descartadas en el aviso.
function aplicarRetencion(laps, presupuesto, vuelta, nPts, indices, avisos) {
  for (const i of indices) {
    presupuesto.puntos -= puntosDeVuelta(laps[i]);
    laps.splice(i, 1);
  }
  avisos.descartadas += indices.length;
  laps.push(vuelta);
  presupuesto.puntos += nPts;
}

function cerrarVuelta(seg, cruz, lastRaw, sessionLengthM, ch, conDist, laps, siguienteSecuencia, presupuesto, avisos) {
  if (seg.demasiadoGrande) {
    avisos.segmentosGrandes += 1;
    return;
  }

  const crossTimeS = cruz.time - seg.startCrossTime;
  if (!Number.isFinite(crossTimeS) || crossTimeS <= 0) return;
  if (seg.onPit) return;

  const L = longitudVuelta(seg, sessionLengthM, conDist, cruz);
  if (L === null || L < MIN_LENGTH_M || L > MAX_LENGTH_M) return;

  // La longitud declarada tiene que cuadrar con lo recorrido. Si el canal de
  // distancia existe y se queda muy por debajo de L, el YAML de la sesión no
  // describe esta pista: la vuelta se descarta sin reservar nada (M-1).
  if (conDist) {
    const medida = seg.dists[seg.dists.length - 1];
    if (Number.isFinite(medida) && medida > 0 && L > medida * 1.25 + 250) return;
  }

  // Un cruce que obliga a promediar más de 432 km/h es imposible: el reloj de
  // sesión o la longitud declarada no son de fiar y la vuelta se descarta.
  if (L / crossTimeS > MAX_AVG_SPEED_MPS) return;

  // La rejilla se calcula antes de reservar y se comprueba contra el tope de
  // puntos en `planRetencion` (M-1 de la revisión de seguridad 6 y B-8).
  const { nPts } = rejillaRemuestreo(L);
  if (nPts < 2 || nPts > MAX_RESAMPLE_POINTS) return;

  const retrocesoM = Math.max(conDist ? seg.backDist : 0, seg.backPct * L);
  const razones = [];
  if (retrocesoM > MAX_BACKWARD_M) razones.push('retroceso');
  if (seg.offTrackS > MAX_OFF_TRACK_S) razones.push('fuera-de-pista');
  const invalidReason = razones.length > 0 ? razones.join(' y ') : null;

  let timeS = crossTimeS;
  let timeSource = { source: 'crossing', differenceS: null };

  if (ch.last !== null && Number.isFinite(lastRaw) && lastRaw >= LAST_TIME_MIN_S && lastRaw <= LAST_TIME_MAX_S) {
    const diferencia = lastRaw - crossTimeS;
    if (Math.abs(diferencia) > LAST_TIME_TOLERANCE_S) {
      timeS = lastRaw;
      timeSource = { source: 'lap-last-time', differenceS: diferencia };
    } else {
      timeSource = { source: 'crossing', differenceS: diferencia };
    }
  }

  // Se decide la retención antes de reservar los arrays de la vuelta: la que
  // no cabe o es peor que las guardadas se descarta sin gastar memoria (B-8).
  const indices = planRetencion(
    laps,
    presupuesto,
    { valid: invalidReason === null, timeS },
    nPts
  );
  if (indices === null) {
    avisos.descartadas += 1;
    return;
  }

  const rec = remuestrear(seg, L, cruz, ch, crossTimeS);
  if (rec === null) return;

  const secuencia = siguienteSecuencia();
  const numero = vueltaGanadora(seg) ?? secuencia;

  const vuelta = {
    lap: numero,
    timeS,
    valid: invalidReason === null,
    dist: rec.dist,
    speed: rec.speed,
    throttle: rec.throttle,
    brake: rec.brake,
    gear: rec.gear,
    steer: rec.steer,
    t: rec.t,
    lat: rec.lat,
    lon: rec.lon,
    pct: rec.pct,
    timeSource,
    invalidReason
  };

  aplicarRetencion(laps, presupuesto, vuelta, nPts, indices, avisos);
}

// Separador de millares para los textos de aviso (250000 → «250 000»).
function enMiles(n) {
  const s = String(n);
  let salida = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) salida += ' ';
    salida += s[i];
  }
  return salida;
}

// Lector de un .ibt.
//
// readIbt(blob, { onProgress }) → { session, tickRate, laps, warnings }
// `warnings` es una lista de textos en castellano para enseñar en la interfaz
// (por ejemplo, «Se han descartado N vueltas por tamaño…»). Está vacía cuando
// el fichero se ha analizado entero sin descartar nada por los topes.
export async function readIbt(blob, { onProgress } = {}) {
  if (!isObj(blob) || typeof blob.slice !== 'function' || typeof blob.size !== 'number') {
    fail('No se ha recibido un fichero .ibt válido.');
  }
  if (!Number.isFinite(blob.size) || blob.size < 0) {
    fail('El tamaño del fichero .ibt no es válido.');
  }
  if (blob.size > MAX_FILE_BYTES) {
    fail('El fichero supera el límite de 1 GiB y no se puede analizar en el navegador.');
  }
  if (blob.size < HEADER_BYTES) {
    fail('El fichero es demasiado pequeño para ser un .ibt: faltan la cabecera o la subcabecera.');
  }

  informar(onProgress, 0);

  const bytesCabecera = new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer());
  if (bytesCabecera.byteLength < HEADER_BYTES) {
    fail('No se han podido leer los 144 bytes de cabecera del .ibt.');
  }
  const header = parseHeader(new DataView(bytesCabecera.buffer, bytesCabecera.byteOffset, bytesCabecera.byteLength));

  let session = parseSessionInfo('');
  if (header.sessionInfoLen > 0) {
    if (header.sessionInfoOffset > blob.size - header.sessionInfoLen) {
      fail('La información de sesión del .ibt se sale del tamaño real del fichero.');
    }
    const bytesInfo = new Uint8Array(
      await blob.slice(header.sessionInfoOffset, header.sessionInfoOffset + header.sessionInfoLen).arrayBuffer()
    );
    if (bytesInfo.byteLength < header.sessionInfoLen) {
      fail('No se han podido leer completos los datos de sesión del .ibt.');
    }
    let texto;
    try {
      texto = new TextDecoder('latin1').decode(bytesInfo);
    } catch {
      texto = latin1DesdeBytes(bytesInfo);
    }
    session = parseSessionInfo(texto);
  }

  let canales = new Map();
  if (header.numVars > 0) {
    const tablaBytes = header.numVars * VAR_HEADER_BYTES;
    if (header.varHeaderOffset > blob.size - tablaBytes) {
      fail('La tabla de canales del .ibt se sale del tamaño real del fichero.');
    }
    const bytesTabla = new Uint8Array(
      await blob.slice(header.varHeaderOffset, header.varHeaderOffset + tablaBytes).arrayBuffer()
    );
    if (bytesTabla.byteLength < tablaBytes) {
      fail('No se han podido leer completas las cabeceras de canal del .ibt.');
    }
    const cabeceraTabla = { ...header, varHeaderOffset: 0 };
    canales = parseVarHeaders(
      new DataView(bytesTabla.buffer, bytesTabla.byteOffset, bytesTabla.byteLength),
      cabeceraTabla
    );
  }

  const faltan = MANDATORY_CHANNELS.filter((nombre) => !canales.has(nombre));
  if (faltan.length > 0) {
    fail(`Faltan canales obligatorios en el .ibt: ${faltan.join(', ')}.`);
  }
  for (const nombre of MANDATORY_CHANNELS) {
    const def = canales.get(nombre);
    if (def.type === 0 || def.type === 1) {
      fail(`El canal obligatorio ${nombre} tiene un tipo que no es numérico.`);
    }
  }

  const bytesRegistros = header.recordCount * header.bufLen;
  if (bytesRegistros > 0 && header.bufOffset > blob.size - bytesRegistros) {
    fail('Los registros de telemetría del .ibt se salen del tamaño real del fichero.');
  }

  const ch = {
    lap: canales.get('Lap'),
    pct: canales.get('LapDistPct'),
    speed: canales.get('Speed'),
    throttle: canales.get('Throttle'),
    brake: canales.get('Brake'),
    gear: canales.get('Gear'),
    time: canales.get('SessionTime'),
    dist: canales.get('LapDist') || null,
    steer: canales.get('SteeringWheelAngle') || null,
    lat: canales.get('Lat') || null,
    lon: canales.get('Lon') || null,
    last: canales.get('LapLastLapTime') || null,
    pit: canales.get('OnPitRoad') || null,
    surface: canales.get('PlayerTrackSurface') || null
  };

  const conDist = ch.dist !== null;
  const sessionLengthM = session.trackLengthKm !== null ? session.trackLengthKm * 1000 : null;

  const laps = [];
  // Puntos remuestreados que ya se han reservado en todo el fichero.
  const presupuesto = { puntos: 0 };
  // Contadores de lo que se descarta por los topes: se convierten en textos de
  // `warnings` al final, para que la interfaz los enseñe (B-6 y B-8).
  const avisos = { descartadas: 0, segmentosGrandes: 0 };
  let actual = null;
  let ultima = null;
  let ultimoTiempo = null;
  let secuencia = 0;

  const siguienteSecuencia = () => {
    secuencia += 1;
    return secuencia;
  };

  if (header.recordCount > 0) {
    const porBloque = Math.max(1, Math.floor(CHUNK_BYTES / header.bufLen));

    for (let inicio = 0; inicio < header.recordCount; inicio += porBloque) {
      const n = Math.min(porBloque, header.recordCount - inicio);
      const desde = header.bufOffset + inicio * header.bufLen;
      const hasta = desde + n * header.bufLen;
      const buffer = await blob.slice(desde, hasta).arrayBuffer();
      if (buffer.byteLength < n * header.bufLen) {
        fail('No se han podido leer todos los registros de telemetría del .ibt.');
      }
      const view = new DataView(buffer);

      for (let r = 0; r < n; r++) {
        const v = leerMuestra(view, r * header.bufLen, ch);
        if (v === null) continue;

        let dt = 0;
        if (ultimoTiempo !== null && v.time >= ultimoTiempo) dt = v.time - ultimoTiempo;

        if (actual !== null) {
          if (
            ch.surface !== null &&
            (v.surface === TRKLOC_OFF_TRACK || (ultima !== null && ultima.surface === TRKLOC_OFF_TRACK))
          ) {
            actual.offTrackS += Math.min(dt, 1);
          }
          if (enBoxes(v, ch) || (ultima !== null && enBoxes(ultima, ch))) {
            actual.onPit = true;
          }
        }

        const previa = ultima;

        if (previa !== null && esSalto(previa.pct, v.pct)) {
          const cruz = calcularCruce(previa, v, ch);
          if (actual !== null) {
            cerrarVuelta(actual, cruz, v.last, sessionLengthM, ch, conDist, laps, siguienteSecuencia, presupuesto, avisos);
          }
          actual = crearSegmento(cruz, v, ch, conDist);
          agregarSiAvance(actual, v, ch, conDist);
          ultima = v;
          ultimoTiempo = v.time;
          continue;
        }

        if (actual !== null) {
          if (retrocede(actual, v, conDist)) {
            const atrasPct = actual.maxPct - v.pct;
            if (atrasPct > actual.backPct) actual.backPct = atrasPct;
            if (conDist) {
              const atrasDist = actual.maxDist - v.dist;
              if (atrasDist > actual.backDist) actual.backDist = atrasDist;
            }
          } else if (agregarSiAvance(actual, v, ch, conDist)) {
            ultima = v;
          }
        } else if (v.pct <= START_PCT_MAX) {
          actual = crearSegmentoInicial(v, ch, conDist);
          agregarSiAvance(actual, v, ch, conDist);
          ultima = v;
        } else if (previa === null || v.pct > previa.pct + EPS) {
          ultima = v;
        }

        ultimoTiempo = v.time;
      }

      informar(onProgress, (inicio + n) / header.recordCount);
    }
  }

  informar(onProgress, 1);

  const warnings = [];
  if (avisos.descartadas > 0) {
    warnings.push(
      `Se han descartado ${avisos.descartadas} ${avisos.descartadas === 1 ? 'vuelta' : 'vueltas'} por tamaño; `
      + 'se conservan las válidas más rápidas.'
    );
  }
  if (avisos.segmentosGrandes > 0) {
    warnings.push(
      `Se han descartado ${avisos.segmentosGrandes} ${avisos.segmentosGrandes === 1 ? 'segmento de vuelta' : 'segmentos de vuelta'} `
      + `por exceso de muestras (máximo ${enMiles(MAX_SEG_SAMPLES)} por vuelta).`
    );
  }

  return {
    session,
    tickRate: header.tickRate,
    laps,
    warnings
  };
}
