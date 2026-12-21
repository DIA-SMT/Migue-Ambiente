/**
 * La planilla de la orden del día, en CSV.
 *
 * Lee con la misma consulta que la pantalla (`consulta.ts`) y arma las filas
 * con las mismas columnas (`lib/orden.ts`): baja lo que se está viendo.
 *
 * Trae nombres y direcciones de vecinos, así que:
 *   · exige estar en el padrón, como cualquier pantalla. RLS ya devolvería
 *     cero filas a quien no está, pero una planilla vacía que se baja igual
 *     hace pensar que no hubo pedidos; mejor un 401 que diga lo que pasa;
 *   · `no-store`, para que ni el navegador ni un proxy la guarden;
 *   · si algo no se pudo leer, o la lista llegó al techo de la consulta, no se
 *     baja a medias: una orden con la mitad de los pedidos es peor que
 *     ninguna, porque nadie se entera de lo que falta.
 */
import { personaActual } from "@/lib/supabase-servidor";
import { agruparOrden, hoyEnTucuman, leerFiltro, nombreDePlanilla, planillaCsv } from "@/lib/orden";
import { leerOrden } from "../consulta";

export const dynamic = "force-dynamic";

export async function GET(pedido: Request) {
  const persona = await personaActual();
  if (!persona) return new Response("Tenés que entrar al panel para bajar la planilla.", { status: 401 });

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

  const grupos = agruparOrden(
    lectura.delDia,
    lectura.sinZona,
    lectura.zonas.map((z) => z.nombre),
    filtro,
  );

  return new Response(planillaCsv(grupos), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nombreDePlanilla(filtro)}"`,
      "cache-control": "no-store",
    },
  });
}
