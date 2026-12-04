// coches.html: tarjetas de coche con enlace a coche.html?id=…

import { h } from '../dom.js';
import { loadCars, loadGlossary, DataError } from '../data.js';
import { richText } from '../glossary.js';
import * as ui from '../ui.js';

ui.init();
ui.initMorphTarjeta(document.getElementById('lista-coches'), 'coche.html');

const CATEGORIA = {
  sports: 'Deportivo de copa',
  gt4: 'GT4',
  gt3: 'GT3',
  formula: 'Fórmula'
};

const TRACCION = {
  RWD: 'Tracción trasera',
  FWD: 'Tracción delantera',
  AWD: 'Tracción integral'
};

// Cifra que js/effects.js cuenta desde 0 al entrar en la vista.
function cifra(valor) {
  return h('span', { 'data-count': String(valor) }, String(valor));
}

function tarjeta(car, glossary) {
  return h('li', { class: 'card card--car' },
    h('h3', {}, car.name),
    // La categoría en frase; la licencia, en chip (diseno-1 §5.4).
    h('p', { class: 'card-meta' }, CATEGORIA[car.category] || car.category),
    h('p', {}, richText(car.summary, glossary)),
    h('p', {},
      h('span', { class: 'chip' }, `Licencia mínima ${car.license}`),
      ' ',
      h('span', { class: 'chip' }, h('span', {}, cifra(car.powerHp), ' cv')),
      ' ',
      h('span', { class: 'chip' }, h('span', {}, cifra(car.weightKg), ' kg')),
      ' ',
      h('span', { class: 'chip' }, TRACCION[car.drivetrain])),
    // El CTA dice su destino: cinco «Ver ficha y consejos» iguales no se
    // distinguen en la lista de enlaces de un lector de pantalla.
    h('a',
      {
        class: 'card-cta',
        href: `coche.html?id=${car.id}`,
        'aria-label': `Ver ficha y consejos de ${car.name}`
      },
      'Ver ficha y consejos'));
}

async function main() {
  const lista = document.getElementById('lista-coches');
  if (!lista) return;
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
  if (data.cars.length === 0) {
    lista.replaceChildren(
      h('li', { class: 'state-empty' },
        'Todavía no hay coches. En cuanto se publique el primero, aparecerá aquí.'));
    return;
  }
  lista.replaceChildren(...data.cars.map((c) => tarjeta(c, glossary)));
}

main();
