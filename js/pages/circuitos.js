// circuitos.html: tarjetas de circuito con enlace a circuito.html?id=…

import { h } from '../dom.js';
import { loadCircuitIndex, loadGlossary, DataError } from '../data.js';
import * as ui from '../ui.js';

ui.init();
ui.initMorphTarjeta(document.getElementById('lista-circuitos'), 'circuito.html');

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
      // del mismo span para no meter un hueco extra entre ambos.
      h('span', { class: 'chip' }, h('span', {}, cifra(circuit.turns), ' curvas'))),
    // El CTA dice su destino: seis «Ver trazada y curvas» iguales no se
    // distinguen en la lista de enlaces de un lector de pantalla.
    h('a',
      {
        class: 'card-cta',
        href: `circuito.html?id=${circuit.id}`,
        'aria-label': `Ver trazada y curvas de ${circuit.name}`
      },
      'Ver trazada y curvas'));
}

async function main() {
  const lista = document.getElementById('lista-circuitos');
  if (!lista) return;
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
  if (data.circuits.length === 0) {
    lista.replaceChildren(
      h('li', { class: 'state-empty' },
        'Todavía no hay circuitos. En cuanto se publique el primero, aparecerá aquí.'));
    return;
  }
  lista.replaceChildren(...data.circuits.map((c) => tarjeta(c)));
}

main();
