/**
 * La invitación al chat web, igual para todos los canales.
 *
 * Un canal que invita deja de conversar: es el timbre. A lo que el vecino
 * escriba se le contesta con un botón que abre la página, con un enlace que es
 * sólo suyo. Acá vive qué canales invitan, cuándo y qué se dice; cada canal pone
 * nada más cómo se manda un botón.
 */
import { invitacionAlChat, type MensajeEntrante, type Puertos } from "@migue/dominio";
import type { createLogger } from "@bots/core";
import { DISCULPA_ERROR } from "./comun.ts";
import type { Perfil } from "./web/sesiones.ts";

/** Clavado en código por lo mismo que `BOTON_LISTA`. El máximo de Meta es 20. */
const BOTON_CHAT = "Abrir el chat";

/**
 * Cuánto se espera antes de repetirle la invitación al mismo vecino.
 *
 * La gente escribe «hola», «buenas» y «una consulta» en tres mensajes seguidos:
 * contestar los tres son tres botones iguales, uno abajo del otro. También
 * absorbe los reintentos de Meta, que acá no pasan por el dedupe de la base
 * porque la invitación no abre ninguna conversación.
 */
const PAUSA_INVITACION_MS = 20_000;

/** Los canales que pueden hacer de timbre. */
const CANALES_QUE_PUEDEN = ["telegram", "whatsapp"] as const;
export type CanalQueInvita = (typeof CANALES_QUE_PUEDEN)[number];

/**
 * Qué canales invitan de verdad, a partir de CHAT_INVITAR_DESDE.
 *
 * Encender el chat y mandar gente son dos decisiones separadas, para poder
 * probar la página publicada mientras el bot sigue conversando como siempre.
 *
 * Ante cualquier duda NO se invita, y el canal conversa: una invitación a un
 * chat apagado, o que dice «[falta texto: …]» porque la migración 042 no se
 * aplicó, deja al vecino sin ninguna puerta.
 */
export function canalesQueInvitan(
  pedidos: readonly string[],
  estado: { readonly chatEncendido: boolean; readonly hayTexto: boolean },
): { readonly canales: ReadonlySet<CanalQueInvita>; readonly avisos: readonly string[] } {
  const avisos: string[] = [];
  const canales = new Set<CanalQueInvita>();
  for (const pedido of pedidos) {
    const canal = CANALES_QUE_PUEDEN.find((c) => c === pedido.toLowerCase());
    if (canal === undefined) {
      avisos.push(
        `CHAT_INVITAR_DESDE: no conozco «${pedido}»; puede ser ${CANALES_QUE_PUEDEN.join(" o ")}`,
      );
    } else {
      canales.add(canal);
    }
  }
  if (canales.size > 0 && !estado.chatEncendido) {
    avisos.push("CHAT_INVITAR_DESDE está cargada y CHAT_URL no: nadie invita a un chat apagado");
    canales.clear();
  }
  if (canales.size > 0 && !estado.hayTexto) {
    avisos.push("falta el texto invitacion_al_chat (migración 042): no invito hasta que esté");
    canales.clear();
  }
  return { canales, avisos };
}

/** Devuelve el enlace personal de este vecino. */
export type EnlaceAlChat = (perfil: Perfil) => Promise<string>;

/** Lo único que cambia de un canal a otro. */
export interface ComoMandar {
  readonly boton: (texto: string, etiqueta: string, url: string) => Promise<unknown>;
  readonly texto: (texto: string) => Promise<unknown>;
}

export interface OpcionesInvitador {
  readonly enlaceAlChat: EnlaceAlChat;
  readonly puertos: Pick<Puertos, "obtenerCatalogo">;
  readonly log: ReturnType<typeof createLogger>;
  /** Cómo contar un error sin filtrar el token del canal. */
  readonly traza: (error: unknown) => Record<string, unknown>;
}

/** Nunca lanza: si no pudo invitar, se disculpa. */
export function crearInvitador(opciones: OpcionesInvitador) {
  const { enlaceAlChat, puertos, log, traza } = opciones;
  const ultima = new Map<string, number>();

  return async function invitar(entrante: MensajeEntrante, mandar: ComoMandar): Promise<void> {
    const usuario = entrante.canalUsuarioId;
    const ahora = Date.now();
    for (const [quien, cuando] of ultima) {
      if (ahora - cuando >= PAUSA_INVITACION_MS) ultima.delete(quien);
    }
    if (ultima.has(usuario)) {
      log.debug({ usuario }, "ya tiene la invitación a la vista");
      return;
    }
    ultima.set(usuario, ahora);

    try {
      const url = await enlaceAlChat({
        origen: `${entrante.canal}:${usuario}`,
        telefono: entrante.telefono ?? null,
        nombre: entrante.nombreUsuario ?? null,
      });
      const texto = invitacionAlChat(await puertos.obtenerCatalogo());
      try {
        await mandar.boton(texto, BOTON_CHAT, url);
      } catch (error) {
        // Una app vieja o un rechazo del botón no pueden dejar al vecino sin la
        // única puerta que tiene: se manda el enlace a la vista.
        log.warn(traza(error), "no salió el botón; mando el enlace como texto");
        await mandar.texto(`${texto}\n\n${url}`);
      }
      // Sin la url: es personal y los logs los lee más gente.
      log.info({ usuario }, "invitado al chat web");
    } catch (error) {
      ultima.delete(usuario);
      log.error({ usuario, ...traza(error) }, "no pude invitarlo al chat web");
      await mandar.texto(DISCULPA_ERROR).catch(() => undefined);
    }
  };
}
