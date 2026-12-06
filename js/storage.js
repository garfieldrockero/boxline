// Tus vueltas y tu alias: solo en localStorage (clave irapp:v1).
// Lo que viene de localStorage se trata como no confiable: si algo no
// cuadra, se usan los valores por defecto.

import { CLASS_IDS } from './data.js';

const KEY = 'irapp:v1';
const MIN_MS = 30000;
const MAX_MS = 600000;
const MAX_LAPS = 500;

const ID_RE = /^[a-z0-9-]{1,32}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Id de vuelta: tiene que ser el UUID v4 que genera crypto.randomUUID()
// y, si no existe, el respaldo de newId(), que produce exactamente el mismo
// formato (hexadecimal en grupos 8-4-4-4-12, versión 4, variante 8/9/a/b).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fechaValida(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const parts = s.split('-');
  const mes = Number(parts[1]);
  const dia = Number(parts[2]);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31;
}

// id generado con crypto.randomUUID (con respaldo si no existe).
function newId() {
  if (typeof crypto !== 'undefined' && crypto !== null && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto !== null && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

function datosPorDefecto() {
  return { v: 1, alias: '', laps: [], claseCircuito: '' };
}

function leerBruto() {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function guardar(data) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

function vueltaValida(lap) {
  return isObj(lap)
    && typeof lap.id === 'string' && UUID_RE.test(lap.id)
    && typeof lap.circuit === 'string' && ID_RE.test(lap.circuit)
    && typeof lap.car === 'string' && ID_RE.test(lap.car)
    && Number.isInteger(lap.ms) && lap.ms >= MIN_MS && lap.ms <= MAX_MS
    && fechaValida(lap.date)
    && typeof lap.note === 'string' && lap.note.length <= 120;
}

// Si el dato guardado está corrupto, devuelve los valores por defecto.
// Las vueltas sueltas que no cuadran se descartan y se conservan las buenas.
export function loadUserData() {
  const bruto = leerBruto();
  if (typeof bruto !== 'string' || bruto.length === 0) return datosPorDefecto();
  let data = null;
  try {
    data = JSON.parse(bruto);
  } catch {
    return datosPorDefecto();
  }
  if (!isObj(data) || data.v !== 1) return datosPorDefecto();
  const saneado = { v: 1, alias: '', laps: [], claseCircuito: '' };
  if (typeof data.alias === 'string') saneado.alias = data.alias.slice(0, 32);
  // Clase de coche elegida en la guía de un circuito: solo un id de la lista
  // cerrada. Cualquier otro valor se descarta.
  if (typeof data.claseCircuito === 'string' && CLASS_IDS.includes(data.claseCircuito)) {
    saneado.claseCircuito = data.claseCircuito;
  }
  if (Array.isArray(data.laps)) {
    saneado.laps = data.laps.filter(vueltaValida).slice(0, MAX_LAPS);
  }
  return saneado;
}

export function setAlias(str) {
  const valor = typeof str === 'string' ? str.trim() : '';
  if (valor.length > 32) return { ok: false, error: 'El alias no puede superar los 32 caracteres.' };
  const data = loadUserData();
  data.alias = valor;
  if (!guardar(data)) return { ok: false, error: 'No se ha podido guardar el alias (el navegador bloquea el almacenamiento local).' };
  return { ok: true };
}

// Clase de coche elegida en la guía por clase de un circuito (CONTRATO §1,
// «Guía por clase de coche»). Es una sola clave, validada contra la lista
// cerrada; devuelve '' si no hay ninguna guardada o está corrupta.
export function getClaseCircuito() {
  return loadUserData().claseCircuito;
}

export function setClaseCircuito(id) {
  if (typeof id !== 'string' || !CLASS_IDS.includes(id)) {
    return { ok: false, error: 'Esa clase de coche no es válida.' };
  }
  const data = loadUserData();
  data.claseCircuito = id;
  if (!guardar(data)) {
    return { ok: false, error: 'No se ha podido guardar la clase (el navegador bloquea el almacenamiento local).' };
  }
  return { ok: true };
}

// Valida la vuelta y la guarda. Devuelve {ok:true, lap} o {ok:false, error}.
export function addLap(lap) {
  if (!isObj(lap)) return { ok: false, error: 'Faltan los datos de la vuelta.' };
  if (typeof lap.circuit !== 'string' || !ID_RE.test(lap.circuit)) {
    return { ok: false, error: 'Elige un circuito válido.' };
  }
  if (typeof lap.car !== 'string' || !ID_RE.test(lap.car)) {
    return { ok: false, error: 'Elige un coche válido.' };
  }
  if (!Number.isInteger(lap.ms) || lap.ms < MIN_MS || lap.ms > MAX_MS) {
    return { ok: false, error: 'El tiempo debe estar entre 0:30.000 y 10:00.000.' };
  }
  if (!fechaValida(lap.date)) {
    return { ok: false, error: 'La fecha no es válida (formato AAAA-MM-DD).' };
  }
  const nota = typeof lap.note === 'string' ? lap.note : '';
  if (nota.length > 120) return { ok: false, error: 'La nota no puede superar los 120 caracteres.' };
  const data = loadUserData();
  if (data.laps.length >= MAX_LAPS) {
    return { ok: false, error: `Has llegado al límite de ${MAX_LAPS} vueltas guardadas. Borra alguna antes.` };
  }
  const nueva = {
    id: newId(),
    circuit: lap.circuit,
    car: lap.car,
    ms: lap.ms,
    date: lap.date,
    note: nota.slice(0, 120)
  };
  data.laps.push(nueva);
  if (!guardar(data)) {
    return { ok: false, error: 'No se ha podido guardar la vuelta (el navegador bloquea el almacenamiento local).' };
  }
  return { ok: true, lap: nueva };
}

export function deleteLap(id) {
  if (typeof id !== 'string') return false;
  const data = loadUserData();
  const antes = data.laps.length;
  data.laps = data.laps.filter((l) => l.id !== id);
  if (data.laps.length === antes) return false;
  guardar(data);
  return true;
}

export function clearAll() {
  try {
    window.localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

// La mejor vuelta guardada para un par circuito×coche, o null.
export function bestLap(circuit, car) {
  if (typeof circuit !== 'string' || typeof car !== 'string') return null;
  const data = loadUserData();
  let mejor = null;
  for (const lap of data.laps) {
    if (lap.circuit === circuit && lap.car === car && (mejor === null || lap.ms < mejor.ms)) {
      mejor = lap;
    }
  }
  return mejor === null ? null : { ...mejor };
}

// Las vueltas de un circuito, ordenadas por tiempo.
export function lapsFor(circuit) {
  if (typeof circuit !== 'string') return [];
  const data = loadUserData();
  return data.laps
    .filter((l) => l.circuit === circuit)
    .sort((a, b) => a.ms - b.ms)
    .map((l) => ({ ...l }));
}
