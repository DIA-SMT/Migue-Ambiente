/**
 * Lo que la orden del día lee de la base. Lo usan la pantalla y la planilla,
 * así las dos traen exactamente los mismos pedidos.
 *
 * No es un módulo `"use server"`: no se llama desde el navegador, lo importan
 * un Server Component y un Route Handler. Lee con el cliente de la sesión, así
 * que lo que devuelve lo decide RLS como en el resto del panel.
 *
 * Tres consultas, y no una con `or`:
 *   · los retiros del día elegido, por `pickup_date` y no por fecha de
 *     creación: la bandeja de casos trae los últimos 200 y con eso una orden
 *     grande podía quedar cortada sin que nadie lo notara;
 *   · los retiros sin zona de los últimos 30 días, que no tienen día;
 *   · los días con pedidos en curso desde hoy, para saltar a uno.
 */
import { clienteServidor } from "@/lib/supabase-servidor";
import { SIN_ZONA, TIPO_RETIRO, type FiltroOrden } from "@/lib/orden";
import type { Ticket } from "@/lib/tipos";

/** Techo por consulta. Muy por encima de una orden real; está para que nada se cuelgue. */
const TECHO = 2000;

/** Lo mismo que «pedido en curso» en el bot: más viejo que esto, ya no se busca. */
const DIAS_SIN_ZONA = 30;

export interface ZonaDeLaOrden {
  readonly nombre: string;
  readonly dias: readonly string[];
  readonly horaSacar: string | null;
}

export interface LecturaOrden {
  readonly zonas: readonly ZonaDeLaOrden[];
  readonly delDia: readonly Ticket[];
  readonly sinZona: readonly Ticket[];
  readonly proximos: readonly Pick<Ticket, "pickup_date" | "zone">[];
  /** Algo no se pudo leer. La pantalla lo muestra; la planilla no se baja a medias. */
  readonly error: string | null;
  /** Alguna consulta llegó al techo: la lista puede estar incompleta. */
  readonly cortada: boolean;
}

/** La columna no existe: falta la 045. Postgres o PostgREST, según por dónde se entere. */
function faltaLa045(error: { code?: string } | null): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

export async function leerOrden(f: FiltroOrden, hoy: string): Promise<LecturaOrden> {
  const supabase = await clienteServidor();

  const { data: zonas, error: errorZ } = await supabase
    .from("zonas_recoleccion")
    .select("*")
    .order("nombre");

  let delDia = supabase
    .from("tickets")
    .select("*")
    .eq("ticket_type", TIPO_RETIRO)
    .eq("pickup_date", f.dia);
  if (f.zona !== null && f.zona !== SIN_ZONA) delDia = delDia.eq("zone", f.zona);
  if (f.canal !== null) delDia = delDia.eq("channel", f.canal);

  const desde = new Date(Date.now() - DIAS_SIN_ZONA * 86_400_000).toISOString();
  let sinZona = supabase
    .from("tickets")
    .select("*")
    .eq("ticket_type", TIPO_RETIRO)
    .is("zone", null)
    .gte("created_at", desde);
  if (f.canal !== null) sinZona = sinZona.eq("channel", f.canal);

  // Los días con pedidos, con el mismo canal que se está mirando: si no, el
  // atajo diría «Norte 5» y al tocarlo aparecerían tres.
  let proximos = supabase
    .from("tickets")
    .select("pickup_date, zone")
    .eq("ticket_type", TIPO_RETIRO)
    .eq("status", "En Proceso")
    .gte("pickup_date", hoy);
  if (f.canal !== null) proximos = proximos.eq("channel", f.canal);

  const pideSinZona = f.zona === null || f.zona === SIN_ZONA;
  const [d, s, p] = await Promise.all([
    f.zona === SIN_ZONA ? Promise.resolve({ data: [], error: null }) : delDia.order("created_at").limit(TECHO),
    pideSinZona ? sinZona.order("created_at").limit(TECHO) : Promise.resolve({ data: [], error: null }),
    proximos.limit(TECHO),
  ]);

  const errores = [errorZ, d.error, s.error, p.error];
  const error = errores.some(faltaLa045)
    ? "La base todavía no tiene la zona ni el día de la orden de cada pedido: falta aplicar la migración 045."
    : (errores.find((e) => e !== null)?.message ?? null);

  const delDiaFilas = (d.data ?? []) as Ticket[];
  const sinZonaFilas = (s.data ?? []) as Ticket[];

  return {
    zonas: (zonas ?? [])
      .filter((z: Record<string, unknown>) => z["activo"] !== false)
      .map((z: Record<string, unknown>) => ({
        nombre: String(z["nombre"]),
        dias: (z["dias"] ?? []) as string[],
        horaSacar: (z["hora_sacar"] ?? null) as string | null,
      })),
    delDia: delDiaFilas,
    sinZona: sinZonaFilas,
    proximos: (p.data ?? []) as Pick<Ticket, "pickup_date" | "zone">[],
    error,
    cortada: delDiaFilas.length >= TECHO || sinZonaFilas.length >= TECHO,
  };
}
