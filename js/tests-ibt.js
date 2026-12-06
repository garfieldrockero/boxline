// Pruebas nativas de js/ibt.js: construye ficheros .ibt sintéticos en memoria
// (ArrayBuffer con cabecera, subcabecera, cabeceras de variable, YAML y
// registros) y comprueba la lectura, la validación y el remuestreo. Incluye
// las funciones puras del reparto de la lista de vueltas y de la leyenda de
// las gráficas del analizador (UX A3 y M1). Pinta el resultado con
// textContent, como js/tests.js.

import {
  readIbt, parseHeader, parseVarHeaders, parseSessionInfo, IbtError,
  reconocerCircuito, trazadoDistinto, textoAvisoTrazado
} from './ibt.js';
import { repartirVueltasLista, entradaLeyendaVuelta } from './pages/analizador.js';
import { h } from './dom.js';
import { showStatus } from './ui.js';

const resultados = [];

async function test(nombre, fn) {
  try {
    await fn();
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
    throw new Error(`${nombre}: esperaba ${esperado} ±${tolerancia}, obtuvo ${actual}`);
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

async function lanzaAsync(fn, nombre) {
  let error = null;
  try {
    await fn();
  } catch (e) {
    error = e;
  }
  if (!error) throw new Error(`${nombre}: debía lanzar un error`);
  return error;
}

// ---------- construcción de un .ibt sintético ----------

const TIPO_TAM = [1, 1, 4, 4, 4, 8];

function bytesLatin1(texto) {
  const bytes = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i++) bytes[i] = texto.charCodeAt(i) & 0xff;
  return bytes;
}

function blobDe(buffer) {
  return new Blob([buffer], { type: 'application/octet-stream' });
}

const YAML_BASE = [
  '---',
  'WeekendInfo:',
  ' TrackName: spa',
  ' TrackID: 197',
  ' TrackLength: 1.0 km',
  ' TrackDisplayName: Circuito de prueba',
  ' TrackConfigName: Grand Prix',
  'DriverInfo:',
  ' DriverCarIdx: 0',
  ' Drivers:',
  ' - CarIdx: 0',
  '   UserName: Piloto Secreto',
  '   UserID: 999999',
  '   CustID: 123456',
  '   TeamName: Equipo Secreto',
  '   CarScreenName: MX-5 de pruebas',
  '   CarID: 42',
  ' - CarIdx: 7',
  '   UserName: Otro Piloto',
  '   UserID: 111111',
  '   CustID: 222222',
  '   TeamName: Otro Equipo',
  '   CarScreenName: Coche de otro',
  '   CarID: 99',
  '...'
].join('\n');

// YAML de las dos sesiones reales que el analizador no reconocía (06-12-2026)
// y una que no está en el índice. Solo las claves que lee parseSessionInfo.
const YAML_CHARLOTTE = [
  '---',
  'WeekendInfo:',
  ' TrackName: charlotte 2025 roval2025',
  ' TrackDisplayName: Charlotte Motor Speedway',
  ' TrackConfigName: 2025 Roval',
  ' TrackLength: 3.6157 km',
  ' TrackID: 554',
  'DriverInfo:',
  ' DriverCarIdx: 0',
  ' Drivers:',
  ' - CarIdx: 0',
  '   CarScreenName: Mazda MX-5 Cup',
  '   CarID: 42',
  '...'
].join('\n');

const YAML_OULTON = [
  '---',
  'WeekendInfo:',
  ' TrackName: oulton islandhistoric',
  ' TrackDisplayName: Oulton Park Circuit',
  ' TrackConfigName: Island Historic',
  ' TrackLength: 3.5309 km',
  ' TrackID: 187',
  'DriverInfo:',
  ' DriverCarIdx: 0',
  ' Drivers:',
  ' - CarIdx: 0',
  '   CarScreenName: Mazda MX-5 Cup',
  '   CarID: 42',
  '...'
].join('\n');

const YAML_DESCONOCIDO = [
  '---',
  'WeekendInfo:',
  ' TrackName: nurburgring nordschleife',
  ' TrackDisplayName: Nürburgring',
  ' TrackConfigName: Nordschleife',
  ' TrackLength: 20.832 km',
  ' TrackID: 999',
  'DriverInfo:',
  ' DriverCarIdx: 0',
  ' Drivers:',
  ' - CarIdx: 0',
  '   CarScreenName: Mazda MX-5 Cup',
  '   CarID: 42',
  '...'
].join('\n');

// Índice mínimo como el de data/circuits.json v3: dos Charlotte con la misma
// longitud de nombre pero distinta longitud de pista (para probar el
// desempate), Oulton y Spa.
const CIRCUITOS_RECONOCIMIENTO = [
  {
    id: 'charlotte-roval',
    name: 'Charlotte Motor Speedway',
    layout: 'Roval',
    lengthKm: 3.669,
    aliases: ['Charlotte Roval']
  },
  {
    id: 'charlotte-oval',
    name: 'Charlotte Motor Speedway',
    layout: 'Óvalo',
    lengthKm: 2.4
  },
  {
    id: 'oulton-park',
    name: 'Oulton Park Circuit',
    layout: 'International',
    lengthKm: 4.307,
    aliases: ['Oulton Park']
  },
  {
    id: 'spa',
    name: 'Circuit de Spa-Francorchamps',
    layout: 'Grand Prix',
    lengthKm: 7.004
  }
];

function construirIbt(opciones = {}) {
  const canales = (opciones.canales || []).map((c) => ({
    name: String(c.name),
    type: Number.isInteger(c.type) ? c.type : 4,
    count: Number.isInteger(c.count) ? c.count : 1,
    offset: Number.isInteger(c.offset) ? c.offset : null
  }));

  let cursor = 0;
  for (const c of canales) {
    if (c.offset === null) c.offset = cursor;
    cursor = Math.max(cursor, c.offset + TIPO_TAM[c.type] * c.count);
  }

  const bufLen = opciones.bufLen !== undefined ? opciones.bufLen : Math.max(1, cursor);
  const numVars = opciones.numVars !== undefined ? opciones.numVars : canales.length;
  const yaml = opciones.yaml !== undefined ? opciones.yaml : YAML_BASE;
  const yamlBytes = bytesLatin1(yaml);
  const conNul = opciones.sinNul !== true;
  const sessionInfoLen = opciones.sessionInfoLen !== undefined
    ? opciones.sessionInfoLen
    : yamlBytes.length + (conNul ? 1 : 0);
  const varHeaderOffset = opciones.varHeaderOffset !== undefined ? opciones.varHeaderOffset : 144;
  const sessionInfoOffset = opciones.sessionInfoOffset !== undefined
    ? opciones.sessionInfoOffset
    : varHeaderOffset + canales.length * 144;
  const bufOffset = opciones.bufOffset !== undefined
    ? opciones.bufOffset
    : sessionInfoOffset + Math.max(sessionInfoLen, yamlBytes.length + 1);

  const registros = opciones.registros || [];
  const recordCount = opciones.recordCount !== undefined ? opciones.recordCount : registros.length;
  const total = opciones.tamano !== undefined ? opciones.tamano : bufOffset + recordCount * bufLen;
  const buffer = new ArrayBuffer(Math.max(total, 144));
  const view = new DataView(buffer);

  view.setInt32(0, opciones.ver !== undefined ? opciones.ver : 2, true);
  view.setInt32(4, 0, true);
  view.setInt32(8, opciones.tickRate !== undefined ? opciones.tickRate : 60, true);
  view.setInt32(12, 0, true);
  view.setInt32(16, sessionInfoLen, true);
  view.setInt32(20, sessionInfoOffset, true);
  view.setInt32(24, numVars, true);
  view.setInt32(28, varHeaderOffset, true);
  view.setInt32(32, 4, true);
  view.setInt32(36, bufLen, true);
  view.setInt32(40, 0, true);
  view.setInt32(44, 0, true);

  for (let i = 0; i < 4; i++) {
    const base = 48 + i * 16;
    view.setInt32(base, 0, true);
    view.setInt32(base + 4, i === 0 ? bufOffset : 0, true);
    view.setInt32(base + 8, 0, true);
    view.setInt32(base + 12, 0, true);
  }

  view.setInt32(112, 0, true);
  view.setInt32(116, 0, true);
  view.setFloat64(120, 0, true);
  view.setFloat64(128, 0, true);
  view.setInt32(136, opciones.lapCount !== undefined ? opciones.lapCount : (registros.length > 0 ? 1 : 0), true);
  view.setInt32(140, recordCount, true);

  if (sessionInfoOffset + yamlBytes.length <= buffer.byteLength) {
    new Uint8Array(buffer, sessionInfoOffset, yamlBytes.length).set(yamlBytes);
    if (conNul && sessionInfoOffset + yamlBytes.length < buffer.byteLength) {
      view.setUint8(sessionInfoOffset + yamlBytes.length, 0);
    }
  }

  for (let i = 0; i < canales.length; i++) {
    const c = canales[i];
    const base = varHeaderOffset + i * 144;
    if (base + 144 > buffer.byteLength) break;
    view.setInt32(base, c.type, true);
    view.setInt32(base + 4, c.offset, true);
    view.setInt32(base + 8, c.count, true);
    view.setUint8(base + 12, 0);
    view.setUint8(base + 13, 0);
    view.setUint8(base + 14, 0);
    view.setUint8(base + 15, 0);
    const nombre = bytesLatin1(c.name).subarray(0, 31);
    new Uint8Array(buffer, base + 16, nombre.length).set(nombre);
  }

  for (let r = 0; r < registros.length && r < recordCount; r++) {
    const reg = registros[r];
    const base = bufOffset + r * bufLen;
    if (base + bufLen > buffer.byteLength) break;
    for (const c of canales) {
      const valor = reg[c.name];
      if (valor === undefined || valor === null) continue;
      const p = base + c.offset;
      switch (c.type) {
        case 0:
          view.setUint8(p, Number(valor) & 0xff);
          break;
        case 1:
          view.setUint8(p, valor ? 1 : 0);
          break;
        case 2:
          view.setInt32(p, Math.trunc(Number(valor)), true);
          break;
        case 3:
          view.setUint32(p, Number(valor) >>> 0, true);
          break;
        case 4:
          view.setFloat32(p, Number(valor), true);
          break;
        case 5:
          view.setFloat64(p, Number(valor), true);
          break;
        default:
          break;
      }
    }
  }

  return { buffer, view, bufLen, sessionInfoOffset, varHeaderOffset, bufOffset, recordCount, numVars };
}

function canalesBase(extra = []) {
  return [
    { name: 'Lap', type: 2 },
    { name: 'LapDistPct', type: 4 },
    { name: 'Speed', type: 4 },
    { name: 'Throttle', type: 4 },
    { name: 'Brake', type: 4 },
    { name: 'Gear', type: 2 },
    { name: 'SessionTime', type: 5 },
    { name: 'LapDist', type: 4 },
    { name: 'SteeringWheelAngle', type: 4 },
    { name: 'Lat', type: 5 },
    { name: 'Lon', type: 5 },
    { name: 'LapLastLapTime', type: 5 },
    { name: 'OnPitRoad', type: 1 },
    { name: 'PlayerTrackSurface', type: 2 },
    ...extra
  ];
}

function registroBase(pct, tiempo, longitudM, extra = {}) {
  return {
    Lap: 1,
    LapDistPct: pct,
    Speed: 50,
    Throttle: 0.5,
    Brake: 0,
    Gear: 3,
    SessionTime: tiempo,
    LapDist: pct * longitudM,
    SteeringWheelAngle: 0,
    Lat: 40,
    Lon: -3,
    LapLastLapTime: -1,
    OnPitRoad: 0,
    PlayerTrackSurface: 3,
    ...extra
  };
}

// Genera vueltas completas con un salto de LapDistPct al pasar por meta. La
// primera vuelta arranca en pct 0; las siguientes, justo después del salto.
function generarVueltas(opciones = {}) {
  const vueltas = opciones.vueltas !== undefined ? opciones.vueltas : 3;
  const porVuelta = opciones.porVuelta !== undefined ? opciones.porVuelta : 10;
  const longitudM = opciones.longitudM !== undefined ? opciones.longitudM : 1000;
  const pctCruce = opciones.pctCruce !== undefined ? opciones.pctCruce : 0.02;
  const tickRate = opciones.tickRate !== undefined ? opciones.tickRate : 1;
  const lapInicial = opciones.lapInicial !== undefined ? opciones.lapInicial : 1;
  const conLapDist = opciones.conLapDist !== false;
  const valor = opciones.valor || null;

  const registros = [];
  let tiempo = 0;
  let lap = lapInicial;
  const dt = 1 / tickRate;

  for (let v = 0; v < vueltas; v++) {
    const desde = v === 0 ? 0 : 1;
    for (let i = desde; i < porVuelta; i++) {
      const pct = i / porVuelta;
      let reg = registroBase(pct, tiempo, longitudM, { Lap: lap });
      if (!conLapDist) delete reg.LapDist;
      if (valor !== null) reg = valor(v, i, reg) || reg;
      registros.push(reg);
      tiempo += dt;
    }
    let cruce = registroBase(pctCruce, tiempo, longitudM, { Lap: lap + 1 });
    if (!conLapDist) delete cruce.LapDist;
    if (valor !== null) cruce = valor(v, 'cruce', cruce) || cruce;
    registros.push(cruce);
    tiempo += dt;
    lap += 1;
  }

  return registros;
}

function factorCruce(porVuelta, pctCruce) {
  const a = 1 / porVuelta;
  return a / (a + pctCruce);
}

// ---------- pruebas ----------

async function main() {
  await test('ibt: un fichero sintético correcto se lee entero', async () => {
    const registros = generarVueltas({ vueltas: 3, porVuelta: 10, pctCruce: 0.02, tickRate: 1 });
    const fichero = construirIbt({
      canales: canalesBase(),
      registros,
      yaml: YAML_BASE,
      tickRate: 1
    });
    const progreso = [];
    const res = await readIbt(blobDe(fichero.buffer), { onProgress: (p) => progreso.push(p) });

    eq(res.tickRate, 1, 'tickRate');
    eq(res.session.trackName, 'spa', 'trackName');
    eq(res.session.trackConfig, 'Grand Prix', 'trackConfig');
    eq(res.session.trackLengthKm, 1, 'trackLengthKm');
    eq(res.session.trackId, 197, 'trackId');
    eq(res.session.carName, 'MX-5 de pruebas', 'carName');
    eq(res.session.carId, 42, 'carId');

    eq(res.laps.length, 3, 'tres vueltas completas');
    const f = factorCruce(10, 0.02);

    for (let i = 0; i < res.laps.length; i++) {
      const lap = res.laps[i];
      eq(lap.lap, i + 1, `número de la vuelta ${i + 1}`);
      eq(lap.valid, true, `vuelta ${i + 1} válida`);
      eq(lap.invalidReason, null, `vuelta ${i + 1} sin motivo de invalidez`);
      eq(lap.timeSource.source, 'crossing', `fuente del tiempo ${i + 1}`);
      ok(lap.dist instanceof Float32Array, 'dist es Float32Array');
      ok(lap.pct instanceof Float32Array, 'pct es Float32Array');
      ok(lap.speed instanceof Float32Array, 'speed es Float32Array');
      ok(lap.throttle instanceof Float32Array, 'throttle es Float32Array');
      ok(lap.brake instanceof Float32Array, 'brake es Float32Array');
      ok(lap.gear instanceof Int8Array, 'gear es Int8Array');
      ok(lap.steer instanceof Float32Array, 'steer es Float32Array');
      ok(lap.t instanceof Float32Array, 't es Float32Array');
      ok(lap.lat instanceof Float64Array, 'lat es Float64Array');
      ok(lap.lon instanceof Float64Array, 'lon es Float64Array');
      eq(lap.dist.length, lap.pct.length, 'misma longitud que pct');
      eq(lap.dist.length, lap.speed.length, 'misma longitud que speed');
      eq(lap.dist[0], 0, 'empieza en 0');
      casi(lap.dist[lap.dist.length - 1], 1000, 1e-4, 'acaba en la longitud');
      casi(lap.pct[0], 0, 1e-6, 'pct empieza en 0');
      casi(lap.pct[lap.pct.length - 1], 1, 1e-6, 'pct acaba en 1');
      casi(lap.speed[0], 180, 1e-3, 'velocidad en km/h');
      eq(lap.gear[0], 3, 'marcha');
      casi(lap.t[0], 0, 1e-6, 't empieza en 0');
      casi(lap.t[lap.t.length - 1], lap.timeS, 1e-3, 't acaba en el tiempo de vuelta');
    }

    casi(res.laps[0].timeS, 9 + f, 1e-6, 'tiempo de la primera vuelta');
    casi(res.laps[1].timeS, 10, 1e-6, 'tiempo de la segunda vuelta');
    casi(res.laps[2].timeS, 10, 1e-6, 'tiempo de la tercera vuelta');

    ok(progreso.length > 0, 'se informa del progreso');
    eq(progreso[0], 0, 'el progreso empieza en 0');
    eq(progreso[progreso.length - 1], 1, 'el progreso acaba en 1');
    for (const p of progreso) ok(p >= 0 && p <= 1, 'progreso dentro de 0-1');
    eq(res.warnings.length, 0, 'sin avisos cuando no se descarta nada');
  });

  await test('ibt: parseHeader valida los límites del contrato', () => {
    const fichero = construirIbt({ canales: canalesBase(), registros: generarVueltas({ vueltas: 1 }), tickRate: 1 });
    const h = parseHeader(fichero.view);
    eq(h.ver, 2, 'ver');
    eq(h.tickRate, 1, 'tickRate');
    eq(h.bufLen, fichero.bufLen, 'bufLen');
    eq(h.recordCount, fichero.recordCount, 'recordCount');

    const casos = [
      [0, -1, 'ver negativa'],
      [8, 0, 'tickRate 0'],
      [16, 1024 * 1024 + 1, 'sessionInfoLen por encima de 1 MiB'],
      [24, 513, 'numVars 513'],
      [36, 65537, 'bufLen por encima de 64 KiB'],
      [140, 2000001, 'recordCount por encima del límite']
    ];
    for (const [offset, valor, nombre] of casos) {
      const f = construirIbt({ canales: canalesBase(), registros: generarVueltas({ vueltas: 1 }), tickRate: 1 });
      f.view.setInt32(offset, valor, true);
      const err = lanza(() => parseHeader(f.view), nombre);
      ok(err instanceof IbtError, `${nombre}: es IbtError`);
    }

    const corta = new DataView(new ArrayBuffer(100));
    lanza(() => parseHeader(corta), 'DataView de 100 bytes');
    lanza(() => parseHeader(new ArrayBuffer(200)), 'no es DataView');
  });

  await test('ibt: parseVarHeaders valida tipo, recuento y límites del registro', () => {
    function tabla(canales, bufLen) {
      const buffer = new ArrayBuffer(144 * canales.length);
      const view = new DataView(buffer);
      canales.forEach((c, i) => {
        const base = i * 144;
        view.setInt32(base, c.type !== undefined ? c.type : 4, true);
        view.setInt32(base + 4, c.offset !== undefined ? c.offset : 0, true);
        view.setInt32(base + 8, c.count !== undefined ? c.count : 1, true);
        const nombre = bytesLatin1(c.name !== undefined ? c.name : `C${i}`);
        new Uint8Array(buffer, base + 16, nombre.length).set(nombre);
      });
      return { view, header: { varHeaderOffset: 0, numVars: canales.length, bufLen } };
    }

    const valida = tabla([{ name: 'Uno', type: 4, offset: 0, count: 1 }], 12);
    const mapa = parseVarHeaders(valida.view, valida.header);
    eq(mapa.size, 1, 'un canal');
    eq(mapa.get('Uno').offset, 0, 'offset');
    eq(mapa.get('Uno').type, 4, 'tipo');
    eq(mapa.get('Uno').count, 1, 'recuento');

    const fuera = tabla([{ name: 'Uno', type: 4, offset: 8, count: 1 }], 10);
    lanza(() => parseVarHeaders(fuera.view, fuera.header), 'offset + tamaño > bufLen');

    const tipoMalo = tabla([{ name: 'Uno', type: 9, offset: 0, count: 1 }], 32);
    lanza(() => parseVarHeaders(tipoMalo.view, tipoMalo.header), 'tipo 9');

    const recuentoCero = tabla([{ name: 'Uno', type: 4, offset: 0, count: 0 }], 32);
    lanza(() => parseVarHeaders(recuentoCero.view, recuentoCero.header), 'recuento 0');

    const dos = tabla([{ name: 'A', type: 4, offset: 0, count: 1 }, { name: 'B', type: 5, offset: 8, count: 1 }], 32);
    const hDos = { ...dos.header, numVars: 3 };
    lanza(() => parseVarHeaders(dos.view, hDos), 'numVars no cabe en la tabla');
  });

  await test('ibt: falta un canal obligatorio y se rechaza el fichero', async () => {
    const canales = canalesBase().filter((c) => c.name !== 'Brake');
    const fichero = construirIbt({ canales, registros: generarVueltas({ vueltas: 1 }), tickRate: 1 });
    const err = await lanzaAsync(() => readIbt(blobDe(fichero.buffer)), 'sin Brake');
    ok(err instanceof IbtError, 'es IbtError');
    ok(err.message.includes('Brake'), `el mensaje nombra el canal (${err.message})`);
  });

  await test('ibt: los desplazamientos fuera del fichero se rechazan antes de leer', async () => {
    const base = { canales: canalesBase(), registros: generarVueltas({ vueltas: 1 }), tickRate: 1 };

    const casoInfo = construirIbt(base);
    casoInfo.view.setInt32(20, casoInfo.buffer.byteLength + 10, true);
    let err = await lanzaAsync(() => readIbt(blobDe(casoInfo.buffer)), 'sessionInfoOffset fuera');
    ok(err instanceof IbtError, 'info: es IbtError');

    const casoTabla = construirIbt(base);
    casoTabla.view.setInt32(28, casoTabla.buffer.byteLength + 10, true);
    err = await lanzaAsync(() => readIbt(blobDe(casoTabla.buffer)), 'varHeaderOffset fuera');
    ok(err instanceof IbtError, 'tabla: es IbtError');

    const casoRegistros = construirIbt(base);
    casoRegistros.view.setInt32(52, casoRegistros.buffer.byteLength + 10, true);
    err = await lanzaAsync(() => readIbt(blobDe(casoRegistros.buffer)), 'bufOffset fuera');
    ok(err instanceof IbtError, 'registros: es IbtError');

    const casoRecuento = construirIbt(base);
    casoRecuento.view.setInt32(140, 1000, true);
    err = await lanzaAsync(() => readIbt(blobDe(casoRecuento.buffer)), 'recordCount no cabe');
    ok(err instanceof IbtError, 'recuento: es IbtError');
  });

  await test('ibt: un fichero de menos de 144 bytes y uno de más de 1 GiB se rechazan', async () => {
    const corto = new Blob([new Uint8Array(100)]);
    const err1 = await lanzaAsync(() => readIbt(corto), '100 bytes');
    ok(err1 instanceof IbtError, 'corto: es IbtError');

    const enorme = {
      size: 1024 * 1024 * 1024 + 1,
      slice() {
        throw new Error('no debería leer un fichero de más de 1 GiB');
      }
    };
    const err2 = await lanzaAsync(() => readIbt(enorme), 'más de 1 GiB');
    ok(err2 instanceof IbtError, 'enorme: es IbtError');
    ok(err2.message.includes('1 GiB'), `el mensaje explica el límite (${err2.message})`);
  });

  await test('ibt: el YAML solo extrae las claves del contrato y ningún nombre de piloto', () => {
    const s = parseSessionInfo(YAML_BASE);
    eq(s.trackName, 'spa', 'trackName');
    eq(s.trackDisplayName, 'Circuito de prueba', 'trackDisplayName');
    eq(s.trackConfig, 'Grand Prix', 'trackConfig');
    eq(s.trackLengthKm, 1, 'trackLengthKm');
    eq(s.trackId, 197, 'trackId');
    eq(s.carName, 'MX-5 de pruebas', 'carName');
    eq(s.carId, 42, 'carId');

    eq(JSON.stringify(Object.keys(s).sort()),
      JSON.stringify([
        'carId', 'carName', 'trackConfig', 'trackDisplayName', 'trackId', 'trackLengthKm', 'trackName'
      ]),
      'solo las siete claves de la sesión');

    const crudo = JSON.stringify(s);
    for (const secreto of ['Piloto Secreto', '999999', '123456', 'Equipo Secreto', 'Otro Piloto', 'Coche de otro']) {
      ok(!crudo.includes(secreto), `no se filtra "${secreto}"`);
    }

    const sinClaves = parseSessionInfo('---\nFoo:\n Bar: 1\n');
    eq(sinClaves.trackName, null, 'sin TrackName');
    eq(sinClaves.carName, null, 'sin coche');

    const sinIndice = parseSessionInfo([
      'DriverInfo:',
      ' Drivers:',
      ' - CarIdx: 0',
      '   CarScreenName: Coche de nadie',
      '   CarID: 3'
    ].join('\n'));
    eq(sinIndice.carName, null, 'sin DriverCarIdx no se elige ningún coche');

    const raro = parseSessionInfo([
      'WeekendInfo:',
      ' TrackName: "  spa\u0001 con\tcontrol  "',
      ' TrackLength: 1000 m',
      ' TrackID: "197"',
      'DriverInfo:',
      ' DriverCarIdx: 3',
      ' Drivers:',
      ' - CarIdx: 3',
      `   CarScreenName: "${'X'.repeat(200)}"`,
      '   CarID: 7'
    ].join('\n'));
    eq(raro.trackName, 'spa con control', 'texto limpio de controles');
    eq(raro.trackLengthKm, 1, 'longitud en metros');
    eq(raro.trackId, 197, 'id entre comillas');
    eq(raro.carId, 7, 'CarID del piloto');
    eq(raro.carName.length, 120, 'nombre de coche acotado a 120');
  });

  await test('ibt: Charlotte 2025 Roval se reconoce y la longitud vale para la guía', () => {
    const s = parseSessionInfo(YAML_CHARLOTTE);
    eq(s.trackName, 'charlotte 2025 roval2025', 'TrackName interno');
    eq(s.trackDisplayName, 'Charlotte Motor Speedway', 'TrackDisplayName');
    eq(s.trackConfig, '2025 Roval', 'TrackConfigName');
    casi(s.trackLengthKm, 3.6157, 1e-9, 'TrackLength');

    const c = reconocerCircuito(s, CIRCUITOS_RECONOCIMIENTO);
    ok(c !== null, 'se reconoce el circuito');
    eq(c && c.id, 'charlotte-roval', 'desempata por longitud entre los dos Charlotte');
    eq(trazadoDistinto(s, c), false, '1,4 % de diferencia: es el mismo trazado');
  });

  await test('ibt: Oulton Island Historic se reconoce pero es otro trazado (sin guía)', () => {
    const s = parseSessionInfo(YAML_OULTON);
    eq(s.trackName, 'oulton islandhistoric', 'TrackName interno');
    eq(s.trackDisplayName, 'Oulton Park Circuit', 'TrackDisplayName');
    eq(s.trackConfig, 'Island Historic', 'TrackConfigName');

    const c = reconocerCircuito(s, CIRCUITOS_RECONOCIMIENTO);
    ok(c !== null, 'se reconoce el circuito');
    eq(c && c.id, 'oulton-park', 'id de Oulton Park');
    eq(trazadoDistinto(s, c), true, '3,531 frente a 4,307: más del 3 %');

    const aviso = textoAvisoTrazado(s, c);
    ok(aviso.startsWith('Tu .ibt es de Oulton Park Circuit · Island Historic (3,531 km).'),
      `el aviso empieza por el trazado del .ibt (${aviso})`);
    ok(aviso.includes('Box Line tiene Oulton Park Circuit · International (4,307 km): '
      + 'sin guía de curvas para este trazado.'), `el aviso nombra la guía (${aviso})`);
    ok(!aviso.includes('\n') && !aviso.includes('<'), 'el aviso es texto plano de una línea');
  });

  await test('ibt: una sesión que no está en el índice no se reconoce', () => {
    const s = parseSessionInfo(YAML_DESCONOCIDO);
    eq(s.trackDisplayName, 'Nürburgring', 'TrackDisplayName');
    eq(reconocerCircuito(s, CIRCUITOS_RECONOCIMIENTO), null, 'Nürburgring no está en el índice');
    eq(reconocerCircuito(null, CIRCUITOS_RECONOCIMIENTO), null, 'sin sesión no hay circuito');
    eq(reconocerCircuito(s, null), null, 'sin índice no hay circuito');
  });

  await test('ibt: sin longitud en la sesión no se puede afirmar que el trazado sea distinto', () => {
    const circuito = CIRCUITOS_RECONOCIMIENTO[2];
    eq(trazadoDistinto({ trackLengthKm: null }, circuito), false, 'sin longitud no se avisa');
    eq(trazadoDistinto({ trackLengthKm: 0 }, circuito), false, 'longitud 0 no se avisa');
    eq(trazadoDistinto({ trackLengthKm: 4.2 }, circuito), false, 'dentro del 3 %');
    eq(trazadoDistinto({ trackLengthKm: 4.0 }, circuito), true, 'fuera del 3 %');
  });

  await test('ibt: el remuestreo cada 2 m interpola sin suavizar los pedales', async () => {
    const registros = generarVueltas({
      vueltas: 1,
      porVuelta: 8,
      pctCruce: 0.02,
      longitudM: 100,
      tickRate: 1,
      valor: (v, i, reg) => {
        reg.Speed = reg.LapDistPct * 100;
        reg.Throttle = reg.LapDistPct === 0.5 ? 1 : 0;
        reg.Brake = 0;
        reg.Gear = reg.LapDistPct === 0.5 ? 4 : 3;
        return reg;
      }
    });
    const fichero = construirIbt({
      canales: canalesBase(),
      registros,
      yaml: YAML_BASE.replace('1.0 km', '0.1 km'),
      tickRate: 1
    });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 1, 'una vuelta');
    const lap = res.laps[0];
    eq(lap.dist.length, 51, '0, 2, ..., 100: 51 puntos');
    eq(lap.dist[25], 50, 'el punto 25 cae en 50 m');
    casi(lap.throttle[25], 1, 1e-6, 'el pedal no se suaviza');
    casi(lap.speed[25], 180, 1e-3, 'velocidad interpolada en km/h');
    eq(lap.gear[25], 4, 'marcha del punto exacto');
    casi(lap.t[25], 4, 1e-6, 't del punto exacto');
    casi(lap.pct[25], 0.5, 1e-6, 'pct del punto exacto');
  });

  await test('ibt: usa LapDist (m) cuando existe y pct se alinea con él', async () => {
    const registros = generarVueltas({
      vueltas: 1,
      porVuelta: 10,
      pctCruce: 0.02,
      longitudM: 1000,
      tickRate: 1,
      valor: (v, i, reg) => {
        reg.LapDist = reg.LapDistPct * 1000 + 400 * reg.LapDistPct * (1 - reg.LapDistPct);
        return reg;
      }
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    const lap = res.laps[0];
    eq(lap.dist[250], 500, 'la rejilla sigue en metros');
    ok(lap.pct[250] < 0.45, `pct sale de LapDist, no de pct × longitud (${lap.pct[250]})`);
    ok(lap.pct[250] > 0.35, `pct coherente con LapDist (${lap.pct[250]})`);
  });

  await test('ibt: descarta las muestras que retroceden y mantiene pct creciente', async () => {
    const L = 1000;
    const pcts = [0, 0.2, 0.3, 0.295, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
    const registros = pcts.map((pct, i) => registroBase(pct, i, L, {
      Lap: 1,
      Speed: pct === 0.295 ? 999 : 50
    }));
    registros.push(registroBase(0.02, pcts.length, L, { Lap: 2 }));

    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 1, 'una vuelta');
    const lap = res.laps[0];
    eq(lap.valid, true, 'un retroceso de 5 m no invalida');
    for (let i = 1; i < lap.pct.length; i++) {
      ok(lap.pct[i] >= lap.pct[i - 1] - 1e-6, `pct creciente en el punto ${i}`);
    }
    for (let i = 0; i < lap.speed.length; i++) {
      ok(lap.speed[i] < 1000, 'la muestra descartada no llega al resultado');
    }
  });

  await test('ibt: un retroceso de más de 20 m invalida la vuelta', async () => {
    const L = 1000;
    const pcts = [0, 0.2, 0.3, 0.25, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
    const registros = pcts.map((pct, i) => registroBase(pct, i, L, { Lap: 1 }));
    registros.push(registroBase(0.02, pcts.length, L, { Lap: 2 }));

    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 1, 'la vuelta se devuelve');
    eq(res.laps[0].valid, false, 'marcada como no válida');
    ok((res.laps[0].invalidReason || '').includes('retroceso'), 'motivo: retroceso');
  });

  await test('ibt: fuera de pista más de 1 s invalida la vuelta', async () => {
    // Pista de 100 m con marcas cada 0,1 s: 2 s por vuelta (50 m/s), un tiempo
    // de cruce creíble para que el descarte lo decida el fuera de pista.
    const yamlCorto = YAML_BASE.replace('1.0 km', '0.1 km');
    const muchos = generarVueltas({
      vueltas: 1,
      porVuelta: 20,
      pctCruce: 0.02,
      longitudM: 100,
      tickRate: 10,
      valor: (v, i, reg) => {
        if (i !== 'cruce' && i >= 5 && i < 17) reg.PlayerTrackSurface = 0;
        return reg;
      }
    });
    const f1 = construirIbt({ canales: canalesBase(), registros: muchos, yaml: yamlCorto, tickRate: 10 });
    const r1 = await readIbt(blobDe(f1.buffer));
    eq(r1.laps.length, 1, 'una vuelta');
    eq(r1.laps[0].valid, false, 'marcada como no válida');
    ok((r1.laps[0].invalidReason || '').includes('fuera-de-pista'), 'motivo: fuera de pista');

    const pocos = generarVueltas({
      vueltas: 1,
      porVuelta: 20,
      pctCruce: 0.02,
      longitudM: 100,
      tickRate: 10,
      valor: (v, i, reg) => {
        if (i !== 'cruce' && i >= 5 && i < 9) reg.PlayerTrackSurface = 0;
        return reg;
      }
    });
    const f2 = construirIbt({ canales: canalesBase(), registros: pocos, yaml: yamlCorto, tickRate: 10 });
    const r2 = await readIbt(blobDe(f2.buffer));
    eq(r2.laps[0].valid, true, 'menos de 1 s no invalida');
  });

  await test('ibt: el contraste con LapLastLapTime corrige diferencias de más de 5 ms', async () => {
    const N = 10;
    const p = 0.02;
    const f = factorCruce(N, p);
    const esperadoPrimera = (N - 1) + f;

    const registros = generarVueltas({
      vueltas: 2,
      porVuelta: N,
      pctCruce: p,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (i === 'cruce') reg.LapLastLapTime = 10;
        return reg;
      }
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 2, 'dos vueltas');

    eq(res.laps[0].timeSource.source, 'lap-last-time', 'usa LapLastLapTime');
    casi(res.laps[0].timeS, 10, 1e-6, 'tiempo de LapLastLapTime');
    casi(res.laps[0].timeSource.differenceS, 10 - esperadoPrimera, 1e-6, 'diferencia anotada');

    eq(res.laps[1].timeSource.source, 'crossing', 'sin diferencia, usa el cruce');
    casi(res.laps[1].timeS, 10, 1e-6, 'tiempo del cruce');
    casi(res.laps[1].timeSource.differenceS, 0, 1e-6, 'diferencia pequeña anotada');

    const ajustados = generarVueltas({
      vueltas: 1,
      porVuelta: N,
      pctCruce: p,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (i === 'cruce') reg.LapLastLapTime = esperadoPrimera;
        return reg;
      }
    });
    const f2 = construirIbt({ canales: canalesBase(), registros: ajustados, tickRate: 1 });
    const r2 = await readIbt(blobDe(f2.buffer));
    eq(r2.laps[0].timeSource.source, 'crossing', 'dentro de 5 ms se queda con el cruce');
    casi(r2.laps[0].timeS, esperadoPrimera, 1e-6, 'tiempo del cruce interpolado');
    casi(r2.laps[0].timeSource.differenceS, 0, 1e-6, 'diferencia dentro de tolerancia');
  });

  await test('ibt: corta por el salto de LapDistPct aunque el canal Lap no cambie', async () => {
    const registros = generarVueltas({
      vueltas: 2,
      porVuelta: 10,
      pctCruce: 0.02,
      tickRate: 1,
      valor: (v, i, reg) => {
        reg.Lap = 0;
        return reg;
      }
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 2, 'dos vueltas por el salto de pct');
    eq(res.laps[0].lap, 1, 'numeración de respaldo 1');
    eq(res.laps[1].lap, 2, 'numeración de respaldo 2');
  });

  await test('ibt: la vuelta de boxes se descarta', async () => {
    const registros = generarVueltas({
      vueltas: 2,
      porVuelta: 10,
      pctCruce: 0.02,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (v === 1 && i === 5) reg.OnPitRoad = 1;
        return reg;
      }
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 1, 'solo la vuelta sin boxes');
    eq(res.laps[0].lap, 1, 'se conserva la primera');
  });

  await test('ibt: sin OnPitRoad, el 1 y el 2 de PlayerTrackSurface descartan la vuelta de boxes', async () => {
    const canales = canalesBase().filter((c) => c.name !== 'OnPitRoad');
    const enBox = generarVueltas({
      vueltas: 2,
      porVuelta: 10,
      pctCruce: 0.02,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (v === 1 && i === 5) reg.PlayerTrackSurface = 1;
        return reg;
      }
    });
    const f1 = construirIbt({ canales, registros: enBox, tickRate: 1 });
    const r1 = await readIbt(blobDe(f1.buffer));
    eq(r1.laps.length, 1, 'solo la vuelta sin box');
    eq(r1.laps[0].lap, 1, 'se conserva la primera');
    eq(r1.laps[0].valid, true, 'el valor 1 no cuenta como fuera de pista');

    const entrando = generarVueltas({
      vueltas: 2,
      porVuelta: 10,
      pctCruce: 0.02,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (v === 1 && i === 5) reg.PlayerTrackSurface = 2;
        return reg;
      }
    });
    const f2 = construirIbt({ canales, registros: entrando, tickRate: 1 });
    const r2 = await readIbt(blobDe(f2.buffer));
    eq(r2.laps.length, 1, 'el 2 (entrada a boxes) también descarta');
  });

  await test('ibt: sin registros devuelve una lista vacía', async () => {
    const fichero = construirIbt({ canales: canalesBase(), registros: [], recordCount: 0, tickRate: 1 });
    const progreso = [];
    const res = await readIbt(blobDe(fichero.buffer), { onProgress: (p) => progreso.push(p) });
    eq(res.laps.length, 0, 'sin vueltas');
    eq(progreso[0], 0, 'progreso inicial');
    eq(progreso[progreso.length - 1], 1, 'progreso final');
  });

  await test('ibt: sin longitud en el YAML se mide el recorrido con la velocidad', async () => {
    const yamlSinLongitud = [
      'WeekendInfo:',
      ' TrackName: spa',
      ' TrackID: 197',
      ' TrackConfigName: Grand Prix',
      'DriverInfo:',
      ' DriverCarIdx: 0',
      ' Drivers:',
      ' - CarIdx: 0',
      '   CarScreenName: MX-5 de pruebas',
      '   CarID: 42'
    ].join('\n');

    const registros = generarVueltas({
      vueltas: 1,
      porVuelta: 10,
      pctCruce: 0.02,
      longitudM: 1000,
      tickRate: 1,
      conLapDist: false,
      valor: (v, i, reg) => {
        reg.Speed = 100;
        return reg;
      }
    });
    const fichero = construirIbt({
      canales: canalesBase().filter((c) => c.name !== 'LapDist'),
      registros,
      yaml: yamlSinLongitud,
      tickRate: 1
    });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.session.trackLengthKm, null, 'sin longitud en la sesión');
    eq(res.laps.length, 1, 'una vuelta');
    const fin = res.laps[0].dist[res.laps[0].dist.length - 1];
    ok(fin > 900 && fin < 1100, `longitud medida con la velocidad (${fin} m)`);
  });

  // M-1 de la revisión de seguridad 6 y B-6/B-8 de la 7: topes antes de
  // reservar, vueltas incoherentes descartadas y recortes con aviso sin
  // abortar el fichero.

  await test('ibt: más de 100 vueltas completas no aborta; se queda con 100 y avisa', async () => {
    const registros = generarVueltas({
      vueltas: 101,
      porVuelta: 10,
      pctCruce: 0.02,
      longitudM: 1000,
      tickRate: 1
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 100, 'se conservan 100 vueltas');
    eq(res.warnings.length, 1, 'un aviso');
    ok(res.warnings[0].includes('1 vuelta'), `el aviso cuenta la descartada (${res.warnings[0]})`);
    for (const lap of res.laps) ok(Number.isFinite(lap.timeS), 'todas las vueltas tienen tiempo');
  });

  await test('ibt: al llenarse el tope se conservan las vueltas válidas más rápidas', async () => {
    // 102 vueltas con LapLastLapTime decreciente: la última (19,9 s) llega con
    // el tope lleno y tiene que echar a la peor retenida (29,9 s).
    const registros = generarVueltas({
      vueltas: 102,
      porVuelta: 10,
      pctCruce: 0.02,
      longitudM: 1000,
      tickRate: 1,
      valor: (v, i, reg) => {
        if (i === 'cruce') reg.LapLastLapTime = 30 - v * 0.1;
        return reg;
      }
    });
    const fichero = construirIbt({ canales: canalesBase(), registros, tickRate: 1 });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 100, 'se conservan 100 vueltas');
    eq(res.warnings.length, 1, 'un aviso de descarte');
    ok(res.warnings[0].includes('2 vueltas'), `el aviso cuenta las dos que sobran (${res.warnings[0]})`);
    casi(Math.min(...res.laps.map((l) => l.timeS)), 19.9, 1e-6, 'la más rápida se conserva');
    ok(res.laps.every((l) => l.timeS < 29.85), 'la peor retenida se ha descartado');
  });

  await test('ibt: una longitud de sesión imposible descarta las vueltas sin reservar', async () => {
    // El YAML declara 100 km, pero cada vuelta se cierra en 10 s: 10 000 m/s.
    // No se reserva ninguna rejilla de 50 001 puntos.
    const registros = generarVueltas({
      vueltas: 3,
      porVuelta: 10,
      pctCruce: 0.02,
      longitudM: 1000,
      tickRate: 1,
      conLapDist: false
    });
    const fichero = construirIbt({
      canales: canalesBase().filter((c) => c.name !== 'LapDist'),
      registros,
      yaml: YAML_BASE.replace('1.0 km', '100.0 km'),
      tickRate: 1
    });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.session.trackLengthKm, 100, 'la sesión sí declara 100 km');
    eq(res.laps.length, 0, 'ninguna vuelta con un tiempo de cruce imposible');
  });

  await test('ibt: si LapDist no cuadra con la longitud declarada, la vuelta se descarta', async () => {
    // LapDist recorre 1 km por vuelta y el YAML declara 100 km. El tiempo de
    // cruce es creíble, así que el descarte lo tiene que hacer la distancia.
    const L = 1000;
    const registros = [registroBase(0.1, 0, L, { Lap: 1 })];
    let t = 0;
    let lap = 1;
    for (let i = 0; i < 3; i++) {
      registros.push(registroBase(0.5, t + 900, L, { Lap: lap }));
      registros.push(registroBase(0.9, t + 1800, L, { Lap: lap }));
      registros.push(registroBase(0.1, t + 2700, L, { Lap: lap + 1 }));
      t += 2700;
      lap += 1;
    }
    const fichero = construirIbt({
      canales: canalesBase(),
      registros,
      yaml: YAML_BASE.replace('1.0 km', '100.0 km'),
      tickRate: 1
    });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 0, 'la longitud declarada no cuadra con LapDist');
  });

  await test('ibt: el presupuesto total de puntos recorta vueltas y avisa sin abortar', async () => {
    // 100 km por vuelta (el máximo del lector) con un cruce creíble: 80 vueltas
    // piden 80 × 50 001 puntos y pasan del presupuesto de 4 000 000. La vuelta
    // 80 se descarta con aviso, pero el fichero se termina de leer.
    const L = 100000;
    const registros = [registroBase(0.1, 0, L, { Lap: 1 })];
    let t = 0;
    let lap = 1;
    for (let i = 0; i < 81; i++) {
      registros.push(registroBase(0.5, t + 900, L, { Lap: lap }));
      registros.push(registroBase(0.9, t + 1800, L, { Lap: lap }));
      registros.push(registroBase(0.1, t + 2700, L, { Lap: lap + 1 }));
      t += 2700;
      lap += 1;
    }
    // Sin canales opcionales de GPS ni de volante: la prueba no necesita
    // duplicar la memoria por vuelta.
    const canales = canalesBase().filter((c) => c.name !== 'Lat' && c.name !== 'Lon'
      && c.name !== 'SteeringWheelAngle');
    const fichero = construirIbt({
      canales,
      registros,
      yaml: YAML_BASE.replace('1.0 km', '100.0 km'),
      tickRate: 1
    });
    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 79, 'solo caben 79 vueltas de 50 001 puntos');
    eq(res.warnings.length, 1, 'un aviso');
    ok(res.warnings[0].includes('1 vuelta'), `el aviso cuenta la descartada (${res.warnings[0]})`);
    let puntos = 0;
    for (const l of res.laps) puntos += l.dist.length;
    ok(puntos <= 4000000, `no se pasa del presupuesto (${puntos})`);
  });

  await test('ibt: un segmento de vuelta enorme se descarta con aviso sin abortar', async () => {
    // 260 000 muestras en un único segmento (más de las 250 000 permitidas) y
    // un cruce al final: no se guarda la vuelta, pero el fichero se lee entero.
    const muestras = 260000;
    const canales = [
      { name: 'Lap', type: 2, offset: 0 },
      { name: 'LapDistPct', type: 4, offset: 4 },
      { name: 'Speed', type: 4, offset: 8 },
      { name: 'Throttle', type: 4, offset: 12 },
      { name: 'Brake', type: 4, offset: 16 },
      { name: 'Gear', type: 2, offset: 20 },
      { name: 'SessionTime', type: 5, offset: 24 }
    ];
    const bufLen = 32;
    // Se construye sin la lista de registros (evita 260 000 objetos en JS) y
    // se escribe el búfer a mano, como haría un .ibt fabricado.
    const fichero = construirIbt({
      canales,
      registros: [],
      recordCount: muestras + 1,
      bufLen,
      tickRate: 60
    });

    const escribir = (indice, pct, tiempo, vuelta) => {
      const p = fichero.bufOffset + indice * bufLen;
      fichero.view.setInt32(p, vuelta, true);
      fichero.view.setFloat32(p + 4, pct, true);
      fichero.view.setFloat32(p + 8, 50, true);
      fichero.view.setFloat32(p + 12, 0.5, true);
      fichero.view.setFloat32(p + 16, 0, true);
      fichero.view.setInt32(p + 20, 3, true);
      fichero.view.setFloat64(p + 24, tiempo, true);
    };

    for (let i = 0; i < muestras; i++) {
      escribir(i, i / (muestras + 1000), i / 60, 1);
    }
    escribir(muestras, 0.02, muestras / 60, 2);

    const res = await readIbt(blobDe(fichero.buffer));
    eq(res.laps.length, 0, 'el segmento enorme no se convierte en vuelta');
    eq(res.warnings.length, 1, 'un aviso');
    ok(res.warnings[0].includes('muestras'), `el aviso explica el motivo (${res.warnings[0]})`);
    ok(res.warnings[0].includes('1 segmento'), `el aviso cuenta el segmento (${res.warnings[0]})`);
  });

  // UX A3: la lista de vueltas solo deja a la vista la referencia y las
  // comparadas; el resto va al desplegable, con las inválidas o sin tiempo al
  // final. Función pura del analizador.
  await test('analizador: la lista deja a la vista la referencia y las comparadas', async () => {
    const vuelta = (numero, seg, valid = true) => ({ lap: numero, timeS: seg, valid });
    const ref = vuelta(9, 117.23);
    const comparada = vuelta(10, 117.9);
    const noValida = vuelta(11, 118.4, false);
    const sinTiempo = { lap: 12, timeS: 0, valid: true };
    const otraValida = vuelta(13, 116.5);
    const reparto = repartirVueltasLista([ref, comparada, noValida, sinTiempo, otraValida], ref, [comparada]);
    eq(reparto.visibles.length, 2, 'referencia y comparada a la vista');
    eq(reparto.visibles[0], ref, 'la referencia va primero');
    eq(reparto.visibles[1], comparada, 'después la comparada');
    eq(reparto.otras.length, 3, 'las demás van al desplegable');
    eq(reparto.otras[0], otraValida, 'las válidas con tiempo van delante');
    eq(reparto.otras[1], noValida, 'las no válidas, después');
    eq(reparto.otras[2], sinTiempo, 'las que no tienen tiempo, al final');
  });

  // UX M1: la leyenda de las gráficas reutiliza las muestras de la lista y
  // escribe «Vuelta N · tiempo». Función pura del analizador.
  await test('analizador: la leyenda de las gráficas reutiliza las muestras de vuelta', async () => {
    const referencia = entradaLeyendaVuelta({ lap: 9, timeS: 117.23, valid: true }, 0);
    eq(referencia.dataLap, 'ref', 'la referencia usa la muestra de referencia');
    eq(referencia.marca, 'R', 'la marca de la referencia es R');
    eq(referencia.texto, 'Vuelta 9 · 1:57.230', 'texto con número y tiempo');
    const primera = entradaLeyendaVuelta({ lap: 10, timeS: 0, valid: false }, 1);
    eq(primera.dataLap, '1', 'la primera comparada usa la muestra 1');
    eq(primera.texto, 'Vuelta 10 · sin tiempo', 'sin tiempo se dice tal cual');
    const cuarta = entradaLeyendaVuelta({ lap: 13, timeS: 116.5, valid: true }, 5);
    eq(cuarta.dataLap, '3', 'más allá de la tercera comparada se usa la muestra 3');
  });
}

function pintar() {
  const lista = document.getElementById('resultados');
  const fallos = resultados.filter((r) => !r.ok);

  if (lista !== null) {
    for (const r of resultados) {
      const texto = r.ok ? `${r.nombre}: correcto` : `${r.nombre}: FALLO — ${r.msg}`;
      lista.append(h('li', { class: r.ok ? 'test-ok' : 'test-fail' }, texto));
    }
  }

  const resumen = document.getElementById('resumen-tests');
  if (resumen !== null && lista !== null) {
    const total = lista.children.length;
    const fallosTotales = lista.querySelectorAll('.test-fail').length;
    if (total === 0) {
      resumen.textContent = '';
    } else if (fallosTotales === 0) {
      resumen.textContent = `${total} ${total === 1 ? 'prueba' : 'pruebas'}, todo correcto.`;
    } else {
      resumen.textContent = `${total} ${total === 1 ? 'prueba' : 'pruebas'}, ${fallosTotales} ${fallosTotales === 1 ? 'fallo' : 'fallos'}.`;
    }
  }

  if (fallos.length > 0) {
    showStatus(
      `Hay ${fallos.length} ${fallos.length === 1 ? 'prueba fallando' : 'pruebas fallando'} de telemetría .ibt. Revisa la lista.`,
      'error'
    );
  }

  // Resultado para el resumen global de tests.html. tests.js escucha este
  // evento; así los fallos de este módulo cuentan en la cabecera de la página.
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function'
    && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('tests-resultado', {
      detail: { modulo: 'ibt', total: resultados.length, fallos: fallos.length }
    }));
  }
}

main().then(pintar).catch((e) => {
  resultados.push({
    nombre: 'ibt: ejecución de las pruebas',
    ok: false,
    msg: e instanceof Error ? e.message : String(e)
  });
  pintar();
});
