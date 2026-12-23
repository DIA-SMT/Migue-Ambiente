/** Acceso a datos. Todo pasa por Supabase con la clave de servicio. */
export {
  obtenerCliente,
  reiniciarCliente,
  verificarConexion,
  ConfiguracionFaltanteError,
} from "./cliente.ts";

export { CacheConVencimiento, TTL_REGLAS_MS, type OpcionesCache } from "./cache.ts";

export {
  obtenerCatalogo,
  invalidarCatalogo,
  leerConfig,
  leerTexto,
  tieneTexto,
  configSla,
  reglasDeCarga,
  horarioDeAsesores,
  describirPuntosVerdes,
  ErrorDeCatalogo,
  type Catalogo,
  type PuntoVerde,
  type ZonaRecoleccion,
} from "./catalogo.ts";

export {
  obtenerOAbrirConversacion,
  registrarEntrante,
  registrarSaliente,
  ultimoOrigenSaliente,
  actualizarFlujo,
  cerrarConversacion,
  ErrorDeEscritura,
  type Conversacion,
  type EntranteRegistrado,
  type OrigenRespuesta,
  type TrazaMensaje,
} from "./conversaciones.ts";

export {
  crearTicket,
  crearSolicitudPrograma,
  crearAlertaAsesor,
  crearAviso,
  registrarSinRespuesta,
  pedidoAbiertoDe,
  retiroParaCorregir,
  registrarCumplimiento,
  pedidosParaSeguimiento,
  marcarSeguimientoEnviado,
  type PedidoParaSeguimiento,
  type Procedencia,
  type MotivoSinRespuesta,
} from "./registros.ts";

export {
  aplicarEfectos,
  huboFallas,
  idDeTicket,
  type ResultadoEfecto,
} from "./efectos.ts";

export {
  respuestasPorEntregar,
  tomarRespuesta,
  anotarEntrega,
  cerrarRespuestasHuerfanas,
  type RespuestaPorEntregar,
} from "./respuestasAsesor.ts";

export { registrarVoto, comentarVoto } from "./valoraciones.ts";

export {
  conversacionesParaEncuestar,
  marcarEncuestaEnviada,
  type ConversacionParaEncuestar,
} from "./encuesta.ts";
