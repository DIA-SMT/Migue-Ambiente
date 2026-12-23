/**
 * Motor de flujos y los trámites: los cuatro de la Especificación Funcional MVP
 * y los que se sumaron después (basurales, alguien que tira basura, el pedido
 * en curso).
 */
export {
  iniciarFlujo,
  avanzarFlujo,
  quiereSalir,
  cancelar,
  FlujoDesconocidoError,
  PasoDesconocidoError,
} from "./motor.ts";

export { flujoRetiroNoHabitual } from "./retiroNoHabitual.ts";
export { flujoReclamoRecoleccion } from "./reclamoRecoleccion.ts";
export { flujoReclamoBasural } from "./reclamoBasural.ts";
export { flujoReclamoArrojo } from "./reclamoArrojo.ts";
export { flujoPedidoActivo, OPCIONES_PEDIDO_ACTIVO, type ResumenPedido } from "./pedidoActivo.ts";
export { mensajeDeAsesor, mensajeDeRespuesta } from "./asesor.ts";
export {
  flujoProgramaEduca,
  flujoProgramaTransforma,
  flujoProgramaSepara,
  flujosDeProgramas,
} from "./programas.ts";

export type {
  NombreFlujo,
  EstadoFlujo,
  DatosFlujo,
  DatosTicket,
  DatosSolicitudPrograma,
  DatosAlertaAsesor,
  DatosAviso,
  DatosRetiroParaAsesor,
  Efecto,
  ContextoFlujo,
  Transicion,
  DefinicionPaso,
  DefinicionFlujo,
  Arranque,
  ResultadoAvance,
} from "./tipos.ts";
