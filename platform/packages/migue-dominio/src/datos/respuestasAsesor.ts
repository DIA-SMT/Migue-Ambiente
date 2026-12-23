/**
 * Lo que el asesor contesta desde el panel, visto desde quien lo entrega.
 *
 * El panel no le puede escribir a nadie: no tiene las credenciales de los
 * canales, y está bien que no las tenga. Deja la respuesta en
 * `respuestas_asesor` y el barrido del bot
 * (`bots/migue-ambiente/src/respuestasAsesor.ts`) la busca acá, la manda y anota
 * cómo le fue, que es lo que el asesor ve en la pantalla.
 *
 * Se TOMA antes de mandar, como en la encuesta y en el seguimiento: marcándola
 * después, dos barridos que se superponen se la mandan dos veces al vecino. El
 * costo es que si el bot se apaga en el medio no se sabe si llegó; esas quedan
 * como fallidas y el asesor decide si la vuelve a mandar.
 */
import { obtenerCliente } from "./cliente.ts";
import { ErrorDeEscritura } from "./conversaciones.ts";
import type { Canal } from "../mensajeria.ts";

export interface RespuestaPorEntregar {
  readonly id: string;
  readonly texto: string;
  readonly canal: Canal;
  /** El chat del vecino, o null si la alerta perdió su conversación. */
  readonly canalUsuarioId: string | null;
  readonly conversacionId: string | null;
}

/** La tabla no existe: la 051 todavía no está aplicada. */
const faltaLaTabla = (error: { code?: string } | null) =>
  error?.code === "42P01" || error?.code === "PGRST205";

/**
 * Las que esperan salir, de la más vieja a la más nueva.
 *
 * El chat del vecino sale de la conversación y no se copió en la alerta: es un
 * identificador de contacto, y cuantos menos lugares lo guarden, mejor.
 */
export async function respuestasPorEntregar(limite = 20): Promise<RespuestaPorEntregar[]> {
  const db = obtenerCliente();
  const { data, error } = await db
    .from("respuestas_asesor")
    .select("id, texto, alerta_id")
    .eq("entrega", "pendiente")
    .order("creada_en")
    .limit(limite);
  // Sin la tabla no hay nada que entregar: se espera callado, en vez de llenar
  // el log de errores tres veces por minuto.
  if (faltaLaTabla(error)) return [];
  if (error) throw new ErrorDeEscritura("respuestas_asesor", error.message);
  if (!data || data.length === 0) return [];

  const alertas = await db
    .from("alertas_asesor")
    .select("id, canal, conversacion_id")
    .in("id", [...new Set(data.map((r) => r.alerta_id as string))]);
  if (alertas.error) throw new ErrorDeEscritura("alertas_asesor", alertas.error.message);
  const alertaDe = new Map((alertas.data ?? []).map((a) => [a.id as string, a]));

  const ids = [...new Set((alertas.data ?? []).map((a) => a.conversacion_id as string | null))].filter(
    (id): id is string => id !== null,
  );
  const conversaciones =
    ids.length === 0
      ? { data: [], error: null }
      : await db.from("conversaciones").select("id, canal_usuario_id").in("id", ids);
  if (conversaciones.error) throw new ErrorDeEscritura("conversaciones", conversaciones.error.message);
  const chatDe = new Map((conversaciones.data ?? []).map((c) => [c.id as string, c.canal_usuario_id as string]));

  return data.flatMap((r) => {
    const alerta = alertaDe.get(r.alerta_id as string);
    if (!alerta) return [];
    const conversacionId = (alerta.conversacion_id ?? null) as string | null;
    return [
      {
        id: r.id as string,
        texto: r.texto as string,
        canal: alerta.canal as Canal,
        canalUsuarioId: conversacionId === null ? null : (chatDe.get(conversacionId) ?? null),
        conversacionId,
      },
    ];
  });
}

/** La toma para mandarla. false si ya la tomó otro barrido. */
export async function tomarRespuesta(id: string): Promise<boolean> {
  const { data, error } = await obtenerCliente()
    .from("respuestas_asesor")
    .update({ entrega: "enviando", tomada_en: new Date().toISOString() })
    .eq("id", id)
    .eq("entrega", "pendiente")
    .select("id");
  if (error) throw new ErrorDeEscritura("respuestas_asesor", error.message);
  return (data?.length ?? 0) > 0;
}

/** Anota que salió, o por qué no. El motivo lo lee el asesor. */
export async function anotarEntrega(id: string, motivoDelFallo: string | null): Promise<void> {
  const { error } = await obtenerCliente()
    .from("respuestas_asesor")
    .update(
      motivoDelFallo === null
        ? { entrega: "entregada", entregada_en: new Date().toISOString(), error_entrega: null }
        : { entrega: "fallida", error_entrega: motivoDelFallo },
    )
    .eq("id", id)
    .eq("entrega", "enviando");
  if (error) throw new ErrorDeEscritura("respuestas_asesor", error.message);
}

/** Las que quedaron a medio mandar porque el bot se apagó. Devuelve cuántas. */
export async function cerrarRespuestasHuerfanas(motivo: string, tomadasAntesDe: Date): Promise<number> {
  const { data, error } = await obtenerCliente()
    .from("respuestas_asesor")
    .update({ entrega: "fallida", error_entrega: motivo })
    .eq("entrega", "enviando")
    .lt("tomada_en", tomadasAntesDe.toISOString())
    .select("id");
  if (faltaLaTabla(error)) return 0;
  if (error) throw new ErrorDeEscritura("respuestas_asesor", error.message);
  return data?.length ?? 0;
}
