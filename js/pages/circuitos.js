// circuitos.html: tarjetas de circuito con enlace a circuito.html?id=…
// Ronda ux-9: buscador (nombre, país, trazado, id y nombres cortos), orden por
// lista blanca y recuento. Las tarjetas se crean una sola vez y se filtran con
// hidden y se reordenan moviendo sus nodos (CONTRATO §3).

import { h } from '../dom.js';
import { loadCircuitIndex, loadGlossary, DataError } from '../data.js';
import { normaliza, coincide, crearAnunciador } from '../list-tools.js';
import { sufijoCurvas } from '../corner-label.js';
import * as ui from '../ui.js';

ui.init();
ui.initMorphTarjeta(document.getElementById('lista-circuitos'), 'circuito.html');

// Controles opcionales que añade web-ui encima de la lista. Si alguno falta,
// la página se comporta como antes: sin buscador y sin reordenar.
const buscador = document.getElementById('buscar-circuito');
const selectorOrden = document.getElementById('orden-circuitos');
const cuenta = document.getElementById('cuenta-circuitos');

const MAX_TEXTO = 40;
const ORDENES = new Set(['nombre', 'pais', 'longitud', 'longitud-desc', 'curvas', 'curvas-desc']);
const NOMBRE_ORDEN = {
  nombre: 'nombre',
  pais: 'país',
  longitud: 'longitud, de menor a mayor',
  'longitud-desc': 'longitud, de mayor a menor',
  curvas: 'curvas, de menor a mayor',
  'curvas-desc': 'curvas, de mayor a menor'
};
const collator = new Intl.Collator('es', { sensitivity: 'base' });

// El índice ya validado; se guarda para filtrar y ordenar sin volver a pedirlo.
let circuitos = [];
// Cada tarjeta se crea una vez: id del circuito → <li>.
const tarjetas = new Map();
// Estado vacío reutilizable (texto y botón «Quitar los filtros»).
let estadoVacio = null;
// Última secuencia visible: si no cambia, no se mueven nodos.
let firmaVisible = null;
// Anuncio de la lista (role="status"); no hace nada si web-ui aún no lo ha
// añadido.
let anunciar = () => {};

function km(n) {
  return n.toLocaleString('es-ES', { maximumFractionDigits: 3 });
}

// Cifra que js/effects.js cuenta desde 0 al entrar en la vista. El span lleva
// solo el número (data-count guarda el valor sin formato) y conserva el texto
// ya formateado por la página.
function cifra(valor, texto = String(valor)) {
  return h('span', { 'data-count': String(valor) }, texto);
}

function tarjeta(circuit) {
  // Solo los datos del índice (id, nombre, país, trazado, longitud, curvas y
  // sentido): la lista no descarga los ficheros de cada circuito.
  return h('li', { class: 'card card--circuit' },
    h('h3', {}, circuit.name),
    // Un solo dato, en frase; el resto va en chips (diseno-1 §5.4).
    h('p', { class: 'card-meta' },
      `${circuit.country}, `,
      cifra(circuit.lengthKm, km(circuit.lengthKm)),
      ' km'),
    h('p', {},
      h('span', { class: 'chip' }, circuit.layout),
      ' ',
      h('span', { class: 'chip' }, circuit.direction === 'cw' ? 'Sentido horario' : 'Sentido antihorario'),
      ' ',
      // El chip es un solo elemento flex: número y sufijo van juntos dentro
      // del mismo span para no meter un hueco extra entre ambos. «turns» es
      // el número de curvas documentadas en la guía, no el oficial (ux-9, M-4);
      // en los óvalos son zonas de curva (ux-12, B-7).
      h('span', { class: 'chip' },
        h('span', {}, cifra(circuit.turns), sufijoCurvas(circuit.turns, circuit.layout)))),
    // El CTA dice su destino: decenas de «Ver trazada y curvas» iguales no se
    // distinguen en la lista de enlaces de un lector de pantalla. El trazado
    // desambigua los circuitos que comparten nombre (ux-12, M-6).
    h('a',
      {
        class: 'card-cta',
        href: `circuito.html?id=${circuit.id}`,
        'aria-label': `Ver trazada y curvas de ${circuit.name} (${circuit.layout})`
      },
      'Ver trazada y curvas'));
}

// Texto del buscador ya recortado y con el tope de longitud aplicado, tanto si
// el maxlength del HTML llega como si el valor se cambia por otra vía.
function textoBusqueda() {
  if (!buscador) return '';
  const bruto = typeof buscador.value === 'string' ? buscador.value : '';
  return bruto.slice(0, MAX_TEXTO).trim();
}

// Campos por los que busca la lista: nombre, país, trazado, id con guiones
// como espacios («brands-hatch-gp» → «brands hatch gp») y los nombres cortos
// opcionales del índice (A-1 de ux-9). Los aliases solo cuentan si son una
// lista de textos.
function camposDe(circuit) {
  const campos = [];
  if (typeof circuit.name === 'string') campos.push(circuit.name);
  if (typeof circuit.country === 'string') campos.push(circuit.country);
  if (typeof circuit.layout === 'string') campos.push(circuit.layout);
  if (typeof circuit.id === 'string') campos.push(circuit.id.replace(/-/g, ' '));
  if (Array.isArray(circuit.aliases)) {
    for (const alias of circuit.aliases) {
      if (typeof alias === 'string' && alias !== '') campos.push(alias);
    }
  }
  return campos;
}

function numero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : 0;
}

// Comparadores de la lista blanca. Los empates van por nombre (y por id como
// último recurso, para que el orden sea estable).
function comparador(orden) {
  if (orden === 'pais') {
    return (a, b) => collator.compare(a.country, b.country)
      || collator.compare(a.name, b.name)
      || collator.compare(a.id, b.id);
  }
  if (orden === 'longitud' || orden === 'longitud-desc') {
    const signo = orden === 'longitud-desc' ? -1 : 1;
    return (a, b) => signo * (numero(a.lengthKm) - numero(b.lengthKm))
      || collator.compare(a.name, b.name)
      || collator.compare(a.id, b.id);
  }
  if (orden === 'curvas' || orden === 'curvas-desc') {
    const signo = orden === 'curvas-desc' ? -1 : 1;
    return (a, b) => signo * (numero(a.turns) - numero(b.turns))
      || collator.compare(a.name, b.name)
      || collator.compare(a.id, b.id);
  }
  return (a, b) => collator.compare(a.name, b.name)
    || collator.compare(a.id, b.id);
}

function ordenElegido() {
  const valor = selectorOrden && typeof selectorOrden.value === 'string' ? selectorOrden.value : '';
  return ORDENES.has(valor) ? valor : 'nombre';
}

// Mueve el nodo al final de la lista conservando su identidad. moveBefore
// mantiene el estado de los nodos (foco, view transitions); si el navegador
// no lo trae, append hace lo mismo.
function moverAlFinal(padre, nodo) {
  if (typeof padre.moveBefore === 'function') {
    padre.moveBefore(nodo, null);
  } else {
    padre.append(nodo);
  }
}

function textoVacio(texto) {
  if (texto === '') return 'No hay circuitos que mostrar.';
  return `Ningún circuito coincide con «${texto}».`;
}

function mensajeAnuncio(visibles, texto, orden, motivo) {
  if (visibles === 0) return textoVacio(texto);
  const partes = [];
  if (texto !== '') {
    partes.push(`${visibles} de ${circuitos.length} circuitos para «${texto}»`);
  } else {
    partes.push(visibles === 1 ? '1 circuito' : `${visibles} circuitos`);
  }
  if (motivo === 'orden') partes.push(`ordenados por ${NOMBRE_ORDEN[orden]}`);
  return `${partes.join(', ')}.`;
}

// Tras «Quitar los filtros» hay que devolver el foco, porque el botón que lo
// tenía se oculta. Con ratón o trackpad (pointer: fine) vuelve al buscador;
// con un toque, al título de la lista con tabindex -1, porque enfocar el
// buscador abriría el teclado y taparía los resultados recién mostrados
// (N-7 de ux-10). matchMedia puede no existir: entonces se elige el título.
function enfocarTrasQuitarFiltros() {
  const punteroFino = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: fine)').matches;
  if (punteroFino && buscador instanceof HTMLElement) {
    buscador.focus();
    return;
  }
  const lista = document.getElementById('lista-circuitos');
  const seccion = lista instanceof Element ? lista.closest('section') : null;
  const titulo = seccion instanceof Element ? seccion.querySelector('h2') : null;
  if (titulo instanceof HTMLElement) {
    titulo.setAttribute('tabindex', '-1');
    titulo.focus();
  }
}

function quitarFiltros() {
  if (buscador) buscador.value = '';
  pintaLista('limpiar');
  enfocarTrasQuitarFiltros();
}

// Estado vacío del filtro: texto con el criterio activo y una salida por
// botón, que limpia la búsqueda y repinta (M-7 de ux-9).
function crearEstadoVacio() {
  const mensaje = h('p', {}, '');
  const boton = h('button',
    {
      type: 'button',
      class: 'button button--ghost',
      'data-accion': 'quitar-filtros'
    },
    'Quitar los filtros');
  boton.addEventListener('click', quitarFiltros);
  return { li: h('li', { class: 'state-empty', hidden: true }, mensaje, boton), mensaje };
}

// Pinta la lista a partir del estado actual de los controles. Las tarjetas no
// se recrean: se muestra u oculta cada una y se mueven los nodos existentes.
// También actualiza el recuento y el anuncio.
function pintaLista(motivo = 'inicio') {
  const lista = document.getElementById('lista-circuitos');
  if (!lista || circuitos.length === 0) return;

  const texto = textoBusqueda();
  const consulta = normaliza(texto);
  const orden = ordenElegido();

  const visibles = [];
  for (const circuito of circuitos) {
    const li = tarjetas.get(circuito.id);
    if (!li) continue;
    const visible = coincide(camposDe(circuito), consulta);
    li.hidden = !visible;
    if (visible) visibles.push(circuito);
  }
  visibles.sort(comparador(orden));

  // Solo se mueven nodos si cambia la lista visible o su orden (M-2 de ux-9).
  const firma = visibles.map((c) => c.id).join('|');
  if (firma !== firmaVisible) {
    firmaVisible = firma;
    for (const circuito of visibles) {
      const li = tarjetas.get(circuito.id);
      if (li) moverAlFinal(lista, li);
    }
  }

  if (estadoVacio) {
    if (visibles.length === 0) {
      estadoVacio.mensaje.textContent = textoVacio(texto);
      estadoVacio.li.hidden = false;
      moverAlFinal(lista, estadoVacio.li);
    } else {
      estadoVacio.li.hidden = true;
    }
  }

  if (cuenta) {
    cuenta.textContent = consulta === ''
      ? (visibles.length === 1 ? '1 circuito' : `${visibles.length} circuitos`)
      : `${visibles.length} de ${circuitos.length} circuitos`;
  }

  // El anuncio va por la única región role="status" de la página y con
  // retardo: no se solapa con el eco de las letras (M-1 de ux-9).
  if (motivo !== 'inicio') {
    anunciar(mensajeAnuncio(visibles.length, texto, orden, motivo));
  }
}

async function main() {
  const lista = document.getElementById('lista-circuitos');
  if (!lista) return;
  anunciar = crearAnunciador(document.getElementById('estado-lista'));
  lista.replaceChildren(h('li', { class: 'state-loading' }, 'Cargando circuitos…'));
  ui.showStatus('Cargando los circuitos…', 'loading');

  // El glosario puede no existir todavía. El índice v3 no lleva marcas de
  // glosario; con el formato v2 de siempre solo se comprueba la sintaxis si
  // falta, igual que antes.
  let glossary = null;
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  let data = null;
  try {
    data = await loadCircuitIndex(glossary);
  } catch (err) {
    const motivo = err instanceof DataError
      ? `Los datos de circuitos no son válidos: ${err.message}`
      : 'No se han podido cargar los circuitos.';
    lista.replaceChildren(h('li', { class: 'state-error' }, `${motivo} Recarga la página o inténtalo más tarde.`));
    // El motivo ya se ve en la lista (una sola vez visible): en #estado
    // queda oculto a la vista y solo lo anuncia el lector de pantalla.
    ui.showStatus(motivo, 'error', { oculto: true });
    return;
  }

  ui.showStatus('');
  circuitos = Array.isArray(data.circuits) ? data.circuits : [];
  if (circuitos.length === 0) {
    if (cuenta) cuenta.textContent = '0 circuitos';
    lista.replaceChildren(
      h('li', { class: 'state-empty' },
        'Todavía no hay circuitos. En cuanto se publique el primero, aparecerá aquí.'));
    return;
  }

  // Tarjetas una sola vez. El estado vacío vive al final de la lista y empieza
  // oculto.
  if (!estadoVacio) estadoVacio = crearEstadoVacio();
  tarjetas.clear();
  const nodos = [];
  for (const circuito of circuitos) {
    const li = tarjeta(circuito);
    tarjetas.set(circuito.id, li);
    nodos.push(li);
  }
  nodos.push(estadoVacio.li);
  lista.replaceChildren(...nodos);
  firmaVisible = null;

  // Los controles son opcionales: si no están, pintaLista no filtra ni ordena.
  if (buscador) buscador.addEventListener('input', () => pintaLista('busqueda'));
  if (selectorOrden) selectorOrden.addEventListener('change', () => pintaLista('orden'));
  pintaLista('inicio');
}

main();
