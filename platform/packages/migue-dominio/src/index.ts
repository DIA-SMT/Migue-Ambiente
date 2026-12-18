/**
 * @migue/dominio — lógica de negocio de Migue Ambiente.
 *
 * Este paquete NO conoce ningún canal: no importa grammY, ni Telegram, ni
 * WhatsApp. Por eso WhatsApp y el chat web son adaptadores del bot, y no
 * versiones aparte de las reglas y los flujos.
 *
 * Tampoco decide textos: cada mensaje al vecino sale de la tabla `textos_bot`,
 * editable desde el panel.
 */
export { normalizar, contienePalabra, primerTerminoPresente, recortar, escaparRegex } from "./texto.ts";
export { descripcionDeError } from "./errores.ts";
export * from "./reglas/index.ts";
export * from "./datos/index.ts";
export * from "./flujos/index.ts";
export * from "./mensajeria.ts";
export * from "./ia/index.ts";
export * from "./conocimiento/index.ts";
export * from "./nucleo/index.ts";

export {
  OPCIONES_VALORACION,
  opcionesDeVoto,
  votoDe,
  OPCIONES_CUMPLIMIENTO,
  opcionesDeCumplimiento,
  cumplimientoDe,
  type Voto,
} from "./flujos/opciones.ts";

export {
  MARCADORES_POR_TEXTO,
  MARCADORES_DE_CONFIRMACION,
  marcadoresDe,
  marcadoresQueNoSeResuelven,
} from "./marcadores.ts";

export {
  prepararEncuestaDeCierre,
  encuestaDeCierreEncendida,
} from "./encuestaCierre.ts";

export {
  prepararSeguimiento,
  seguimientoEncendido,
  textoDeSeguimiento,
} from "./seguimientoPlazo.ts";
