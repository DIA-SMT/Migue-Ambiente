/**
 * Las fotos que suben los vecinos desde el chat web.
 *
 * En los otros canales la foto vive en los servidores de Telegram o de Meta y
 * nosotros guardamos una referencia. Acá el canal somos nosotros, así que la
 * foto hay que dejarla en algún lado ANTES de tener una referencia — y tiene que
 * ser un lugar que vean dos procesos distintos: el bot, para la visión, y el
 * worker, que la archiva con el ticket. Por eso va a Supabase Storage y no a un
 * directorio temporal.
 *
 * Lo que queda en `entrada-web/` es la copia de trabajo: el worker guarda la
 * definitiva en la carpeta del trámite, como con cualquier canal. Una foto que
 * se subió y nunca terminó en un pedido queda sólo ahí, y esa carpeta se puede
 * vaciar por antigüedad sin tocar ningún ticket.
 */
import { randomUUID } from "node:crypto";
import { obtenerCliente } from "@migue/dominio";
import { MediaVencidaError, type MediaDescargada } from "../media.ts";

const CARPETA = "entrada-web";
const BUCKET_MEDIA = process.env["SUPABASE_BUCKET_MEDIA"]?.trim() || "media";

/**
 * El navegador ya achica la foto antes de subirla, así que lo normal es menos
 * de un mega. Esto es el techo para el que no pase por nuestra página.
 */
export const MAXIMO_BYTES_FOTO = 8 * 1024 * 1024;

const EXTENSIONES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Qué imagen es, mirando los bytes.
 *
 * El `content-type` lo escribe quien sube el archivo y no prueba nada. Lo que no
 * sea una de estas tres firmas no entra: termina en el panel municipal, y ahí no
 * puede haber un archivo que diga ser una foto y sea otra cosa.
 */
export function mimeDeImagen(datos: Uint8Array): string | null {
  const empieza = (firma: readonly number[], desde = 0) =>
    firma.every((byte, i) => datos[desde + i] === byte);

  if (empieza([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (empieza([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (empieza([0x52, 0x49, 0x46, 0x46]) && empieza([0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp";
  }
  return null;
}

/** La referencia lleva el dueño adelante: es lo que comprueba `esSuya`. */
export function nuevaReferencia(usuario: string, mime: string): string {
  return `${usuario}/${randomUUID()}.${EXTENSIONES[mime] ?? "bin"}`;
}

const FORMA_DE_REFERENCIA = /^web-[0-9a-f]{24}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/**
 * ¿Esta referencia es una foto de este vecino?
 *
 * La referencia vuelve desde el navegador en el mensaje, así que puede decir
 * cualquier cosa: sin esto alguien podría colgar en su pedido la foto de otro.
 */
export function esSuya(referencia: string, usuario: string): boolean {
  return FORMA_DE_REFERENCIA.test(referencia) && referencia.startsWith(`${usuario}/`);
}

export interface AlmacenDeFotos {
  guardar(referencia: string, datos: Uint8Array, mime: string): Promise<void>;
}

export const fotosEnStorage: AlmacenDeFotos = {
  async guardar(referencia, datos, mime) {
    const { error } = await obtenerCliente()
      .storage.from(BUCKET_MEDIA)
      .upload(`${CARPETA}/${referencia}`, datos, { contentType: mime });
    if (error) throw new Error(`no pude guardar la foto del chat web: ${error.message}`);
  },
};

/** La contraparte de `descargarDeTelegram` y `descargarDeWhatsApp`. */
export async function descargarDeWeb(referencia: string): Promise<MediaDescargada> {
  if (!FORMA_DE_REFERENCIA.test(referencia)) {
    throw new MediaVencidaError("El chat web", referencia, "la referencia no es nuestra");
  }

  const { data, error } = await obtenerCliente()
    .storage.from(BUCKET_MEDIA)
    .download(`${CARPETA}/${referencia}`);

  if (error) {
    // Que no esté es definitivo; cualquier otra cosa puede ser del momento y el
    // worker la reintenta.
    const estado = Number((error as { status?: unknown; statusCode?: unknown }).status);
    if (estado === 404 || estado === 400 || /not found/i.test(error.message)) {
      throw new MediaVencidaError("El chat web", referencia, error.message);
    }
    throw new Error(`no pude bajar la foto del chat web: ${error.message}`);
  }

  const datos = new Uint8Array(await data.arrayBuffer());
  const mime = mimeDeImagen(datos);
  if (mime === null) {
    throw new MediaVencidaError("El chat web", referencia, "el archivo no es una imagen");
  }
  return { datos, mime, nombre: `foto.${EXTENSIONES[mime]}` };
}
