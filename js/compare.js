// Comparación de tu vuelta con los tiempos de referencia.
// P es la licencia más rápida y la división 1 es la más rápida.

const LICENCIAS = ['P', 'A', 'B', 'C', 'D', 'R'];
const DIVISIONES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

function celda(cell) {
  return cell !== null && cell !== undefined && Number.isInteger(cell.median) ? cell : null;
}

// compareLap(ms, entry) →
// { byLicense: [{key, label, median, delta}], byDivision: [...],
//   level: {license, division} | null }
// level es la licencia o división más rápida cuya mediana iguala o mejora tu
// tiempo (ms <= mediana). null si vas más lento que todas las referencias.
export function compareLap(ms, entry) {
  if (!Number.isInteger(ms) || entry === null || typeof entry !== 'object') {
    return { byLicense: [], byDivision: [], level: null };
  }
  const lic = entry.byLicense && typeof entry.byLicense === 'object' ? entry.byLicense : {};
  const div = entry.byDivision && typeof entry.byDivision === 'object' ? entry.byDivision : {};

  const byLicense = LICENCIAS.map((key) => {
    const cell = celda(lic[key]);
    return cell === null
      ? { key, label: key, median: null, delta: null }
      : { key, label: key, median: cell.median, delta: ms - cell.median };
  });

  const byDivision = DIVISIONES.map((key) => {
    const cell = celda(div[key]);
    return cell === null
      ? { key, label: `División ${key}`, median: null, delta: null }
      : { key, label: `División ${key}`, median: cell.median, delta: ms - cell.median };
  });

  let license = null;
  for (const fila of byLicense) {
    if (fila.median !== null && ms <= fila.median) {
      license = fila.key;
      break;
    }
  }
  let division = null;
  for (const fila of byDivision) {
    if (fila.median !== null && ms <= fila.median) {
      division = fila.key;
      break;
    }
  }
  const level = license === null && division === null ? null : { license, division };
  return { byLicense, byDivision, level };
}
