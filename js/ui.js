// Cosas compartidas por todas las páginas: menú activo, estado en #estado,
// aviso junto al formulario, tema claro/oscuro, altura real de la cabecera,
// año del pie y la fecha de hoy en formato AAAA-MM-DD. También arranca los
// efectos de js/effects.js.

import { h } from './dom.js';
import { initEffects } from './effects.js';

// Marca el enlace del menú que apunta a la página actual.
// En las páginas de detalle (circuito.html, coche.html) se respeta el
// aria-current que ya trae el HTML, porque pertenecen a esa sección.
export function markActiveNav() {
  const file = window.location.pathname.split('/').pop() || 'index.html';
  const links = Array.from(document.querySelectorAll('.site-nav a[href]'));
  const activo = links.find((a) => (a.getAttribute('href') || '') === file);
  if (!activo) return;
  for (const a of links) {
    if (a !== activo) a.removeAttribute('aria-current');
  }
  activo.setAttribute('aria-current', 'page');
  // B5: en pantallas estrechas el menú es una fila con scroll horizontal y el
  // enlace activo puede quedar fuera de la vista. Se lleva al centro de la
  // fila sin mover el scroll vertical de la página (block: nearest) y sin
  // animación si se prefiere menos movimiento.
  const fila = activo.closest('ul');
  if (fila && fila.scrollWidth > fila.clientWidth + 1
      && typeof activo.scrollIntoView === 'function') {
    activo.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: movimientoReducido() ? 'auto' : 'smooth'
    });
  }
}

// Muestra un mensaje en #estado. kind: 'error', 'empty', 'loading' u otro.
// La región vive siempre en el árbol (role="status"): sin mensaje no se
// oculta con hidden, solo se vacía el texto y se añade .visually-hidden,
// para que los lectores de pantalla anuncien los cambios de forma fiable.
// Con opciones.oculto el mismo texto ya se está mostrando en el cuerpo de
// la página (una sola vez visible): la región se queda oculta a la vista y
// solo la anuncia el lector de pantalla.
export function showStatus(msg, kind = '', opciones = {}) {
  const el = document.getElementById('estado');
  if (!el) return;
  el.hidden = false;
  if (typeof msg !== 'string' || msg.length === 0) {
    el.textContent = '';
    el.className = 'visually-hidden';
    return;
  }
  if (opciones.oculto === true) {
    el.className = 'visually-hidden';
    el.textContent = msg;
    return;
  }
  if (kind === 'error') el.className = 'state-error';
  else if (kind === 'empty') el.className = 'state-empty';
  else if (kind === 'loading') el.className = 'state-loading';
  else el.className = '';
  el.textContent = msg;
}

// idFromHash(hash, allowedIds): espejo de idFromUrl (data.js) para el
// fragmento de la URL. Devuelve el id que va tras la almohadilla solo si
// cumple la regex de ids y está en la lista blanca; cualquier otra cosa
// (hash crudo, mayúsculas, HTML inyectado, vacío o sin lista), null.
// Nunca se usa el hash crudo: primero se valida, después se busca.
export function idFromHash(hash, allowedIds) {
  if (typeof hash !== 'string' || hash.length < 2 || hash[0] !== '#') return null;
  const id = hash.slice(1);
  if (!/^[a-z0-9-]{1,32}$/.test(id)) return null;
  if (!Array.isArray(allowedIds) || !allowedIds.includes(id)) return null;
  return id;
}

// ¿Hay al menos una entrada de reference-times.json para este circuito? La
// ficha oculta el comparador (#comparar) cuando no la hay (N-1 de ux-10), así
// que el enlace no puede prometer una sección que ya no existe. Los datos se
// tratan como no confiables: si no tienen la forma esperada, no hay enlace.
function circuitoConReferencias(ref, circuitId) {
  if (ref === null || typeof ref !== 'object' || !Array.isArray(ref.entries)) return false;
  return ref.entries.some((entry) => entry !== null && typeof entry === 'object'
    && entry.circuit === circuitId);
}

// Enlace directo a la comparación de un circuito, para «Ver referencias» de
// Mis tiempos (M-6 de ux-6). Solo se construye con un id validado contra la
// lista blanca del índice y la regex de ids: nunca se pega texto de fuera en
// la URL. Sin id válido devuelve null y quien llama no pinta el enlace.
// Con los datos de reference-times (tercer argumento) el enlace solo existe si
// el circuito tiene referencias: en los demás, la ficha oculta el comparador.
// Sin ese argumento se mantiene la comprobación de URL sola (js/tests.js).
export function hrefReferencias(circuitId, allowedIds, ref) {
  if (typeof circuitId !== 'string' || !/^[a-z0-9-]{1,32}$/.test(circuitId)) return null;
  if (!Array.isArray(allowedIds) || !allowedIds.includes(circuitId)) return null;
  if (ref !== undefined && !circuitoConReferencias(ref, circuitId)) return null;
  return `circuito.html?id=${circuitId}#comparar`;
}

// Coche que se preselecciona en la ficha de un circuito (M-6 de ux-6): el del
// parámetro ?car= si es válido y está entre los disponibles, después el de tu
// mejor vuelta guardada en ese circuito, y si no el primero. Devuelve '' si no
// hay ninguno.
export function elegirCocheInicial(idsDisponibles, paramCar, carDeTuMejor) {
  const lista = Array.isArray(idsDisponibles) ? idsDisponibles : [];
  if (typeof paramCar === 'string' && lista.includes(paramCar)) return paramCar;
  if (typeof carDeTuMejor === 'string' && lista.includes(carDeTuMejor)) return carDeTuMejor;
  return lista.length > 0 ? lista[0] : '';
}

// M3: el mismo mensaje que va a #estado se muestra también junto al
// formulario que lo provoca (un <p> creado con h()), porque #estado vive bajo
// el <h1> y queda fuera de la vista al enviar desde el final de la página.
// El <p> es solo visual (sin role="status"): la región viva es #estado y así
// el lector de pantalla no oye el mismo aviso dos veces. kind: 'error' u otro.
const avisosFormulario = new Map();

export function showFormStatus(idForm, texto, kind = '') {
  const form = document.getElementById(idForm);
  if (!form) return;
  let p = avisosFormulario.get(idForm);
  if (!p) {
    p = h('p');
    form.after(p);
    avisosFormulario.set(idForm, p);
  }
  p.className = kind === 'error' ? 'state-error' : '';
  p.textContent = typeof texto === 'string' ? texto : '';
}

// Año del pie.
export function setFooterYear() {
  const el = document.getElementById('anio') || document.querySelector('[data-year]');
  if (el) el.textContent = String(new Date().getFullYear());
}

// Fecha local de hoy en AAAA-MM-DD.
export function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Tema claro y oscuro (CONTRATO §4): oscuro por defecto, sin depender del
// sistema. La elección se guarda en localStorage (solo "light" o "dark";
// cualquier otra cosa cuenta como oscuro) y el botón #tema alterna.
// js/tema.js (script clásico del <head>) ya habrá aplicado el tema guardado
// antes del primer pintado; initTheme lo relee solo para mantener
// aria-pressed. El nombre del botón es FIJO, «Modo claro»: el estado va en
// aria-pressed (patrón de botón conmutador), nunca en el texto.
const TEMA_KEY = 'irapp:tema';

function aplicarTema(tema) {
  const claro = tema === 'light';
  if (claro) document.documentElement.setAttribute('data-theme', 'light');
  else document.documentElement.removeAttribute('data-theme');
  const btn = document.getElementById('tema');
  if (!btn) return;
  btn.setAttribute('aria-pressed', claro ? 'true' : 'false');
}

function leerTema() {
  let valor = null;
  try {
    valor = window.localStorage.getItem(TEMA_KEY);
  } catch {
    valor = null;
  }
  return valor === 'light' ? 'light' : 'dark';
}

function guardarTema(tema) {
  try {
    window.localStorage.setItem(TEMA_KEY, tema);
  } catch {
    /* sin almacenamiento: la elección no se guarda, pero el tema cambia */
  }
}

export function initTheme() {
  aplicarTema(leerTema());
  const btn = document.getElementById('tema');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const nuevo = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    guardarTema(nuevo);
    aplicarTema(nuevo);
  });
}

// M16: la cabecera puede crecer (menú a dos filas, texto ampliado, botón de
// tema) y el offset fijo del CSS se queda corto. Se mide su altura real y
// se publica como --size-header-offset con CSSOM (setProperty), que la CSP
// con trusted-types 'none' permite. El ResizeObserver cubre cambios de
// ancho, de zoom y la carga de la fuente.
function medirCabecera() {
  const cab = document.querySelector('.site-header');
  if (!cab) return;
  const aplicar = () => {
    const alto = cab.offsetHeight;
    if (Number.isFinite(alto) && alto > 0) {
      document.documentElement.style.setProperty('--size-header-offset', `${alto}px`);
    }
  };
  aplicar();
  if (typeof ResizeObserver === 'function') {
    const observador = new ResizeObserver(aplicar);
    observador.observe(cab);
  } else {
    window.addEventListener('resize', aplicar);
  }
}

// Arranque común de página.
export function init() {
  // Los efectos van primero: el titular «decodificado» empieza cuanto antes.
  initEffects();
  markActiveNav();
  initTheme();
  setFooterYear();
  medirCabecera();
}

// ---------- transición tarjeta → cabecera entre páginas ----------

// Nombre de view-transition para el morph. El id ya viene validado con
// ^[a-z0-9-]{1,32}$; el prefijo «card-» lo convierte en un custom-ident
// válido aunque empiece por dígito. Sin id válido no hay nombre.
export function nombreTransicion(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id)) return '';
  return `card-${id}`;
}

function movimientoReducido() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function urlDe(valor) {
  if (typeof valor !== 'string' || valor === '') return null;
  try {
    return new URL(valor, window.location.href);
  } catch {
    return null;
  }
}

function archivoDeUrl(valor) {
  const url = urlDe(valor);
  if (!url) return '';
  return url.pathname.split('/').pop() || '';
}

function idDeUrl(valor) {
  const url = urlDe(valor);
  if (!url) return null;
  const id = url.searchParams.get('id');
  return typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id) ? id : null;
}

function archivoActual() {
  return window.location.pathname.split('/').pop() || 'index.html';
}

// Retira el nombre temporal al terminar la transición (o al saltarse). Si no
// se limpia, el nombre queda pegado y entorpece la siguiente navegación y el
// bfcache.
function limpiarAlAcabar(vt, limpiar) {
  const fin = vt && vt.finished;
  if (fin && typeof fin.then === 'function' && typeof fin.catch === 'function') {
    fin.catch(() => {}).then(limpiar);
    return;
  }
  limpiar();
}

// Página de lista: en pageswap, la tarjeta pulsada recibe el nombre compartido
// con el h1 de la ficha. Solo actúa con pageswap y sin movimiento reducido; si
// no, la navegación sigue exactamente igual.
export function initMorphTarjeta(contenedor, archivo) {
  if (!(contenedor instanceof Element) || typeof archivo !== 'string') return;
  if (!('onpageswap' in window) || movimientoReducido()) return;

  let pulsada = null;

  contenedor.addEventListener('click', (ev) => {
    const objetivo = ev.target instanceof Element ? ev.target : null;
    if (!objetivo) return;
    const enlace = objetivo.closest('a[href]');
    if (!(enlace instanceof Element) || !contenedor.contains(enlace)) return;
    const tarjeta = enlace.closest('.card');
    if (!(tarjeta instanceof Element)) return;
    const href = enlace.getAttribute('href');
    if (archivoDeUrl(href) !== archivo) return;
    const id = idDeUrl(href);
    if (!id) return;
    // Si vuelve de una navegación anterior (bfcache), la tarjeta anterior no
    // puede quedarse con el nombre temporal pegado.
    if (pulsada && pulsada.tarjeta !== tarjeta) pulsada.tarjeta.style.viewTransitionName = '';
    pulsada = { tarjeta, id };
  });

  window.addEventListener('pageswap', (ev) => {
    if (!pulsada) return;
    const vt = ev.viewTransition;
    if (!vt) return;
    // Si el navegador expone el destino, se comprueba que es la ficha de esa
    // misma tarjeta; si no, basta con el clic guardado.
    const activacion = ev.activation
      || (window.navigation && window.navigation.activation);
    const entrada = activacion && activacion.entry;
    if (entrada && typeof entrada.url === 'string') {
      if (archivoDeUrl(entrada.url) !== archivo || idDeUrl(entrada.url) !== pulsada.id) return;
    }
    const nombre = nombreTransicion(pulsada.id);
    if (!nombre) return;
    const tarjeta = pulsada.tarjeta;
    tarjeta.style.viewTransitionName = nombre;
    limpiarAlAcabar(vt, () => {
      tarjeta.style.viewTransitionName = '';
    });
  });

  // Si la página vuelve del bfcache con el nombre aún pegado (la transición
  // se congeló antes de terminar), se retira al restaurarla.
  window.addEventListener('pageshow', (ev) => {
    if (!ev.persisted || !pulsada) return;
    pulsada.tarjeta.style.viewTransitionName = '';
    pulsada = null;
  });
}

// Página de detalle: en pagereveal, el h1 recibe el mismo nombre que la
// tarjeta de origen. Se usa navigation.activation.from/entry para saber de
// dónde se viene y a qué ficha se llega. De nuevo, sin pagereveal o con
// movimiento reducido no se toca nada.
export function initMorphCabecera(titulo, archivoOrigen) {
  if (!(titulo instanceof Element) || typeof archivoOrigen !== 'string') return;
  if (!('onpagereveal' in window) || movimientoReducido()) return;

  window.addEventListener('pagereveal', (ev) => {
    const vt = ev.viewTransition;
    if (!vt) return;
    const activacion = ev.activation
      || (window.navigation && window.navigation.activation);
    const desde = activacion && activacion.from;
    const hasta = activacion && activacion.entry;
    if (!desde || !hasta) return;
    if (archivoDeUrl(desde.url) !== archivoOrigen) return;
    if (archivoDeUrl(hasta.url) !== archivoActual()) return;
    const id = idDeUrl(hasta.url);
    if (!id) return;
    const nombre = nombreTransicion(id);
    if (!nombre) return;
    titulo.style.viewTransitionName = nombre;
    limpiarAlAcabar(vt, () => {
      titulo.style.viewTransitionName = '';
    });
  });

  // Misma red de seguridad que en la lista: al restaurar desde el bfcache,
  // el h1 no puede quedarse con un nombre temporal.
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) titulo.style.viewTransitionName = '';
  });
}
