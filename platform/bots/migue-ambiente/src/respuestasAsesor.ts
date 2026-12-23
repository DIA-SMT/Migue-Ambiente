/**
 * El barrido que le entrega al vecino lo que un asesor contestó desde el panel.
 *
 * POR QUÉ EXISTE. En Telegram no hay teléfono al que llamar y el panel no puede
 * escribirle a nadie: «el panel nunca toca Telegram» es una decisión, no una
 * falta. El asesor escribe en Pedidos de asesor, la respuesta queda en
 * `respuestas_asesor`, y este proceso —el único con las credenciales de los
 * canales— la manda y anota cómo le fue. Lo que contesta el vecino después lo
 * atiende Migue, como cualquier mensaje.
 *
 * POR QUÉ UN BARRIDO. Por lo mismo que la encuesta y el seguimiento: mira la
 * base y encuentra lo pendiente aunque el proceso haya estado caído. Cada veinte
 * segundos, porque del otro lado hay una persona esperando que diga «entregada».
 *
 * EN EL CHAT WEB NO HAY A QUIÉN MANDARLE: queda en el buzón un mes, que es lo que
 * dura la sesión del navegador y lo que se le dijo al vecino.
 *
 * WHATSAPP NO, por ahora: Meta sólo deja contestar dentro de las 24 h del último
 * mensaje. La base ya rechaza la respuesta; si igual llega una, se marca como
 * fallida en vez de dejarla esperando para siempre.
 */
import { createLogger } from "@bots/core";
import {
  anotarEntrega,
  cerrarRespuestasHuerfanas,
  descripcionDeError,
  mensajeDeRespuesta,
  obtenerCatalogo,
  registrarSaliente,
  respuestasPorEntregar,
  tomarRespuesta,
  type RespuestaPorEntregar,
} from "@migue/dominio";
import { GrammyError, type Bot } from "grammy";
import { renderizar } from "./canal/telegram/renderizar.ts";
import type { CanalWeb } from "./canal/web/adaptador.ts";
import { VIDA_SESION_SEGUNDOS } from "./canal/web/sesiones.ts";

const log = createLogger("respuestas");

const CADA_MS = 20_000;

/**
 * Cuánto puede estar una respuesta «enviando». Mandar un mensaje lleva segundos:
 * pasados cinco minutos, el proceso que la tomó ya no existe.
 */
const HUERFANA_MS = 5 * 60_000;

/** Lo que se lee y se escribe en la base. Aparte, para probar el barrido sin ella. */
export interface DatosDeRespuestas {
  readonly pendientes: () => Promise<readonly RespuestaPorEntregar[]>;
  readonly tomar: (id: string) => Promise<boolean>;
  readonly anotar: (id: string, motivoDelFallo: string | null) => Promise<void>;
  readonly transcribir: typeof registrarSaliente;
  readonly catalogo: typeof obtenerCatalogo;
}

const EN_LA_BASE: DatosDeRespuestas = {
  pendientes: respuestasPorEntregar,
  tomar: tomarRespuesta,
  anotar: anotarEntrega,
  transcribir: registrarSaliente,
  catalogo: obtenerCatalogo,
};

/** Por qué no salió, para que lo lea el asesor: sin códigos ni inglés. */
function motivoLegible(error: unknown): string {
  if (error instanceof GrammyError && error.error_code === 403) {
    return "El vecino bloqueó a Migue en Telegram o borró el chat.";
  }
  if (error instanceof GrammyError && error.error_code === 400) {
    return "Telegram no encontró el chat de este vecino.";
  }
  return "No se pudo conectar con el canal. Probá mandarla de nuevo en unos minutos.";
}

export async function barrerRespuestas(
  bot: Pick<Bot, "api">,
  web: Pick<CanalWeb, "dejarEnBuzon"> | null,
  datos: DatosDeRespuestas = EN_LA_BASE,
): Promise<number> {
  let entregadas = 0;

  for (const r of await datos.pendientes()) {
    // El chat web apagado no es un fallo de la respuesta: espera a que vuelva.
    if (r.canal === "web" && web === null) continue;
    if (!(await datos.tomar(r.id))) continue;

    let motivo: string | null = null;
    try {
      const mensaje = mensajeDeRespuesta(await datos.catalogo(), r.texto);
      if (r.canalUsuarioId === null) {
        motivo = "La conversación de este vecino ya no está, así que no hay a quién mandársela.";
      } else if (r.canal === "telegram") {
        for (const envio of renderizar(mensaje)) {
          await bot.api.sendMessage(r.canalUsuarioId, envio.texto, {
            link_preview_options: { is_disabled: true },
          });
        }
      } else if (r.canal === "web") {
        await web!.dejarEnBuzon(r.canalUsuarioId, mensaje, VIDA_SESION_SEGUNDOS);
      } else {
        motivo = "Por este canal todavía no se puede responder desde el panel.";
      }

      if (motivo === null && r.conversacionId !== null) {
        // Después de mandarla: en la charla del panel va lo que el vecino recibió.
        // Y si esto falla no cambia nada para él, así que no la marca fallida.
        await datos
          .transcribir(r.conversacionId, mensaje, { intencion: "asesor_respuesta", origenRespuesta: null })
          .catch((error) =>
            log.warn({ respuesta: r.id, err: descripcionDeError(error) }, "no pude transcribir la respuesta"),
          );
      }
    } catch (error) {
      motivo = motivoLegible(error);
      log.warn({ respuesta: r.id, canal: r.canal, err: descripcionDeError(error) }, "no pude entregar la respuesta");
    }

    await datos.anotar(r.id, motivo);
    if (motivo === null) entregadas += 1;
  }

  if (entregadas > 0) log.info({ entregadas }, "respuestas de asesor entregadas");
  return entregadas;
}

/** Arranca el barrido periódico. Devuelve cómo detenerlo. */
export function arrancarRespuestas(
  bot: Pick<Bot, "api">,
  web: Pick<CanalWeb, "dejarEnBuzon"> | null,
): () => void {
  const t = setInterval(() => {
    void (async () => {
      const huerfanas = await cerrarRespuestasHuerfanas(
        "El bot se reinició mientras la mandaba y no se sabe si llegó.",
        new Date(Date.now() - HUERFANA_MS),
      );
      if (huerfanas > 0) log.warn({ huerfanas }, "respuestas que quedaron a medio mandar");
      await barrerRespuestas(bot, web);
    })().catch((error) => {
      log.warn({ err: descripcionDeError(error) }, "falló el barrido de respuestas");
    });
  }, CADA_MS);
  t.unref?.();
  return () => clearInterval(t);
}
