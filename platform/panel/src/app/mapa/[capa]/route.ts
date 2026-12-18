/**
 * Las capas del mapa —barrios y distritos— servidas desde el dominio.
 *
 * POR QUÉ UNA RUTA Y NO UN ARCHIVO EN `public/`. Hasta diciembre de 2026 el
 * panel tenía su propia copia de los barrios (285, de otro mapa) y el bot no
 * tenía ninguna. Ahora el bot decide el barrio de cada pedido con la capa del
 * GIS municipal que usa CIMBA, y el mapa tiene que dibujar esos mismos bordes:
 * si fueran dos archivos, tarde o temprano dirían cosas distintas. Esta ruta
 * sirve el mismo dato que importa el bot (`@migue/dominio/territorio`).
 *
 * Se arma en el build (`force-static`), como un archivo más: no hay consulta ni
 * cálculo por pedido. Sigue detrás del proxy, como el resto del panel, aunque
 * los bordes de los barrios no son un dato reservado.
 *
 * La URL termina en `.geojson` para que quede claro qué es al bajarla, y es la
 * misma que tenía el archivo viejo.
 */
import { GEOJSON } from "@migue/dominio/territorio";

export const dynamic = "force-static";
/** Sólo estas capas: cualquier otro nombre es 404, sin pasar por el código. */
export const dynamicParams = false;

const CAPAS: Readonly<Record<string, unknown>> = {
  "barrios.geojson": GEOJSON.barrios,
  "distritos.geojson": GEOJSON.distritos,
};

export function generateStaticParams() {
  return Object.keys(CAPAS).map((capa) => ({ capa }));
}

export async function GET(_pedido: Request, { params }: { params: Promise<{ capa: string }> }) {
  const { capa } = await params;
  const datos = CAPAS[capa];
  if (datos === undefined) return new Response("No existe esa capa", { status: 404 });
  return new Response(JSON.stringify(datos), {
    headers: { "content-type": "application/geo+json; charset=utf-8" },
  });
}
