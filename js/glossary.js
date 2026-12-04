// Marcas de glosario dentro de los textos de consejos (CONTRATO §1): un
// término se enlaza con [[texto visible|id]]. richText(texto, glosario)
// devuelve un DocumentFragment con nodos de texto y enlaces
// <a class="term-link" href="glosario.html#id">, creados con h(): nunca
// innerHTML. Los datos ya vienen validados por js/data.js; aquí solo se
// pinta, con degradación educada si algo no cuadra.

import { h } from './dom.js';

// La marca del contrato: [[texto visible|id]]. Se crea una regex nueva en
// cada llamada para no arrastrar lastIndex entre usos.
function marcaRE() {
  return /\[\[([^\[\]|]{1,60})\|([a-z0-9-]{1,32})\]\]/g;
}

// Set con los ids de los términos del glosario (null si no hay glosario).
function idsDeGlosario(glosario) {
  if (typeof glosario !== 'object' || glosario === null || !Array.isArray(glosario.terms)) {
    return null;
  }
  const ids = new Set();
  for (const t of glosario.terms) {
    if (t !== null && typeof t === 'object' && typeof t.id === 'string') ids.add(t.id);
  }
  return ids;
}

// richText(texto, glosario) → DocumentFragment con nodos de texto y, por
// cada marca con un id que exista en el glosario, un enlace al término.
// Si el id no está en el glosario (no debería pasar tras la validación),
// la marca se pinta como texto visible sin enlace: la página no se rompe.
export function richText(texto, glosario) {
  const frag = document.createDocumentFragment();
  if (typeof texto !== 'string' || texto.length === 0) return frag;
  const ids = idsDeGlosario(glosario);
  const re = marcaRE();
  let m = re.exec(texto);
  let ultimo = 0;
  while (m !== null) {
    if (ids === null || !ids.has(m[2])) {
      // Marca con id desconocido: queda el texto visible, sin enlace.
      if (m.index > ultimo) frag.append(texto.slice(ultimo, m.index));
      frag.append(m[1]);
    } else {
      if (m.index > ultimo) frag.append(texto.slice(ultimo, m.index));
      frag.append(h('a', { class: 'term-link', href: `glosario.html#${m[2]}` }, m[1]));
    }
    ultimo = m.index + m[0].length;
    m = re.exec(texto);
  }
  if (ultimo < texto.length) frag.append(texto.slice(ultimo));
  return frag;
}
