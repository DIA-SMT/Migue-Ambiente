/**
 * El paso «¿dónde es?», compartido por todos los trámites.
 *
 * Cada flujo pedía la dirección a su manera —uno con `interpretarDireccion`,
 * otro con `buscarDireccion`, ninguno recordando la mitad que el vecino ya había
 * dicho— y todos fallaban igual con quien no tiene calle ni altura. Acá se
 * resuelve una vez: lee la ubicación con `reglas/ubicacion.ts`, arma la
 * repregunta que corresponde, y decide cuándo dejar de preguntar y pasarle el
 * caso a una persona.
 */
import {
  configSla,
  leerConfig,
  leerTexto,
  reglasDeCarga,
  tieneTexto,
  type ZonaRecoleccion,
} from "../datos/catalogo.ts";
import { diaDeCarga, vencimientoDesdeCarga, zonaDelPunto } from "../reglas/zonas.ts";
import { barriosMencionados, lugarDelPunto, lugarQueContieneATodos } from "../reglas/territorio.ts";
import { BARRIOS, DISTRITOS, type Distrito } from "../territorio/capas.ts";
import { decir, textoEfectivo, type MensajeEntrante, type MensajeSaliente } from "../mensajeria.ts";
import {
  leerUbicacion,
  pedirUbicacion,
  SIN_DIRECCION_POR_DEFECTO,
  type MemoriaUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { recortar } from "../texto.ts";
import type { ContextoFlujo, Efecto } from "./tipos.ts";

/**
 * Cuántas veces puede decir el vecino que no tiene dirección —o preguntar cómo
 * mandar la ubicación— antes de que el bot deje de insistir.
 *
 * Tres, como en la prueba del área: «no sé mi domicilio, la calle no tiene
 * nombre», «¿puedo pasarte la ubicación de Google Maps?», «vivo en una calle sin
 * nombre». A la tercera, explicarle otra vez es hacerlo sentir tonto.
 */
export const AYUDAS_ANTES_DE_UNA_PERSONA = 3;

/**
 * Los intentos de un paso que pide ubicación. Más que el resto (3): acá las
 * repreguntas enseñan —qué falta, cómo mandar el pin— y cortar antes deja
 * afuera justo a quien más le cuesta.
 */
export const INTENTOS_DE_UBICACION = 5;

export type PasoUbicacion =
  | { readonly tipo: "ubicada"; readonly ubicacion: Ubicacion; readonly memoria: MemoriaUbicacion }
  | { readonly tipo: "falta"; readonly mensaje: MensajeSaliente; readonly memoria: MemoriaUbicacion }
  /** Dijo varias veces que no puede: se registra igual y se avisa a una persona. */
  | { readonly tipo: "sin_salida"; readonly memoria: MemoriaUbicacion };

/** Lee dónde es con este turno y lo que quedó del anterior. */
export function resolverUbicacion(
  ctx: ContextoFlujo,
  memoria: MemoriaUbicacion | undefined,
  entrante: MensajeEntrante,
  opciones: { readonly fotoRecibida?: boolean } = {},
): PasoUbicacion {
  const texto = textoEfectivo(entrante);
  const lectura = leerUbicacion({ texto, media: entrante.media ?? null }, memoria ?? {});

  if (lectura.ubicacion !== null) {
    return { tipo: "ubicada", ubicacion: conPunto(lectura.ubicacion, entrante), memoria: lectura.memoria };
  }
  if ((lectura.memoria.ayudas ?? 0) >= AYUDAS_ANTES_DE_UNA_PERSONA) {
    return { tipo: "sin_salida", memoria: lectura.memoria };
  }

  const sinDireccion = tieneTexto(ctx.catalogo, "ubicacion_sin_direccion")
    ? leerTexto(ctx.catalogo, "ubicacion_sin_direccion")
    : SIN_DIRECCION_POR_DEFECTO;
  const pregunta = pedirUbicacion(lectura, entrante.canal, sinDireccion);

  return {
    tipo: "falta",
    mensaje: decir(
      texto === "" && opciones.fotoRecibida === true ? `Recibí la foto, gracias. ${pregunta}` : pregunta,
      "texto",
    ),
    memoria: lectura.memoria,
  };
}

/** El respaldo de `ubicacion_sin_salida`, con la misma forma que le dio la migración 048. */
const SIN_SALIDA_POR_DEFECTO =
  "✅ No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar.\n\n💬 Te responden por este chat en el horario de atención.";

/** Lo que se le dice al vecino cuando el bot deja de preguntar dónde es. */
export function mensajeSinSalida(ctx: ContextoFlujo): MensajeSaliente {
  return decir(
    tieneTexto(ctx.catalogo, "ubicacion_sin_salida")
      ? leerTexto(ctx.catalogo, "ubicacion_sin_salida")
      : SIN_SALIDA_POR_DEFECTO,
    "nada",
  );
}

/**
 * La alerta para que una persona lo contacte. Lleva lo que el vecino fue
 * diciendo: quien lo atienda tiene que poder empezar por ahí y no por «¿en qué
 * te ayudo?».
 */
export function alertaSinUbicacion(
  entrante: MensajeEntrante,
  memoria: MemoriaUbicacion,
  tramite: string,
): Efecto {
  const dichos = (memoria.dichos ?? []).filter((d) => d.trim() !== "");
  return {
    tipo: "crear_alerta_asesor",
    datos: {
      telefono: entrante.telefono ?? null,
      motivo: recortar(
        `No pudo indicar dónde es (${tramite}).` +
          (dichos.length > 0 ? ` Dijo: «${dichos.join("» / «")}»` : ""),
        500,
      ),
    },
  };
}

/** La nota para la cuadrilla cuando la ubicación no es una dirección firme. */
export function notaDeUbicacion(ubicacion: Pick<Ubicacion, "aproximada"> | null): string | null {
  if (ubicacion === null) {
    return "Sin ubicación: el vecino no pudo indicarla. Hay una alerta para contactarlo.";
  }
  return ubicacion.aproximada ? "Ubicación aproximada: confirmar con el vecino antes de salir." : null;
}

// ---------------------------------------------------------------------------
// El punto en el mapa y la zona
// ---------------------------------------------------------------------------

/**
 * La dirección que conviene ubicar en el mapa con este turno, o null.
 *
 * La llama el orquestador ANTES del reductor, que es puro y no puede salir a
 * internet: así el punto llega pegado al mensaje (`entrante.geo`), como el
 * veredicto de la foto. Repite la lectura que va a hacer el paso —la misma
 * función, con la misma memoria— para buscar exactamente el texto que el
 * flujo va a guardar como dirección.
 *
 * Sólo calle y altura. Una esquina el geocodificador no la resuelve, y una
 * referencia («frente a la escuela») ubicaría cualquier cosa; un pin ya trae
 * su punto.
 */
export function direccionParaUbicar(
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): string | null {
  if (entrante.seleccion != null) return null;
  const texto = (entrante.texto ?? "").trim();
  if (texto === "") return null;
  const memoria = (datos?.["memoriaUbicacion"] ?? {}) as MemoriaUbicacion;
  const leida = leerUbicacion({ texto, media: null }, memoria).ubicacion;
  return leida?.tipo === "direccion" ? leida.texto : null;
}

/**
 * `direccionParaUbicar` con la firma que pide `DefinicionFlujo.lugarParaElMapa`,
 * para los trámites que leen el lugar igual en todos sus pasos.
 */
export function lugarParaElMapa(
  _paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): string | null {
  return direccionParaUbicar(datos, entrante);
}

/**
 * ¿El mensaje dice algo más que el lugar? Una dirección sola o un enlace no
 * son relato: en las notas del ticket serían ruido.
 */
export function cuentaAlgoMas(entrante: MensajeEntrante, lugar: Ubicacion): boolean {
  if (lugar.tipo === "enlace" || lugar.tipo === "coordenadas") return false;
  return (entrante.texto ?? "").trim().length > lugar.legible.length + 20;
}

/**
 * La ubicación con su punto: el que ya traía (un pin) o el que encontró el
 * geocodificador para ESTA dirección. Si el geocodificador buscó otro texto, no
 * se usa: mejor sin punto que con el de otro lugar.
 */
export function conPunto<U extends Pick<Ubicacion, "texto"> & { readonly punto?: Ubicacion["punto"] }>(
  ubicacion: U,
  entrante: MensajeEntrante | null,
): U {
  if (ubicacion.punto) return ubicacion;
  const geo = entrante?.geo;
  if (!geo || geo.consulta !== ubicacion.texto) return ubicacion;
  return { ...ubicacion, punto: { lat: geo.lat, lon: geo.lon } };
}

/** Lo que hace falta de un lugar para saber dónde cae. */
type LugarUbicable = Pick<Ubicacion, "aproximada"> & {
  readonly texto?: string;
  readonly punto?: Ubicacion["punto"];
};

/** La zona, el barrio y el distrito de un lugar; cada uno null si no se sabe. */
export interface TerritorioDelLugar {
  readonly zona: ZonaRecoleccion | null;
  readonly barrio: string | null;
  readonly distrito: Distrito | null;
}

const SIN_TERRITORIO: TerritorioDelLugar = { zona: null, barrio: null, distrito: null };

/**
 * Dónde cae el lugar: zona de recolección, barrio y distrito.
 *
 * Con un punto confiable —un pin preciso, o la dirección que encontró el
 * geocodificador— todo sale del punto. Sin él, lo que el vecino nombró: si
 * escribió «barrio Oeste II» (y uno solo), ese es el barrio; el distrito y la
 * zona se saben si el barrio cae ENTERO en uno de ellos. Así quien vive donde
 * las calles no tienen nombre ni altura igual sabe qué día entra su retiro.
 *
 * La zona por el barrio se apaga desde Reglas con `ubicar_por_barrio`: es lo
 * único de acá que cambia lo que se le dice al vecino. El barrio y el distrito
 * sólo van al ticket, para el panel.
 *
 * Un pin impreciso no decide nada por sí mismo: una ubicación a 400 m puede
 * caer en el barrio de al lado.
 */
export function territorioDelLugar(ctx: ContextoFlujo, lugar: LugarUbicable | null): TerritorioDelLugar {
  if (lugar === null) return SIN_TERRITORIO;

  const nombrados = barriosMencionados(lugar.texto ?? "", BARRIOS);
  const unNombre = new Set(nombrados.map((b) => b.nombre)).size === 1;

  if (lugar.punto && !lugar.aproximada) {
    const barrio = lugarDelPunto(lugar.punto, BARRIOS)?.nombre ?? (unNombre ? nombrados[0]!.nombre : null);
    return {
      zona: zonaDelPunto(lugar.punto, ctx.catalogo.zonas),
      barrio,
      distrito: lugarDelPunto(lugar.punto, DISTRITOS),
    };
  }

  if (!unNombre) return SIN_TERRITORIO;
  return {
    zona:
      leerConfig(ctx.catalogo, "ubicar_por_barrio", true) === true
        ? lugarQueContieneATodos(nombrados, ctx.catalogo.zonas)
        : null,
    barrio: nombrados[0]!.nombre,
    distrito: lugarQueContieneATodos(nombrados, DISTRITOS),
  };
}

/**
 * La zona de recolección del lugar, o null si no se puede saber con
 * confianza: sin punto ni barrio, con un pin impreciso, fuera de todas las
 * zonas, o en un barrio que cruza el borde entre dos.
 */
export function zonaDelLugar(ctx: ContextoFlujo, lugar: LugarUbicable | null): ZonaRecoleccion | null {
  return territorioDelLugar(ctx, lugar).zona;
}

/** Lo que va al ticket del territorio de un lugar. */
export function territorioParaElTicket(
  territorio: TerritorioDelLugar,
): { readonly zona: string | null; readonly barrio: string | null; readonly distrito: number | null } {
  return {
    zona: territorio.zona?.nombre ?? null,
    barrio: territorio.barrio,
    distrito: territorio.distrito?.numero ?? null,
  };
}

/** El día de carga y el vencimiento de un retiro en esa zona. */
export function cargaEnZona(
  ctx: ContextoFlujo,
  zona: ZonaRecoleccion,
): { readonly dia: string; readonly vencimiento: Date } | null {
  const sla = configSla(ctx.catalogo);
  const reglas = reglasDeCarga(ctx.catalogo);
  const dia = diaDeCarga(ctx.ahora, zona.dias, sla.feriados, reglas);
  if (dia === null) return null;
  return { dia, vencimiento: vencimientoDesdeCarga(dia, reglas, sla) };
}
