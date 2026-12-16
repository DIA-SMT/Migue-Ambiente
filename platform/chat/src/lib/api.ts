/** Los cuatro pedidos que la página le hace al bot. */
import type { Apertura, MensajeDelBot, Turno, Ubicacion } from "./tipos";

/** El bot contestó, y contestó que no. Reintentar lo mismo no sirve. */
export class Rechazo extends Error {
  readonly estado: number;
  constructor(estado: number, mensaje: string) {
    super(mensaje);
    this.estado = estado;
  }
}

async function pedir<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
  const respuesta = await fetch(`/api/chat/${ruta}`, {
    ...opciones,
    signal: AbortSignal.timeout(60_000),
  });
  const datos = (await respuesta.json().catch(() => null)) as { error?: string } | null;

  // 5xx es que el bot no está o se cayó: sigue siendo reintentable, como un
  // corte de red.
  if (respuesta.status >= 500 || datos === null) {
    throw new Error(`el chat no responde (${respuesta.status})`);
  }
  if (!respuesta.ok) throw new Rechazo(respuesta.status, datos.error ?? "pedido rechazado");
  return datos as T;
}

const comoJson = (cuerpo: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(cuerpo),
});

export const abrirSesion = (pedido: { enlace?: string | null; reiniciar?: boolean }) =>
  pedir<Apertura>("sesion", comoJson(pedido));

export const mandarMensaje = (mensaje: {
  id: string;
  texto?: string | undefined;
  seleccion?: string | undefined;
  foto?: string | undefined;
  ubicacion?: Ubicacion | undefined;
}) => pedir<Turno>("mensaje", comoJson(mensaje));

export const subirFoto = (foto: Blob) =>
  pedir<{ referencia: string }>("foto", {
    method: "POST",
    headers: { "content-type": foto.type },
    body: foto,
  });

export const pedirNovedades = () => pedir<{ mensajes: readonly MensajeDelBot[] }>("novedades");
