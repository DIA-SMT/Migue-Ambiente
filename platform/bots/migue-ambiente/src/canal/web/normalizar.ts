/**
 * Del JSON que manda el navegador al mensaje canónico.
 *
 * El gemelo de los otros `normalizar.ts`, con una diferencia: allá el sobre lo
 * arma Telegram o Meta y acá lo arma cualquiera. La página manda cosas bien
 * formadas; esta función existe para lo que no salió de la página.
 */
import type { MensajeEntrante } from "@migue/dominio";
import { esSuya } from "./fotos.ts";
import type { Sesion } from "./sesiones.ts";

/** Un mensaje de chat, no un documento. WhatsApp admite 4096 y nadie los usa. */
export const MAX_TEXTO_ENTRANTE = 2000;
const MAX_SELECCION = 256;

/** El id lo inventa el navegador: es lo que permite reintentar sin duplicar. */
const FORMA_DE_ID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * El botón 📍 manda `{ lat, lon, precision }` como lo da el GPS. Sale como la
 * referencia que arman Telegram y WhatsApp, «lat,lon», más la precisión en
 * metros: con ella el dominio avisa al equipo si el punto es aproximado.
 */
function leerUbicacion(valor: unknown): string | null {
  if (typeof valor !== "object" || valor === null) return null;
  const { lat, lon, precision } = valor as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lon !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  const metros =
    typeof precision === "number" && Number.isFinite(precision) && precision >= 0
      ? `,${Math.round(Math.min(precision, 100_000))}`
      : "";
  return `${lat.toFixed(6)},${lon.toFixed(6)}${metros}`;
}

/** null = el pedido no tiene forma de mensaje, y no merece un turno. */
export function normalizarMensaje(
  cuerpo: unknown,
  sesion: Sesion,
  ahora: Date,
): (MensajeEntrante & { readonly canalMensajeId: string }) | null {
  if (typeof cuerpo !== "object" || cuerpo === null) return null;
  const { id, texto, seleccion, foto, ubicacion } = cuerpo as Record<string, unknown>;

  if (typeof id !== "string" || !FORMA_DE_ID.test(id)) return null;

  const escrito = typeof texto === "string" ? texto.trim().slice(0, MAX_TEXTO_ENTRANTE) : "";
  const elegida =
    typeof seleccion === "string" && seleccion !== "" && seleccion.length <= MAX_SELECCION
      ? seleccion
      : null;
  const referencia =
    typeof foto === "string" && esSuya(foto, sesion.usuario) ? foto : null;

  // La página no manda las dos juntas; si llegan, la foto manda.
  const lugar = referencia === null ? leerUbicacion(ubicacion) : null;

  if (escrito === "" && elegida === null && referencia === null && lugar === null) return null;

  return {
    canal: "web",
    canalUsuarioId: sesion.usuario,
    nombreUsuario: sesion.perfil.nombre,
    telefono: sesion.perfil.telefono,
    texto: escrito === "" ? null : escrito,
    media:
      referencia !== null
        ? { tipo: "imagen", referencia, mime: null, bytes: null }
        : lugar !== null
          ? { tipo: "ubicacion", referencia: lugar, mime: null, bytes: null }
          : null,
    seleccion: elegida,
    canalMensajeId: id,
    recibidoEn: ahora,
  };
}
