// Efectos de interfaz de Box Line: titular «decodificado», cifras que cuentan
// e inclinación de las tarjetas. Todos son mejora progresiva: cada uno
// comprueba sus APIs y, si la persona pide menos movimiento
// (prefers-reduced-motion: reduce), initEffects() no toca nada.
//
// El DOM solo se modifica con textContent y con CSSOM (style.setProperty).
// Nunca con innerHTML ni con atributos style en línea.

const DURACION_TITULAR_MS = 600;
const DURACION_CUENTA_MS = 700;
const MAX_INCLINACION_DEG = 4;
const SELECTOR_CIFRAS = '[data-count]';
const SELECTOR_TARJETAS = '.card--circuit, .card--car';

// Glifos HUD del titular: dígitos y símbolos ASCII sencillos, todos de un solo
// carácter y sin espacios. Nunca emojis.
const GLIFOS = '0123456789#%&*+-/<>[]{}=';

let iniciado = false;
// Titulares que ya se han animado o que la página ha pedido animar: evita
// que dos llamadas seguidas monten dos efectos sobre el mismo <h1>.
const titulosAnimados = new WeakSet();

// Mezcla de 32 bits (estilo xorshift/multiplicación) para que los glifos
// cambien de forma determinista, sin Math.random.
function mezclar32(n) {
  let x = n | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * siguienteGlifo(posicion, fotograma) → string
 *
 * Función pura. Devuelve el glifo HUD de una posición del titular y un
 * fotograma de la animación. La misma pareja de números da siempre el mismo
 * carácter (no usa Math.random ni el estado de la página). Solo devuelve un
 * carácter de GLIFOS: dígitos y símbolos ASCII, nunca emojis.
 */
export function siguienteGlifo(posicion, fotograma) {
  const p = Number.isFinite(posicion) ? Math.abs(Math.trunc(posicion)) : 0;
  const f = Number.isFinite(fotograma) ? Math.abs(Math.trunc(fotograma)) : 0;
  const indice = mezclar32(p * 131 + f * 17 + 7) % GLIFOS.length;
  return GLIFOS.charAt(indice);
}

/**
 * formatoCuenta(valor, decimales = 0) → string
 *
 * Función pura. Formatea una cifra para la animación de conteo: sin separador
 * de miles, con coma decimal y con un número fijo de decimales (de 0 a 4).
 * Los valores negativos o no numéricos se tratan como 0 para que la cifra
 * nunca muestre basura. Ejemplos: formatoCuenta(1065) → "1065";
 * formatoCuenta(7.004, 3) → "7,004".
 */
export function formatoCuenta(valor, decimales = 0) {
  const n = Number.isFinite(valor) ? Math.max(0, valor) : 0;
  const d = Math.min(4, Math.max(0, Number.isFinite(decimales) ? Math.trunc(decimales) : 0));
  const texto = n.toFixed(d);
  return d > 0 ? texto.replace('.', ',') : texto;
}

function movimientoReducido() {
  if (typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function soloNodosDeTexto(el) {
  for (const nodo of el.childNodes) {
    if (nodo.nodeType !== Node.TEXT_NODE) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// 1. Titular «decodificado»
// ---------------------------------------------------------------------------
// Un <h1> pasa por glifos HUD y se fija de izquierda a derecha en ~600 ms.
// Mientras dura, el texto real queda en aria-label para que el lector de
// pantalla lo lea entero; al terminar se restaura el textContent exacto y se
// retira el aria-label. Si el h1 tiene hijos que no son texto (por ejemplo,
// enlaces) no se anima.
//
// Las fichas de circuito y de coche pintan su h1 después de cargar los datos:
// no se puede animar el texto provisional («Circuito», «Coche»). Esas páginas
// marcan el h1 con data-titulo-dinamico y llaman a decodificarTitulo() justo
// después de escribir el nombre real. Mientras carga, el h1 se ve tal cual.
//
// Con prefers-reduced-motion: reduce no se toca nada.
export function decodificarTitulo(h1) {
  if (movimientoReducido()) return;
  if (!(h1 instanceof HTMLElement)) return;
  if (titulosAnimados.has(h1)) return;
  if (!soloNodosDeTexto(h1)) return;
  const inicial = h1.textContent;
  if (typeof inicial !== 'string' || inicial.trim() === '' || inicial.length > 160) return;
  if (typeof window.requestAnimationFrame !== 'function') return;
  titulosAnimados.add(h1);

  const ariaPrevio = h1.getAttribute('aria-label');
  let objetivo = inicial;
  let pintado = inicial;
  let arranque = null;
  let reinicios = 0;

  h1.setAttribute('aria-label', objetivo);

  function terminar() {
    if (ariaPrevio === null) h1.removeAttribute('aria-label');
    else h1.setAttribute('aria-label', ariaPrevio);
  }

  function paso(ahora) {
    if (!h1.isConnected) {
      terminar();
      return;
    }

    // La página ha cambiado el titular mientras dura el efecto.
    if (h1.textContent !== pintado) {
      if (!soloNodosDeTexto(h1)) {
        terminar();
        return;
      }
      objetivo = h1.textContent;
      if (objetivo.trim() === '' || objetivo.length > 160) {
        terminar();
        return;
      }
      h1.setAttribute('aria-label', objetivo);
      pintado = objetivo;
      if (reinicios >= 1) {
        terminar();
        return;
      }
      reinicios += 1;
      arranque = ahora;
    }

    if (arranque === null) arranque = ahora;
    const t = Math.min(1, (ahora - arranque) / DURACION_TITULAR_MS);
    if (t >= 1) {
      h1.textContent = objetivo;
      terminar();
      return;
    }

    const total = objetivo.length;
    const revelados = Math.floor(total * t);
    const fotograma = Math.floor(ahora / 45);
    let salida = '';
    for (let i = 0; i < total; i += 1) {
      const caracter = objetivo.charAt(i);
      if (i < revelados || /\s/.test(caracter)) salida += caracter;
      else salida += siguienteGlifo(i, fotograma);
    }
    pintado = salida;
    h1.textContent = salida;
    window.requestAnimationFrame(paso);
  }

  window.requestAnimationFrame(paso);
}

// ---------------------------------------------------------------------------
// 2. Cifras que cuentan
// ---------------------------------------------------------------------------
// Un elemento con data-count (y con el número solo dentro) cuenta desde 0
// hasta su valor la primera vez que entra en la vista, en ~700 ms y con la
// coma decimal del texto original. Al terminar se restaura el texto exacto
// que pintó la página, así que el formato final nunca cambia.
//
// data-count lleva el número sin formato (por ejemplo "7.004" o "1065"); el
// número de decimales se toma del texto visible ("7,004" → 3). Los tiempos
// m:ss.mmm no llevan data-count y, aunque lo llevaran, no encajan en el
// patrón de cifra simple y se dejan quietos.

function decimalesDeTexto(texto) {
  const m = /^[0-9]+(?:[.,]([0-9]+))?$/.exec(texto);
  if (!m) return -1;
  return m[1] ? m[1].length : 0;
}

function animarCuenta(el) {
  if (!(el instanceof HTMLElement)) return;
  const textoFinal = el.textContent;
  const decimales = decimalesDeTexto(textoFinal);
  // Solo cifras simples: nada de tiempos, rangos ni textos con sufijo.
  if (decimales < 0 || decimales > 4) return;
  if (typeof window.requestAnimationFrame !== 'function') return;

  const bruto = typeof el.dataset.count === 'string' ? el.dataset.count.trim().replace(',', '.') : '';
  const objetivo = Number(bruto);
  if (!Number.isFinite(objetivo) || objetivo <= 0) return;

  let inicio = null;
  el.textContent = formatoCuenta(0, decimales);

  function paso(ahora) {
    if (!el.isConnected) return;
    if (inicio === null) inicio = ahora;
    const t = Math.min(1, (ahora - inicio) / DURACION_CUENTA_MS);
    if (t >= 1) {
      el.textContent = textoFinal;
      return;
    }
    // Suavizado de salida: la cifra frena al llegar al valor.
    const suave = 1 - Math.pow(1 - t, 3);
    const valor = objetivo * suave;
    const visible = decimales > 0 ? valor : Math.floor(valor);
    el.textContent = formatoCuenta(visible, decimales);
    window.requestAnimationFrame(paso);
  }

  window.requestAnimationFrame(paso);
}

function iniciarCifras() {
  if (typeof window.IntersectionObserver !== 'function') return;
  if (!(document.body instanceof Element)) return;

  const vistos = new WeakSet();
  const observador = new IntersectionObserver((entradas) => {
    for (const entrada of entradas) {
      if (!entrada.isIntersecting) continue;
      observador.unobserve(entrada.target);
      animarCuenta(entrada.target);
    }
  }, { threshold: 0.4 });

  function registrar(el) {
    if (!(el instanceof HTMLElement)) return;
    if (!el.hasAttribute('data-count')) return;
    if (vistos.has(el)) return;
    vistos.add(el);
    observador.observe(el);
  }

  function explorar(raiz) {
    if (!(raiz instanceof HTMLElement)) return;
    if (raiz.hasAttribute('data-count')) registrar(raiz);
    for (const el of raiz.querySelectorAll(SELECTOR_CIFRAS)) registrar(el);
  }

  explorar(document.body);

  // Las listas y las fichas pintan sus cifras después de cargar los datos:
  // se observan también los nodos nuevos. Solo HTML: el SVG del mapa se
  // repinta a menudo y no lleva cifras que contar.
  if (typeof window.MutationObserver === 'function') {
    const vigilante = new MutationObserver((mutaciones) => {
      for (const mutacion of mutaciones) {
        for (const nodo of mutacion.addedNodes) {
          if (nodo instanceof HTMLElement) explorar(nodo);
        }
      }
    });
    vigilante.observe(document.body, { childList: true, subtree: true });
  }
}

// ---------------------------------------------------------------------------
// 3. Inclinación de tarjetas
// ---------------------------------------------------------------------------
// Solo con puntero fino. Al mover el puntero sobre una tarjeta de circuito o
// de coche se publican cuatro variables CSS y al salir se ponen a cero:
//   --tilt-x  rotación alrededor del eje X (vertical del puntero), ±4deg
//   --tilt-y  rotación alrededor del eje Y (horizontal del puntero), ±4deg
//   --glow-x  posición horizontal del brillo, en %
//   --glow-y  posición vertical del brillo, en %
// La delegación en document hace que funcione también con las tarjetas que
// se crean después de cargar los datos.

function iniciarInclinacion() {
  if (typeof window.matchMedia !== 'function') return;
  if (typeof window.requestAnimationFrame !== 'function') return;
  if (typeof document.addEventListener !== 'function') return;

  let consulta = null;
  try {
    consulta = window.matchMedia('(hover: hover) and (pointer: fine)');
  } catch {
    return;
  }
  if (!consulta || !consulta.matches) return;

  let pendiente = null;
  let cuadro = 0;

  function reiniciar(tarjeta) {
    tarjeta.style.setProperty('--tilt-x', '0deg');
    tarjeta.style.setProperty('--tilt-y', '0deg');
    tarjeta.style.setProperty('--glow-x', '0%');
    tarjeta.style.setProperty('--glow-y', '0%');
  }

  function aplicar() {
    cuadro = 0;
    const datos = pendiente;
    pendiente = null;
    if (!datos) return;
    const caja = datos.tarjeta.getBoundingClientRect();
    if (!(caja.width > 0) || !(caja.height > 0)) return;
    const x = Math.min(1, Math.max(0, (datos.x - caja.left) / caja.width));
    const y = Math.min(1, Math.max(0, (datos.y - caja.top) / caja.height));
    const inclinacionX = ((0.5 - y) * 2 * MAX_INCLINACION_DEG).toFixed(2);
    const inclinacionY = ((x - 0.5) * 2 * MAX_INCLINACION_DEG).toFixed(2);
    datos.tarjeta.style.setProperty('--tilt-x', `${inclinacionX}deg`);
    datos.tarjeta.style.setProperty('--tilt-y', `${inclinacionY}deg`);
    datos.tarjeta.style.setProperty('--glow-x', `${(x * 100).toFixed(1)}%`);
    datos.tarjeta.style.setProperty('--glow-y', `${(y * 100).toFixed(1)}%`);
  }

  document.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch') return;
    const destino = ev.target instanceof Element ? ev.target.closest(SELECTOR_TARJETAS) : null;
    if (!(destino instanceof HTMLElement)) return;
    // Un solo cálculo por fotograma: se guarda el último puntero y se aplica
    // en el siguiente requestAnimationFrame.
    pendiente = { tarjeta: destino, x: ev.clientX, y: ev.clientY };
    if (!cuadro) cuadro = window.requestAnimationFrame(aplicar);
  }, { passive: true });

  function alSalir(ev) {
    const desde = ev.target instanceof Element ? ev.target.closest(SELECTOR_TARJETAS) : null;
    if (!(desde instanceof HTMLElement)) return;
    const hacia = ev.relatedTarget instanceof Element
      ? ev.relatedTarget.closest(SELECTOR_TARJETAS)
      : null;
    if (hacia === desde) return;
    if (pendiente && pendiente.tarjeta === desde) pendiente = null;
    reiniciar(desde);
  }

  document.addEventListener('pointerout', alSalir, { passive: true });
  document.addEventListener('pointercancel', alSalir, { passive: true });
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------

// Se llama una vez desde ui.init(), al cargar cada página. Con
// prefers-reduced-motion: reduce no se engancha nada.
export function initEffects() {
  if (iniciado) return;
  iniciado = true;
  if (movimientoReducido()) return;
  // Las páginas que rellenan su h1 después de cargar los datos lo marcan con
  // data-titulo-dinamico y llaman a decodificarTitulo() con el nombre real.
  const h1 = document.querySelector('h1');
  if (h1 instanceof HTMLElement && !h1.hasAttribute('data-titulo-dinamico')) {
    decodificarTitulo(h1);
  }
  iniciarCifras();
  iniciarInclinacion();
}
