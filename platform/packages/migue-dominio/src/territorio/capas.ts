/**
 * Los barrios y los distritos de San Miguel de Tucumán, los mismos que usa CIMBA.
 *
 * DE DÓNDE SALEN. Del GIS municipal, a través de CIMBA (el sistema de bacheo de
 * la Dirección de Obras Viales, repo DIA-SMT/CIMBA), que los tiene pasados a
 * grados WGS84 en `apps/web/public/data`. La herramienta
 * `herramientas/territorio-desde-cimba.mjs` los copia acá; si el GIS cambia, se
 * vuelve a correr y el diff dice qué cambió. Nadie los edita a mano.
 *
 * POR QUÉ EN EL CÓDIGO Y NO EN LA BASE. Las zonas de recolección viven en la
 * base porque el área las puede cambiar. Los barrios y los distritos no son una
 * decisión del área: son la geografía de la ciudad, cambian con una ordenanza y
 * no desde el panel. En el código viajan versionados, se prueban sin base, y el
 * bot no los vuelve a bajar cada sesenta segundos con el catálogo.
 *
 * El panel los sirve al navegador desde acá (`app/mapa/[capa]/route.ts`): un
 * solo archivo, así el mapa dibuja los mismos bordes con los que el bot decide.
 *
 * Se lee una vez, al importar el módulo: son 170 KB.
 */
import datosBarrios from "./barrios.json" with { type: "json" };
import datosDistritos from "./distritos.json" with { type: "json" };
import { leerGeometria, type Poligonos } from "../reglas/zonas.ts";
import type { LugarConForma } from "../reglas/territorio.ts";

export type Barrio = LugarConForma;

export interface Distrito extends LugarConForma {
  /** El número oficial: el Distrito 7 es 7. */
  readonly numero: number;
}

interface Feature {
  readonly properties: { readonly nombre?: unknown; readonly numero?: unknown };
  readonly geometry: unknown;
}

/**
 * La forma de cada lugar, leída con la MISMA función que las zonas. Un lugar
 * que no se puede leer es un error del archivo, no un barrio sin forma: rompe
 * al importar, y la prueba de este módulo lo ve antes que nadie.
 */
function leer(features: readonly Feature[], capa: string): { nombre: string; numero: unknown; poligonos: Poligonos }[] {
  return features.map((f, i) => {
    const nombre = typeof f.properties.nombre === "string" ? f.properties.nombre : "";
    const poligonos = leerGeometria(f.geometry);
    if (nombre === "" || poligonos === null) {
      throw new Error(`${capa}: el lugar ${i} (${nombre || "sin nombre"}) no se puede leer`);
    }
    return { nombre, numero: f.properties.numero, poligonos };
  });
}

/** Los barrios, en orden alfabético. Hay nombres repetidos: «San José» son dos lugares. */
export const BARRIOS: readonly Barrio[] = leer(datosBarrios.features as readonly Feature[], "barrios").map(
  ({ nombre, poligonos }) => ({ nombre, poligonos }),
);

/** Los distritos, por número. */
export const DISTRITOS: readonly Distrito[] = leer(datosDistritos.features as readonly Feature[], "distritos").map(
  ({ nombre, numero, poligonos }) => ({ nombre, numero: Number(numero), poligonos }),
);

/** Las capas tal como están en los archivos, para el mapa del panel. */
export const GEOJSON = {
  barrios: datosBarrios,
  distritos: datosDistritos,
} as const;
