/**
 * El barrido que, cuando vence el plazo de un pedido, le pregunta al vecino si
 * el servicio se hizo.
 *
 * POR QUÉ EXISTE. Lo hacía el bot de WhatsApp del área, y el área lo pidió de
 * vuelta (diciembre de 2026): es la única forma de saber si la empresa cumplió
 * sin esperar a que el vecino reclame. «Sí» deja el pedido Resuelto; «no» lo
 * marca como incumplido y avisa al equipo con una alerta de asesor. Esa parte
 * la decide el orquestador; acá sólo se entrega la pregunta.
 *
 * POR QUÉ UN BARRIDO. Por lo mismo que la encuesta de cierre
 * (`encuestaFinal.ts`): un temporizador por pedido se pierde en cada reinicio,
 * y un plazo de tres días hábiles atraviesa varios deploys. El barrido mira la
 * base cada cinco minutos y encuentra lo pendiente aunque el proceso haya
 * estado caído.
 *
 * POR QUÉ NO WHATSAPP. Meta sólo deja escribirle primero a alguien dentro de
 * las 24 h de su último mensaje; pasado eso hace falta una plantilla aprobada.
 * El plazo vence días después del pedido, así que el mensaje fallaría casi
 * siempre (error 131047). Hasta que el área tenga la plantilla aprobada, el
 * seguimiento sale por Telegram y por el chat web, y en WhatsApp no sale.
 */
import { createLogger } from "@bots/core";
import {
  descripcionDeError,
  marcarSeguimientoEnviado,
  obtenerCatalogo,
  pedidosParaSeguimiento,
  prepararSeguimiento,
  seguimientoEncendido,
  type Canal,
} from "@migue/dominio";
import { renderizar } from "./canal/telegram/renderizar.ts";
import { trazaDeError } from "./canal/whatsapp/cliente.ts";
import type { CanalWeb } from "./canal/web/adaptador.ts";
import type { Bot } from "grammy";

const log = createLogger("seguimiento");

/**
 * Cada cuánto se mira. Cinco minutos: el plazo es de días, y nadie nota que la
 * pregunta llegue a las 16:04 en vez de a las 16:00.
 */
const CADA_MS = 5 * 60_000;

/** Cuántas se mandan por barrido, para no ráfagear las APIs de los canales. */
const POR_BARRIDO = 20;

export async function barrerSeguimientos(
  bot: Pick<Bot, "api">,
  web: Pick<CanalWeb, "dejarEnBuzon"> | null = null,
): Promise<number> {
  const catalogo = await obtenerCatalogo();
  // Vaciar el texto de la pregunta desde el panel lo apaga sin deploy.
  if (!seguimientoEncendido(catalogo)) return 0;

  const canales: Canal[] = web === null ? ["telegram"] : ["telegram", "web"];
  const pendientes = await pedidosParaSeguimiento(canales, POR_BARRIDO);
  let enviadas = 0;

  for (const p of pendientes) {
    // El candado va ANTES del envío, como en la encuesta: marcando después, un
    // barrido que se superpone con otro manda la pregunta dos veces.
    if (!(await marcarSeguimientoEnviado(p.id))) continue;

    try {
      const pregunta = await prepararSeguimiento(p, catalogo);
      if (pregunta === null) continue;

      if (p.canal === "telegram") {
        for (const envio of renderizar(pregunta)) {
          await bot.api.sendMessage(p.canalUsuarioId, envio.texto, {
            ...(envio.teclado ? { reply_markup: envio.teclado } : {}),
            link_preview_options: { is_disabled: true },
          });
        }
      } else {
        // En el chat web queda en el buzón y la página la muestra cuando
        // pregunta por novedades.
        await web!.dejarEnBuzon(p.canalUsuarioId, pregunta);
      }
      enviadas += 1;
    } catch (error) {
      // Un vecino que bloqueó al bot no se arregla reintentando: el pedido
      // queda marcado y el área lo ve sin respuesta en el panel.
      log.warn({ ticket: p.id, canal: p.canal, ...trazaDeError(error) }, "no pude mandar el seguimiento");
    }
  }

  if (enviadas > 0) log.info({ enviadas }, "seguimientos de plazo enviados");
  return enviadas;
}

/** Arranca el barrido periódico. Devuelve cómo detenerlo. */
export function arrancarSeguimientos(
  bot: Pick<Bot, "api">,
  web: Pick<CanalWeb, "dejarEnBuzon"> | null = null,
): () => void {
  const t = setInterval(() => {
    barrerSeguimientos(bot, web).catch((error) => {
      log.warn({ err: descripcionDeError(error) }, "falló el barrido de seguimientos");
    });
  }, CADA_MS);
  t.unref?.();
  return () => clearInterval(t);
}
