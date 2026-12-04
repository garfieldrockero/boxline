// Creación segura de DOM: sin innerHTML ni ningún sumidero peligroso.
// El DOM se construye solo con h()/s() y nodos de texto.

// Etiquetas permitidas: nada de script, style, iframe, object, embed, link, meta, base, form…
const HTML_TAGS = new Set([
  'a', 'abbr', 'article', 'b', 'button', 'caption', 'dd', 'div', 'dl', 'dt', 'em', 'fieldset',
  'figcaption', 'figure', 'h2', 'h3', 'h4', 'input', 'label', 'legend', 'li', 'ol', 'option',
  'p', 'section', 'select', 'small', 'span', 'strong', 'table', 'tbody', 'td', 'th', 'thead',
  'time', 'tr', 'ul'
]);

const SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'pattern', 'path', 'circle', 'rect', 'line', 'polyline', 'text', 'title'
]);

const HTML_ATTRS = new Set([
  'class', 'id', 'href', 'type', 'name', 'value', 'for', 'role', 'tabindex', 'scope',
  'hidden', 'disabled', 'checked', 'min', 'max', 'step', 'maxlength', 'pattern',
  'placeholder', 'autocomplete', 'inputmode', 'required', 'title', 'lang', 'datetime'
]);

// Atributos booleanos: true los pone y false los omite.
const BOOLEAN_ATTRS = new Set(['hidden', 'disabled', 'checked', 'required']);

const SVG_ATTRS = new Set([
  'viewBox', 'd', 'x', 'y', 'cx', 'cy', 'r', 'width', 'height', 'transform',
  'class', 'id', 'role', 'tabindex', 'focusable', 'points', 'x1', 'y1', 'x2', 'y2',
  'text-anchor', 'pathLength', 'patternUnits', 'font-size'
]);

const SVG_NS = 'http://www.w3.org/2000/svg';

// href: solo rutas relativas del mismo sitio o anclas propias.
const HREF_RE = /^[a-z0-9-]+\.html(\?id=[a-z0-9-]{1,32})?(#[a-z0-9-]+)?$/;
const ANCHOR_RE = /^#[a-z0-9-]+$/;
const ARIA_RE = /^aria-[a-z]+(-[a-z]+)*$/;
const DATA_RE = /^data-[a-z0-9]+(-[a-z0-9]+)*$/;

function setAttrs(el, tag, attrs, allowed, isHtml) {
  if (!attrs || typeof attrs !== 'object') return;
  for (const name of Object.keys(attrs)) {
    const value = attrs[name];
    if (name === 'style') {
      throw new Error(`Atributo prohibido "style" en <${tag}>.`);
    }
    if (/^on/i.test(name)) {
      throw new Error(`Atributo prohibido "on*" (${name}) en <${tag}>.`);
    }
    if (!allowed.has(name) && !ARIA_RE.test(name) && !DATA_RE.test(name)) {
      throw new Error(`Atributo no permitido "${name}" en <${tag}>.`);
    }
    // false/null/undefined: el atributo se omite.
    if (value === false || value === null || value === undefined) continue;
    if (isHtml && BOOLEAN_ATTRS.has(name)) {
      el.setAttribute(name, '');
      continue;
    }
    const str = value === true ? '' : String(value);
    if (isHtml && name === 'scope' && str !== 'col' && str !== 'row') {
      throw new Error(`scope no permitido "${str}" en <${tag}>.`);
    }
    if (!isHtml && name === 'patternUnits' && str !== 'userSpaceOnUse' && str !== 'objectBoundingBox') {
      throw new Error(`patternUnits no permitido "${str}" en <${tag}>.`);
    }
    // font-size: solo en SVG y solo como número positivo finito (se usa para
    // fijar el tamaño del número de curva en píxeles reales de pantalla).
    if (!isHtml && name === 'font-size') {
      const num = Number(str);
      if (!Number.isFinite(num) || num <= 0) {
        throw new Error(`font-size no permitido "${str}" en <${tag}>: solo números positivos.`);
      }
    }
    if (isHtml && name === 'href' && !HREF_RE.test(str) && !ANCHOR_RE.test(str)) {
      throw new Error(`href no permitido "${str}" en <${tag}>: solo rutas relativas del mismo sitio o un ancla.`);
    }
    el.setAttribute(name, str);
  }
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === false || child === undefined || child === true) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
      continue;
    }
    if (child instanceof Node) {
      parent.appendChild(child);
      continue;
    }
    // Cualquier otro valor se ignora.
  }
}

// h(tag, attrs, ...children) — elemento HTML.
export function h(tag, attrs = {}, ...children) {
  if (!HTML_TAGS.has(tag)) throw new Error(`Etiqueta no permitida <${tag}>.`);
  const el = document.createElement(tag);
  setAttrs(el, tag, attrs, HTML_ATTRS, true);
  appendChildren(el, children);
  return el;
}

// s(tag, attrs, ...children) — elemento SVG (createElementNS).
export function s(tag, attrs = {}, ...children) {
  if (!SVG_TAGS.has(tag)) throw new Error(`Etiqueta SVG no permitida <${tag}>.`);
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, tag, attrs, SVG_ATTRS, false);
  appendChildren(el, children);
  return el;
}

// clear(el) — vacía el elemento.
export function clear(el) {
  if (el instanceof Node) el.replaceChildren();
}
