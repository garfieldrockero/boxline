# Seguridad

## Cómo avisar de un fallo

Avisa mediante el **aviso privado de seguridad de GitHub** del repositorio: pestaña **Security** → **Report a
vulnerability**. No publiques el fallo en una incidencia pública ni en ningún otro sitio público.

En el aviso, incluye lo que puedas: qué ocurre, cómo reproducirlo, qué impacto tiene y, si aplica, el navegador y la
versión que has usado. Si no ves la opción de aviso privado, abre una incidencia indicando solo que necesitas un canal
privado, sin detalles del fallo.

## Medidas

- **Cero dependencias y sin build**: HTML, CSS y JavaScript nativo. No hay npm, CDN, paquetes, polyfills ni servicios
  externos en tiempo de ejecución, y tampoco proceso de compilación. La fuente Titillium Web se sirve desde el propio
  sitio (`assets/fonts/`), con su licencia y sus sumas SHA-256 anotadas en el README: no se carga desde ningún
  servicio externo.
- **CSP en `<meta>` en todas las páginas**, siempre la misma:

  ```text
  default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'; upgrade-insecure-requests
  ```

  Incluye Trusted Types (`require-trusted-types-for 'script'` y `trusted-types 'none'`), así que el navegador bloquea
  los sumideros peligrosos aunque aparecieran en el código.
- **Sin sumideros peligrosos**: el DOM se construye con `createElement`/`createElementNS` y `textContent`. No se usan
  `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, temporizadores con cadena,
  atributos `on*`, `style=`, `javascript:` ni bloques `<script>` o `<style>` en línea.
- **Validación estricta de todo lo externo**: los JSON de `data/` se comprueban con su esquema (`js/data.js`), los
  parámetros de la URL se contrastan con la lista blanca de identificadores y lo que llega de `localStorage` y de los
  formularios se valida antes de usarlo. Si algo no cuadra, se descarta.
- **Tus tiempos solo viven en tu navegador**: se guardan en `localStorage` bajo la clave `irapp:v1` y no se envían a
  ningún servidor. No hay cuentas, cookies, analítica ni telemetría.
- **Herramientas sin dependencias**: los scripts de `tools/` usan solo la biblioteca estándar de Python y se ejecutan
  a mano en el equipo de la persona. La descarga de geometría de OpenStreetMap es manual y única; la web nunca la
  lanza. Los datos descargados se tratan como no confiables y se validan antes de escribir nada.
- **Datos de iRacing solo agregados**: cuando se generen tiempos con la API, se publicarán medianas y percentiles,
  nunca nombres ni identificadores de otros pilotos. Las credenciales no se escriben en disco ni en el repositorio.

## Limitaciones conocidas

- **GitHub Pages no permite cabeceras HTTP propias.** La CSP se entrega con `<meta>`; `frame-ancestors` no se admite
  en una `<meta>`, y HSTS (`Strict-Transport-Security`) y `X-Frame-Options` solo funcionan como cabecera HTTP. El
  riesgo de clickjacking es bajo porque la web no tiene acciones sensibles: no hay inicio de sesión, pagos ni cambios
  de estado en un servidor.
- **HTTPS** se fuerza en los ajustes de GitHub Pages. La CSP incluye además `upgrade-insecure-requests`.
- **Sin backend**: no hay servidor que proteger, pero tampoco un punto central donde revocar datos o aplicar
  correcciones retroactivas a copias ya descargadas de la web.
