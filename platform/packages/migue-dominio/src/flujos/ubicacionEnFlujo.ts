/**
 * El paso «¿dónde es?», compartido por todos los trámites.
 *
 * Cada flujo pedía la dirección a su manera —uno con `interpretarDireccion`,
 * otro con `buscarDireccion`, ninguno recordando la mitad que el vecino ya había
 * dicho— y todos fallaban igual con quien no tiene calle ni altura. Acá se
 * resuelve una vez: lee la ubicación con `reglas/ubicacion.ts`, arma la
 * repregunta que corresponde, y decide cuándo dejar de preguntar y pasarle el
 * caso a una persona.
 *
 * También decide qué lugar NO se acepta (correcciones del área del
 * 21/12/2026, puntos 11 y 13): una altura redonda («Jujuy al 4000»), que es
 * una cuadra y no una casa, y un lugar fuera de San Miguel de Tucumán, que no
 * es de esta Municipalidad. Ver `problemaDelLugar`.
 *
 * Y qué hacer cuando EL MAPA NO ENCUENTRA el lugar (punto 12 de las mismas
 * correcciones): se le pide la ubicación, con un botón «No puedo». Si la manda,
 * el pedido lleva la dirección escrita y el punto; si no puede, la dirección
 * como la escribió, marcada «sin verificar en el mapa» en el panel. En ningún
 * caso se pierde el pedido: la dirección ya la dijo. Cuatro cosas que no se ven
 * en el código:
 *
 *   · El mapa conoce muchas calles sin la altura de cada casa, así que «no la
 *     encontré» no quiere decir que la dirección esté mal. Por eso la pregunta
 *     nunca dice que lo esté.
 *   · Las esquinas y «manzana B casa 12» el buscador no las resuelve: a quien
 *     da una, siempre se le pide la ubicación.
 *   · Si el buscador no contestó, no se le pide nada: `entrante.geo` viene
 *     ausente y no con `punto: null`.
 *   · A quien ya se le explicó cómo mandar la ubicación —dijo que no tenía
 *     dirección— no se le vuelve a pedir: contestó con palabras porque no puede.
 */
import {
  configSla,
  leerConfig,
  leerTexto,
  reglasDeCarga,
  textoOpcional,
  tieneTexto,
  type ZonaRecoleccion,
} from "../datos/catalogo.ts";
import { diaDeCarga, vencimientoDesdeCarga, zonaDelPunto } from "../reglas/zonas.ts";
import {
  barriosMencionados,
  lugarDelPunto,
  lugarQueContieneATodos,
  otroMunicipioNombrado,
} from "../reglas/territorio.ts";
import { calleYAltura } from "../reglas/calles.ts";
import { esAlturaRedonda, interpretarDireccion } from "../reglas/direccion.ts";
import { BARRIOS, DISTRITOS, type Distrito } from "../territorio/capas.ts";
import {
  decir,
  preguntar,
  textoEfectivo,
  type Canal,
  type MensajeEntrante,
  type MensajeSaliente,
} from "../mensajeria.ts";
import {
  comoMandarLaUbicacion,
  conUbicacionCompartida,
  leerUbicacion,
  pedirUbicacion,
  SIN_DIRECCION_POR_DEFECTO,
  type LecturaUbicacion,
  type LugarSinMapa,
  type MemoriaUbicacion,
  type TipoUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { interpolar, normalizar, recortar } from "../texto.ts";
import type { ContextoFlujo, DatosFlujo, Efecto, LugarParaElMapa } from "./tipos.ts";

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
  | {
      readonly tipo: "falta";
      readonly mensaje: MensajeSaliente;
      readonly memoria: MemoriaUbicacion;
      /** La pregunta es por el mapa: no suma un intento (ver `Transicion`). */
      readonly sinContar?: boolean;
      /**
       * El lugar que se entendió en este turno y el mapa no tiene. Es para el
       * trámite que guarda lo que el vecino cuenta: esto es el lugar, no relato.
       */
      readonly leido?: Ubicacion;
    }
  /** Dijo varias veces que no puede: se registra igual y se avisa a una persona. */
  | { readonly tipo: "sin_salida"; readonly memoria: MemoriaUbicacion }
  /**
   * El lugar es de otro municipio: no se carga el pedido. El trámite termina
   * con este mensaje (punto 13 de las correcciones del área, 21/12/2026).
   */
  | { readonly tipo: "fuera_de_la_ciudad"; readonly mensaje: MensajeSaliente };

/** Respaldo de `ubicacion_altura_exacta`, con el texto del área. */
const ALTURA_EXACTA_POR_DEFECTO =
  "Necesitamos la dirección exacta, con el número de la casa (por ejemplo: Jujuy 4035). Si no sabés el número, indicanos entre qué calles está.";

/** Respaldo de `ubicacion_fuera_de_la_ciudad`, con el texto del área. */
const FUERA_DE_LA_CIUDAD_POR_DEFECTO =
  "La dirección que nos enviaste no pertenece a San Miguel de Tucumán, por eso no podemos cargar el pedido. Te recomendamos comunicarte con el municipio que corresponde a tu domicilio.";

export type ProblemaDelLugar = "altura_redonda" | "fuera_de_la_ciudad";

/**
 * Por qué no se acepta un lugar, o null si se acepta.
 *
 * FUERA DE LA CIUDAD, con lo que se puede saber sin equivocarse:
 *   · el vecino nombra otro municipio como la localidad del lugar
 *     (`otroMunicipioNombrado`);
 *   · o mandó su ubicación —un pin o un enlace con coordenadas, preciso— y cae
 *     fuera de todos los distritos de la ciudad, que son los de CIMBA.
 * Un punto que puso el GEOCODIFICADOR no alcanza para rechazar: busca en un
 * rectángulo que abarca Yerba Buena, Banda del Río Salí y Alderetes, y una
 * calle con el mismo nombre en otro municipio puede ganarle a la de la ciudad.
 * Rechazar por un error suyo le negaría el pedido a un vecino de acá.
 *
 * ALTURA REDONDA: sólo en una dirección con calle y altura (ver
 * `esAlturaRedonda`). Una esquina, un pin o una descripción no tienen altura.
 */
export function problemaDelLugar(
  lugar: { readonly tipo?: TipoUbicacion; readonly texto: string; readonly aproximada: boolean; readonly punto?: Ubicacion["punto"] },
  dichoPorElVecino: string,
): ProblemaDelLugar | null {
  if (otroMunicipioNombrado(dichoPorElVecino) !== null) return "fuera_de_la_ciudad";
  const pinPropio = lugar.tipo === "coordenadas" || lugar.tipo === "enlace";
  if (pinPropio && lugar.punto && !lugar.aproximada && lugarDelPunto(lugar.punto, DISTRITOS) === null) {
    return "fuera_de_la_ciudad";
  }
  if (lugar.tipo === "direccion" && esAlturaRedonda(lugar.texto)) return "altura_redonda";
  return null;
}

/** Lo que se le dice al vecino cuando el lugar es de otro municipio. */
export function mensajeFueraDeLaCiudad(ctx: ContextoFlujo): MensajeSaliente {
  return decir(
    tieneTexto(ctx.catalogo, "ubicacion_fuera_de_la_ciudad")
      ? leerTexto(ctx.catalogo, "ubicacion_fuera_de_la_ciudad")
      : FUERA_DE_LA_CIUDAD_POR_DEFECTO,
    "nada",
  );
}

/**
 * Un lugar dicho ANTES de que se le pregunte dónde (al pedir el trámite, en el
 * epígrafe de la foto) sólo se anota si se acepta. Si no, se descarta en
 * silencio: el paso de la dirección lo va a pedir, y si el vecino repite el
 * mismo lugar, ahí se le explica por qué no sirve.
 */
export function lugarAceptable<L extends Parameters<typeof problemaDelLugar>[0]>(
  lugar: L | null,
  dichoPorElVecino: string,
): L | null {
  return lugar !== null && problemaDelLugar(lugar, dichoPorElVecino) === null ? lugar : null;
}

// ---------------------------------------------------------------------------
// El mapa no lo encontró
// ---------------------------------------------------------------------------

/** El botón de quien no puede mandar la ubicación. */
export const SIN_UBICACION = { id: "sin_ubicacion", etiqueta: "No puedo" } as const;

/**
 * Cuántas direcciones distintas se prueban en el mapa antes de cargar la que
 * escribió. Dos: la primera puede tener un error de tipeo, y corregirlo vale la
 * pena. A la tercera ya no es un error.
 */
const PEDIDOS_DEL_MAPA = 2;

/** Respaldo de `ubicacion_no_encontrada` (052). */
const NO_ENCONTRADA_POR_DEFECTO =
  "No encontré esa dirección en el mapa: {direccion}.\n\n📍 ¿Me mandás tu ubicación? Para mandarla, {como}\n\n✏️ Si la escribiste mal, mandámela de nuevo.";

/** La pregunta por la ubicación, o null si el área la apagó vaciando el texto. */
function preguntaDelMapa(ctx: ContextoFlujo, lugar: LugarSinMapa): MensajeSaliente | null {
  const plantilla = textoOpcional(ctx.catalogo, "ubicacion_no_encontrada", NO_ENCONTRADA_POR_DEFECTO);
  if (plantilla === null) return null;
  return preguntar(
    interpolar(plantilla, { direccion: lugar.legible, como: comoMandarLaUbicacion(lugar.canal) }),
    [SIN_UBICACION],
  );
}

/** ¿El mapa contestó que este lugar no está? Si no contestó, no se sabe: false. */
function faltaEnElMapa(ubicacion: Ubicacion, entrante: MensajeEntrante): boolean {
  const geo = entrante.geo;
  return !ubicacion.punto && geo != null && geo.punto === null && geo.consulta === ubicacion.texto;
}

function esperandoLaUbicacion(memoria: MemoriaUbicacion, lugar: Ubicacion, canal: Canal): MemoriaUbicacion {
  const { redonda: _redonda, ...resto } = memoria;
  const { tipo, texto, legible, aproximada } = lugar;
  return {
    ...resto,
    // La calle queda, así «no, es el 532» completa «Lavalle 532».
    calle: tipo === "direccion" ? interpretarDireccion(texto).calle : null,
    numero: null,
    sinMapa: { tipo, texto, legible, aproximada, canal },
    pedidosDelMapa: (memoria.pedidosDelMapa ?? 0) + 1,
  };
}

/** Sin lo que se guardó para esperar la ubicación: ya se resolvió. */
function sinPendiente(memoria: MemoriaUbicacion): MemoriaUbicacion {
  const { sinMapa: _sinMapa, ...resto } = memoria;
  return resto;
}

/** El lugar como lo escribió, con la marca. */
function comoLoEscribio(lugar: LugarSinMapa): Ubicacion {
  const { tipo, texto, legible, aproximada } = lugar;
  return { tipo, texto, legible, aproximada, sinVerificar: true };
}

/**
 * «No puedo», «no», «no quiero», «no sé cómo», «cargalo así». Sólo un mensaje
 * corto: «no, es Lavalle 532» trae otra dirección y se lee antes que esto.
 */
function diceQueNoPuede(texto: string): boolean {
  const norm = normalizar(texto);
  if (norm === "" || norm.split(/\s+/).length > 8) return false;
  return (
    norm === "paso" ||
    /^(?:no|nop|nope|nada|tampoco|imposible|ni idea)\b/.test(norm) ||
    /\b(?:asi nomas|asi esta bien|dejal[oa] asi|cargal[oa]|registral[oa])\b/.test(norm)
  );
}

/** ¿Repite el lugar que el mapa no encontró, quizás con más detalle? */
function esElMismo(lugar: Ubicacion, pendiente: LugarSinMapa): boolean {
  if (normalizar(lugar.texto) === normalizar(pendiente.texto)) return true;
  if (lugar.tipo !== "direccion" || pendiente.tipo !== "direccion") return false;
  const a = calleYAltura(lugar.texto);
  const b = calleYAltura(pendiente.texto);
  return a !== null && b !== null && a.altura === b.altura && normalizar(a.calle) === normalizar(b.calle);
}

/**
 * En el paso de la dirección, «no quiero» cancela el trámite; si lo que se le
 * pidió es la ubicación de un lugar que ya escribió, contesta que no puede.
 */
export function aceptaUnNoSiFaltaElMapa(datos: DatosFlujo): boolean {
  return (datos["memoriaUbicacion"] as MemoriaUbicacion | undefined)?.sinMapa != null;
}

/** La apertura del paso si el lugar ya lo dijo y falta la ubicación, o null. */
export function aperturaPorElMapa(
  ctx: ContextoFlujo,
  memoria: MemoriaUbicacion | undefined,
): MensajeSaliente[] | null {
  const pregunta = memoria?.sinMapa ? preguntaDelMapa(ctx, memoria.sinMapa) : null;
  return pregunta === null ? null : [pregunta];
}

/**
 * La lectura de un turno en el paso de la dirección. La usan el paso y
 * `direccionParaUbicar`: si leyeran distinto, el mapa buscaría un texto y el
 * trámite guardaría otro.
 */
function leerTurno(
  memoria: MemoriaUbicacion | undefined,
  texto: string,
  media: MensajeEntrante["media"],
): LecturaUbicacion {
  // Si se le rechazó una altura redonda y contesta «entre X y Y», se lee junto
  // con aquella dirección: «Jujuy 4000 entre X y Y». Sin esto la calle se
  // perdía y quedaba una esquina sin calle. Lo mismo si le agrega el «entre» a
  // la que el mapa no encontró.
  const pendiente = memoria?.sinMapa;
  const antes = memoria?.redonda ?? (pendiente?.tipo === "direccion" ? pendiente.texto : undefined);
  const leido = antes && /^\s*entre\b/i.test(texto) ? `${antes} ${texto.trim()}` : texto;
  return leerUbicacion({ texto: leido, media: media ?? null }, memoria ?? {});
}

/**
 * El turno de quien tiene pendiente la ubicación de un lugar que el mapa no
 * encontró. null si lo que mandó es OTRO lugar: ése se procesa como el primero.
 */
function conLaUbicacionPendiente(
  ctx: ContextoFlujo,
  memoria: MemoriaUbicacion,
  pendiente: LugarSinMapa,
  lectura: LecturaUbicacion,
  entrante: MensajeEntrante,
): PasoUbicacion | null {
  const texto = textoEfectivo(entrante);
  const nueva = lectura.ubicacion;
  const listo = (ubicacion: Ubicacion): PasoUbicacion => ({
    tipo: "ubicada",
    ubicacion,
    memoria: sinPendiente(lectura.memoria),
  });

  if (nueva !== null && (nueva.tipo === "coordenadas" || nueva.tipo === "enlace")) {
    if (problemaDelLugar(nueva, texto) === "fuera_de_la_ciudad") {
      return { tipo: "fuera_de_la_ciudad", mensaje: mensajeFueraDeLaCiudad(ctx) };
    }
    // La dirección que escribió y la ubicación que mandó, juntas: la cuadrilla
    // necesita la primera para tocar el timbre y la segunda para llegar.
    return listo({
      tipo: pendiente.tipo,
      texto: conUbicacionCompartida(pendiente.texto, nueva.texto),
      legible: pendiente.legible,
      aproximada: nueva.aproximada,
      punto: nueva.punto ?? null,
    });
  }

  // La repite: está segura de que es ésa. Volver a preguntar sería no creerle.
  if (nueva !== null && esElMismo(nueva, pendiente)) {
    return listo({ ...comoLoEscribio(pendiente), texto: nueva.texto, legible: nueva.legible });
  }
  if (nueva !== null) return null;

  const pregunta = preguntaDelMapa(ctx, pendiente);
  const insiste = pendiente.insistida === true && (texto !== "" || entrante.media != null);
  if (entrante.seleccion === SIN_UBICACION.id || diceQueNoPuede(texto) || insiste || pregunta === null) {
    return listo(comoLoEscribio(pendiente));
  }
  // «¿Cómo hago?», «ahí te la mando»: se le explica una vez más. Se vuelve a la
  // memoria de antes para que esto no cuente como que no tiene dirección.
  return {
    tipo: "falta",
    mensaje: pregunta,
    memoria: {
      ...memoria,
      sinMapa: { ...pendiente, insistida: texto !== "" || entrante.media != null },
    },
    sinContar: true,
  };
}

/** Lee dónde es con este turno y lo que quedó del anterior. */
export function resolverUbicacion(
  ctx: ContextoFlujo,
  memoria: MemoriaUbicacion | undefined,
  entrante: MensajeEntrante,
  opciones: { readonly fotoRecibida?: boolean } = {},
): PasoUbicacion {
  const texto = textoEfectivo(entrante);
  const lectura = leerTurno(memoria, texto, entrante.media);

  if (memoria?.sinMapa) {
    const paso = conLaUbicacionPendiente(ctx, memoria, memoria.sinMapa, lectura, entrante);
    if (paso !== null) return paso;
  }

  if (lectura.ubicacion !== null) {
    const ubicacion = conPunto(lectura.ubicacion, entrante);
    const problema = problemaDelLugar(ubicacion, texto);
    if (problema === "fuera_de_la_ciudad") {
      return { tipo: "fuera_de_la_ciudad", mensaje: mensajeFueraDeLaCiudad(ctx) };
    }
    if (problema === "altura_redonda") {
      // Se recuerda la calle, así un «4035» suelto completa «Jujuy 4035».
      const { calle } = interpretarDireccion(ubicacion.texto);
      return {
        tipo: "falta",
        mensaje: decir(
          tieneTexto(ctx.catalogo, "ubicacion_altura_exacta")
            ? leerTexto(ctx.catalogo, "ubicacion_altura_exacta")
            : ALTURA_EXACTA_POR_DEFECTO,
          "texto",
        ),
        memoria: { ...sinPendiente(lectura.memoria), calle, numero: null, redonda: ubicacion.texto },
      };
    }
    const { redonda: _redonda, ...memoriaLimpia } = sinPendiente(lectura.memoria);
    if (!faltaEnElMapa(ubicacion, entrante)) return { tipo: "ubicada", ubicacion, memoria: memoriaLimpia };

    const esperando = esperandoLaUbicacion(memoriaLimpia, ubicacion, entrante.canal);
    const pregunta =
      memoria?.pidioReferencia === true || (memoria?.pedidosDelMapa ?? 0) >= PEDIDOS_DEL_MAPA
        ? null
        : preguntaDelMapa(ctx, esperando.sinMapa!);
    return pregunta === null
      ? { tipo: "ubicada", ubicacion: { ...ubicacion, sinVerificar: true }, memoria: memoriaLimpia }
      : { tipo: "falta", mensaje: pregunta, memoria: esperando, sinContar: true, leido: ubicacion };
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

const NOTA_SIN_UBICACION = "Sin ubicación: el vecino no pudo indicarla. Hay una alerta para contactarlo.";
const NOTA_APROXIMADA = "Ubicación aproximada: confirmar con el vecino antes de salir.";

/** La nota para la cuadrilla cuando la ubicación no es una dirección firme. */
export function notaDeUbicacion(ubicacion: Pick<Ubicacion, "aproximada"> | null): string | null {
  if (ubicacion === null) return NOTA_SIN_UBICACION;
  return ubicacion.aproximada ? NOTA_APROXIMADA : null;
}

/**
 * Las notas de un ticket sin la advertencia sobre su ubicación, para cuando el
 * vecino la corrige: hablaba de la dirección anterior.
 */
export function sinNotaDeUbicacion(notas: string): string {
  return notas.replace(NOTA_SIN_UBICACION, "").replace(NOTA_APROXIMADA, "").replace(/ {2,}/g, " ").trim();
}

// ---------------------------------------------------------------------------
// El punto en el mapa y la zona
// ---------------------------------------------------------------------------

/**
 * El lugar de una lectura, para preguntarle al mapa. null si no hay lugar o si
 * ya es una ubicación: un pin trae su punto, y un enlace lo abre una persona.
 */
export function paraElMapa(ubicacion: Ubicacion | null): LugarParaElMapa | null {
  if (ubicacion === null || ubicacion.tipo === "coordenadas" || ubicacion.tipo === "enlace") return null;
  return { texto: ubicacion.texto, buscable: ubicacion.tipo === "direccion" };
}

/**
 * El lugar que conviene ubicar en el mapa con este turno, o null.
 *
 * La llama el orquestador ANTES del reductor, que es puro y no puede salir a
 * internet: así lo que diga el mapa llega pegado al mensaje (`entrante.geo`),
 * como el veredicto de la foto. Repite la lectura que va a hacer el paso —la
 * misma función, con la misma memoria— para buscar exactamente el texto que el
 * flujo va a guardar como dirección.
 *
 * Al buscador sale sólo calle y altura (`buscable`). Una esquina no la
 * resuelve, y una referencia («frente a la escuela») ubicaría cualquier cosa:
 * de ésas se sabe de entrada que no están en el mapa.
 */
export function direccionParaUbicar(
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
  if (entrante.seleccion != null || entrante.media?.tipo === "ubicacion") return null;
  const texto = (entrante.texto ?? "").trim();
  if (texto === "") return null;
  const memoria = (datos?.["memoriaUbicacion"] ?? {}) as MemoriaUbicacion;
  return paraElMapa(leerTurno(memoria, texto, null).ubicacion);
}

/**
 * `direccionParaUbicar` con la firma que pide `DefinicionFlujo.lugarParaElMapa`,
 * para los trámites que leen el lugar igual en todos sus pasos.
 */
export function lugarParaElMapa(
  _paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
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
  if (!geo?.punto || geo.consulta !== ubicacion.texto) return ubicacion;
  return { ...ubicacion, punto: geo.punto };
}

/** Un lugar dicho antes de que se le pregunte dónde. */
export type LugarAnotado =
  | { readonly tipo: "lugar"; readonly lugar: Ubicacion }
  /**
   * El mapa no lo encontró: se guarda la memoria, y el paso de la dirección
   * abre pidiendo la ubicación (`aperturaPorElMapa`) en vez de preguntar dónde.
   */
  | { readonly tipo: "falta_el_mapa"; readonly lugar: Ubicacion; readonly memoria: MemoriaUbicacion };

/**
 * Anota un lugar dicho ANTES de que se le pregunte dónde: en el primer mensaje
 * o en el epígrafe de la foto. null si no se acepta (ver `lugarAceptable`).
 */
export function anotarLugar(
  ctx: ContextoFlujo,
  ubicacion: Ubicacion,
  entrante: MensajeEntrante,
  memoria: MemoriaUbicacion | undefined,
): LugarAnotado | null {
  const lugar = lugarAceptable(conPunto(ubicacion, entrante), entrante.texto ?? "");
  if (lugar === null) return null;
  if (!faltaEnElMapa(lugar, entrante)) return { tipo: "lugar", lugar };
  const esperando = esperandoLaUbicacion(memoria ?? {}, lugar, entrante.canal);
  return preguntaDelMapa(ctx, esperando.sinMapa!) === null
    ? { tipo: "lugar", lugar: { ...lugar, sinVerificar: true } }
    : { tipo: "falta_el_mapa", lugar, memoria: esperando };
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
