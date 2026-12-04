# Box Line

Box Line es una web estática de aficionados para pilotos de iRacing. Reúne en un mismo sitio el mapa interactivo de
cada circuito con la trazada óptima, la marcha y el punto de frenada curva a curva, los tiempos de referencia por
licencia y división, la comparación con tus propias vueltas, fichas de coche y un glosario de simracing.

Es un proyecto **no oficial**: no está afiliado a iRacing.com Motorsport Simulations ni a la Fórmula 1, y no utiliza
sus marcas, logos ni capturas. No hay servidor, registro, cookies, analítica ni telemetría. Tus tiempos y tu alias se
guardan únicamente en el almacenamiento local de tu navegador y nunca salen de él.

## Qué encontrarás

- **Circuitos**: mapa con la trazada, los pianos y las zonas de frenada, detalle de cada curva con marcha y punto de
  frenada, y una tabla de tiempos de referencia por licencia y división.
- **Tiempos de referencia**: medianas estimadas para orientarte antes de la primera vuelta cronometrada. Cuando se
  generen desde la API de iRacing se publicarán solo agregados.
- **Mis tiempos**: guarda tus vueltas en este navegador, bajo la clave `irapp:v1`, y compáralas con las referencias.
- **Coches**: fichas con rasgos y consejos de uso.
- **Glosario**: términos de simracing enlazados desde los textos.

## Cómo verla en local

No hay build ni dependencias que instalar. Sirve la raíz del proyecto con Python y abre la dirección en el navegador:

```sh
python3 -m http.server -d . 8080
```

Después, abre <http://localhost:8080>.

### Tests

- **En el navegador**: con el servidor anterior en marcha, abre <http://localhost:8080/tests.html>. Son asserts
  nativos que comprueban, entre otras cosas, el formato de los tiempos, el almacenamiento local y la validación de los
  datos.
- **En Python**: los tests de las herramientas no necesitan red ni dependencias externas:

```sh
python3 -I tools/test_osm_tracks.py
python3 -I tools/test_osm_to_v2.py
python3 -I tools/test_estima_pista.py
```

También se pueden lanzar todos de una vez con `python3 -I tools/test_*.py`.

## Datos y estimaciones

La geometría de los circuitos sale de OpenStreetMap:

1. `tools/osm_tracks.py` descarga la geometría una sola vez y de forma manual, en el equipo de la persona, y la
   guarda en `tools/osm/`. La web nunca lanza esta descarga.
2. `tools/osm_to_v2.py` proyecta, orienta y simplifica esa geometría al formato que usa la web, sin red.
3. `tools/estima_pista.py` detecta las curvas candidatas sobre la forma real y la orden `monta` construye
   `data/circuits.json` en versión 2.

Las curvas, la trazada y los puntos de frenada son **estimaciones** propias calculadas sobre esa forma real: no son
datos oficiales del circuito ni telemetría de iRacing.

Los tiempos de referencia de `data/reference-times.json` también son estimaciones orientativas en este momento
(`"source": "estimate"`). Está pendiente el script local que los generará desde la API de iRacing; cuando exista,
solo se publicarán agregados (medianas y percentiles por circuito, coche, licencia y división), nunca nombres ni
identificadores de otros pilotos.

## Licencias

- **Código**: Apache-2.0. El texto completo está en [`LICENSE`](LICENSE).
- **Datos de los circuitos**: `data/circuits.json` (el índice), los ficheros `data/circuits/<id>.json` (la geometría
  de cada circuito) y los datos intermedios de `tools/osm/` derivados de OpenStreetMap (`catalogo.json`,
  `tanda-*.json`, los `*.v2.json`, `*.candidatos.json` y `*.curvas.json`, y el `.json` de cada circuito) se publican
  bajo la Open Database License (ODbL 1.0). La geometría procede de OpenStreetMap y se cita como «© colaboradores de
  OpenStreetMap». La atribución y las condiciones están en <https://www.openstreetmap.org/copyright>.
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

## Despliegue

GitHub Pages publica la rama `main` desde la raíz del repositorio. No hay GitHub Actions, ni proceso de compilación,
ni paso de generación: los archivos que se ven en el repositorio son los que sirve la web.

## Seguridad

Si encuentras un fallo de seguridad, sigue las indicaciones de [`SECURITY.md`](SECURITY.md). No lo publiques en una
incidencia pública.
