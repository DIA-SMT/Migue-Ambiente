/**
 * Adaptador de Telegram.
 *
 * Traduce en las dos direcciones y no decide nada: quién decide es el
 * orquestador, que no sabe que Telegram existe.
 */
import { Bot, GrammyError, HttpError, type Context } from "grammy";
import {
  descripcionDeError,
  procesarMensaje,
  type MensajeEntrante,
  type Puertos,
} from "@migue/dominio";
import { createLogger } from "@bots/core";
import { normalizarMensaje, normalizarSeleccion } from "./normalizar.ts";
import { renderizar } from "./renderizar.ts";
import { crearLimiteDeFrecuencia } from "../limite.ts";
import { AVISO_FRECUENCIA, DISCULPA_ERROR } from "../comun.ts";
import { crearInvitador, type EnlaceAlChat } from "../invitacion.ts";

const log = createLogger("telegram");

export interface OpcionesAdaptador {
  readonly token: string;
  readonly puertos: Puertos;
  /**
   * Si está, Telegram deja de conversar y contesta siempre con un botón que abre
   * el chat web. Igual que en WhatsApp.
   */
  readonly enlaceAlChat?: EnlaceAlChat | undefined;
}

export function crearBot(opciones: OpcionesAdaptador): Bot {
  const bot = new Bot(opciones.token);

  // En memoria y no en Redis, a propósito: el bot corre con `instances: 1`
  // (bots.json), así que un Map alcanza y evita un viaje a Redis por mensaje.
  // Instancia propia del canal: la cubeta de WhatsApp es otra.
  const limite = crearLimiteDeFrecuencia();

  const invitar =
    opciones.enlaceAlChat === undefined
      ? null
      : crearInvitador({
          enlaceAlChat: opciones.enlaceAlChat,
          puertos: opciones.puertos,
          log,
          traza: (error) => ({ err: descripcionDeError(error) }),
        });

  // El handler sólo necesita `reply` y `replyWithChatAction`, que están en el
  // Context base. Tiparlo con el contexto estrecho de cada filtro obligaría a
  // una firma distinta por handler sin ganar nada.
  const atender = async (ctx: Context, entrante: MensajeEntrante | null): Promise<void> => {
    if (entrante === null) return;

    const usuario = entrante.canalUsuarioId;

    if (limite.excede(usuario)) {
      log.warn({ usuario }, "límite de frecuencia excedido");
      await ctx.reply(AVISO_FRECUENCIA);
      return;
    }

    // El indicador de «escribiendo» importa: la cadena de conocimiento puede
    // tardar tres o cuatro segundos, y sin señal el vecino asume que el mensaje
    // no llegó y vuelve a escribir.
    await ctx.replyWithChatAction("typing").catch(() => undefined);

    if (invitar !== null) {
      await invitar(entrante, {
        boton: (texto, etiqueta, url) =>
          ctx.reply(texto, { reply_markup: { inline_keyboard: [[{ text: etiqueta, url }]] } }),
        texto: (texto) => ctx.reply(texto),
      });
      return;
    }

    const inicio = Date.now();
    try {
      const resultado = await procesarMensaje(entrante, opciones.puertos);

      // Los botones del mensaje tocado ya no sirven: se los quita ANTES de
      // contestar, así el vecino ve que su toque quedó tomado sin esperar el
      // mensaje siguiente.
      //
      // Telegram deja los teclados vivos para siempre, y con la encuesta eso se
      // notaba: se votaba y se podía seguir tocando 👍 👎 👍 indefinidamente. La
      // base ya bloquea el segundo voto (029), pero sin quitar el teclado el
      // vecino no tiene forma de saberlo — toca, no pasa nada, y parece roto.
      //
      // Quién decide es el dominio (`quitarBotones`); acá sólo se ejecuta. Y se
      // ignora el fallo: si el mensaje es viejo, si ya no tiene teclado, o si
      // Telegram dice «message is not modified», nada de eso es un problema del
      // vecino. `editMessageReplyMarkup` sólo tiene sentido sobre el mensaje de
      // un callback, así que se comprueba que haya uno.
      if (resultado.quitarBotones && ctx.callbackQuery !== undefined) {
        await ctx.editMessageReplyMarkup().catch(() => undefined);
      }

      for (const saliente of resultado.salientes) {
        for (const envio of renderizar(saliente)) {
          await ctx.reply(envio.texto, {
            ...(envio.teclado ? { reply_markup: envio.teclado } : {}),
            link_preview_options: { is_disabled: true },
          });
        }
      }

      log.info(
        {
          usuario,
          origen: resultado.origenRespuesta,
          flujo: resultado.flujoActivo,
          mensajes: resultado.salientes.length,
          ms: Date.now() - inicio,
        },
        "atendido",
      );
    } catch (error) {
      // Un fallo interno no puede dejar al vecino sin ninguna respuesta: el
      // silencio es indistinguible de un bot roto, y no le da ninguna
      // alternativa.
      log.error(
        { usuario, err: descripcionDeError(error) },
        "falló al atender",
      );
      // El porqué de que la disculpa esté clavada en código vive en comun.ts.
      await ctx.reply(DISCULPA_ERROR).catch(() => undefined);
    }
  };

  // -------------------------------------------------------------------------
  // Mensajes
  // -------------------------------------------------------------------------
  bot.on("message", async (ctx) => {
    await atender(ctx, normalizarMensaje(ctx.message));
  });

  // -------------------------------------------------------------------------
  // Botones
  // -------------------------------------------------------------------------
  bot.on("callback_query:data", async (ctx) => {
    // Se responde primero para cortar el reloj de carga del botón. Si se
    // esperara a procesar, el vecino ve el botón girando varios segundos y
    // vuelve a tocarlo.
    await ctx.answerCallbackQuery().catch(() => undefined);
    await atender(ctx, normalizarSeleccion(ctx.callbackQuery));
  });

  // -------------------------------------------------------------------------
  // Errores del transporte
  // -------------------------------------------------------------------------
  bot.catch((error) => {
    const causa = error.error;
    if (causa instanceof GrammyError) {
      log.error({ descripcion: causa.description, metodo: causa.method }, "error de la API de Telegram");
    } else if (causa instanceof HttpError) {
      log.error({ err: descripcionDeError(causa) }, "no pude contactar a Telegram");
    } else {
      log.error({ err: descripcionDeError(causa) }, "error no manejado");
    }
  });

  return bot;
}
