// coche.html: ficha del coche, rasgos y consejos por grupos.

import { h, clear } from '../dom.js';
import { loadCars, loadGlossary, idFromUrl, DataError } from '../data.js';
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

const CATEGORIA = {
  sports: 'Deportivo de copa',
  gt4: 'GT4',
  gt3: 'GT3',
  formula: 'Fórmula'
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

function par(termo, valor) {
  return h('div', {}, h('dt', {}, termo), h('dd', {}, valor));
}

// Cifra que js/effects.js cuenta desde 0 al entrar en la vista.
function cifra(valor) {
  return h('span', { 'data-count': String(valor) }, String(valor));
}

function noEncontrado() {
  document.title = 'Coche no encontrado · Box Line';
  document.getElementById('coche-titulo').textContent = 'Coche no encontrado';
  const resumen = document.getElementById('coche-resumen');
  clear(resumen);
  resumen.append('Ese coche no existe o el enlace no es correcto. ');
  resumen.append(h('a', { href: 'coches.html' }, 'Volver a la lista de coches'));
  for (const panel of document.querySelectorAll('main .panel, main .car-layout')) {
    panel.hidden = true;
  }
  ui.showStatus('Coche no encontrado. Vuelve a elegir uno desde la página de coches.', 'error');
}

function pintar(car, glossary) {
  document.title = `${car.name} · Box Line`;
  const titulo = document.getElementById('coche-titulo');
  titulo.textContent = car.name;
  decodificarTitulo(titulo);
  const resumen = document.getElementById('coche-resumen');
  clear(resumen);
  resumen.append(richText(car.summary, glossary));
  // La licencia mínima como chip (diseno-1 §5.4), sin cadena de «·».
  resumen.after(h('p', {},
    h('span', { class: 'chip' }, `Licencia mínima ${car.license}`)));

  const ficha = document.getElementById('coche-ficha');
  clear(ficha);
  ficha.append(
    par('Categoría', CATEGORIA[car.category]),
    par('Licencia mínima', car.license),
    par('Tracción', `${TRACCION[car.drivetrain]} (${car.drivetrain})`),
    par('Potencia', [cifra(car.powerHp), ' cv']),
    par('Peso', [cifra(car.weightKg), ' kg']),
    par('Carga aerodinámica', AERO[car.aero]),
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
  // El glosario puede no existir todavía: sin él, las marcas de los textos
  // solo pasan la comprobación de sintaxis y richText degrada a texto plano.
  let glossary = null;
  try {
    glossary = await loadGlossary();
  } catch {
    glossary = null;
  }

  let cars = null;
  try {
    cars = await loadCars(glossary);
  } catch (err) {
    // Sin datos no hay ficha que pintar: igual que en circuito.js, se
    // ocultan los paneles y queda solo el error explicado, no una página
    // con «Ficha técnica», «Rasgos» y «Consejos» vacíos.
    document.title = 'Error de datos · Box Line';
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
    return;
  }
  const id = idFromUrl('id', cars.cars.map((c) => c.id));
  if (!id) {
    noEncontrado();
    return;
  }
  const car = cars.cars.find((c) => c.id === id);
  pintar(car, glossary);
}

main();
