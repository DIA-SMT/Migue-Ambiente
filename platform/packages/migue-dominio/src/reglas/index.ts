/** Reglas de negocio. Funciones puras: reciben datos, devuelven decisiones. */
export {
  evaluarExclusiones,
  evaluarTodasLasExclusiones,
  corta,
  type AccionExclusion,
  type ReglaExclusion,
  type CoincidenciaExclusion,
} from "./exclusiones.ts";

export {
  interpretarCantidad,
  esUtilizable,
  type Unidad,
  type TerminoVago,
  type CantidadDeclarada,
} from "./cantidad.ts";

export { interpretarMuebles, nombraUnMueble } from "./muebles.ts";

export { llevaPresentacion, presentacionDicha, type Presentacion } from "./presentacion.ts";

export {
  validarVolumen,
  interpretarPara,
  preguntaParaPrecisar,
  limiteDe,
  enUnidadDelLimite,
  type Categoria,
  type AccionExceso,
  type LimiteVolumen,
  type MotivoPrecision,
  type ResultadoVolumen,
} from "./volumen.ts";

export {
  calcularVencimiento,
  describirPlazo,
  esDiaHabil,
  formatearFechaLocal,
  CONFIG_SLA_POR_DEFECTO,
  type ConfigSla,
  type ModoSla,
} from "./sla.ts";

export {
  leerGeometria,
  contienePunto,
  zonaDelPunto,
  leerHora,
  diaDeCarga,
  vencimientoDesdeCarga,
  diaLegible,
  fechaYHoraLegible,
  type Punto,
  type Anillo,
  type Poligonos,
  type ZonaConForma,
  type ReglasDeCarga,
} from "./zonas.ts";

export {
  lugarDelPunto,
  lugarQueContieneLaForma,
  lugarQueContieneATodos,
  barriosMencionados,
  distanciaM,
  distanciaAlBordeM,
  TOLERANCIA_BORDE_M,
  TOLERANCIA_FORMA_M,
  type LugarConForma,
} from "./territorio.ts";

export { calleParaBuscar, calleYAltura } from "./calles.ts";

export {
  estaEnHorario,
  describirHorario,
  HORARIO_POR_DEFECTO,
  type HorarioDeAtencion,
} from "./horario.ts";

export { diceQueSeCumplio, respuestaSiNo } from "./cumplimiento.ts";

export {
  diferenciaConLaFoto,
  cantidadLegible,
  VECES_DE_MAS,
  type ComparacionFoto,
} from "./fotoYDeclarado.ts";
