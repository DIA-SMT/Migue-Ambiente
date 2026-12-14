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

/** null = el pedido no tiene forma de mensaje, y no merece un turno. */
export function normalizarMensaje(
  cuerpo: unknown,
  sesion: Sesion,
  ahora: Date,
): (MensajeEntrante & { readonly canalMensajeId: string }) | null {
  if (typeof cuerpo !== "object" || cuerpo === null) return null;
  const { id, texto, seleccion, foto } = cuerpo as Record<string, unknown>;

  if (typeof id !== "string" || !FORMA_DE_ID.test(id)) return null;

  const escrito = typeof texto === "string" ? texto.trim().slice(0, MAX_TEXTO_ENTRANTE) : "";
  const elegida =
    typeof seleccion === "string" && seleccion !== "" && seleccion.length <= MAX_SELECCION
      ? seleccion
      : null;
  const referencia =
    typeof foto === "string" && esSuya(foto, sesion.usuario) ? foto : null;

  if (escrito === "" && elegida === null && referencia === null) return null;

  return {
    canal: "web",
    canalUsuarioId: sesion.usuario,
    nombreUsuario: sesion.perfil.nombre,
    telefono: sesion.perfil.telefono,
    texto: escrito === "" ? null : escrito,
    media:
      referencia === null ? null : { tipo: "imagen", referencia, mime: null, bytes: null },
    seleccion: elegida,
    canalMensajeId: id,
    recibidoEn: ahora,
  };
}
