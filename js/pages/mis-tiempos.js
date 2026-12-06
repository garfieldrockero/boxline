// mis-tiempos.html: alias, formulario de vuelta (minutos y segundos en dos
// campos), tabla de vueltas, resumen de nivel y borrado con diálogo.

import { h, clear } from '../dom.js';
import { loadCircuitIndex, loadCars, loadReferenceTimes, findEntry, DataError } from '../data.js';
import { lapTimeFromParts, formatLapTime, splitLapTimeFields } from '../laptime.js';
import { loadUserData, setAlias, addLap, deleteLap, clearAll } from '../storage.js';
import { compareLap } from '../compare.js';
import * as ui from '../ui.js';

ui.init();

// Los mismos patrones que traen los campos en el HTML.
const MIN_RE = /^[0-9]?$/;
const SEG_RE = /^[0-5]?[0-9]([.,][0-9]{1,3})?$/;

const ERROR_TIEMPO_TXT = 'Revisa el tiempo: minutos de 0 a 9 y segundos de 0 a 59, '
  + 'con hasta 3 decimales (el total debe estar entre 0:30 y 10:00).';

// M-1 (ux-15): el nombre solo no distingue los dos Charlotte del índice; la
// opción del selector lleva también el trazado entre paréntesis.
function etiquetaCircuito(circuito) {
  if (!circuito || typeof circuito !== 'object') return '';
  const nombre = typeof circuito.name === 'string' ? circuito.name : '';
  const layout = typeof circuito.layout === 'string' ? circuito.layout.trim() : '';
  return layout.length > 0 ? `${nombre} (${layout})` : nombre;
}

let circuits = null;
let cars = null;
let ref = null;
const nombreCircuito = new Map();
const nombreCoche = new Map();
let idsCircuito = [];
let avisoVacio = null;
let datosOk = false;

// "2026-12-03" → "03/12/2026" (fecha local, sin crear objetos Date).
function fechaLocal(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const partes = iso.split('-');
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function cargarDatos() {
  return Promise.all([loadCircuitIndex(), loadCars(), loadReferenceTimes()])
    .then(([c, k, r]) => {
      circuits = c;
      cars = k;
      ref = r;
      datosOk = true;
      for (const ci of circuits.circuits) nombreCircuito.set(ci.id, ci.name);
      idsCircuito = circuits.circuits.map((ci) => ci.id);
      for (const ca of cars.cars) nombreCoche.set(ca.id, ca.name);
    })
    .catch((err) => {
      // Sin circuitos y coches no se puede guardar ninguna vuelta: se dice
      // claro y se desactiva el formulario en vez de dejar selects vacíos.
      const motivo = err instanceof DataError
        ? `Los datos no son válidos: ${err.message}`
        : 'No se han podido cargar los datos.';
      ui.showStatus(`${motivo} No podrás añadir vueltas hasta que recargues la página.`, 'error');
      desactivarFormularioVuelta();
    });
}

function desactivarFormularioVuelta() {
  const form = document.getElementById('form-vuelta');
  if (!form) return;
  for (const control of form.querySelectorAll('input, select, button')) {
    control.disabled = true;
  }
}

function prepararSelects() {
  if (!circuits || !cars) return;
  const selCircuito = document.getElementById('v-circuito');
  const selCoche = document.getElementById('v-coche');
  clear(selCircuito);
  clear(selCoche);
  // Nada preseleccionado: guardar la vuelta equivocada sería un clic.
  selCircuito.append(h('option', { value: '', disabled: true }, 'Elige un circuito…'));
  for (const ci of circuits.circuits) selCircuito.append(h('option', { value: ci.id }, etiquetaCircuito(ci)));
  selCoche.append(h('option', { value: '', disabled: true }, 'Elige un coche…'));
  for (const ca of cars.cars) selCoche.append(h('option', { value: ca.id }, ca.name));
  selCircuito.value = '';
  selCoche.value = '';
}

function prepararAlias() {
  const input = document.getElementById('alias');
  input.value = loadUserData().alias;
  document.getElementById('form-alias').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const res = setAlias(input.value);
    if (res.ok) {
      input.setAttribute('aria-invalid', 'false');
      ui.showStatus('Alias guardado. Se usará para reconocer tus vueltas en este dispositivo.');
      renderVueltas();
    } else {
      input.setAttribute('aria-invalid', 'true');
      // El foco va al campo que falla, igual que en el resto de formularios.
      input.focus();
      ui.showStatus(res.error, 'error');
    }
  });
}

// Busca el párrafo de ayuda que apunta aria-describedby (lo crea el HTML).
function ayudaDeCampos(campos) {
  for (const campo of campos) {
    const desc = campo.getAttribute('aria-describedby');
    if (!desc) continue;
    for (const id of desc.trim().split(/\s+/)) {
      const el = document.getElementById(id);
      if (el) return el;
    }
  }
  return null;
}

function marcar(campo, invalido) {
  campo.setAttribute('aria-invalid', invalido ? 'true' : 'false');
}

function prepararFormularioVuelta() {
  const minEl = document.getElementById('v-min');
  const segEl = document.getElementById('v-seg');
  const form = document.getElementById('form-vuelta');
  const ayuda = ayudaDeCampos([segEl, minEl]);
  const ayudaBase = ayuda ? ayuda.textContent : '';

  // N4: si un campo ya marcado como inválido se corrige (evento input), el
  // error se recalcula en el momento y se quita si el tiempo ya vale.
  const revisarTiempo = () => {
    const minOk = MIN_RE.test(minEl.value.trim());
    const segOk = SEG_RE.test(segEl.value.trim());
    const ms = minOk && segOk ? lapTimeFromParts(minEl.value, segEl.value) : null;
    if (ms !== null) {
      marcar(minEl, false);
      marcar(segEl, false);
      if (ayuda) ayuda.textContent = ayudaBase;
    } else {
      marcar(minEl, !minOk);
      marcar(segEl, !segOk || (minOk && segOk));
    }
  };

  for (const campo of [minEl, segEl]) {
    campo.addEventListener('input', () => {
      if (campo.getAttribute('aria-invalid') === 'true') revisarTiempo();
    });
  }

  // Pegar un tiempo completo («1:42.350») en el campo de minutos lo reparte
  // entre los dos campos (ux-3 §3.5). El resto de pegados va normal.
  minEl.addEventListener('paste', (ev) => {
    const datos = ev.clipboardData;
    if (datos === null || typeof datos.getData !== 'function') return;
    const partes = splitLapTimeFields(datos.getData('text'));
    if (partes === null) return;
    ev.preventDefault();
    minEl.value = partes.min;
    segEl.value = partes.seg;
    // Pegar ya es interacción: el tiempo se revisa en el momento.
    revisarTiempo();
  });

  const selCircuito = document.getElementById('v-circuito');
  const selCoche = document.getElementById('v-coche');
  for (const sel of [selCircuito, selCoche]) {
    sel.addEventListener('input', () => {
      if (sel.getAttribute('aria-invalid') === 'true' && sel.value) marcar(sel, false);
    });
  }

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const minOk = MIN_RE.test(minEl.value.trim());
    const segOk = SEG_RE.test(segEl.value.trim());
    const ms = minOk && segOk ? lapTimeFromParts(minEl.value, segEl.value) : null;
    if (ms === null) {
      // Si los dos patrones van bien, lo que falla es el rango: se señala
      // en el campo de segundos.
      marcar(minEl, !minOk);
      marcar(segEl, !segOk || (minOk && segOk));
      if (ayuda) ayuda.textContent = ERROR_TIEMPO_TXT;
      ui.showStatus('El tiempo no tiene el formato correcto.', 'error');
      // N4: el foco va al primer campo inválido (los minutos van primero).
      (minOk ? segEl : minEl).focus();
      return;
    }
    marcar(minEl, false);
    marcar(segEl, false);
    if (ayuda) ayuda.textContent = ayudaBase;

    if (!selCircuito.value || !selCoche.value) {
      marcar(selCircuito, !selCircuito.value);
      marcar(selCoche, !selCoche.value);
      const msg = 'Elige un circuito y un coche antes de guardar la vuelta.';
      ui.showStatus(msg, 'error');
      // El aviso también se ve junto al formulario, no solo arriba en
      // #estado, fuera de la vista al enviar desde aquí (ux-3 §3.4).
      ui.showFormStatus('form-vuelta', msg, 'error');
      // N4: el foco va al primer select vacío.
      (!selCircuito.value ? selCircuito : selCoche).focus();
      return;
    }
    marcar(selCircuito, false);
    marcar(selCoche, false);

    const res = addLap({
      circuit: selCircuito.value,
      car: selCoche.value,
      ms,
      date: document.getElementById('v-fecha').value,
      note: document.getElementById('v-nota').value
    });
    if (!res.ok) {
      ui.showStatus(res.error, 'error');
      ui.showFormStatus('form-vuelta', res.error, 'error');
      return;
    }
    minEl.value = '';
    segEl.value = '';
    document.getElementById('v-nota').value = '';
    ui.showStatus('Vuelta guardada.');
    // M3: el aviso también se ve junto al formulario, no solo en #estado.
    ui.showFormStatus('form-vuelta', 'Vuelta guardada.');
    renderVueltas();
    renderResumen();
  });
}

function setVacio(visible) {
  if (avisoVacio === null) {
    avisoVacio = h('p', { class: 'state-empty' },
      'Todavía no hay vueltas guardadas. Añade la primera con el formulario de arriba.');
    const marco = document.querySelector('#lista-vueltas').closest('.table-scroll');
    if (marco) marco.after(avisoVacio);
  }
  avisoVacio.hidden = !visible;
}

// El título de la tabla dice de quién son las vueltas (si hay alias).
function actualizarTituloVueltas(alias) {
  const titulo = document.getElementById('vueltas-titulo');
  if (!titulo) return;
  titulo.textContent = alias ? `Vueltas guardadas de ${alias}` : 'Vueltas guardadas';
}

// El botón de borrar todo solo tiene sentido con vueltas en la tabla.
function actualizarBorrado(n) {
  const btn = document.getElementById('borrar-todo');
  if (btn) btn.disabled = n === 0;
}

// Tras borrar una vuelta, el foco no se pierde con la fila que desaparece:
// va al botón de la fila siguiente (o a la última si era la última) y, si
// no queda ninguna, al título de la tabla.
function enfocarTrasBorrar(indice) {
  const tbody = document.querySelector('#lista-vueltas tbody');
  const filas = tbody ? Array.from(tbody.rows) : [];
  if (filas.length > 0 && indice >= 0) {
    const fila = filas[Math.min(indice, filas.length - 1)];
    const boton = fila ? fila.querySelector('button') : null;
    if (boton) {
      boton.focus();
      return;
    }
  }
  const titulo = document.getElementById('vueltas-titulo');
  if (titulo) {
    titulo.setAttribute('tabindex', '-1');
    titulo.focus();
  }
}

function renderVueltas() {
  const data = loadUserData();
  actualizarTituloVueltas(data.alias);
  const tbody = document.querySelector('#lista-vueltas tbody');
  clear(tbody);

  const filas = [...data.laps].sort((a, b) => {
    const na = nombreCircuito.get(a.circuit) || a.circuit;
    const nb = nombreCircuito.get(b.circuit) || b.circuit;
    const orden = na.localeCompare(nb, 'es');
    return orden !== 0 ? orden : a.ms - b.ms;
  });

  // La mejor vuelta por circuito y coche se marca en morado (.is-best).
  const mejores = new Map();
  for (const lap of data.laps) {
    const clave = `${lap.circuit}/${lap.car}`;
    const prev = mejores.get(clave);
    if (prev === undefined || lap.ms < prev) mejores.set(clave, lap.ms);
  }

  for (const lap of filas) {
    const btn = h('button',
      {
        type: 'button',
        class: 'button',
        'aria-label': `Eliminar la vuelta de ${formatLapTime(lap.ms)} en `
          + `${nombreCircuito.get(lap.circuit) || lap.circuit} del ${fechaLocal(lap.date)}`
      },
      'Eliminar');
    btn.addEventListener('click', () => {
      const tr = btn.closest('tr');
      const indice = tr ? tr.sectionRowIndex : -1;
      deleteLap(lap.id);
      ui.showStatus('Vuelta eliminada.');
      renderVueltas();
      renderResumen();
      enfocarTrasBorrar(indice);
    });
    const esMejor = mejores.get(`${lap.circuit}/${lap.car}`) === lap.ms;
    // M-6: atajo a la comparación de ese circuito. El enlace solo se construye
    // si el id de la vuelta está en el índice ya cargado (lista blanca) y el
    // circuito tiene referencias: en la ficha, el comparador se oculta cuando
    // no las hay (N-1 de ux-10).
    const urlRef = ui.hrefReferencias(lap.circuit, idsCircuito, ref);
    const acciones = [];
    if (urlRef) acciones.push(h('a', { href: urlRef }, 'Ver referencias'), ' ');
    acciones.push(btn);
    tbody.append(h('tr', { class: esMejor ? 'is-best' : null },
      h('td', {}, nombreCircuito.get(lap.circuit) || lap.circuit),
      h('td', {}, nombreCoche.get(lap.car) || lap.car),
      h('td', { class: 'time' }, formatLapTime(lap.ms)),
      h('td', {}, fechaLocal(lap.date)),
      h('td', {}, lap.note),
      h('td', {}, ...acciones)));
  }
  setVacio(filas.length === 0);
  actualizarBorrado(filas.length);
}

function textoNivel(lap) {
  const entry = ref ? findEntry(ref, lap.circuit, lap.car) : null;
  if (!entry) return 'sin tiempos de referencia para esta combinación';
  const cmp = compareLap(lap.ms, entry);
  if (!cmp.level) return 'más lenta que todas las referencias';
  const partes = [];
  if (cmp.level.license) partes.push(`licencia ${cmp.level.license}`);
  if (cmp.level.division) partes.push(`división ${cmp.level.division}`);
  return `a ritmo de ${partes.join(' y de ')}`;
}

function renderResumen() {
  const cont = document.getElementById('resumen-nivel');
  clear(cont);
  const data = loadUserData();
  if (data.laps.length === 0) {
    cont.append(
      h('p', { class: 'state-empty' },
        'Cuando guardes vueltas, aquí verás a qué nivel corresponden frente a los tiempos de referencia de su circuito y coche.'));
    return;
  }
  // Mejor vuelta por circuito y coche.
  const mejores = new Map();
  for (const lap of data.laps) {
    const clave = `${lap.circuit}/${lap.car}`;
    const prev = mejores.get(clave);
    if (!prev || lap.ms < prev.ms) mejores.set(clave, lap);
  }
  const items = [];
  for (const lap of mejores.values()) {
    const texto = `${nombreCircuito.get(lap.circuit) || lap.circuit}, `
      + `${nombreCoche.get(lap.car) || lap.car}: mejor ${formatLapTime(lap.ms)}, ${textoNivel(lap)}`;
    // N-1: sin referencias para el circuito no hay enlace al comparador.
    const urlRef = ui.hrefReferencias(lap.circuit, idsCircuito, ref);
    items.push(h('li', {},
      texto,
      urlRef ? ' ' : null,
      urlRef ? h('a', { href: urlRef }, 'Ver referencias') : null));
  }
  cont.append(h('p', {}, 'Nivel de tu mejor vuelta por circuito y coche:'));
  cont.append(h('ul', { class: 'tip-list', role: 'list' }, items));
}

// En modo tarjetas (menos de 40 rem) la tabla no desplaza: el contenedor
// no debe quedar enfocable sin hacer nada (ux-3 §3.5). Con anchura normal
// recupera el tabindex del rol de región desplazable.
function prepararTabindexTabla() {
  const marco = document.querySelector('.table-scroll--laps');
  if (!marco) return;
  const mqTarjetas = window.matchMedia('(max-width: 39.99rem)');
  const aplicar = () => {
    if (mqTarjetas.matches) marco.removeAttribute('tabindex');
    else marco.setAttribute('tabindex', '0');
  };
  aplicar();
  if (typeof mqTarjetas.addEventListener === 'function') {
    mqTarjetas.addEventListener('change', aplicar);
  } else {
    window.addEventListener('resize', aplicar);
  }
}

// Tras borrarlo todo, el foco vuelve a un sitio útil (el formulario de
// alta), no al vacío.
function devolverFoco() {
  const circuito = document.getElementById('v-circuito');
  if (circuito && !circuito.disabled) {
    circuito.focus();
    return;
  }
  const contenido = document.getElementById('contenido');
  if (contenido) contenido.focus();
}

function prepararBorrado() {
  const dialog = document.getElementById('confirmar-borrado');
  const btn = document.getElementById('borrar-todo');
  if (!dialog || !btn) return;
  // El HTML usa command/commandfor; si el navegador no lo soporta, fallback.
  if (!('commandFor' in HTMLButtonElement.prototype)) {
    btn.addEventListener('click', () => {
      try {
        dialog.showModal();
      } catch {
        ui.showStatus('No se ha podido abrir el diálogo de confirmación.', 'error');
      }
    });
  }
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'confirm') {
      clearAll();
      renderVueltas();
      renderResumen();
      ui.showStatus('Se han borrado todas las vueltas guardadas.');
      devolverFoco();
    }
  });
}

async function main() {
  ui.showStatus('Cargando tus tiempos…', 'loading');
  await cargarDatos();
  if (datosOk) ui.showStatus('');
  prepararSelects();
  const fecha = document.getElementById('v-fecha');
  if (fecha) fecha.value = ui.todayIso();
  prepararAlias();
  prepararFormularioVuelta();
  prepararTabindexTabla();
  renderVueltas();
  renderResumen();
  prepararBorrado();
}

main();
