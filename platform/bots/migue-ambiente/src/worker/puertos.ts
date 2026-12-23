/**
 * Implementación real de los puertos de ingesta, contra Supabase.
 *
 * Todo lo que toca la red o la base vive acá; la lógica de qué hacer con cada
 * trabajo vive en `@migue/dominio/ingesta` y no sabe que Supabase existe.
 */
import { createLogger } from "@bots/core";
import { descargarDeTelegram, MediaVencidaError } from "../canal/telegram/descargar.ts";
import { descargarDeWhatsApp } from "../canal/whatsapp/descargar.ts";
import { descargarDeWeb } from "../canal/web/fotos.ts";
import type { MediaDescargada } from "../canal/media.ts";
import { obtenerCliente } from "@migue/dominio";
import {
  formatoDe,
  type DocumentoARindexar,
  type FragmentoIndexable,
  type PuertosIngesta,
} from "@migue/dominio/ingesta";

const log = createLogger("worker:datos");

/**
 * Bucket del Storage donde el panel deja los documentos.
 *
 * `documentos.ruta_storage` guarda la ruta DENTRO del bucket, no incluye el
 * nombre del bucket. Es la convención que tiene que respetar el panel cuando
 * suba archivos.
 */
const BUCKET = process.env["SUPABASE_BUCKET_DOCUMENTOS"]?.trim() || "documentos";

/**
 * Bucket de las fotos que mandan los vecinos.
 *
 * SEPARADO del de documentos, y no por orden: son cosas distintas. Los
 * documentos son información pública que el bot cita; las fotos son de la
 * propiedad de un vecino, tienen otra sensibilidad y en algún momento van a
 * necesitar una política de retención propia. Mezclarlos haría imposible
 * borrar unas sin tocar las otras.
 */
const BUCKET_MEDIA = process.env["SUPABASE_BUCKET_MEDIA"]?.trim() || "media";

/** Fila de `documentos` tal como la devuelve PostgREST. */
interface FilaDocumento {
  id: string;
  titulo: string;
  nombre_archivo: string;
  formato: string;
  ruta_storage: string;
}

export function crearPuertos(): PuertosIngesta {
  const supabase = obtenerCliente();

  return {
    async leerDocumento(id: string): Promise<DocumentoARindexar | null> {
      const { data, error } = await supabase
        .from("documentos")
        .select("id, titulo, nombre_archivo, formato, ruta_storage")
        .eq("id", id)
        .maybeSingle<FilaDocumento>();

      if (error) throw new Error(`no pude leer el documento ${id}: ${error.message}`);
      if (data === null) return null;

      return {
        id: data.id,
        titulo: data.titulo,
        nombreArchivo: data.nombre_archivo,
        // El formato de la fila manda, pero si viniera vacío o mal se deduce del
        // nombre. La columna tiene un check, así que esto es un cinturón de
        // seguridad y no una vía habitual.
        formato:
          data.formato === "pdf" ||
          data.formato === "docx" ||
          data.formato === "txt" ||
          data.formato === "md"
            ? data.formato
            : formatoDe(data.nombre_archivo),
        rutaStorage: data.ruta_storage,
      };
    },

    async marcarProcesando(id: string): Promise<void> {
      const { error } = await supabase
        .from("documentos")
        .update({ estado: "procesando", error_detalle: null })
        .eq("id", id);
      if (error) throw new Error(`no pude marcar ${id} como procesando: ${error.message}`);
    },

    async marcarError(id: string, detalle: string): Promise<void> {
      const { error } = await supabase
        .from("documentos")
        // Se recorta porque el detalle puede ser un mensaje largo de una
        // librería y la columna la lee una persona en una tabla del panel.
        .update({ estado: "error", error_detalle: detalle.slice(0, 500) })
        .eq("id", id);
      if (error) log.error({ err: error.message, id }, "no pude registrar el error del documento");
    },

    async descargar(rutaStorage: string): Promise<Uint8Array | null> {
      const { data, error } = await supabase.storage.from(BUCKET).download(rutaStorage);

      if (error) {
        // El Storage devuelve error tanto si el archivo no está como si falló la
        // red, y la diferencia decide si el trabajo se reintenta. «not found» y
        // el 404 son las dos formas en que aparece el archivo ausente.
        const mensaje = error.message.toLowerCase();
        if (mensaje.includes("not found") || mensaje.includes("404")) return null;
        throw new Error(`no pude bajar ${rutaStorage}: ${error.message}`);
      }
      if (data === null) return null;

      return new Uint8Array(await data.arrayBuffer());
    },

    async reemplazarFragmentos(
      documentoId: string,
      fragmentos: readonly FragmentoIndexable[],
      paginas: number,
      hash: string,
    ): Promise<number> {
      // Una sola llamada, y del otro lado una sola transacción: el borrado y la
      // inserción no pueden quedar a medias. Ver `reemplazar_fragmentos` en la
      // migración 016.
      const { data, error } = await supabase.rpc("reemplazar_fragmentos", {
        p_documento_id: documentoId,
        p_fragmentos: fragmentos.map((f) => ({
          orden: f.orden,
          texto: f.texto,
          pagina: f.pagina,
          titulo_seccion: f.tituloSeccion,
          tokens_aprox: f.tokensAprox,
        })),
        p_paginas: paginas,
        p_hash: hash,
      });

      if (error) throw new Error(`no pude guardar los fragmentos: ${error.message}`);
      return typeof data === "number" ? data : 0;
    },

    async borrarDocumento(id: string, rutaStorage: string | null): Promise<void> {
      // Primero el archivo. Si se borrara la fila primero y fallara el Storage,
      // el archivo quedaría sin nadie que sepa que existe: cuota ocupada para
      // siempre.
      if (rutaStorage !== null) {
        const { error } = await supabase.storage.from(BUCKET).remove([rutaStorage]);
        // Un archivo que ya no está no impide borrar la fila.
        if (error) log.warn({ err: error.message, rutaStorage }, "no pude borrar el archivo");
      }

      // Los fragmentos se van por `on delete cascade`.
      const { error } = await supabase.from("documentos").delete().eq("id", id);
      if (error) throw new Error(`no pude borrar el documento ${id}: ${error.message}`);
    },

    async encolarReindexado(): Promise<number> {
      const { data, error } = await supabase.rpc("encolar_reindexado");
      if (error) throw new Error(`no pude encolar el reindexado: ${error.message}`);
      return typeof data === "number" ? data : 0;
    },

    async descargarDeCanal(canal: string, referencia: string) {
      // Cada canal con su descarga y su token. La política es la misma en los
      // dos: falta de token = error del WORKER (lanza y el trabajo se reintenta
      // cuando se corrija la config); archivo vencido = null (no se reintenta).
      let bajar: (() => Promise<MediaDescargada>) | null = null;

      if (canal === "telegram") {
        const token = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
        if (!token) throw new Error("falta TELEGRAM_BOT_TOKEN para bajar archivos del canal");
        bajar = () => descargarDeTelegram(referencia, token);
      } else if (canal === "whatsapp") {
        const token = process.env["WHATSAPP_TOKEN"]?.trim();
        if (!token) throw new Error("falta WHATSAPP_TOKEN para bajar archivos de WhatsApp");
        const versionApi = process.env["WHATSAPP_API_VERSION"]?.trim() || undefined;
        bajar = () => descargarDeWhatsApp(referencia, { token, versionApi });
      } else if (canal === "web") {
        bajar = () => descargarDeWeb(referencia);
      }

      if (bajar === null) {
        // No se lanza: un canal desconocido no es un error transitorio. El
        // dominio lo trata como archivo ausente y no lo reintenta.
        log.warn({ canal }, "no sé bajar archivos de este canal");
        return null;
      }

      try {
        return await bajar();
      } catch (error) {
        if (error instanceof MediaVencidaError) {
          log.warn({ err: error.message }, "el canal ya no tiene el archivo");
          return null;
        }
        throw error;
      }
    },

    async guardarMedia(ruta: string, datos: Uint8Array, mime: string): Promise<void> {
      const { error } = await supabase.storage.from(BUCKET_MEDIA).upload(ruta, datos, {
        contentType: mime,
        // Idempotente: la ruta lleva la referencia del canal, que es única, así
        // que reintentar sobreescribe el mismo archivo en vez de duplicarlo.
        upsert: true,
      });
      if (error) throw new Error(`no pude guardar la foto en ${ruta}: ${error.message}`);
    },

    async registrarMediaGuardada(referencia: string, ruta: string): Promise<number> {
      // La foto puede corresponder a un ticket o a una solicitud de programa (la
      // 012 agregó photo_ref/photo_url a las dos tablas), a un retiro que decide
      // un asesor (051) o a un aviso sin evidencia clara (053). Se actualizan
      // todas y se suman las filas: un aviso que se pasó a reclamo está en dos.
      let total = 0;

      for (const tabla of ["tickets", "program_requests"] as const) {
        const { data, error } = await supabase
          .from(tabla)
          .update({ photo_url: ruta })
          .eq("photo_ref", referencia)
          .is("photo_url", null)
          .select("id");

        if (error) throw new Error(`no pude anotar la foto en ${tabla}: ${error.message}`);
        total += data?.length ?? 0;
      }

      for (const tabla of ["alertas_asesor", "avisos_sin_evidencia"] as const) {
        const { data, error } = await supabase
          .from(tabla)
          .update({ foto_url: ruta })
          .eq("foto_ref", referencia)
          .is("foto_url", null)
          .select("id");
        // Sin la 051 la columna no existe, y sin la 053 no existe la tabla. La
        // foto de un ticket no puede fallar por eso: la base del deploy anterior
        // tiene que seguir andando.
        const sinMigracion = ["42703", "PGRST204", "42P01", "PGRST205"].includes(error?.code ?? "");
        if (error && !sinMigracion) throw new Error(`no pude anotar la foto en ${tabla}: ${error.message}`);
        total += data?.length ?? 0;
      }

      return total;
    },

    registrar(nivel, mensaje) {
      if (nivel === "error") log.error(mensaje);
      else if (nivel === "aviso") log.warn(mensaje);
      else log.info(mensaje);
    },
  };
}
