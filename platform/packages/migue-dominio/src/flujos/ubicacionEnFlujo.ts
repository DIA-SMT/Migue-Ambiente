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
import { leerTexto, tieneTexto } from "../datos/catalogo.ts";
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
    return { tipo: "ubicada", ubicacion: lectura.ubicacion, memoria: lectura.memoria };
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

/** El respaldo de `ubicacion_sin_salida`. */
const SIN_SALIDA_POR_DEFECTO =
  "No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar. Te responden por este chat en el horario de atención.";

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
