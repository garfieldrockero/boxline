// Tiempos de vuelta: parseo y formateo. Rango válido de 30000 a 600000 ms.

const MIN_MS = 30000;
const MAX_MS = 600000;

// m:ss.mmm | m:ss.mm | m:ss.m | ss.mmm (anclado).
const CON_MINUTOS_RE = /^(\d{1,2}):([0-5]\d)\.(\d{1,3})$/;
const SOLO_SEGUNDOS_RE = /^(\d{1,2})\.(\d{1,3})$/;

function fraccionADecimas(dec) {
  // "512" → 512; "51" → 510; "5" → 500.
  return Number(dec.padEnd(3, '0'));
}

// Devuelve los ms (entero) o null si el texto no es un tiempo válido.
export function parseLapTime(str) {
  if (typeof str !== 'string') return null;
  const texto = str.trim();
  if (texto.length === 0 || texto.length > 32) return null;

  let m = CON_MINUTOS_RE.exec(texto);
  if (m) {
    const ms = Number(m[1]) * 60000 + Number(m[2]) * 1000 + fraccionADecimas(m[3]);
    return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
  }

  m = SOLO_SEGUNDOS_RE.exec(texto);
  if (m) {
    const ms = Number(m[1]) * 1000 + fraccionADecimas(m[2]);
    return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
  }

  return null;
}

// lapTimeFromParts(min, seg) — dos campos: minutos y segundos.
// min: cadena de 1 dígito (0 a 9) o vacía (= 0); también acepta el
// número entero 0-9. seg: "ss", "ss.m", "ss.mm" o "ss.mmm" (0 ≤ ss ≤ 59),
// con punto o coma decimal; también acepta el número entero 0-59.
// Devuelve los ms (entero) o null, con el mismo rango de 30000 a 600000.
const PARTS_MIN_RE = /^[0-9]?$/;
const PARTS_SEG_RE = /^([0-5]?[0-9])(?:[.,]([0-9]{1,3}))?$/;

export function lapTimeFromParts(min, seg) {
  let minutos = 0;
  if (typeof min === 'number') {
    if (!Number.isInteger(min) || min < 0 || min > 9) return null;
    minutos = min;
  } else if (typeof min === 'string') {
    const textoMin = min.trim();
    if (textoMin.length > 1) return null;
    if (!PARTS_MIN_RE.test(textoMin)) return null;
    minutos = textoMin.length === 0 ? 0 : Number(textoMin);
  } else {
    return null;
  }

  let segundos = 0;
  let fraccion = 0;
  if (typeof seg === 'number') {
    if (!Number.isInteger(seg) || seg < 0 || seg > 59) return null;
    segundos = seg;
  } else if (typeof seg === 'string') {
    const textoSeg = seg.trim();
    if (textoSeg.length === 0 || textoSeg.length > 8) return null;
    const m = PARTS_SEG_RE.exec(textoSeg);
    if (!m) return null;
    segundos = Number(m[1]);
    fraccion = m[2] ? fraccionADecimas(m[2]) : 0;
  } else {
    return null;
  }

  const ms = minutos * 60000 + segundos * 1000 + fraccion;
  return ms >= MIN_MS && ms <= MAX_MS ? ms : null;
}

// splitLapTimeFields(str): reparte un tiempo pegado completo ("2:18.452",
// "2:18,452" o "2:18") entre los dos campos de minutos y segundos. Solo se
// ocupa del caso con minutos ("X:YY[.Z]"): lo demás se deja al pegado normal
// del navegador. Devuelve { min, seg } con los textos de cada campo, o null
// (minutos de más de un dígito, segundos de 60 o más, o basura).
const PEGADO_RE = /^(\d{1,2}):([0-5]?\d)(?:[.,](\d{1,3}))?$/;
export function splitLapTimeFields(str) {
  if (typeof str !== 'string') return null;
  const texto = str.trim();
  if (texto.length === 0 || texto.length > 16) return null;
  const m = PEGADO_RE.exec(texto);
  if (!m) return null;
  const minutos = Number(m[1]);
  if (!Number.isInteger(minutos) || minutos > 9) return null;
  const seg = m[3] !== undefined ? `${m[2]}.${m[3]}` : m[2];
  return { min: String(minutos), seg };
}

// 171512 → "2:51.512"
export function formatLapTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  const total = Math.floor(ms);
  const minutos = Math.floor(total / 60000);
  const resto = total - minutos * 60000;
  const segundos = Math.floor(resto / 1000);
  const milis = resto % 1000;
  return `${minutos}:${String(segundos).padStart(2, '0')}.${String(milis).padStart(3, '0')}`;
}

// 348 → "+0.348" | -1204 → "-1.204" | 0 → "±0.000"
export function formatDelta(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '±0.000';
  if (ms === 0) return '±0.000';
  const signo = ms > 0 ? '+' : '-';
  const abs = Math.abs(Math.round(ms));
  const segundos = Math.floor(abs / 1000);
  const milis = abs % 1000;
  return `${signo}${segundos}.${String(milis).padStart(3, '0')}`;
}
