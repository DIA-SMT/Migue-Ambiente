/**
 * Quién es el vecino que está del otro lado del chat web.
 *
 * En Telegram y en WhatsApp la identidad la da el canal. Acá no hay canal: hay
 * un navegador anónimo. Este archivo inventa la identidad mínima que hace falta
 * y nada más.
 *
 * DOS COSAS DISTINTAS, Y CONVIENE NO MEZCLARLAS:
 *
 *   El ENLACE  es lo que viaja en el mensaje de WhatsApp. Es un código al azar
 *              que no dice nada por sí solo: el teléfono y el nombre quedan de
 *              este lado, en Redis. Poner el teléfono en la URL lo dejaría en el
 *              historial del navegador, en los logs y en cada reenvío.
 *
 *   La SESIÓN  es la cookie del navegador. Se crea al abrir la página y es una
 *              credencial: quien la tiene es ese vecino.
 *
 * POR QUÉ EL ENLACE NO ES LA SESIÓN. La gente reenvía enlaces. Si abrir el mismo
 * enlace diera la misma charla, el cuñado al que se lo reenviaron entraría al
 * pedido a medias del vecino. Así, cada navegador tiene su propia charla y el
 * enlace sólo le presta el nombre y el teléfono de contacto.
 */
import { createHash, randomBytes } from "node:crypto";
import type { ClienteRedis } from "@migue/dominio";

/** Lo que el otro canal ya nos dijo del vecino. Todo null si entró directo. */
export interface Perfil {
  /**
   * Quién es en el canal por el que llegó: `telegram:987654`.
   *
   * Es lo que separa a dos personas en la misma compu. El teléfono no alcanza:
   * Telegram no lo da, y dos vecinos sin teléfono parecerían el mismo.
   */
  readonly origen: string | null;
  readonly telefono: string | null;
  readonly nombre: string | null;
}

export interface Sesion {
  /** El secreto que vive en la cookie. No sale de este archivo hacia la base. */
  readonly id: string;
  /**
   * Lo que se guarda como `canal_usuario_id`.
   *
   * Es un hash del secreto y no el secreto: `tickets.chat_id` se lee desde el
   * panel, y guardar ahí la cookie le daría a cualquiera con acceso al panel la
   * posibilidad de escribir como ese vecino.
   */
  readonly usuario: string;
  readonly perfil: Perfil;
}

/** Un mes sin escribir y se empieza de cero. Se renueva con cada mensaje. */
export const VIDA_SESION_SEGUNDOS = 30 * 24 * 60 * 60;

/** Un día: alcanza para «lo abro después» y no deja enlaces vivos para siempre. */
export const VIDA_ENLACE_SEGUNDOS = 24 * 60 * 60;

const SIN_PERFIL: Perfil = { origen: null, telefono: null, nombre: null };

/** Los códigos que generamos nosotros. Lo que no tenga esta forma ni se busca. */
const FORMA_DE_CODIGO = /^[A-Za-z0-9_-]{16,64}$/;

export function usuarioDeSesion(id: string): string {
  return `web-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;
}

function leerPerfil(crudo: string | null): Perfil | null {
  if (crudo === null) return null;
  try {
    const p = JSON.parse(crudo) as Record<string, unknown>;
    return {
      origen: typeof p["origen"] === "string" ? p["origen"] : null,
      telefono: typeof p["telefono"] === "string" ? p["telefono"] : null,
      nombre: typeof p["nombre"] === "string" ? p["nombre"] : null,
    };
  } catch {
    // Un registro corrupto vale lo mismo que no tenerlo: se empieza de nuevo.
    return null;
  }
}

export interface Sesiones {
  /** Código para mandarle a este vecino por WhatsApp o Telegram. */
  crearEnlace(perfil: Perfil): Promise<string>;
  leer(id: string | null): Promise<Sesion | null>;
  crear(perfil?: Perfil): Promise<Sesion>;
  /** Corre el vencimiento: se llama con cada mensaje. */
  renovar(sesion: Sesion): Promise<void>;
  /**
   * La sesión que corresponde a alguien que acaba de abrir la página.
   *
   * `nueva` le avisa al navegador que lo que tenga guardado de antes es de otra
   * charla y no lo tiene que mostrar.
   */
  abrir(pedido: {
    readonly id: string | null;
    readonly enlace: string | null;
    readonly reiniciar: boolean;
  }): Promise<{ readonly sesion: Sesion; readonly nueva: boolean }>;
}

export function crearSesiones(redis: ClienteRedis): Sesiones {
  const claveSesion = (id: string) => `web:sesion:${usuarioDeSesion(id)}`;
  const claveEnlace = (codigo: string) => `web:enlace:${codigo}`;

  async function guardar(id: string, perfil: Perfil): Promise<Sesion> {
    await redis.set(claveSesion(id), JSON.stringify(perfil), "EX", VIDA_SESION_SEGUNDOS);
    return { id, usuario: usuarioDeSesion(id), perfil };
  }

  async function leer(id: string | null): Promise<Sesion | null> {
    if (id === null || !FORMA_DE_CODIGO.test(id)) return null;
    const perfil = leerPerfil(await redis.get(claveSesion(id)));
    return perfil === null ? null : { id, usuario: usuarioDeSesion(id), perfil };
  }

  const crear = (perfil: Perfil = SIN_PERFIL) =>
    guardar(randomBytes(24).toString("base64url"), perfil);

  return {
    leer,
    crear,

    async crearEnlace(perfil) {
      const codigo = randomBytes(12).toString("base64url");
      await redis.set(claveEnlace(codigo), JSON.stringify(perfil), "EX", VIDA_ENLACE_SEGUNDOS);
      return codigo;
    },

    async renovar(sesion) {
      await guardar(sesion.id, sesion.perfil);
    },

    async abrir({ id, enlace, reiniciar }) {
      const actual = await leer(id);
      const prestado =
        enlace !== null && FORMA_DE_CODIGO.test(enlace)
          ? leerPerfil(await redis.get(claveEnlace(enlace)))
          : null;

      if (actual === null) {
        return { sesion: await crear(prestado ?? SIN_PERFIL), nueva: true };
      }

      // «Empezar de nuevo» es una sesión nueva con el mismo contacto, y no un
      // borrado de la anterior: así el pedido a medias queda atrás solo, sin
      // tener que saber desde acá qué guarda cada flujo.
      if (reiniciar) {
        return { sesion: await crear(prestado ?? actual.perfil), nueva: true };
      }

      if (prestado === null) return { sesion: actual, nueva: false };

      // Un navegador que ya era de OTRO —la compu compartida de la casa— no puede
      // seguir la charla de quien la usó antes.
      const esOtraPersona =
        actual.perfil.origen !== null && actual.perfil.origen !== prestado.origen;
      return esOtraPersona
        ? { sesion: await crear(prestado), nueva: true }
        : { sesion: await guardar(actual.id, prestado), nueva: false };
    },
  };
}

// ---------------------------------------------------------------------------
// La cookie
// ---------------------------------------------------------------------------

export const NOMBRE_COOKIE = "migue_chat";

export function leerCookie(cabecera: string | undefined): string | null {
  for (const parte of (cabecera ?? "").split(";")) {
    const [nombre, ...valor] = parte.trim().split("=");
    if (nombre === NOMBRE_COOKIE) return valor.join("=") || null;
  }
  return null;
}

/**
 * `HttpOnly` porque la página no necesita leerla. `SameSite=Lax` es lo que
 * impide que otro sitio mande mensajes en nombre del vecino, y deja entrar al
 * que llega tocando el enlace desde WhatsApp.
 */
export function armarCookie(id: string, segura: boolean): string {
  return (
    `${NOMBRE_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; ` +
    `Max-Age=${VIDA_SESION_SEGUNDOS}${segura ? "; Secure" : ""}`
  );
}
