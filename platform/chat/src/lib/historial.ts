/**
 * La charla, guardada en el navegador del vecino.
 *
 * Vive acá y no se le pide al bot a propósito: así no existe ninguna dirección
 * que devuelva una conversación entera, y no hay nada que robar adivinando.
 */
import type { Mensaje } from "./tipos";

const CLAVE = "migue-chat";
const MAXIMO = 150;

export function leerHistorial(): Mensaje[] {
  try {
    const crudo = localStorage.getItem(CLAVE);
    const mensajes = crudo === null ? [] : (JSON.parse(crudo) as Mensaje[]);
    // Lo que estaba saliendo cuando se cerró la página no se sabe si llegó. Se
    // ofrece reintentar: lleva el mismo id, así que el bot no lo hace dos veces.
    return mensajes.map((m) =>
      m.estado === "enviando" || m.estado === "enviado" ? { ...m, estado: "fallo" } : m,
    );
  } catch {
    return [];
  }
}

export function guardarHistorial(mensajes: readonly Mensaje[]): void {
  const ultimos = mensajes.slice(-MAXIMO);
  try {
    localStorage.setItem(CLAVE, JSON.stringify(ultimos));
  } catch {
    // Se llenó, y lo que ocupa son las fotos: se prueba sin ellas. Si tampoco
    // entra —modo privado de algunos navegadores— la charla funciona igual, sólo
    // que no sobrevive a cerrar la página.
    try {
      localStorage.setItem(
        CLAVE,
        JSON.stringify(ultimos.map(({ foto: _, ...resto }) => resto)),
      );
    } catch {
      /* sin memoria, sin historial */
    }
  }
}
