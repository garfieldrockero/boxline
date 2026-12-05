# Box Line

Box Line es una web de aficionados para pilotos de iRacing que quieren preparar una sesión antes de salir a pista.
Reúne en un mismo sitio el mapa de cada circuito, la trazada curva a curva, los puntos de frenada, el carácter de cada
coche y una forma sencilla de medir tu progreso.

La idea es tener a mano lo que normalmente está repartido entre vídeos, apuntes y hojas de cálculo: aprender un
circuito, saber dónde frenar y dónde apurar, entender qué te pide el coche y comparar tu vuelta con una referencia.
Puedes usarla en el ordenador de casa o en una segunda pantalla junto al simulador.

La web está en <https://garfieldrockero.github.io/boxline/>. Es un proyecto no oficial: no está afiliado a
iRacing.com Motorsport Simulations ni a la Fórmula 1, y no utiliza sus marcas, logos ni capturas.

## Qué tiene

### Circuitos

Hay 68 circuitos: 46 de carretera y 22 óvalos. Cada uno tiene un mapa interactivo con zoom en el que la propia
trazada se colorea según lo que haces: frenada fuerte, media o ligera, levantar el pie, alivio, o a fondo y sin zona.
Al elegir una curva se abre su ficha con la marcha, la referencia de frenada, el vértice, la salida, dónde apurar, los
errores típicos y el uso de los pianos. La página se completa con consejos generales del circuito y una tabla de
tiempos de referencia.

La lista se puede buscar por nombre, país o nombre corto, y ordenar por nombre, país, longitud o número de curvas de
la guía.

### Coches

Están los 187 coches de iRacing, cada uno con su categoría, potencia y peso orientativos, rasgos y consejos de
conducción, frenada, neumáticos, reglaje y combustible. Cada tipo de coche tiene su propia silueta, con diez dibujos
distintos, y la lista se puede buscar por nombre o filtrar por categoría.

### Tiempos de referencia

Las tablas muestran medianas y percentiles por licencia y división para orientarte antes de tu primera vuelta
cronometrada. Hoy son estimaciones y solo cubren seis circuitos, con cinco coches de referencia. Cuando se generen
desde la API de iRacing se publicarán únicamente agregados: nunca nombres ni identificadores de otros pilotos.

### Mis tiempos

Puedes apuntar tus vueltas con circuito, coche, fecha y una nota, y compararlas con las referencias. Todo se guarda
solo en el almacenamiento local de tu navegador.

### Analizador de telemetría

El analizador abre un fichero `.ibt` de iRacing directamente en el navegador, sin subirlo a ningún sitio. De la sesión
saca las vueltas completas y te deja elegir una de referencia y hasta tres para comparar, cada una con su color y su
estilo de línea. Muestra gráficas por distancia de delta, velocidad, acelerador, freno, marcha y, si el fichero lo
trae, volante; un mapa con el punto de cada vuelta siguiendo al cursor de las gráficas, que también puedes mover
tocando la pista; y una tabla por curva con la frenada, la velocidad mínima, el gas, la marcha, la pérdida de tiempo y
un consejo. También puedes abrir un segundo `.ibt` para añadir sus vueltas a la comparación. Además compara la vuelta
con la referencia de tu licencia y división y guarda un resumen del análisis en el navegador.

### Glosario

El glosario reúne 57 términos de simracing y se enlaza desde los textos de circuitos y coches, para que una palabra
técnica no te corte el ritmo de lectura.

## Privacidad y principios

No hay servidor propio, cuentas, cookies, analítica ni telemetría. Tus tiempos, tu alias y los resúmenes del
analizador se quedan en tu navegador y nada sale de él. La web no carga nada de fuera: ni CDN, ni fuentes remotas, ni
paquetes de terceros. El código es HTML, CSS y JavaScript nativo, sin compilación ni dependencias.

## De dónde salen los datos

La forma de cada circuito procede de OpenStreetMap. Sobre esa geometría se calculan las curvas, la trazada y los
puntos de frenada, que son estimaciones propias y no datos oficiales del circuito ni telemetría de iRacing. Las
cifras de los coches son orientativas, para comparar modelos, y la lista de coches se tomó de la web de iRacing.

## Licencias

- **Código**: Apache-2.0. El texto completo está en [`LICENSE`](LICENSE).
- **Datos de los circuitos**: `data/circuits.json` (el índice) y los ficheros `data/circuits/<id>.json` (la geometría
  de cada circuito) se publican bajo la Open Database License (ODbL 1.0). La geometría procede de OpenStreetMap y se
  cita como «© colaboradores de OpenStreetMap». La atribución y las condiciones están en
  <https://www.openstreetmap.org/copyright>.
- **Fuente**: Titillium Web, de la Accademia di Belle Arti di Urbino, bajo la SIL Open Font License 1.1. Los
  archivos están en `assets/fonts/` junto a su licencia (`assets/fonts/OFL.txt`) y proceden del repositorio oficial
  `google/fonts`; no se carga nada desde servicios externos.

Sumas SHA-256 de los archivos de la fuente:

| Archivo | SHA-256 |
| --- | --- |
| `TitilliumWeb-Regular.ttf` | `7b6b4452c65cc8b8522e92e7d4d4c2e6d7675341ceafd041bb6bd30297517ea5` |
| `TitilliumWeb-SemiBold.ttf` | `7c92f15302d7ac1836015cb9cf4068796406667b304a061b75df8e11f1648c81` |
| `TitilliumWeb-Bold.ttf` | `e2e8e1812041e2c5868f1d03ac24994312052c5381cca2e80748f08cb7e13093` |
| `TitilliumWeb-BoldItalic.ttf` | `744068ee0f1623c61567b0981d51c49edba012d74c5ba73076847c0143284a25` |
| `OFL.txt` | `c0562e066174197902a4a10606673d189f067970ef89c6013943b9cf182aadbc` |

## Verla en local

Sirve la raíz del proyecto con `python3 -m http.server 8080` y abre <http://localhost:8080>.

## Despliegue

GitHub Pages publica la rama `main` desde la raíz del repositorio, sin GitHub Actions ni proceso de compilación.

## Seguridad

Si encuentras un fallo de seguridad, sigue las indicaciones de [`SECURITY.md`](SECURITY.md). No lo publiques en una
incidencia pública.
