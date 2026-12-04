// glosario.html: la lista de términos del glosario de simracing, agrupada
// por letras, con un índice arriba que enlaza al primer término de cada
// letra. Cada término es un <dt id> (para que :target lo resalte) con su
// definición corta, los párrafos largos y los «Ver también».
//
// Enlace profundo (#trail-braking): los <dt id> nacen después de cargar el
// JSON, cuando el navegador ya ha intentado saltar al fragmento, así que
// tras pintar se resuelve a mano y también en cada hashchange (los
// «Ver también» y las letras del índice enlazan con #id).

import { h, clear } from '../dom.js';
import { loadGlossary, DataError } from '../data.js';
import * as ui from '../ui.js';

ui.init();

// Lista blanca de ids de términos: solo se llena con datos ya validados y
// es lo único que se acepta como fragmento de la URL (nunca el hash crudo).
let idsTerminos = [];

// La letra que abre cada grupo: la inicial del término, en mayúscula y
// según el collator de «es».
function letraDe(term) {
  const primera = term.trim().charAt(0);
  return primera.toLocaleUpperCase('es');
}

// El nombre visible de un id del glosario (los «see» ya están validados;
// el fallback al id es solo por si los datos cambian a mitad de página).
function nombreDe(glosario, id) {
  const t = glosario.terms.find((x) => x && x.id === id);
  return t && typeof t.term === 'string' ? t.term : id;
}

function entrada(glosario, t) {
  const dd = h('dd', {});
  dd.append(h('p', { class: 'glossary-short' }, t.short));
  // "long" y "see" pueden venir ausentes (el contrato los define como
  // listas de 0 a N y así los valida data.js): cuentan como vacías.
  const largos = Array.isArray(t.long) ? t.long : [];
  for (const parrafo of largos) {
    dd.append(h('p', {}, parrafo));
  }
  const ver = Array.isArray(t.see) ? t.see : [];
  if (ver.length > 0) {
    const enlaces = [];
    ver.forEach((id, i) => {
      if (i > 0) enlaces.push(', ');
      enlaces.push(h('a', { class: 'term-link', href: `#${id}` }, nombreDe(glosario, id)));
    });
    dd.append(h('p', { class: 'glossary-see' }, 'Ver también: ', enlaces));
  }
  // tabindex="-1": el enlace profundo puede llevar el foco al término
  // (programático, nunca con Tab).
  return h('div', {}, h('dt', { id: t.id, tabindex: '-1' }, t.term), dd);
}

function pintar(glosario) {
  const cont = document.getElementById('glosario');
  const contIndice = document.getElementById('glosario-indice');
  if (!cont) return;

  // Grupos por letra, en el orden en el que vienen los términos (ya
  // validados como ordenados alfabéticamente).
  const grupos = [];
  for (const t of glosario.terms) {
    const letra = letraDe(t.term);
    const ultimo = grupos[grupos.length - 1];
    if (!ultimo || ultimo.letra !== letra) {
      grupos.push({ letra, primerId: t.id, terminos: [t] });
    } else {
      ultimo.terminos.push(t);
    }
  }

  if (grupos.length === 0) {
    clear(cont);
    cont.append(h('p', { class: 'state-empty' },
      'Todavía no hay términos en el glosario. En cuanto se escriba el primero, aparecerá aquí.'));
    if (contIndice) clear(contIndice);
    return;
  }

  const partes = [];
  for (const grupo of grupos) {
    partes.push(h('h2', { class: 'glossary-letter' }, grupo.letra));
    partes.push(h('dl', {}, grupo.terminos.map((t) => entrada(glosario, t))));
  }
  clear(cont);
  cont.append(...partes);

  if (contIndice) {
    clear(contIndice);
    const items = grupos.map((g) => h('li', {}, h('a', { href: `#${g.primerId}` }, g.letra)));
    contIndice.append(h('ul', { role: 'list' }, items));
  }
}

// Lleva la vista y el foco al término del fragmento, si es un id validado.
// El hash se comprueba contra la lista blanca (nunca se usa el hash crudo)
// y el desplazamiento es suave salvo con prefers-reduced-motion. El foco va
// con tabindex="-1": así :target resalta y el lector de pantalla arranca
// desde el término enlazado, aunque el navegador no pudiera saltar al
// fragmento antes de que existiera el <dt>.
function irAlTerminoDelHash() {
  const id = ui.idFromHash(window.location.hash, idsTerminos);
  if (id === null) return;
  const dt = document.getElementById(id);
  if (!(dt instanceof Element) || dt.tagName !== 'DT') return;
  const suave = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (typeof dt.scrollIntoView === 'function') {
    dt.scrollIntoView({ block: 'start', behavior: suave ? 'smooth' : 'auto' });
  }
  dt.focus({ preventScroll: true });
}

async function main() {
  const cont = document.getElementById('glosario');
  ui.showStatus('Cargando el glosario…', 'loading');
  if (cont) {
    clear(cont);
    cont.append(h('p', { class: 'state-loading' }, 'Cargando el glosario…'));
  }
  try {
    const glosario = await loadGlossary();
    ui.showStatus('');
    idsTerminos = glosario.terms.map((t) => t.id);
    pintar(glosario);
    // El salto inicial al fragmento llega tarde a propósito: ahora los
    // <dt> ya existen. hashchange cubre los enlaces internos (#id).
    irAlTerminoDelHash();
    window.addEventListener('hashchange', irAlTerminoDelHash);
  } catch (err) {
    const motivo = err instanceof DataError
      ? `El glosario no es válido: ${err.message}`
      : 'No se ha podido cargar el glosario.';
    if (cont) {
      clear(cont);
      cont.append(h('p', { class: 'state-error' },
        `${motivo} Recarga la página o inténtalo más tarde.`));
    }
    ui.showStatus(`${motivo} Recarga la página o inténtalo más tarde.`, 'error');
  }
}

main();
