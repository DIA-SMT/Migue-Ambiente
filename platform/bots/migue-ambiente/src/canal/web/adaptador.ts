/**
 * El adaptador del chat web.
 *
 * Hace lo mismo que los otros dos —traduce en las dos direcciones y no decide
 * nada— con un transporte más simple: el navegador pregunta por HTTP y la
 * respuesta viaja en la misma conexión.
 *
 * El navegador NO le habla a este puerto. Le habla a la página
 * (`platform/chat`), que reenvía `/api/chat/*` hasta acá. Así este servidor
 * sigue escuchando sólo en loopback, como el webhook.
 *
 *   POST /chat/sesion      abre la página: deja la cookie y devuelve el saludo
 *   POST /chat/mensaje     un turno de conversación
 *   POST /chat/foto        los bytes de una foto; devuelve su referencia
 *   GET  /chat/novedades   lo que Migue dijo sin que le preguntaran
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createLogger, type ManejadorHttp } from "@bots/core";
import {
  descripcionDeError,
  presentacion,
  procesarMensaje,
  type ClienteRedis,
  type MensajeSaliente,
  type OpcionRespuesta,
  type Puertos,
} from "@migue/dominio";
import { crearLimiteDeFrecuencia } from "../limite.ts";
import { AVISO_FRECUENCIA, DISCULPA_ERROR } from "../comun.ts";
import { normalizarMensaje } from "./normalizar.ts";
import {
  MAXIMO_BYTES_FOTO,
  mimeDeImagen,
  nuevaReferencia,
  type AlmacenDeFotos,
} from "./fotos.ts";
import { armarCookie, leerCookie, type Perfil, type Sesion, type Sesiones } from "./sesiones.ts";

const log = createLogger("web");

/** Un mensaje de Migue tal como lo recibe el navegador. */
export interface MensajeWeb {
  readonly id: string;
  readonly texto: string;
  readonly opciones?: readonly OpcionRespuesta[];
}

export interface TurnoWeb {
  readonly mensajes: readonly MensajeWeb[];
  /** El botón que se tocó ya no sirve: la página lo quita. Ver `Resultado`. */
  readonly quitarBotones: boolean;
}

export function renderizar(salientes: readonly MensajeSaliente[]): MensajeWeb[] {
  return salientes.map((s) => ({
    id: randomUUID(),
    texto: s.texto,
    ...(s.opciones !== undefined && s.opciones.length > 0
      ? {
          opciones: s.opciones.map((o) => ({
            id: o.id,
            etiqueta: o.etiqueta,
            // Los ejemplos de la opción: la página los muestra debajo del botón.
            ...(o.descripcion ? { descripcion: o.descripcion } : {}),
          })),
        }
      : {}),
  }));
}

/**
 * Cuánto se recuerda la respuesta de un turno.
 *
 * Diez minutos: lo que dura un corte de señal razonable. Si el vecino mandó el
 * mensaje, Migue lo procesó y la respuesta se perdió en el camino, el navegador
 * reintenta con el mismo id y recibe LA MISMA respuesta. Sin esto el dedupe de
 * la base evitaría el segundo ticket, pero el vecino se quedaría sin enterarse
 * de que el primero se creó.
 */
const VIDA_TURNO_SEGUNDOS = 10 * 60;

/** Un día, igual que la ventana de la encuesta de cierre. */
const VIDA_EN_EL_BUZON_SEGUNDOS = 24 * 60 * 60;

/**
 * Un mensaje esperando a que el vecino vuelva a entrar, con su vencimiento.
 *
 * El vencimiento es de CADA mensaje y no del buzón entero: la respuesta de un
 * asesor espera un mes y la encuesta un día. Con uno solo, o la encuesta que
 * llega después le acorta la vida a la respuesta, o aparece un «¿te sirvió?» de
 * hace tres semanas. Sin `vence`: lo dejó la versión anterior, y vale.
 */
interface EnElBuzon extends MensajeWeb {
  readonly vence?: number;
}

export interface OpcionesCanalWeb {
  /** La dirección pública de la página, la que viaja en el enlace. */
  readonly url: string;
  readonly puertos: Puertos;
  readonly redis: ClienteRedis;
  readonly sesiones: Sesiones;
  readonly fotos: AlmacenDeFotos;
  /** Inyectable para las pruebas; por defecto, el real. */
  readonly procesar?: typeof procesarMensaje;
}

export interface CanalWeb {
  readonly rutas: Record<string, ManejadorHttp>;
  /** El enlace personal que se le manda a este vecino por WhatsApp. */
  readonly enlacePara: (perfil: Perfil) => Promise<string>;
  /**
   * Le deja un mensaje que no es respuesta a nada: la encuesta, la pregunta del
   * plazo, lo que contestó un asesor. Espera un día si no se dice otra cosa.
   */
  readonly dejarEnBuzon: (
    usuario: string,
    saliente: MensajeSaliente,
    vidaSegundos?: number,
  ) => Promise<void>;
  readonly detener: () => void;
}

function responder(
  res: ServerResponse,
  estado: number,
  contenido: unknown,
  cookie?: string,
): void {
  const cuerpo = JSON.stringify(contenido);
  res.writeHead(estado, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(cuerpo),
    // Cada respuesta es de UN vecino: no la puede guardar nadie en el camino.
    "cache-control": "no-store",
    ...(cookie === undefined ? {} : { "set-cookie": cookie }),
  });
  res.end(cuerpo);
}

/**
 * La IP del vecino, o null si no se sabe.
 *
 * Se lee `x-real-ip`, que nginx PISA con la conexión real, y no
 * `x-forwarded-for`, donde lo primero de la lista lo escribe el visitante. Sin
 * cabecera —desarrollo, o un nginx mal configurado— no se limita por IP:
 * meterlos a todos en la misma cubeta dejaría el chat mudo para la ciudad
 * entera por culpa de un archivo de configuración.
 */
function ipDe(pedido: IncomingMessage): string | null {
  const ip = pedido.headers["x-real-ip"];
  return typeof ip === "string" && ip !== "" ? ip : null;
}

export function crearCanalWeb(opciones: OpcionesCanalWeb): CanalWeb {
  const { puertos, redis, sesiones, fotos } = opciones;
  const procesar = opciones.procesar ?? procesarMensaje;
  const segura = opciones.url.startsWith("https:");

  const limiteMensajes = crearLimiteDeFrecuencia();
  const limiteFotos = crearLimiteDeFrecuencia({ maxPorVentana: 10 });
  // Acá las identidades son gratis —alcanza con borrar la cookie— así que el
  // límite por vecino solo no protege el gasto del modelo. El de IP va holgado:
  // en los celulares, cientos de personas salen por la misma dirección.
  const limiteIp = crearLimiteDeFrecuencia({ maxPorVentana: 240 });

  const pasadoPorIp = (pedido: IncomingMessage): boolean => {
    const ip = ipDe(pedido);
    return ip !== null && limiteIp.excede(ip);
  };

  // -------------------------------------------------------------------------
  // Un turno por vez y por vecino
  // -------------------------------------------------------------------------
  // Telegram entrega de a uno. Acá el vecino puede mandar la foto y la dirección
  // con medio segundo de diferencia, y procesarlas a la vez haría que las dos
  // lean el mismo paso del flujo: una de las dos se perdería.
  const filas = new Map<string, Promise<unknown>>();

  function enFila<T>(usuario: string, tarea: () => Promise<T>): Promise<T> {
    const anterior = filas.get(usuario) ?? Promise.resolve();
    const actual = anterior.then(tarea, tarea);
    const marca = actual
      .catch(() => undefined)
      .finally(() => {
        if (filas.get(usuario) === marca) filas.delete(usuario);
      });
    filas.set(usuario, marca);
    return actual;
  }

  const claveTurno = (usuario: string, id: string) => `web:turno:${usuario}:${id}`;
  const claveBuzon = (usuario: string) => `web:buzon:${usuario}`;

  async function leerBuzon(usuario: string): Promise<EnElBuzon[]> {
    const crudo = await redis.get(claveBuzon(usuario));
    if (crudo === null) return [];
    const ahora = puertos.ahora().getTime();
    return (JSON.parse(crudo) as EnElBuzon[]).filter((m) => m.vence === undefined || m.vence > ahora);
  }

  const decirSolo = (texto: string): TurnoWeb => ({
    mensajes: renderizar([{ texto }]),
    quitarBotones: false,
  });

  async function atender(cuerpo: unknown, sesion: Sesion): Promise<TurnoWeb | null> {
    const entrante = normalizarMensaje(cuerpo, sesion, puertos.ahora());
    if (entrante === null) return null;

    const { usuario } = sesion;
    const clave = claveTurno(usuario, entrante.canalMensajeId);
    const yaContestado = await redis.get(clave);
    if (yaContestado !== null) return JSON.parse(yaContestado) as TurnoWeb;

    if (limiteMensajes.excede(usuario)) {
      log.warn({ usuario }, "límite de frecuencia excedido");
      return decirSolo(AVISO_FRECUENCIA);
    }

    const inicio = Date.now();
    try {
      await sesiones.renovar(sesion);
      const resultado = await procesar(entrante, puertos);
      const turno: TurnoWeb = {
        mensajes: renderizar(resultado.salientes),
        quitarBotones: resultado.quitarBotones,
      };
      await redis.set(clave, JSON.stringify(turno), "EX", VIDA_TURNO_SEGUNDOS);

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
      return turno;
    } catch (error) {
      // Un fallo interno no puede dejar al vecino sin ninguna respuesta: el
      // silencio es indistinguible de un bot roto.
      log.error({ usuario, err: descripcionDeError(error) }, "falló al atender");
      return decirSolo(DISCULPA_ERROR);
    }
  }

  const sesionDe = (pedido: IncomingMessage) => sesiones.leer(leerCookie(pedido.headers.cookie));

  const rutas: Record<string, ManejadorHttp> = {
    "POST /chat/sesion": async (pedido, respuesta, cuerpo) => {
      if (pasadoPorIp(pedido)) return responder(respuesta, 429, { error: AVISO_FRECUENCIA });

      const datos = (typeof cuerpo === "object" && cuerpo !== null ? cuerpo : {}) as Record<
        string,
        unknown
      >;
      const { sesion, nueva } = await sesiones.abrir({
        id: leerCookie(pedido.headers.cookie),
        enlace: typeof datos["enlace"] === "string" ? datos["enlace"] : null,
        reiniciar: datos["reiniciar"] === true,
      });

      // El saludo se arma sin abrir una conversación en la base: quien entró,
      // miró y se fue no consultó nada, y contarlo inflaría las métricas del
      // panel. La conversación nace con el primer mensaje.
      const saludo = renderizar(presentacion(await puertos.obtenerCatalogo()));
      responder(respuesta, 200, { nueva, saludo }, armarCookie(sesion.id, segura));
    },

    "POST /chat/mensaje": async (pedido, respuesta, cuerpo) => {
      if (pasadoPorIp(pedido)) return responder(respuesta, 200, decirSolo(AVISO_FRECUENCIA));
      const sesion = await sesionDe(pedido);
      if (sesion === null) return responder(respuesta, 401, { error: "sin sesión" });

      const turno = await enFila(sesion.usuario, () => atender(cuerpo, sesion));
      if (turno === null) return responder(respuesta, 400, { error: "mensaje inválido" });
      responder(respuesta, 200, turno);
    },

    "POST /chat/foto": async (pedido, respuesta, _cuerpo, crudo) => {
      const sesion = await sesionDe(pedido);
      if (sesion === null) return responder(respuesta, 401, { error: "sin sesión" });
      if (pasadoPorIp(pedido) || limiteFotos.excede(sesion.usuario)) {
        return responder(respuesta, 429, { error: AVISO_FRECUENCIA });
      }

      const mime = mimeDeImagen(crudo);
      if (mime === null || crudo.length > MAXIMO_BYTES_FOTO) {
        return responder(respuesta, 415, { error: "Ese archivo no es una foto que pueda abrir." });
      }

      const referencia = nuevaReferencia(sesion.usuario, mime);
      await fotos.guardar(referencia, crudo, mime);
      log.info({ usuario: sesion.usuario, kb: Math.round(crudo.length / 1024) }, "foto recibida");
      responder(respuesta, 200, { referencia });
    },

    "GET /chat/novedades": async (pedido, respuesta) => {
      if (pasadoPorIp(pedido)) return responder(respuesta, 429, { error: AVISO_FRECUENCIA });
      const sesion = await sesionDe(pedido);
      if (sesion === null) return responder(respuesta, 401, { error: "sin sesión" });

      const mensajes = await enFila(sesion.usuario, async () => {
        const pendientes = await leerBuzon(sesion.usuario);
        if (pendientes.length > 0) await redis.del(claveBuzon(sesion.usuario));
        return pendientes.map(({ vence: _, ...mensaje }) => mensaje);
      });
      responder(respuesta, 200, { mensajes });
    },
  };

  return {
    rutas,

    async enlacePara(perfil) {
      const codigo = await sesiones.crearEnlace(perfil);
      const url = new URL(opciones.url);
      url.searchParams.set("c", codigo);
      return url.toString();
    },

    dejarEnBuzon: (usuario, saliente, vidaSegundos = VIDA_EN_EL_BUZON_SEGUNDOS) =>
      enFila(usuario, async () => {
        const ahora = puertos.ahora().getTime();
        const mensajes: EnElBuzon[] = [
          ...(await leerBuzon(usuario)),
          ...renderizar([saliente]).map((m) => ({ ...m, vence: ahora + vidaSegundos * 1000 })),
        ];
        // El buzón dura lo que el mensaje que más dura.
        const vence = Math.max(...mensajes.map((m) => m.vence ?? ahora + VIDA_EN_EL_BUZON_SEGUNDOS * 1000));
        const segundos = Math.max(1, Math.ceil((vence - ahora) / 1000));
        await redis.set(claveBuzon(usuario), JSON.stringify(mensajes), "EX", segundos);
      }),

    detener() {
      limiteMensajes.detener();
      limiteFotos.detener();
      limiteIp.detener();
    },
  };
}
