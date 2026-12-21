/** Lo que el bot manda por HTTP. Espeja `canal/web/adaptador.ts`. */
export interface Opcion {
  readonly id: string;
  readonly etiqueta: string;
  /**
   * Ejemplos de qué entra en la opción («Restos de obra, ladrillos,
   * cerámicos, tierra»). Van debajo de la etiqueta, en letra más chica: la
   * etiqueta queda corta para que se lea de un vistazo.
   */
  readonly descripcion?: string;
}

/** Lo que da el GPS del teléfono. `precision` en metros, como la informa. */
export interface Ubicacion {
  readonly lat: number;
  readonly lon: number;
  readonly precision: number;
}

export interface MensajeDelBot {
  readonly id: string;
  readonly texto: string;
  readonly opciones?: readonly Opcion[];
}

export interface Turno {
  readonly mensajes: readonly MensajeDelBot[];
  readonly quitarBotones: boolean;
}

export interface Apertura {
  /** true = lo que este navegador tuviera guardado era de otra charla. */
  readonly nueva: boolean;
  readonly saludo: readonly MensajeDelBot[];
}

/**
 * Las tildes, con lo que de verdad sabemos de cada una:
 *
 *   enviando  todavía no salió (o se está subiendo la foto)   reloj
 *   enviado   salió, Migue no contestó                        ✓
 *   leido     Migue lo procesó                                ✓✓
 *   fallo     no llegó; se puede reintentar                   !
 */
export type Estado = "enviando" | "enviado" | "leido" | "fallo";

export interface Mensaje {
  readonly id: string;
  readonly de: "migue" | "yo";
  readonly texto: string;
  readonly hora: number;
  readonly opciones?: readonly Opcion[] | undefined;
  /** Miniatura para mostrar. La foto entera sólo existe mientras se sube. */
  readonly foto?: string | undefined;
  readonly estado?: Estado | undefined;
  /** Qué botón tocó, y en qué mensaje estaba. */
  readonly seleccion?: string | undefined;
  readonly enRespuestaA?: string | undefined;
  /** La referencia que dio el bot al recibir la foto. */
  readonly fotoSubida?: string | undefined;
  /** El vecino mandó dónde está, con el botón 📍. */
  readonly ubicacion?: Ubicacion | undefined;
}
