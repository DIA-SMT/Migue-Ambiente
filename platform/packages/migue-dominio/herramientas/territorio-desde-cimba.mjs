/**
 * Trae los barrios y los distritos de la ciudad desde CIMBA, el sistema de
 * bacheo de la Municipalidad, y los deja en `src/territorio/`.
 *
 *   cd platform/packages/migue-dominio
 *   node herramientas/territorio-desde-cimba.mjs <carpeta de CIMBA>
 *
 * La carpeta es la raíz del repo de CIMBA (DIA-SMT/CIMBA); el script lee
 * `apps/web/public/data/barrios.json` y `distritos.json`, que son las capas del
 * GIS municipal ya pasadas a grados WGS84.
 *
 * POR QUÉ EXISTE. Migue Ambiente y CIMBA hablan de la misma ciudad y cada uno
 * tenía su mapa: el panel de Migue mostraba 285 barrios sacados de otro mapa, y
 * CIMBA trabaja con los 327 del GIS municipal y los 20 distritos oficiales. Para
 * que un pedido de Ambiente y un bache de Obras Viales digan el mismo barrio, se
 * usa la capa de CIMBA. Este script es la única forma en que entra: si el GIS
 * cambia y CIMBA lo actualiza, se vuelve a correr y el diff muestra qué cambió.
 *
 * QUÉ HACE CON LOS DATOS, y nada más:
 *
 *   · Se queda con el nombre (y el número, en los distritos). Lo demás es de
 *     bacheo: `problemas` marca barrios con baches reportados.
 *   · Toda geometría sale como MultiPolygon, que es la forma que lee
 *     `leerGeometria` del dominio. Si alguna no se puede leer, el script falla
 *     en vez de dejar un barrio torcido.
 *   · Arregla mayúsculas que el GIS trae rotas («Juan Xxiii», «GüMes») y
 *     espacios dobles. No cambia ningún nombre: «Copiaat I» queda así, porque
 *     corregir una ortografía es decidir cómo se llama un barrio.
 *   · Escribe un barrio por línea, para que un diff de una actualización se
 *     pueda leer.
 *
 * No sale a internet ni toca la base.
 */
import fs from "node:fs";
import path from "node:path";

const raizCimba = process.argv[2];
if (!raizCimba) {
  console.error("Uso: node herramientas/territorio-desde-cimba.mjs <carpeta de CIMBA>");
  process.exit(1);
}

const origen = path.join(raizCimba, "apps", "web", "public", "data");
const destino = path.join(import.meta.dirname, "..", "src", "territorio");

function leer(nombre) {
  const archivo = path.join(origen, nombre);
  const datos = JSON.parse(fs.readFileSync(archivo, "utf8"));
  if (datos?.type !== "FeatureCollection" || !Array.isArray(datos.features)) {
    throw new Error(`${archivo} no es un FeatureCollection`);
  }
  return datos.features;
}

const esPar = (p) => Array.isArray(p) && p.length >= 2 && p.every((x) => Number.isFinite(x));

/** Seis decimales son once centímetros: más es ruido del GIS. */
const redondear = (x) => Math.round(x * 1e6) / 1e6;

function comoMultiPoligono(geometria, quien) {
  const coords =
    geometria?.type === "Polygon"
      ? [geometria.coordinates]
      : geometria?.type === "MultiPolygon"
        ? geometria.coordinates
        : null;
  if (!Array.isArray(coords) || coords.length === 0) throw new Error(`${quien}: no es un polígono`);
  return {
    type: "MultiPolygon",
    coordinates: coords.map((poligono) =>
      poligono.map((anillo) => {
        if (!Array.isArray(anillo) || anillo.length < 4 || !anillo.every(esPar)) {
          throw new Error(`${quien}: tiene un anillo que no se puede leer`);
        }
        return anillo.map(([lon, lat]) => [redondear(lon), redondear(lat)]);
      }),
    ),
  };
}

/** Mayúsculas que el GIS trae rotas. Sólo forma, nunca el nombre. */
function prolijo(nombre) {
  return String(nombre)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\bXxiii\b/g, "XXIII")
    .replace(/\bGüMes\b/g, "Güemes");
}

function escribir(nombre, features) {
  const lineas = features.map((f) => "  " + JSON.stringify(f));
  const texto = `{"type":"FeatureCollection","features":[\n${lineas.join(",\n")}\n]}\n`;
  fs.writeFileSync(path.join(destino, nombre), texto);
  console.log(`${nombre}: ${features.length} · ${(texto.length / 1024).toFixed(0)} KB`);
}

const barrios = leer("barrios.json")
  .map((f, i) => {
    const nombre = prolijo(f.properties?.nombre ?? "");
    if (!nombre) throw new Error(`el barrio ${i} no tiene nombre`);
    return {
      type: "Feature",
      properties: { nombre },
      geometry: comoMultiPoligono(f.geometry, nombre),
    };
  })
  .sort((a, b) => a.properties.nombre.localeCompare(b.properties.nombre, "es"));

const distritos = leer("distritos.json")
  .map((f) => {
    const numero = Number(f.properties?.id);
    if (!Number.isInteger(numero) || numero <= 0) throw new Error("un distrito no tiene número");
    return {
      type: "Feature",
      properties: { numero, nombre: prolijo(f.properties?.nombre ?? `Distrito ${numero}`) },
      geometry: comoMultiPoligono(f.geometry, `Distrito ${numero}`),
    };
  })
  .sort((a, b) => a.properties.numero - b.properties.numero);

fs.mkdirSync(destino, { recursive: true });
escribir("barrios.json", barrios);
escribir("distritos.json", distritos);
