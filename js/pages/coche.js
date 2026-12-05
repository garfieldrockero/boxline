// coche.html: ficha del coche, rasgos y consejos por grupos.
// v2 (CONTRATO §1, «Coches v2»): el id se valida contra el índice y el coche
// completo (rasgos y consejos) se pide con loadCar(id, glossary).

import { h, clear } from '../dom.js';
import { loadCars, loadCar, loadGlossary, idFromUrl, DataError, CAR_SILHOUETTES } from '../data.js';
import { richText } from '../glossary.js';
import { decodificarTitulo } from '../effects.js';
import * as ui from '../ui.js';

// El h1 de la ficha lo pinta main() con el nombre real del coche: se marca
// para que initEffects() no anime el texto provisional («Coche»).
const tituloPagina = document.getElementById('coche-titulo');
if (tituloPagina instanceof HTMLElement) {
  tituloPagina.setAttribute('data-titulo-dinamico', '');
}

ui.init();
ui.initMorphCabecera(document.getElementById('coche-titulo'), 'coches.html');

// Nombres de categoría en pantalla (CONTRATO §3, «Coches v2»).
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
  RWD: 'Trasera',
  FWD: 'Delantera',
  AWD: 'Integral'
};

const AERO = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta'
};

const GRUPOS_TIPS = [
  ['driving', 'Conducción'],
  ['braking', 'Frenada'],
  ['tyres', 'Neumáticos'],
  ['setup', 'Setup'],
  ['fuel', 'Combustible']
];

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
function formaSilueta(valor) {
  return contiene(CAR_SILHOUETTES, valor) ? valor : '';
}

// Pinta la silueta dentro de #coche-silueta (si web-ui ya lo ha añadido).
// El span va vacío y aria-hidden: lo dibuja el CSS con mask-image.
function pintarSilueta(contenedor, forma) {
  if (!(contenedor instanceof Element)) return;
  clear(contenedor);
  if (forma === '') return;
  contenedor.append(
    h('span', { class: `car-silhouette car-silhouette--${forma}`, 'aria-hidden': 'true' }));
}

function par(termo, valor) {
  return h('div', {}, h('dt', {}, termo), h('dd', {}, valor));
}

// Cifra en formato español. El data-count guarda el número crudo para que
// js/effects.js lo cuente desde 0 y restaure el texto ya formateado.
function formato(valor) {
  return typeof valor === 'number' && Number.isFinite(valor)
    ? valor.toLocaleString('es-ES')
    : String(valor);
}

// Cifra que js/effects.js cuenta desde 0 al entrar en la vista.
function cifra(valor) {
  return h('span', { 'data-count': String(valor) }, formato(valor));
}

// Quita el estado de carga: aria-busy fuera de main y #estado vacío. Se llama
// por todos los caminos, también cuando la ficha no se puede pintar.
function finCarga() {
  const principal = document.querySelector('main');
  if (principal) principal.removeAttribute('aria-busy');
  ui.showStatus('');
}

function noEncontrado() {
  document.title = 'Coche no encontrado · Box Line';
  document.getElementById('coche-titulo').textContent = 'Coche no encontrado';
  const silueta = document.getElementById('coche-silueta');
  if (silueta) clear(silueta);
  const resumen = document.getElementById('coche-resumen');
  clear(resumen);
  resumen.append('Ese coche no existe o el enlace no es correcto. ');
  resumen.append(h('a', { href: 'coches.html' }, 'Volver a la lista de coches'));
  for (const panel of document.querySelectorAll('main .panel, main .car-layout')) {
    panel.hidden = true;
  }
  ui.showStatus('Coche no encontrado. Vuelve a elegir uno desde la página de coches.', 'error');
}

// Error de datos: se ocultan los paneles y queda solo el motivo explicado, no
// una página con «Ficha técnica», «Rasgos» y «Consejos» vacíos.
function mostrarError(err) {
  document.title = 'Error de datos · Box Line';
  const silueta = document.getElementById('coche-silueta');
  if (silueta) clear(silueta);
  const titulo = document.getElementById('coche-titulo');
  if (titulo) titulo.textContent = 'No se han podido cargar los datos';
  const motivo = err instanceof DataError
    ? `Los datos de coches no son válidos: ${err.message}`
    : 'No se han podido cargar los datos.';
  const resumen = document.getElementById('coche-resumen');
  if (resumen) {
    clear(resumen);
    resumen.append(`${motivo} Recarga la página o inténtalo más tarde. `);
    resumen.append(h('a', { href: 'coches.html' }, 'Volver a la lista de coches'));
  }
  for (const panel of document.querySelectorAll('main .panel, main .car-layout')) {
    panel.hidden = true;
  }
  ui.showStatus(`${motivo} Recarga la página o inténtalo más tarde.`, 'error');
}

function pintar(car, glossary, siluetaIndice) {
  document.title = `${car.name} · Box Line`;
  const titulo = document.getElementById('coche-titulo');
  titulo.textContent = car.name;
  decodificarTitulo(titulo);
  const resumen = document.getElementById('coche-resumen');
  clear(resumen);
  resumen.append(richText(car.summary, glossary));

  // La silueta va junto al título si el contenedor existe (CONTRATO §3). Si el
  // coche completo no trae silhouette (v1), se usa la del índice.
  const contSilueta = document.getElementById('coche-silueta');
  if (contSilueta) {
    pintarSilueta(contSilueta, formaSilueta(car.silhouette) || formaSilueta(siluetaIndice));
  }

  // La licencia mínima como chip (diseno-1 §5.4), sin cadena de «·».
  resumen.after(h('p', {},
    h('span', { class: 'chip' }, `Licencia mínima ${car.license}`)));

  const ficha = document.getElementById('coche-ficha');
  clear(ficha);
  ficha.append(
    par('Categoría', categoriaDePantalla(car.category)),
    par('Tracción', `${TRACCION[car.drivetrain] || car.drivetrain} (${car.drivetrain})`),
    par('Potencia', [cifra(car.powerHp), ' cv']),
    par('Peso', [cifra(car.weightKg), ' kg']),
    par('Carga aerodinámica', AERO[car.aero] || car.aero),
    par('ABS', car.abs ? 'Sí' : 'No'),
    par('Control de tracción', car.tc ? 'Sí' : 'No'));

  const rasgos = document.getElementById('coche-rasgos');
  clear(rasgos);
  for (const rasgo of car.traits) {
    // .chip es inline-flex: el fragmento de richText (texto y enlaces
    // mezclados) tiene que ir dentro de un <span> para que el contenido
    // fluya como inline normal y no se pierdan los espacios alrededor de
    // los enlaces del glosario. css/styles.css ya prepara .chip > span.
    rasgos.append(h('li', { class: 'chip' }, h('span', {}, richText(rasgo, glossary))));
  }

  const contTips = document.getElementById('coche-tips');
  clear(contTips);
  for (const [clave, titulo] of GRUPOS_TIPS) {
    const consejos = car.tips[clave].map((tip) => h('li', {}, richText(tip, glossary)));
    contTips.append(
      h('section', {},
        h('h3', { class: 'section-title' }, titulo),
        h('ul', { class: 'tip-list', role: 'list' }, consejos)));
  }
}

async function main() {
  const principal = document.querySelector('main');
  if (principal) principal.setAttribute('aria-busy', 'true');
  ui.showStatus('Cargando la ficha del coche…', 'loading');

  // El glosario puede no existir todavía: sin él, las marcas de los textos
  // solo pasan la comprobación de sintaxis y richText degrada a texto plano.
  let glossary = null;
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  // Primero el índice: su lista de ids es la lista blanca del parámetro ?id=
  // y además trae la silueta aunque el coche completo venga de la v1 sin ella.
  let indice = null;
  try {
    indice = await loadCars(glossary);
  } catch (err) {
    finCarga();
    mostrarError(err);
    return;
  }

  const entradas = indice && Array.isArray(indice.cars) ? indice.cars : [];
  const id = idFromUrl('id', entradas.map((c) => c.id));
  if (!id) {
    finCarga();
    noEncontrado();
    return;
  }
  const entrada = entradas.find((c) => c.id === id);

  // Después el coche completo, con rasgos y consejos (v2: su propio fichero).
  let car = null;
  try {
    car = await loadCar(id, glossary);
  } catch (err) {
    finCarga();
    mostrarError(err);
    return;
  }
  if (!car || typeof car !== 'object' || car.id !== id) {
    finCarga();
    noEncontrado();
    return;
  }

  finCarga();
  pintar(car, glossary, entrada ? entrada.silhouette : '');
}

main();
