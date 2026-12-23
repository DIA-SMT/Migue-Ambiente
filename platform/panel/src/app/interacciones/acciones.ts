"use server";

/**
 * Leer una conversación completa.
 *
 * Es una acción de servidor y no una consulta desde el navegador porque la
 * transcripción es lo más sensible que muestra el panel: los mensajes de un
 * vecino, con su dirección y su teléfono si los dio. Que la traiga el servidor
 * bajo la sesión de quien está mirando, y sólo cuando alguien abre esa charla,
 * es una superficie más chica que exponerla como consulta del cliente.
 *
 * El RLS igual la protege —`transcripcion()` es `security invoker`— así que esto
 * es la segunda cerradura, no la única.
 */
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";
import type { MensajeTranscripto } from "@/lib/tipos";

export type ResultadoTranscripcion =
  | { ok: true; mensajes: MensajeTranscripto[] }
  | { ok: false; mensaje: string };

export async function leerTranscripcion(
  conversacionId: string,
): Promise<ResultadoTranscripcion> {
  const persona = await personaActual();
  if (!persona) return { ok: false, mensaje: "Tu cuenta no está habilitada." };

  const supabase = await clienteServidor();
  const { data, error } = await supabase.rpc("transcripcion", {
    p_conversacion_id: conversacionId,
  });

  if (error) return { ok: false, mensaje: error.message };

  // Cero mensajes no es un error, pero tampoco es normal: una conversación
  // existe porque alguien escribió. Si llega vacía, casi seguro es RLS
  // filtrando, y decirlo es mejor que mostrar una charla en blanco.
  const mensajes = (data ?? []) as MensajeTranscripto[];
  if (mensajes.length === 0) {
    return {
      ok: false,
      mensaje: "No pude leer los mensajes de esta conversación. Puede ser un permiso.",
    };
  }

  return { ok: true, mensajes };
}

/**
 * Las referencias de foto del chat web, que el bot guarda en `entrada-web/`.
 * La misma forma que `FORMA_DE_REFERENCIA` en el bot (canal/web/fotos.ts): sólo
 * se arma una ruta del bucket con lo que tiene exactamente esa pinta.
 */
const FOTO_DEL_CHAT_WEB = /^web-[0-9a-f]{24}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/**
 * Las fotos de una charla, para verlas en la burbuja: id del mensaje → URL
 * firmada por cinco minutos, como en la ficha del caso. El bucket es privado.
 *
 * El mensaje guarda la referencia del CANAL (`media_ruta`), no un archivo: en
 * Telegram es un file_id que sin el token del bot no lleva a ningún lado. La
 * foto de verdad es la que el worker archivó en el pedido, y se encuentra
 * porque `photo_ref` es esa misma referencia. Las del chat web, además, están
 * desde el primer momento en `entrada-web/`, así que se ven aunque no hayan
 * terminado en un pedido.
 *
 * Se arma todo acá con el id de la conversación y no se aceptan rutas del
 * navegador: firmar lo que el cliente pida sería abrirle el bucket entero.
 *
 * Una foto que no aparece no es un error: la burbuja sigue diciendo «adjuntó
 * imagen», como antes.
 */
export async function fotosDeLaCharla(conversacionId: string): Promise<Record<string, string>> {
  const persona = await personaActual();
  if (!persona) return {};

  const supabase = await clienteServidor();
  const { data: mensajes } = await supabase
    .from("mensajes")
    .select("id, media_ruta")
    .eq("conversacion_id", conversacionId)
    .eq("media_tipo", "imagen")
    .not("media_ruta", "is", null);
  if (!mensajes || mensajes.length === 0) return {};

  const referencias = [...new Set(mensajes.map((m) => m.media_ruta as string))];

  // La 012 le puso photo_ref/photo_url a las dos tablas: una foto puede ser de
  // un pedido o de una solicitud de programa. Desde la 051, también de un retiro
  // que decide un asesor, y desde la 053 de un aviso sin evidencia clara; sin
  // esas migraciones la consulta falla y no suma nada.
  const archivadas = new Map<string, string>();
  for (const tabla of ["tickets", "program_requests"] as const) {
    const { data } = await supabase
      .from(tabla)
      .select("photo_ref, photo_url")
      .in("photo_ref", referencias)
      .not("photo_url", "is", null);
    for (const fila of data ?? []) archivadas.set(fila.photo_ref, fila.photo_url);
  }
  for (const tabla of ["alertas_asesor", "avisos_sin_evidencia"] as const) {
    const { data } = await supabase
      .from(tabla)
      .select("foto_ref, foto_url")
      .in("foto_ref", referencias)
      .not("foto_url", "is", null);
    for (const fila of data ?? []) archivadas.set(fila.foto_ref, fila.foto_url);
  }

  const rutaDe = (referencia: string): string | null =>
    archivadas.get(referencia) ??
    (FOTO_DEL_CHAT_WEB.test(referencia) ? `entrada-web/${referencia}` : null);

  const rutas = [
    ...new Set(referencias.map(rutaDe).filter((r): r is string => r !== null)),
  ];
  if (rutas.length === 0) return {};

  const bucket = process.env["NEXT_PUBLIC_SUPABASE_BUCKET_MEDIA"] ?? "media";
  const { data: firmadas } = await supabase.storage.from(bucket).createSignedUrls(rutas, 300);
  const urlDe = new Map<string, string>();
  for (const f of firmadas ?? []) {
    if (f.path && f.signedUrl && !f.error) urlDe.set(f.path, f.signedUrl);
  }

  const fotos: Record<string, string> = {};
  for (const m of mensajes) {
    const ruta = rutaDe(m.media_ruta as string);
    const url = ruta === null ? undefined : urlDe.get(ruta);
    if (url) fotos[m.id as string] = url;
  }
  return fotos;
}
