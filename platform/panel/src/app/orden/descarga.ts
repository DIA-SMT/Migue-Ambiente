/**
 * Lo que comparten las dos descargas de la orden: el Word y la planilla.
 *
 * Leen con la misma consulta que la pantalla (`consulta.ts`), así que baja lo
 * que se está viendo. Traen direcciones de vecinos —y la planilla, nombres—:
 *   · exigen estar en el padrón, como cualquier pantalla. RLS ya devolvería
 *     cero filas a quien no está, pero un archivo vacío que se baja igual hace
 *     pensar que no hubo pedidos; mejor un 401 que diga lo que pasa;
 *   · `no-store`, para que ni el navegador ni un proxy los guarden;
 *   · si algo no se pudo leer, o la base cortó la lista, no se baja a medias:
 *     una orden con la mitad de los pedidos es peor que ninguna, porque nadie se
 *     entera de lo que falta.
 */
import { personaActual } from "@/lib/supabase-servidor";
import {
  agruparOrden,
  hoyEnTucuman,
  leerFiltro,
  nombreDeArchivo,
  type FiltroOrden,
  type GrupoOrden,
} from "@/lib/orden";
import { leerOrden } from "./consulta";

const TIPO_MIME = {
  csv: "text/csv; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export async function bajarOrden(
  pedido: Request,
  extension: keyof typeof TIPO_MIME,
  armar: (grupos: readonly GrupoOrden[], filtro: FiltroOrden) => BodyInit | Promise<BodyInit>,
): Promise<Response> {
  const persona = await personaActual();
  if (!persona) return new Response("Tenés que entrar al panel para bajar la orden.", { status: 401 });

  const hoy = hoyEnTucuman();
  const filtro = leerFiltro(Object.fromEntries(new URL(pedido.url).searchParams), hoy);
  const lectura = await leerOrden(filtro, hoy);
  const problema = lectura.error
    ? `No pude leer la orden: ${lectura.error}`
    : lectura.cortada
      ? "La orden pasó el máximo que se puede bajar de una vez. Elegí una zona o un canal."
      : null;
  if (problema) {
    return new Response(problema, {
      status: 500,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const grupos = agruparOrden(lectura, lectura.zonas.map((z) => z.nombre), filtro);
  return new Response(await armar(grupos, filtro), {
    headers: {
      "content-type": TIPO_MIME[extension],
      "content-disposition": `attachment; filename="${nombreDeArchivo(filtro, extension)}"`,
      "cache-control": "no-store",
    },
  });
}
