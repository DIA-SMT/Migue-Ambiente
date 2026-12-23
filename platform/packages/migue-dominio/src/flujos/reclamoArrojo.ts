/**
 * FLUJO E · Persona o vehículo arrojando basura
 *
 * POR QUÉ EXISTE. Era la opción 5 del bot de WhatsApp que tenía el área
 * («Persona o vehículo arrojando basura»), y Migue no la tenía: peor, la regla
 * de exclusión «Infracciones» de la 008 contestaba «las denuncias no se
 * gestionan por este canal» a cualquiera que escribiera «tira basura» o «mi
 * vecino». En diciembre de 2026 se decidió tomarlo como reclamo, como hacía ese
 * bot. La 045 saca esas palabras de la exclusión.
 *
 * Qué lo distingue del aviso de basural: el basural es un LUGAR donde se
 * acumula basura; esto es alguien —un auto, una camioneta, un vecino— que la
 * tiró, y lo que el área necesita es identificarlo. Por eso pide lo que pedía
 * aquel bot:
 *
 *   quien            ¿un vehículo o una persona? (se saltea si lo dijo)
 *   foto_vehiculo    una foto con la patente legible
 *   foto_persona     una foto donde se vea a la persona o de dónde salió
 *   patente          sólo el vehículo: la patente escrita, con formato
 *                    argentino (se saltea si ya la escribió junto a la palabra
 *                    «patente»)
 *   ubicacion        dónde pasó (se saltea si ya lo dijo)
 *   cuando           qué día y a qué hora, y lo que sepa (la patente, quién)
 *
 * LO QUE YA DIJO NO SE VUELVE A PREGUNTAR, y el lugar se lee según lo que se le
 * acaba de pedir (al probarlo, en diciembre de 2026, el bot preguntaba «¿Dónde
 * pasó?» a quien ya lo había escrito o mandado):
 *
 *   - En el mensaje con que lo pide, todo lo que lee el lector: calle y altura,
 *     una esquina, manzana y casa, un pin o un enlace. «una camioneta tira
 *     escombros en 9 de Julio y Matheu» ya dice dónde.
 *   - Mientras se le pregunta quién fue o se le pide la foto, sólo el lugar que
 *     PRESENTA como lugar —«fue en Lamadrid 550»—, un pin o un enlace. Ahí el
 *     bot le pide que cuente la patente o cómo era el vehículo, y no hay padrón
 *     de calles que distinga «Lamadrid 550» de «un Corsa 2008».
 *   - En el paso de cuándo, sólo un pin o un enlace, que corrigen el lugar: lo
 *     demás es lo que cuenta de cuándo pasó.
 *
 * El orquestador busca en el mapa exactamente eso (`lugarParaElMapa`): lo que
 * no se va a guardar como lugar no sale a buscarse.
 *
 * La foto se verifica con visión y con un criterio más estricto que en los
 * otros trámites: en un vehículo, si no se lee la patente, se pide otra UNA
 * vez. Pero no bloquea: quien no tiene foto puede escribir «sin foto» y contar
 * lo que vio. Sin foto el reclamo vale menos, pero no vale cero, y el bot
 * anterior dejaba afuera a ese vecino (el documento del área lo marca como un
 * punto a revisar: «sin foto no hay pedido»).
 *
 * LA PATENTE, ESCRITA Y VÁLIDA (correcciones del área del 21/12/2026, punto
 * 10). En la prueba se aceptó «sin foto, patente 21312321423»: once dígitos
 * no son una patente, y sin patente no hay multa. Ahora, para un vehículo, se
 * le explica que la foto tiene que mostrar la patente legible y se le pide
 * escrita; si no tiene un formato argentino (`reglas/patente.ts`), se le pide
 * de nuevo. Va a las notas del ticket.
 *
 * No promete fecha. Una denuncia no tiene el plazo de un retiro: el ticket
 * lleva el vencimiento de siempre para que el panel lo ordene, pero el texto
 * al vecino no lo nombra.
 */
import { calcularVencimiento } from "../reglas/sla.ts";
import { patenteEn, patenteNombrada } from "../reglas/patente.ts";
import {
  leerUbicacion,
  ubicacionDelPrimerMensaje,
  ubicacionNombrada,
  type MemoriaUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { configSla, leerTexto, tieneTexto } from "../datos/catalogo.ts";
import { interpolar, normalizar, recortar, sinPuntoFinal } from "../texto.ts";
import { decir, preguntar, textoEfectivo } from "../mensajeria.ts";
import type { CategoriaFoto, EstadoVeredicto, MensajeEntrante, MensajeSaliente } from "../mensajeria.ts";
import {
  aceptaUnNoSiFaltaElMapa,
  alertaSinUbicacion,
  anotarLugar,
  aperturaPorElMapa,
  cuentaAlgoMas,
  direccionParaUbicar,
  INTENTOS_DE_UBICACION,
  mensajeSinSalida,
  notaDeUbicacion,
  paraElMapa,
  resolverUbicacion,
  territorioDelLugar,
  territorioParaElTicket,
} from "./ubicacionEnFlujo.ts";
import type {
  Arranque,
  ContextoFlujo,
  DatosFlujo,
  DefinicionFlujo,
  Efecto,
  LugarParaElMapa,
  Transicion,
} from "./tipos.ts";

export type Quien = "vehiculo" | "persona";

type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto" | "sinVerificar">;

interface DatosArrojo extends DatosFlujo {
  readonly quien?: Quien;
  readonly ubicacion?: Lugar | undefined;
  readonly memoriaUbicacion?: MemoriaUbicacion;
  readonly fotoReferencia?: string | null;
  readonly fotoVeredicto?: EstadoVeredicto | null;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
  /**
   * El lugar que ya se le confirmó con «Anoté el lugar», para no repetírselo
   * en el mensaje siguiente.
   */
  readonly lugarAnunciado?: string;
  /** Ya se le pidió otra foto una vez (o se le recordó que la mande). */
  readonly fotoRepreguntada?: boolean;
  /** Lo que contó, turno a turno. Va a las notas del ticket. */
  readonly relato?: string;
  /** La patente del vehículo, con formato argentino: «AB 123 CD». */
  readonly patente?: string;
}

// ---------------------------------------------------------------------------
// Textos de respaldo: los usa el bot si el deploy llega antes que la 045.
// ---------------------------------------------------------------------------

const PEDIR_QUIEN = "Contame, ¿quién estaba tirando la basura?";
const PEDIR_FOTO_VEHICULO =
  "Mandame una foto del vehículo donde se lea la patente. Si no tenés, escribí «sin foto» y contame la patente o cómo era.";
const PEDIR_FOTO_PERSONA =
  "Mandame una foto donde se vea a la persona o de dónde salió (la casa, el negocio). Si no tenés, escribí «sin foto» y lo registro igual.";
const PEDIR_UBICACION =
  "¿Dónde pasó? Una dirección con altura, una esquina o la ubicación de Google Maps.";
const PEDIR_CUANDO =
  "¿Qué día y a qué hora pasó? Si sabés algo más —la patente, quién fue, de qué casa salió—, contámelo también.";
/** Respaldo de `arrojo_pedir_patente`, con el texto del área. */
const PEDIR_PATENTE =
  "Para poder labrar la multa necesitamos que en la foto se vea la patente del vehículo y que el número se lea con claridad.\n\nEscribinos también la patente. Por ejemplo: AB 123 CD o ABC 123.";
const CONFIRMACION =
  "✅ Registré tu reclamo en {direccion}. El equipo de Ambiente lo va a revisar. Gracias por avisar.";
const FOTO_NO_SIRVE_VEHICULO =
  "En la foto veo {detalle}, y no llego a leer la patente. ¿Tenés otra donde se lea? Si no, escribí «sin foto».";
const FOTO_NO_SIRVE_PERSONA =
  "En la foto veo {detalle}. ¿Tenés otra donde se vea a la persona o de dónde salió? Si no, escribí «sin foto».";

function texto(ctx: ContextoFlujo, clave: string, respaldo: string): string {
  return tieneTexto(ctx.catalogo, clave) ? leerTexto(ctx.catalogo, clave) : respaldo;
}

const OPCIONES_QUIEN = [
  { id: "vehiculo", etiqueta: "Un vehículo" },
  { id: "persona", etiqueta: "Una persona" },
] as const;

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------

const VEHICULO = /\b(auto|autos|camion|camiones|camioneta|camionetas|moto|motos|carro|carros|carreta|carretas|vehiculo|vehiculos|patente|flete|fletes|utilitario|trafic|chata)\b/;
const PERSONA = /\b(persona|personas|vecino|vecina|vecinos|senor|senora|hombre|mujer|chico|chica|pibe|piba|tipo|gente|alguien|cartonero|cartoneros)\b/;

/** ¿El vecino ya dijo si fue un vehículo o una persona? */
export function quienDe(textoVecino: string): Quien | null {
  const norm = normalizar(textoVecino);
  if (norm === "") return null;
  // El vehículo gana: «un vecino con una camioneta» se identifica por la patente.
  if (VEHICULO.test(norm)) return "vehiculo";
  if (PERSONA.test(norm)) return "persona";
  return null;
}

function conFoto(d: DatosArrojo, entrante: MensajeEntrante): DatosArrojo {
  if (entrante.media?.tipo !== "imagen") return d;
  const v = entrante.media.veredicto ?? null;
  return {
    ...d,
    fotoReferencia: entrante.media.referencia,
    fotoVeredicto: v?.veredicto ?? "no_evaluada",
    fotoCategoria: v?.categoria ?? null,
    fotoDetalle: v?.detalle ?? null,
  };
}

function conRelato(d: DatosArrojo, entrante: MensajeEntrante): DatosArrojo {
  if (entrante.seleccion != null) return d;
  const t = (entrante.texto ?? "").trim();
  if (t === "") return d;
  return { ...d, relato: recortar([d.relato, t].filter(Boolean).join(" · "), 1000) };
}

const turnoDe = (entrante: MensajeEntrante) => ({ texto: entrante.texto ?? "", media: entrante.media ?? null });

/** Un pin o un enlace de Google Maps, y nada más. */
function pinOEnlace(entrante: MensajeEntrante): Ubicacion | null {
  const leida = leerUbicacion(turnoDe(entrante)).ubicacion;
  return leida !== null && (leida.tipo === "coordenadas" || leida.tipo === "enlace") ? leida : null;
}

/**
 * Anota un lugar dicho antes de que se lo pregunte. null si no se acepta: una
 * altura redonda o un lugar de otro municipio los va a pedir el paso de la
 * dirección y, si los repite, le explica por qué. Si el mapa no lo encontró,
 * queda esperando la ubicación, que se le pide en ese mismo paso.
 */
function conLugar(ctx: ContextoFlujo, d: DatosArrojo, leida: Ubicacion, entrante: MensajeEntrante): DatosArrojo | null {
  const anotado = anotarLugar(ctx, leida, entrante, d.memoriaUbicacion);
  if (anotado === null) return null;
  return anotado.tipo === "lugar"
    ? { ...d, ubicacion: anotado.lugar }
    : { ...d, ubicacion: undefined, memoriaUbicacion: anotado.memoria };
}

/**
 * Lo que trajo un turno de los pasos que no preguntan dónde: el lugar que
 * presentó como lugar, si lo hay —y pisa uno anterior: es una corrección—, y lo
 * que contó, que va al relato. Una dirección sola o un enlace no son relato.
 */
function conLugarYRelato(
  ctx: ContextoFlujo,
  d: DatosArrojo,
  entrante: MensajeEntrante,
): { datos: DatosArrojo; lugar: Lugar | null } {
  const nombrada = ubicacionNombrada(turnoDe(entrante));
  const anotado = nombrada === null ? null : conLugar(ctx, d, nombrada, entrante);
  if (nombrada === null || anotado === null) return { datos: conRelato(d, entrante), lugar: null };
  return { datos: cuentaAlgoMas(entrante, nombrada) ? conRelato(anotado, entrante) : anotado, lugar: nombrada };
}

/** La dirección que el orquestador busca en el mapa: la que va a leer el paso. */
function lugarParaElMapa(
  paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
  if (paso === null || paso === "ubicacion") return direccionParaUbicar(datos, entrante);
  if (paso === "cuando" || entrante.seleccion != null) return null;
  return paraElMapa(ubicacionNombrada(turnoDe(entrante)));
}

/** «Anoté el lugar: …» delante de la repregunta, si este turno trajo el lugar. */
function conEco(lugar: Lugar | null, pregunta: string): string {
  return lugar === null ? pregunta : `Anoté el lugar: ${lugar.legible}. ${pregunta}`;
}

function diceQueNoTieneFoto(textoTurno: string): boolean {
  const norm = normalizar(textoTurno);
  return (
    /^(no|nop|no tengo|sin foto|no pude|no puedo|no alcance|no hay)\b/.test(norm) ||
    /\b(sin foto|no tengo foto|no tengo fotos|no pude sacar|no saque)\b/.test(norm)
  );
}

/**
 * ¿La foto no sirve como prueba? Con un vehículo, también «dudosa»: es lo que
 * dice el modelo cuando ve el auto pero no lee la patente, y sin patente no hay
 * a quién multar. Con una persona, sólo si no tiene nada que ver.
 */
function fotoNoSirve(quien: Quien, veredicto: EstadoVeredicto | null | undefined): boolean {
  if (veredicto === "no_corresponde") return true;
  return quien === "vehiculo" && veredicto === "dudosa";
}

// ---------------------------------------------------------------------------
// Cierre
// ---------------------------------------------------------------------------

function cerrar(
  ctx: ContextoFlujo,
  d: DatosArrojo,
  lugar: Lugar | null,
  entrante: MensajeEntrante,
): Transicion & { tipo: "terminar" } {
  const quien = d.quien ?? "persona";
  const fotoReferencia = d.fotoReferencia ?? null;
  const notas = [
    notaDeUbicacion(lugar),
    fotoReferencia === null ? "Sin foto." : null,
    d.patente ? `Patente: ${d.patente}.` : null,
    d.relato ? `Lo que contó el vecino: «${recortar(d.relato, 800)}»` : null,
  ].filter((n): n is string => n !== null);

  const efectos: Efecto[] = [
    {
      tipo: "crear_ticket",
      datos: {
        tipo: quien === "vehiculo" ? "Vehículo arrojando basura" : "Persona arrojando basura",
        direccion: lugar?.texto ?? "",
        tipoResiduo: null,
        cantidadValor: null,
        cantidadUnidad: null,
        excedeLimite: false,
        retiroParcial: false,
        fotoReferencia,
        diasSinServicio: null,
        vencimiento: calcularVencimiento(ctx.ahora, configSla(ctx.catalogo)),
        derivadoA: null,
        fotoVeredicto: d.fotoVeredicto ?? (fotoReferencia ? "no_evaluada" : null),
        fotoCategoria: d.fotoCategoria ?? null,
        fotoDetalle: d.fotoDetalle ?? null,
        notas: notas.length > 0 ? notas.join(" ") : null,
        ...territorioParaElTicket(territorioDelLugar(ctx, lugar)),
        punto: lugar?.punto ?? null,
        sinVerificar: lugar?.sinVerificar === true,
      },
    },
  ];
  if (fotoReferencia !== null) {
    efectos.push({ tipo: "guardar_media", referencia: fotoReferencia, proposito: "reclamo_arrojo" });
  }

  if (lugar === null) {
    efectos.push(alertaSinUbicacion(entrante, d.memoriaUbicacion ?? {}, "reclamo por arrojo de basura"));
    return { tipo: "terminar", mensajes: [mensajeSinSalida(ctx)], efectos };
  }

  return {
    tipo: "terminar",
    mensajes: [
      decir(interpolar(texto(ctx, "arrojo_confirmacion", CONFIRMACION), { direccion: lugar.legible }), "nada"),
    ],
    efectos,
  };
}

/** Qué falta después de la patente: el lugar, o directamente cuándo pasó. */
function despuesDeLaPatente(d: DatosArrojo): Transicion {
  return { tipo: "avanzar", a: d.ubicacion ? "cuando" : "ubicacion", datos: d };
}

/**
 * Qué falta después de la foto. Un vehículo pasa por la patente, salvo que ya
 * la haya escrito diciendo que es la patente («patente AB 123 CD»).
 */
function despuesDeLaFoto(d: DatosArrojo): Transicion {
  if (d.quien !== "vehiculo" || d.patente) return despuesDeLaPatente(d);
  const yaDicha = patenteNombrada(d.relato ?? "");
  if (yaDicha !== null) return despuesDeLaPatente({ ...d, patente: yaDicha });
  return { tipo: "avanzar", a: "patente", datos: d };
}

/** El paso de la foto, igual para los dos casos salvo el texto y el criterio. */
function pasoFoto(quien: Quien) {
  const clave = quien === "vehiculo" ? "arrojo_pedir_foto_vehiculo" : "arrojo_pedir_foto_persona";
  const respaldo = quien === "vehiculo" ? PEDIR_FOTO_VEHICULO : PEDIR_FOTO_PERSONA;
  return {
    abrir: (ctx: ContextoFlujo) => [decir(texto(ctx, clave, respaldo), "imagen")],
    maxIntentos: 4,
    procesar: (ctx: ContextoFlujo, datos: DatosFlujo, entrante: MensajeEntrante): Transicion => {
      const previo = datos as DatosArrojo;
      const escrito = textoEfectivo(entrante);

      if (entrante.media?.tipo === "imagen") {
        const d = conLugarYRelato(ctx, conFoto(previo, entrante), entrante).datos;
        const v = entrante.media.veredicto ?? null;
        if (fotoNoSirve(quien, v?.veredicto) && previo.fotoRepreguntada !== true) {
          return {
            tipo: "repetir",
            datos: { ...d, fotoRepreguntada: true },
            mensaje: decir(
              interpolar(quien === "vehiculo" ? FOTO_NO_SIRVE_VEHICULO : FOTO_NO_SIRVE_PERSONA, {
                detalle: sinPuntoFinal(v?.detalle) ?? "otra cosa",
              }),
              "imagen",
            ),
          };
        }
        return despuesDeLaFoto(d);
      }

      // Sin foto: si lo dice, o si ya se le recordó una vez, se sigue igual con
      // lo que haya contado. Si había mandado una que no servía, queda ésa.
      // Si lo que mandó es el lugar, se anota y se le recuerda la foto: el
      // recordatorio cuenta, así a la próxima se sigue aunque no la tenga.
      const { datos: d, lugar } = conLugarYRelato(ctx, previo, entrante);
      if (diceQueNoTieneFoto(escrito) || previo.fotoRepreguntada === true) return despuesDeLaFoto(d);
      return {
        tipo: "repetir",
        datos: { ...d, fotoRepreguntada: true, ...(lugar ? { lugarAnunciado: lugar.texto } : {}) },
        mensaje: decir(conEco(lugar, "¿Me mandás la foto? Si no tenés, escribí «sin foto» y sigo igual."), "imagen"),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Definición
// ---------------------------------------------------------------------------

export const flujoReclamoArrojo: DefinicionFlujo = {
  nombre: "reclamo_arrojo",
  pasoInicial: "quien",

  lugarParaElMapa,

  /**
   * Lo que ya dijo al pedirlo —quién fue, dónde— no se vuelve a preguntar, y el
   * lugar se le confirma enseguida, para que sepa que quedó anotado.
   */
  iniciar: (ctx, datos, entrante): Arranque => {
    let d = datos as DatosArrojo;
    const mensajes: MensajeSaliente[] = [];
    if (entrante !== null && entrante.seleccion == null) {
      const escrito = entrante.texto ?? "";
      d = conRelato(d, entrante);
      const quien = quienDe(escrito);
      if (quien !== null) d = { ...d, quien };
      const leida = ubicacionDelPrimerMensaje(turnoDe(entrante));
      const anotado = leida === null ? null : conLugar(ctx, d, leida, entrante);
      if (leida !== null && anotado !== null) {
        d = { ...anotado, lugarAnunciado: leida.texto };
        mensajes.push(decir(`Anoté el lugar: ${leida.legible}.`, "nada"));
      }
    }
    const paso = d.quien === undefined ? "quien" : d.quien === "vehiculo" ? "foto_vehiculo" : "foto_persona";
    return { tipo: "en", paso, datos: d, mensajes };
  },

  pasos: {
    quien: {
      abrir: (ctx) => [preguntar(texto(ctx, "arrojo_pedir_tipo", PEDIR_QUIEN), OPCIONES_QUIEN)],
      procesar: (ctx, datos, entrante): Transicion => {
        const { datos: d, lugar } = conLugarYRelato(ctx, datos as DatosArrojo, entrante);
        const quien: Quien | null =
          entrante.seleccion === "vehiculo" || entrante.seleccion === "persona"
            ? entrante.seleccion
            : quienDe(entrante.texto ?? "");
        if (quien === null) {
          return {
            tipo: "repetir",
            datos: lugar ? { ...d, lugarAnunciado: lugar.texto } : d,
            mensaje: preguntar(conEco(lugar, "¿Fue un vehículo o una persona?"), OPCIONES_QUIEN),
          };
        }
        return { tipo: "avanzar", a: quien === "vehiculo" ? "foto_vehiculo" : "foto_persona", datos: { ...d, quien } };
      },
    },

    foto_vehiculo: pasoFoto("vehiculo"),
    foto_persona: pasoFoto("persona"),

    // Sólo el vehículo. Lo que conteste tiene que ser una patente argentina;
    // si no, se le pide de nuevo con el mismo texto, que trae los ejemplos.
    patente: {
      abrir: (ctx) => [decir(texto(ctx, "arrojo_pedir_patente", PEDIR_PATENTE), "texto")],
      maxIntentos: 3,
      procesar: (ctx, datos, entrante): Transicion => {
        const previo = conFoto(datos as DatosArrojo, entrante);
        const { datos: d } = conLugarYRelato(ctx, previo, entrante);
        const patente = patenteEn(textoEfectivo(entrante));
        if (patente !== null) return despuesDeLaPatente({ ...d, patente });
        return { tipo: "repetir", datos: d, mensaje: decir(texto(ctx, "arrojo_pedir_patente", PEDIR_PATENTE), "texto") };
      },
    },

    ubicacion: {
      abrir: (ctx, datos) =>
        aperturaPorElMapa(ctx, (datos as DatosArrojo).memoriaUbicacion) ?? [
          decir(texto(ctx, "arrojo_pedir_ubicacion", PEDIR_UBICACION), "texto"),
        ],
      maxIntentos: INTENTOS_DE_UBICACION,
      aceptaUnNo: aceptaUnNoSiFaltaElMapa,
      procesar: (ctx, datos, entrante): Transicion => {
        const d = datos as DatosArrojo;
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante);
        if (paso.tipo === "ubicada") {
          return { tipo: "avanzar", a: "cuando", datos: { ...d, ubicacion: paso.ubicacion, memoriaUbicacion: paso.memoria } };
        }
        // Otro municipio: no se carga (punto 13 de las correcciones del área).
        if (paso.tipo === "fuera_de_la_ciudad") {
          return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
        }
        // El lugar que se entendió y falta ubicar en el mapa no es relato.
        const esSoloElLugar =
          paso.tipo === "falta" && paso.leido !== undefined && !cuentaAlgoMas(entrante, paso.leido);
        const conTodo = { ...(esSoloElLugar ? d : conRelato(d, entrante)), memoriaUbicacion: paso.memoria };
        if (paso.tipo === "sin_salida") return cerrar(ctx, conTodo, null, entrante);
        return {
          tipo: "repetir",
          datos: conTodo,
          mensaje: paso.mensaje,
          sinContar: paso.sinContar === true,
        };
      },
    },

    cuando: {
      abrir: (ctx, datos) => {
        const d = datos as DatosArrojo;
        const lugar = d.ubicacion;
        const mensajes: MensajeSaliente[] = [];
        if (lugar && lugar.texto !== d.lugarAnunciado) mensajes.push(decir(`Anoté el lugar: ${lugar.legible}.`, "nada"));
        mensajes.push(decir(texto(ctx, "arrojo_pedir_cuando", PEDIR_CUANDO), "texto"));
        return mensajes;
      },
      procesar: (ctx, datos, entrante): Transicion => {
        const d = conFoto(datos as DatosArrojo, entrante);
        // Un pin o un enlace acá corrige el lugar; lo que se pregunta sigue
        // siendo cuándo pasó.
        const leida = pinOEnlace(entrante);
        const corregido = leida === null ? null : conLugar(ctx, d, leida, entrante);
        if (corregido !== null) {
          return {
            tipo: "repetir",
            datos: corregido,
            mensaje: decir(conEco(leida, "¿Qué día y a qué hora pasó?"), "texto"),
          };
        }
        if (textoEfectivo(entrante) === "") {
          return {
            tipo: "repetir",
            datos: d,
            mensaje: decir("Contame con palabras qué día y a qué hora pasó, aunque sea aproximado.", "texto"),
          };
        }
        return cerrar(ctx, conRelato(d, entrante), d.ubicacion ?? null, entrante);
      },
    },
  },
};
