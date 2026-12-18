import { redirect } from "next/navigation";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";
import { Armazon } from "@/componentes/Armazon";
import { DIA_LEGIBLE } from "@/lib/reglas";
import { MapaZonas, type PedidoDelMapa, type ZonaDelMapa } from "./MapaZonas";

export const dynamic = "force-dynamic";

/**
 * El mapa de las zonas de recolección, con los pedidos en curso encima.
 *
 * Lo pidió el área en diciembre de 2026, junto con su mapa de zonas: «la idea
 * es que ese mapa lo agreguemos en el dashboard». Desde la 045 el bot usa esas
 * mismas formas para saber de qué zona es un pedido y qué día entra en la
 * orden, así que esta pantalla también es la forma de VER lo que el bot está
 * usando: si un borde está mal, acá se nota antes que en un vecino con el día
 * equivocado.
 *
 * Los días y la hora salen de `zonas_recoleccion`, que se edita en Reglas, y no
 * del mapa original: ese mapa trae una frecuencia por zona que no coincide con
 * los días de carga de los residuos no habituales.
 *
 * Al navegador llega lo justo para dibujar: tipo, dirección, zona, barrio,
 * distrito y fechas de cada pedido. Ni el nombre ni el chat del vecino.
 */
export default async function PaginaZonas() {
  const persona = await personaActual();
  if (!persona) redirect("/ingresar");

  const supabase = await clienteServidor();

  // `*` y no la lista de columnas: `poligono`, `latitude` y compañía llegan
  // con la 045, y sin ella la pantalla tiene que mostrar las zonas sin forma
  // en vez de un error.
  const { data: zonas, error: errorZ } = await supabase
    .from("zonas_recoleccion")
    .select("*")
    .order("nombre");

  const desde = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data: tickets, error: errorT } = await supabase
    .from("tickets")
    .select("*")
    .eq("status", "En Proceso")
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(500);

  const zonasDelMapa: ZonaDelMapa[] = (zonas ?? []).map((z: Record<string, unknown>) => ({
    id: String(z["id"]),
    nombre: String(z["nombre"]),
    dias: enumerarDias((z["dias"] ?? []) as string[]),
    horaSacar: (z["hora_sacar"] ?? null) as string | null,
    activa: z["activo"] !== false,
    poligono: z["poligono"] ?? null,
  }));

  const pedidos: PedidoDelMapa[] = (tickets ?? [])
    .filter((t: Record<string, unknown>) => t["latitude"] != null && t["longitude"] != null)
    .map((t: Record<string, unknown>) => ({
      id: String(t["id"]),
      tipo: String(t["ticket_type"] ?? "Pedido"),
      direccion: String(t["address"] ?? ""),
      zona: (t["zone"] ?? null) as string | null,
      barrio: (t["neighborhood"] ?? null) as string | null,
      distrito: (t["district"] ?? null) as number | null,
      diaCarga: (t["pickup_date"] ?? null) as string | null,
      vence: (t["sla_deadline"] ?? null) as string | null,
      lat: Number(t["latitude"]),
      lon: Number(t["longitude"]),
    }));

  const sinPunto = (tickets ?? []).length - pedidos.length;
  const error = errorZ ?? errorT;

  return (
    <Armazon persona={persona} actual="/zonas">
      <main>
        <div className="titulo-pagina">
          <h1>Mapa de zonas</h1>
        </div>
        <p className="bajada">
          Las zonas de recolección que usa Migue para decirle a cada vecino qué día entra su pedido
          en la orden, y los pedidos en curso de los últimos 30 días que tienen ubicación. Tocá
          cualquier punto del mapa para ver en qué zona, barrio y distrito cae. Los barrios y los
          distritos son los del GIS municipal, los mismos que usa CIMBA. Los días y la hora se
          cambian en Reglas → Puntos y Zonas.
        </p>

        {error && <div className="aviso mal">No pude leer el mapa: {error.message}</div>}

        <MapaZonas zonas={zonasDelMapa} pedidos={pedidos} pedidosSinPunto={sinPunto} />
      </main>
    </Armazon>
  );
}

/** «lunes, miércoles y viernes», en orden de semana como los guarda Reglas. */
function enumerarDias(dias: readonly string[]): string {
  const nombres: Record<string, string> = DIA_LEGIBLE;
  const legibles = dias.map((d) => (nombres[d] ?? d).toLowerCase());
  if (legibles.length <= 1) return legibles.join("");
  return `${legibles.slice(0, -1).join(", ")} y ${legibles.at(-1)}`;
}
