/**
 * Lo que la orden del día lee de la base. Lo usan la pantalla, el Word y la
 * planilla, así los tres traen exactamente los mismos pedidos.
 *
 * No es un módulo `"use server"`: no se llama desde el navegador, lo importan
 * un Server Component y dos Route Handlers. Lee con el cliente de la sesión, así
 * que lo que devuelve lo decide RLS como en el resto del panel.
 *
 * Cinco consultas, y no una con `or`:
 *   · los retiros del día elegido, por `pickup_date` y no por fecha de
 *     creación: la bandeja de casos trae los últimos 200 y con eso una orden
 *     grande podía quedar cortada sin que nadie lo notara;
 *   · los retiros de días que ya pasaron y siguen En Proceso, sin tope de
 *     antigüedad: el área pidió que sigan saliendo hasta que se hagan;
 *   · los retiros sin zona de los últimos 30 días, que no tienen día;
 *   · los basurales, volcaderos y faltas de recolección pendientes, sin tope de
 *     antigüedad: el área definió que van todos (29/12/2026). Sacar los viejos
 *     sería decidir por el área que ya no hace falta limpiarlos;
 *   · los días con retiros en curso desde hoy, para saltar a uno.
 */
import { clienteServidor } from "@/lib/supabase-servidor";
import {
  corteDeAtrasados,
  finDelDia,
  SIN_ZONA,
  TIPO_RETIRO,
  TIPOS_PENDIENTES,
  type FiltroOrden,
  type ListasDeLaOrden,
} from "@/lib/orden";
import type { Ticket } from "@/lib/tipos";

/** Techo por consulta. Muy por encima de una orden real; está para que nada se cuelgue. */
const TECHO = 2000;

/** Los retiros sin zona. Lo mismo que «pedido en curso» en el bot: más viejo que esto, ya no se busca. */
const DIAS_SIN_ZONA = 30;

export interface ZonaDeLaOrden {
  readonly nombre: string;
  readonly dias: readonly string[];
  readonly horaSacar: string | null;
}

export interface LecturaOrden extends ListasDeLaOrden {
  readonly zonas: readonly ZonaDeLaOrden[];
  readonly proximos: readonly Pick<Ticket, "pickup_date" | "zone">[];
  /** Algo no se pudo leer. La pantalla lo muestra; el Word y la planilla no se bajan a medias. */
  readonly error: string | null;
  /** Alguna consulta trajo menos de lo que hay: la lista está incompleta. */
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
    .select("*", { count: "exact" })
    .eq("ticket_type", TIPO_RETIRO)
    .eq("pickup_date", f.dia);
  if (f.zona !== null && f.zona !== SIN_ZONA) delDia = delDia.eq("zone", f.zona);
  if (f.canal !== null) delDia = delDia.eq("channel", f.canal);

  let atrasados = supabase
    .from("tickets")
    .select("*", { count: "exact" })
    .eq("ticket_type", TIPO_RETIRO)
    .eq("status", "En Proceso")
    .lt("pickup_date", corteDeAtrasados(f.dia, hoy))
    // Los sin zona ya vienen en su propia lista: así ninguno sale dos veces.
    .not("zone", "is", null);
  if (f.zona !== null && f.zona !== SIN_ZONA) atrasados = atrasados.eq("zone", f.zona);
  if (f.canal !== null) atrasados = atrasados.eq("channel", f.canal);

  const desde = new Date(Date.now() - DIAS_SIN_ZONA * 86_400_000).toISOString();
  let sinZona = supabase
    .from("tickets")
    .select("*", { count: "exact" })
    .eq("ticket_type", TIPO_RETIRO)
    .is("zone", null)
    .gte("created_at", desde);
  if (f.canal !== null) sinZona = sinZona.eq("channel", f.canal);

  let pendientes = supabase
    .from("tickets")
    .select("*", { count: "exact" })
    .in("ticket_type", [...TIPOS_PENDIENTES])
    .eq("status", "En Proceso")
    .lt("created_at", finDelDia(f.dia).toISOString());
  if (f.zona === SIN_ZONA) pendientes = pendientes.is("zone", null);
  else if (f.zona !== null) pendientes = pendientes.eq("zone", f.zona);
  if (f.canal !== null) pendientes = pendientes.eq("channel", f.canal);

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
  const nada = Promise.resolve({ data: [], error: null, count: 0 });
  const [d, v, s, a, p] = await Promise.all([
    f.zona === SIN_ZONA ? nada : delDia.order("created_at").limit(TECHO),
    f.zona === SIN_ZONA ? nada : atrasados.order("created_at").limit(TECHO),
    pideSinZona ? sinZona.order("created_at").limit(TECHO) : nada,
    pendientes.order("created_at").limit(TECHO),
    proximos.limit(TECHO),
  ]);

  const errores = [errorZ, d.error, v.error, s.error, a.error, p.error];
  const error = errores.some(faltaLa045)
    ? "La base todavía no tiene la zona ni el día de la orden de cada pedido: falta aplicar la migración 045."
    : (errores.find((e) => e !== null)?.message ?? null);


  return {
    zonas: (zonas ?? [])
      .filter((z: Record<string, unknown>) => z["activo"] !== false)
      .map((z: Record<string, unknown>) => ({
        nombre: String(z["nombre"]),
        dias: (z["dias"] ?? []) as string[],
        horaSacar: (z["hora_sacar"] ?? null) as string | null,
      })),
    delDia: (d.data ?? []) as Ticket[],
    atrasados: (v.data ?? []) as Ticket[],
    sinZona: (s.data ?? []) as Ticket[],
    pendientes: (a.data ?? []) as Ticket[],
    proximos: (p.data ?? []) as Pick<Ticket, "pickup_date" | "zone">[],
    error,
    // Contra el total que cuenta la base y no contra TECHO: Supabase tiene su
    // propio máximo de filas por consulta, que puede ser más bajo que el nuestro,
    // y corta sin dar error.
    cortada: [d, v, s, a].some((r) => (r.count ?? 0) > (r.data?.length ?? 0)),
  };
}
