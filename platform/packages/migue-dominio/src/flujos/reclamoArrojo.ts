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
 * tiró, y lo que el área necesita es identificarlo para poder multarlo. Pide:
 *
 *   quien            ¿un vehículo o una persona? (se saltea si lo dijo)
 *   foto_vehiculo    una foto con la patente legible
 *   foto_persona     una foto donde se vea a la persona, o la casa o el negocio
 *                    de donde salió
 *   patente          sólo el vehículo con una foto que sirve: la patente escrita,
 *                    con formato argentino (se saltea si ya la escribió junto a
 *                    la palabra «patente»)
 *   ubicacion        dónde pasó (se saltea si ya lo dijo)
 *
 * SIN UNA FOTO QUE SIRVA NO HAY RECLAMO, HAY UN AVISO (puntos 18 y 19 de las
 * correcciones del área del 21/12/2026). Sin prueba no se puede multar, y esos
 * reclamos se mezclaban con los que sí. La visión decide si la foto sirve
 * (`tieneEvidencia`):
 *
 *   - Sirve: se crea el ticket, como siempre.
 *   - No mandó, no se ve quién fue, o no se pudo analizar: se guarda como «aviso
 *     sin evidencia clara», que el área mira aparte y puede pasar a reclamo o
 *     descartar. Se le pide igual el lugar, que sirve para ver dónde se repite.
 *
 * AL VECINO NO SE LE DICE cuál de las dos fue: lo pidió el área. Por eso se le
 * agradece el aviso y nada más. Y por eso el bot ya no ofrece seguir «sin foto»:
 * la pide, y si el vecino dice que no la tiene, sigue.
 *
 * Una foto que no sirve se pide de nuevo UNA vez. Una que no se pudo analizar,
 * no: el problema es nuestro. Con la visión apagada, entonces, todo entra como
 * aviso.
 *
 * LA FECHA Y LA HORA SE GUARDAN SOLAS (punto 18): el momento en que mandó la
 * foto, o en que empezó a avisar si no mandó. Antes se preguntaba «¿qué día y a
 * qué hora pasó?». Si el vecino lo cuenta igual («anoche»), queda en su relato.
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
 *     vecino cuenta la patente o cómo era el vehículo, y no hay padrón de calles
 *     que distinga «Lamadrid 550» de «un Corsa 2008».
 *
 * El orquestador busca en el mapa exactamente eso (`lugarParaElMapa`): lo que
 * no se va a guardar como lugar no sale a buscarse.
 *
 * LA PATENTE, ESCRITA Y VÁLIDA (punto 10 de las mismas correcciones). En la
 * prueba se aceptó «patente 21312321423»: once dígitos no son una patente, y sin
 * patente no hay multa. Para un vehículo se pide escrita, además de legible en
 * la foto; si no tiene un formato argentino (`reglas/patente.ts`), se pide de
 * nuevo. Va a las notas del ticket. A la tercera que no sale bien se carga igual,
 * con la que el modelo leyó en la foto, marcada para que alguien la confirme: la
 * prueba está, y hasta el 23/12/2026 ese reclamo se perdía. Sin una foto que sirva
 * no se pide: no hay multa que labrar, y el vecino quedaría trabado por un dato
 * que no tiene.
 *
 * No promete fecha. Una denuncia no tiene el plazo de un retiro: el ticket
 * lleva el vencimiento de siempre para que el panel lo ordene, pero el texto
 * al vecino no lo nombra.
 */
import { calcularVencimiento } from "../reglas/sla.ts";
import { diceCuando } from "../reglas/cuando.ts";
import { patenteEn, patenteNombrada } from "../reglas/patente.ts";
import {
  ubicacionDelPrimerMensaje,
  ubicacionNombrada,
  type MemoriaUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { configSla, textoConRespaldo } from "../datos/catalogo.ts";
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
  /** Cuándo mandó la foto que quedó, y cuándo empezó a avisar. ISO. */
  readonly fotoEn?: string;
  readonly avisoEn?: string;
  /**
   * El lugar que ya se le confirmó con «Anoté el lugar», para no repetírselo
   * en el mensaje siguiente.
   */
  readonly lugarAnunciado?: string;
  /** Ya se le recordó una vez que mande la foto. */
  readonly fotoRecordada?: boolean;
  /** Ya se le pidió otra una vez, porque la que mandó no servía. */
  readonly fotoRepreguntada?: boolean;
  /** Lo que contó, turno a turno. Va a las notas del ticket, o al aviso. */
  readonly relato?: string;
  /** La patente del vehículo, con formato argentino: «AB 123 CD». */
  readonly patente?: string;
  /** Cuántas veces contestó algo que no es una patente. */
  readonly patentesFallidas?: number;
}

// ---------------------------------------------------------------------------
// Textos de respaldo: los usa el bot si el deploy llega antes que la migración.
// ---------------------------------------------------------------------------

const PEDIR_QUIEN = "Contame, ¿quién estaba tirando la basura?";
const PEDIR_FOTO_VEHICULO =
  "📸 Mandame una foto del vehículo donde se lea la patente. La necesitamos para poder hacer la multa.";
const PEDIR_FOTO_PERSONA =
  "📸 Mandame una foto donde se vea a la persona, o la casa o el negocio de donde salió. La necesitamos para poder hacer la multa.";
const RECORDAR_FOTO = "Me falta la foto 📸 Si la tenés, mandámela. Si no, contame qué viste.";
const PEDIR_UBICACION =
  "¿Dónde pasó? Una dirección con altura, una esquina o la ubicación de Google Maps.";
/** Respaldo de `arrojo_pedir_patente`, con el texto del área. */
const PEDIR_PATENTE =
  "Para poder labrar la multa necesitamos que en la foto se vea la patente del vehículo y que el número se lea con claridad.\n\nEscribinos también la patente. Por ejemplo: AB 123 CD o ABC 123.";
const CONFIRMACION =
  "✅ Registré tu reclamo en {direccion}. El equipo de Ambiente lo va a revisar. Gracias por avisar.";
const CONFIRMACION_AVISO = "✅ Registramos tu aviso. Gracias por avisarnos.";
const FOTO_NO_SIRVE_VEHICULO =
  "En la foto veo {detalle}, y no llego a leer la patente. ¿Tenés otra donde se lea?";
const FOTO_NO_SIRVE_PERSONA =
  "En la foto veo {detalle}. ¿Tenés otra donde se vea a la persona, o la casa o el negocio de donde salió?";

/** Las dos claves van escritas enteras: es lo que busca `catalogo.claves.test.ts`. */
const TEXTOS_DE_LA_FOTO: Readonly<
  Record<Quien, { pedir: readonly [string, string]; noSirve: readonly [string, string] }>
> = {
  vehiculo: {
    pedir: ["arrojo_pedir_foto_vehiculo", PEDIR_FOTO_VEHICULO],
    noSirve: ["arrojo_foto_no_sirve_vehiculo", FOTO_NO_SIRVE_VEHICULO],
  },
  persona: {
    pedir: ["arrojo_pedir_foto_persona", PEDIR_FOTO_PERSONA],
    noSirve: ["arrojo_foto_no_sirve_persona", FOTO_NO_SIRVE_PERSONA],
  },
};

const texto = (ctx: ContextoFlujo, clave: string, respaldo: string): string =>
  textoConRespaldo(ctx.catalogo, clave, respaldo);

/** Cuántas veces se le pide la patente escrita antes de seguir con la de la foto. */
const INTENTOS_DE_PATENTE = 3;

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

/**
 * ¿Hay una foto que sirva de prueba? Sólo si la visión lo dijo: «dudosa» es que
 * se ve el vehículo y no la patente, o la basura y no quién la tiró, y
 * `no_evaluada`, que nadie la miró. Qué es «válida» en cada caso está en
 * `instruccionesDeArrojo` (`ia/vision.ts`).
 */
function tieneEvidencia(d: DatosArrojo): boolean {
  return d.fotoReferencia != null && d.fotoVeredicto === "valida";
}

const mandoFoto = (entrante: MensajeEntrante) => entrante.media?.tipo === "imagen";

/** ¿Mandó una foto y nada más? No contesta lo que se le preguntó, y no es un error suyo. */
const soloFoto = (entrante: MensajeEntrante) => mandoFoto(entrante) && textoEfectivo(entrante) === "";

function conFoto(d: DatosArrojo, entrante: MensajeEntrante): DatosArrojo {
  if (entrante.media?.tipo !== "imagen") return d;
  const v = entrante.media.veredicto ?? null;
  const veredicto = v?.veredicto ?? "no_evaluada";
  // Una que ya sirve no se cambia por otra que no: en un álbum, la segunda
  // puede ser el montón de basura y la primera la patente.
  if (tieneEvidencia(d) && veredicto !== "valida") return d;
  return {
    ...d,
    fotoReferencia: entrante.media.referencia,
    fotoEn: entrante.recibidoEn.toISOString(),
    fotoVeredicto: veredicto,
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

/**
 * ¿El mensaje trae algo para el relato, además del lugar? «Lamadrid 550, anoche»
 * es casi sólo la dirección, pero cuándo pasó no se pregunta en ningún paso: si
 * no se guarda ahí, se pierde.
 */
const traeRelato = (entrante: MensajeEntrante, lugar: Ubicacion): boolean =>
  cuentaAlgoMas(entrante, lugar) || diceCuando(entrante.texto ?? "");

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
  return { datos: traeRelato(entrante, nombrada) ? conRelato(anotado, entrante) : anotado, lugar: nombrada };
}

/** La dirección que el orquestador busca en el mapa: la que va a leer el paso. */
function lugarParaElMapa(
  paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
  if (paso === null || paso === "ubicacion") return direccionParaUbicar(datos, entrante);
  if (entrante.seleccion != null) return null;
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

// ---------------------------------------------------------------------------
// Cierre
// ---------------------------------------------------------------------------

/**
 * La patente para las notas del reclamo. Si el vecino no la pudo escribir, va la
 * que el modelo dijo que se lee en la foto, y se dice de dónde salió: una multa
 * no se puede labrar con lo que leyó un modelo sin que alguien lo mire.
 */
function notaDePatente(d: DatosArrojo): string | null {
  if (d.patente) return `Patente: ${d.patente}.`;
  if (d.quien !== "vehiculo") return null;
  const enLaFoto = patenteEn(d.fotoDetalle ?? "");
  return enLaFoto === null
    ? "El vecino no pudo escribir la patente: mirala en la foto."
    : `Patente leída de la foto: ${enLaFoto}. El vecino no la pudo escribir: confirmala en la foto.`;
}

/**
 * Cierra con un reclamo si hay una foto que sirva, y si no con un aviso. Lo que
 * se le dice al vecino no nombra la diferencia (ver la cabecera).
 */
function cerrar(
  ctx: ContextoFlujo,
  d: DatosArrojo,
  lugar: Lugar | null,
  entrante: MensajeEntrante,
): Transicion & { tipo: "terminar" } {
  const fotoReferencia = d.fotoReferencia ?? null;
  const conMedia: Efecto[] =
    fotoReferencia === null
      ? []
      : [{ tipo: "guardar_media", referencia: fotoReferencia, proposito: "reclamo_arrojo" }];
  return tieneEvidencia(d)
    ? cerrarConReclamo(ctx, d, lugar, entrante, conMedia)
    : cerrarConAviso(ctx, d, lugar, conMedia);
}

const avisadoEn = (ctx: ContextoFlujo, d: DatosArrojo): Date =>
  new Date(d.fotoEn ?? d.avisoEn ?? ctx.ahora);

function cerrarConAviso(
  ctx: ContextoFlujo,
  d: DatosArrojo,
  lugar: Lugar | null,
  conMedia: readonly Efecto[],
): Transicion & { tipo: "terminar" } {
  const territorio = territorioDelLugar(ctx, lugar);
  return {
    tipo: "terminar",
    // Sin lugar tampoco se crea un pedido de asesor, como en los demás trámites:
    // el vecino no espera un servicio, y no hay con qué ir a buscar a nadie.
    mensajes: [decir(texto(ctx, "arrojo_aviso_confirmacion", CONFIRMACION_AVISO), "nada")],
    efectos: [
      {
        tipo: "crear_aviso",
        datos: {
          quien: d.quien ?? "persona",
          direccion: lugar?.texto ?? null,
          sinVerificar: lugar?.sinVerificar === true,
          punto: lugar?.punto ?? null,
          zona: territorio.zona?.nombre ?? null,
          barrio: territorio.barrio,
          distrito: territorio.distrito?.numero ?? null,
          relato: d.relato ?? null,
          patente: d.patente ?? patenteNombrada(d.relato ?? ""),
          nota: lugar === null ? null : notaDeUbicacion(lugar),
          fotoReferencia: d.fotoReferencia ?? null,
          fotoVeredicto: d.fotoVeredicto ?? null,
          fotoCategoria: d.fotoCategoria ?? null,
          fotoDetalle: d.fotoDetalle ?? null,
          avisadoEn: avisadoEn(ctx, d),
        },
      },
      ...conMedia,
    ],
  };
}

function cerrarConReclamo(
  ctx: ContextoFlujo,
  d: DatosArrojo,
  lugar: Lugar | null,
  entrante: MensajeEntrante,
  conMedia: readonly Efecto[],
): Transicion & { tipo: "terminar" } {
  const notas = [
    notaDeUbicacion(lugar),
    notaDePatente(d),
    d.relato ? `Lo que contó el vecino: «${recortar(d.relato, 800)}»` : null,
  ].filter((n): n is string => n !== null);

  const efectos: Efecto[] = [
    {
      tipo: "crear_ticket",
      datos: {
        tipo: d.quien === "vehiculo" ? "Vehículo arrojando basura" : "Persona arrojando basura",
        direccion: lugar?.texto ?? "",
        tipoResiduo: null,
        cantidadValor: null,
        cantidadUnidad: null,
        excedeLimite: false,
        retiroParcial: false,
        fotoReferencia: d.fotoReferencia ?? null,
        diasSinServicio: null,
        vencimiento: calcularVencimiento(ctx.ahora, configSla(ctx.catalogo)),
        derivadoA: null,
        fotoVeredicto: d.fotoVeredicto ?? null,
        fotoCategoria: d.fotoCategoria ?? null,
        fotoDetalle: d.fotoDetalle ?? null,
        notas: notas.length > 0 ? notas.join(" ") : null,
        ...territorioParaElTicket(territorioDelLugar(ctx, lugar)),
        punto: lugar?.punto ?? null,
        sinVerificar: lugar?.sinVerificar === true,
        avisadoEn: avisadoEn(ctx, d),
      },
    },
    ...conMedia,
  ];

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

/**
 * Qué falta, después de la foto o del lugar. La patente sólo si hay una foto que
 * sirve, no si ya la escribió diciendo que es la patente («patente AB 123 CD»), y
 * no más de `INTENTOS_DE_PATENTE` veces.
 */
function loQueFalta(ctx: ContextoFlujo, d: DatosArrojo, entrante: MensajeEntrante): Transicion {
  const seAgoto = (d.patentesFallidas ?? 0) >= INTENTOS_DE_PATENTE;
  if (d.quien === "vehiculo" && tieneEvidencia(d) && !d.patente && !seAgoto) {
    const yaDicha = patenteNombrada(d.relato ?? "");
    if (yaDicha === null) return { tipo: "avanzar", a: "patente", datos: d };
    return loQueFalta(ctx, { ...d, patente: yaDicha }, entrante);
  }
  if (!d.ubicacion) return { tipo: "avanzar", a: "ubicacion", datos: d };
  return cerrar(ctx, d, d.ubicacion, entrante);
}

/** El paso de la foto, igual para los dos casos salvo los textos. */
function pasoFoto(quien: Quien) {
  const { pedir, noSirve } = TEXTOS_DE_LA_FOTO[quien];
  return {
    abrir: (ctx: ContextoFlujo) => [decir(texto(ctx, ...pedir), "imagen")],
    maxIntentos: 4,
    procesar: (ctx: ContextoFlujo, datos: DatosFlujo, entrante: MensajeEntrante): Transicion => {
      const previo = datos as DatosArrojo;

      if (mandoFoto(entrante)) {
        const d = conLugarYRelato(ctx, conFoto(previo, entrante), entrante).datos;
        const seVioYNoSirve = !tieneEvidencia(d) && d.fotoVeredicto !== "no_evaluada";
        if (seVioYNoSirve && previo.fotoRepreguntada !== true) {
          return {
            tipo: "repetir",
            datos: { ...d, fotoRepreguntada: true },
            mensaje: decir(
              interpolar(texto(ctx, ...noSirve), { detalle: sinPuntoFinal(d.fotoDetalle) ?? "otra cosa" }),
              "imagen",
            ),
          };
        }
        return loQueFalta(ctx, d, entrante);
      }

      // Sin foto: si dice que no tiene, o si ya se le recordó una vez, se sigue
      // con lo que haya contado. Si había mandado una que no servía, queda ésa.
      // Si lo que mandó es el lugar, se anota y se le recuerda la foto: el
      // recordatorio cuenta, así a la próxima se sigue aunque no la tenga.
      const escrito = textoEfectivo(entrante);
      const noTiene = diceQueNoTieneFoto(escrito);
      // «no tengo», solo, no es algo que haya contado.
      if (noTiene && escrito.trim().split(/\s+/).length <= 4) return loQueFalta(ctx, previo, entrante);
      const { datos: d, lugar } = conLugarYRelato(ctx, previo, entrante);
      const yaSeLePidio = previo.fotoRecordada === true || previo.fotoRepreguntada === true;
      if (noTiene || yaSeLePidio) return loQueFalta(ctx, d, entrante);
      return {
        tipo: "repetir",
        datos: { ...d, fotoRecordada: true, ...(lugar ? { lugarAnunciado: lugar.texto } : {}) },
        mensaje: decir(conEco(lugar, texto(ctx, "arrojo_recordar_foto", RECORDAR_FOTO)), "imagen"),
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
    let d: DatosArrojo = {
      ...(datos as DatosArrojo),
      avisoEn: (entrante?.recibidoEn ?? ctx.ahora).toISOString(),
    };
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
    // si no, se le pide de nuevo con el mismo texto, que trae los ejemplos. Los
    // intentos los cuenta el paso y no el motor, que al agotarlos cierra el
    // trámite sin registrar nada.
    patente: {
      abrir: (ctx) => [decir(texto(ctx, "arrojo_pedir_patente", PEDIR_PATENTE), "texto")],
      procesar: (ctx, datos, entrante): Transicion => {
        const { datos: previo } = conLugarYRelato(ctx, datos as DatosArrojo, entrante);
        const patente = patenteEn(textoEfectivo(entrante));
        if (patente !== null) return loQueFalta(ctx, { ...previo, patente }, entrante);
        // Las fotos que siguen de un álbum no son un intento fallido.
        const patentesFallidas = (previo.patentesFallidas ?? 0) + (soloFoto(entrante) ? 0 : 1);
        const d = { ...previo, patentesFallidas };
        if (patentesFallidas >= INTENTOS_DE_PATENTE) return loQueFalta(ctx, d, entrante);
        return {
          tipo: "repetir",
          datos: d,
          mensaje: decir(texto(ctx, "arrojo_pedir_patente", PEDIR_PATENTE), "texto"),
          sinContar: true,
        };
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
        // La foto que aparece recién acá también cuenta: puede ser la que hace
        // la diferencia entre un reclamo y un aviso.
        const d = conFoto(datos as DatosArrojo, entrante);
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante, { fotoRecibida: mandoFoto(entrante) });
        if (paso.tipo === "ubicada") {
          const conTodo = traeRelato(entrante, paso.ubicacion) ? conRelato(d, entrante) : d;
          return loQueFalta(
            ctx,
            { ...conTodo, ubicacion: paso.ubicacion, memoriaUbicacion: paso.memoria },
            entrante,
          );
        }
        // Otro municipio: no se carga (punto 13 de las correcciones del área).
        if (paso.tipo === "fuera_de_la_ciudad") {
          return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
        }
        // El lugar que se entendió y falta ubicar en el mapa no es relato.
        const esSoloElLugar =
          paso.tipo === "falta" && paso.leido !== undefined && !traeRelato(entrante, paso.leido);
        const conTodo = { ...(esSoloElLugar ? d : conRelato(d, entrante)), memoriaUbicacion: paso.memoria };
        if (paso.tipo === "sin_salida") return cerrar(ctx, conTodo, null, entrante);
        return {
          tipo: "repetir",
          datos: conTodo,
          mensaje: paso.mensaje,
          sinContar: paso.sinContar === true || soloFoto(entrante),
        };
      },
    },
  },
};
