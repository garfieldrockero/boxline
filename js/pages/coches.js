// coches.html: tarjetas de coche con enlace a coche.html?id=…
// v2 (CONTRATO §1, «Coches v2»): la lista sale del índice de ~187 coches, con
// buscador, filtro por categoría y recuento. Ronda ux-9: las tarjetas se crean
// una sola vez, se filtran con hidden y se reordenan moviendo sus nodos.

import { h } from '../dom.js';
import { loadCars, loadGlossary, DataError, CAR_CATEGORIES, CAR_SILHOUETTES } from '../data.js';
import { normaliza, coincide, crearAnunciador } from '../list-tools.js';
import { richText } from '../glossary.js';
import * as ui from '../ui.js';

ui.init();
ui.initMorphTarjeta(document.getElementById('lista-coches'), 'coche.html');

// Nombres de categoría en pantalla (CONTRATO §3, «Coches v2»). Se usa el
// nombre en castellano, nunca el valor crudo del JSON.
const CATEGORIA = {
  sports: 'Deportivos de serie',
  touring: 'Turismos',
  gt4: 'GT4',
  gt3: 'GT3',
  gte: 'GTE y GT clásicos',
  prototype: 'Prototipos',
  formula: 'Fórmulas',
  oval: 'Óvalo',
  dirt: 'Tierra',
  rallycross: 'Rallycross',
  offroad: 'Todoterreno'
};

const TRACCION = {
  RWD: 'Tracción trasera',
  FWD: 'Tracción delantera',
  AWD: 'Tracción integral'
};

// Controles opcionales que añade web-ui encima de la lista. Si alguno falta,
// la página funciona como antes: sin buscar y sin filtrar.
const buscador = document.getElementById('buscar-coche');
const filtro = document.getElementById('filtro-categoria');
const cuenta = document.getElementById('cuenta-coches');

const MAX_TEXTO = 40;
const collator = new Intl.Collator('es', { sensitivity: 'base' });

// El índice ya validado; se guarda para filtrar y reordenar sin volver a
// pedirlo. El glosario se guarda para richText.
let coches = [];
let glosario = null;
// Cada tarjeta se crea una vez: id del coche → <li>.
const tarjetas = new Map();
// Estado vacío reutilizable (texto y botón «Quitar los filtros»).
let estadoVacio = null;
// Última secuencia visible: si no cambia, no se mueven nodos.
let firmaVisible = null;
// Anuncio de la lista (role="status"); no hace nada si web-ui aún no lo ha
// añadido.
let anunciar = () => {};

// Pertenencia válida tanto si data.js exporta una lista, un Set o un objeto
// con las claves. Cualquier otra cosa cuenta como «no está».
function contiene(lista, valor) {
  if (typeof valor !== 'string' || valor === '') return false;
  if (Array.isArray(lista)) return lista.includes(valor);
  if (lista instanceof Set) return lista.has(valor);
  if (lista !== null && typeof lista === 'object') {
    return Object.prototype.hasOwnProperty.call(lista, valor);
  }
  return false;
}

// Nombre de la categoría en castellano; si llegara un valor fuera de la tabla,
// se muestra tal cual (nunca un literal «undefined»).
function categoriaDePantalla(valor) {
  if (typeof valor !== 'string' || valor === '') return '';
  if (Object.prototype.hasOwnProperty.call(CATEGORIA, valor)) return CATEGORIA[valor];
  return valor;
}

// Silueta propia del coche: solo si el valor está en la lista del contrato.
function silueta(car) {
  const valor = typeof car.silhouette === 'string' ? car.silhouette : '';
  if (!contiene(CAR_SILHOUETTES, valor)) return null;
  return h('span', { class: `car-silhouette car-silhouette--${valor}`, 'aria-hidden': 'true' });
}

// Cifra en formato español. El data-count guarda el número crudo para que
// js/effects.js lo cuente desde 0 y restaure el texto ya formateado.
function formato(valor) {
  return typeof valor === 'number' && Number.isFinite(valor)
    ? valor.toLocaleString('es-ES')
    : String(valor);
}

function cifra(valor) {
  return h('span', { 'data-count': String(valor) }, formato(valor));
}

function tarjeta(car) {
  return h('li', { class: 'card card--car' },
    silueta(car),
    h('h3', {}, car.name),
    // La categoría en frase; la licencia, en chip (diseno-1 §5.4).
    h('p', { class: 'card-meta' }, categoriaDePantalla(car.category)),
    h('p', {}, richText(car.summary, glosario)),
    h('p', {},
      h('span', { class: 'chip' }, `Licencia mínima ${car.license}`),
      ' ',
      h('span', { class: 'chip' }, h('span', {}, cifra(car.powerHp), ' cv')),
      ' ',
      h('span', { class: 'chip' }, h('span', {}, cifra(car.weightKg), ' kg')),
      ' ',
      h('span', { class: 'chip' }, TRACCION[car.drivetrain] || car.drivetrain)),
    // El CTA dice su destino: cientos de «Ver ficha y consejos» iguales no se
    // distinguen en la lista de enlaces de un lector de pantalla.
    h('a',
      {
        class: 'card-cta',
        href: `coche.html?id=${car.id}`,
        'aria-label': `Ver ficha y consejos de ${car.name}`
      },
      'Ver ficha y consejos'));
}

// Texto del buscador ya recortado y con el tope de longitud aplicado, tanto si
// el maxlength del HTML llega como si el valor se cambia por otra vía.
function textoBusqueda() {
  if (!buscador) return '';
  const bruto = typeof buscador.value === 'string' ? buscador.value : '';
  return bruto.slice(0, MAX_TEXTO).trim();
}

// Categoría del filtro: solo un valor de la lista del contrato filtra; «» y
// cualquier valor desconocido significan «todas».
function categoriaFiltro() {
  if (!filtro) return '';
  const valor = typeof filtro.value === 'string' ? filtro.value : '';
  return contiene(CAR_CATEGORIES, valor) ? valor : '';
}

// El buscador compara el nombre y el nombre de la categoría en pantalla.
function camposDe(car) {
  const campos = [];
  if (typeof car.name === 'string') campos.push(car.name);
  const categoria = categoriaDePantalla(car.category);
  if (categoria !== '') campos.push(categoria);
  return campos;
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

function textoVacio(texto, categoria) {
  const nombre = categoria !== '' ? categoriaDePantalla(categoria) : '';
  if (categoria !== '' && texto !== '') {
    return `No hay coches de la categoría «${nombre}» que coincidan con «${texto}».`;
  }
  if (categoria !== '') return `No hay coches de la categoría «${nombre}».`;
  if (texto !== '') return `Ningún coche coincide con «${texto}».`;
  return 'No hay coches que mostrar.';
}

function mensajeAnuncio(visibles, texto, categoria) {
  if (visibles === 0) return textoVacio(texto, categoria);
  const nombre = categoria !== '' ? categoriaDePantalla(categoria) : '';
  let parte = '';
  if (categoria !== '' && texto !== '') {
    parte = `${visibles} de ${coches.length} coches de la categoría «${nombre}» para «${texto}»`;
  } else if (categoria !== '') {
    parte = `${visibles} de ${coches.length} coches de la categoría «${nombre}»`;
  } else if (texto !== '') {
    parte = `${visibles} de ${coches.length} coches para «${texto}»`;
  } else {
    parte = visibles === 1 ? '1 coche' : `${visibles} coches`;
  }
  return `${parte}.`;
}

function quitarFiltros() {
  if (buscador) buscador.value = '';
  if (filtro) filtro.value = '';
  pintaLista('limpiar');
  if (buscador) buscador.focus();
}

// Estado vacío del filtro: texto con el criterio activo y una salida por
// botón, que limpia buscador y categoría y repinta (M-7 de ux-9).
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
  const lista = document.getElementById('lista-coches');
  if (!lista || coches.length === 0) return;

  const texto = textoBusqueda();
  const consulta = normaliza(texto);
  const categoria = categoriaFiltro();

  const visibles = [];
  for (const car of coches) {
    const li = tarjetas.get(car.id);
    if (!li) continue;
    const visible = coincide(camposDe(car), consulta)
      && (categoria === '' || car.category === categoria);
    li.hidden = !visible;
    if (visible) visibles.push(car);
  }
  // Orden por nombre (Intl.Collator('es')), con el id como desempate estable.
  visibles.sort((a, b) => (
    collator.compare(a.name, b.name) || collator.compare(a.id, b.id)
  ));

  // Solo se mueven nodos si cambia la lista visible o su orden (M-2 de ux-9).
  const firma = visibles.map((c) => c.id).join('|');
  if (firma !== firmaVisible) {
    firmaVisible = firma;
    for (const car of visibles) {
      const li = tarjetas.get(car.id);
      if (li) moverAlFinal(lista, li);
    }
  }

  if (estadoVacio) {
    if (visibles.length === 0) {
      estadoVacio.mensaje.textContent = textoVacio(texto, categoria);
      estadoVacio.li.hidden = false;
      moverAlFinal(lista, estadoVacio.li);
    } else {
      estadoVacio.li.hidden = true;
    }
  }

  if (cuenta) {
    const filtrando = consulta !== '' || categoria !== '';
    cuenta.textContent = filtrando
      ? `${visibles.length} de ${coches.length} coches`
      : (visibles.length === 1 ? '1 coche' : `${visibles.length} coches`);
  }

  // El anuncio va por la única región role="status" de la página y con
  // retardo: no se solapa con el eco de las letras (M-1 de ux-9).
  if (motivo !== 'inicio') {
    anunciar(mensajeAnuncio(visibles.length, texto, categoria));
  }
}

async function main() {
  const lista = document.getElementById('lista-coches');
  if (!lista) return;
  anunciar = crearAnunciador(document.getElementById('estado-lista'));
  lista.replaceChildren(h('li', { class: 'state-loading' }, 'Cargando coches…'));
  ui.showStatus('Cargando los coches…', 'loading');

  // El glosario puede no existir todavía: sin él solo se comprueba la
  // sintaxis de las marcas y richText degrada a texto plano.
  let glossary = null;
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  let data = null;
  try {
    data = await loadCars(glossary);
  } catch (err) {
    const motivo = err instanceof DataError
      ? `Los datos de coches no son válidos: ${err.message}`
      : 'No se han podido cargar los coches.';
    lista.replaceChildren(h('li', { class: 'state-error' }, `${motivo} Recarga la página o inténtalo más tarde.`));
    ui.showStatus(motivo, 'error');
    return;
  }

  ui.showStatus('');
  coches = Array.isArray(data.cars) ? data.cars : [];
  if (coches.length === 0) {
    if (cuenta) cuenta.textContent = '0 coches';
    lista.replaceChildren(
      h('li', { class: 'state-empty' },
        'Todavía no hay coches. En cuanto se publique el primero, aparecerá aquí.'));
    return;
  }

  glosario = glossary;

  // Tarjetas una sola vez. El estado vacío vive al final de la lista y empieza
  // oculto.
  if (!estadoVacio) estadoVacio = crearEstadoVacio();
  tarjetas.clear();
  const nodos = [];
  for (const car of coches) {
    const li = tarjeta(car);
    tarjetas.set(car.id, li);
    nodos.push(li);
  }
  nodos.push(estadoVacio.li);
  lista.replaceChildren(...nodos);
  firmaVisible = null;

  // Los controles son opcionales: si no están, pintaLista no filtra.
  if (buscador) buscador.addEventListener('input', () => pintaLista('busqueda'));
  if (filtro) filtro.addEventListener('change', () => pintaLista('filtro'));
  pintaLista('inicio');
}

main();
