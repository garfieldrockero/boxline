// Anti-destello de tema (CONTRATO §4). Script clásico (sin módulo ni defer)
// que va en el <head> de cada página, antes del CSS: así, si la persona
// guardó el tema claro, el documento se marca antes del primer pintado y no
// hay un destello oscuro en cada navegación. La CSP lo permite porque es un
// fichero propio servido por el mismo origen (script-src 'self').
// Nada más: leer localStorage y poner data-theme. El botón, el guardado y
// el resto del comportamiento los lleva js/ui.js (initTheme).
(function () {
  'use strict';
  try {
    if (window.localStorage.getItem('irapp:tema') === 'light') {
      document.documentElement.setAttribute('data-theme', 'light');
    }
  } catch (e) {
    /* localStorage no disponible o bloqueado: se queda el tema oscuro. */
  }
})();
