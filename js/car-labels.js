// Etiquetas de presentación de los coches (CONTRATO §3, «Coches v2»). Un solo
// juego de textos para coches.html y coche.html: ninguna página las copia
// (N-5 de ux-10). Módulo sin DOM y sin dependencias de página.

import { normaliza } from './list-tools.js';

// Valor de categoría → nombre en pantalla, con la tabla del contrato. Los
// valores salen del JSON ya validado por js/data.js; aquí nunca se inventa
// ninguno.
export const CATEGORIA = {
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

// Nombre de la categoría en castellano; si llegara un valor fuera de la tabla,
// se muestra tal cual (nunca un literal «undefined»). La comparación va con
// normaliza (list-tools), aunque los valores del contrato ya vienen en
// minúsculas y sin tildes.
export function categoriaDePantalla(valor) {
  if (typeof valor !== 'string' || valor === '') return '';
  const clave = normaliza(valor);
  if (Object.prototype.hasOwnProperty.call(CATEGORIA, clave)) return CATEGORIA[clave];
  return valor;
}

// Tracción: un solo juego de textos para la tarjeta y la ficha. La ficha añade
// el código entre paréntesis («Tracción trasera (RWD)»).
export const TRACCION = {
  RWD: 'Tracción trasera',
  FWD: 'Tracción delantera',
  AWD: 'Tracción integral'
};

// Carga aerodinámica: la ficha muestra la palabra; el valor del contrato es
// low | medium | high.
export const AERO = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta'
};
