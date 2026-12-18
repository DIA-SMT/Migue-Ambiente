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
 *   ubicacion        dónde pasó (se saltea si ya mandó el pin o el enlace)
 *   cuando           qué día y a qué hora, y lo que sepa (la patente, quién)
 *
 * EL LUGAR, ANTES DE PREGUNTARLO, SÓLO SI ES INEQUÍVOCO. Un pin o un enlace de
 * Google Maps se toman en cualquier paso: el vecino que lo manda mientras se le
 * pide la foto ya dijo dónde, y preguntárselo de nuevo era lo que pasaba al
 * probarlo (diciembre de 2026). Una calle con altura o una esquina, no: en este
 * trámite el vecino describe vehículos, y el lector de direcciones toma
 * «un Fiat 147» o «una Hilux patente AE 456» por calle y altura, y «un Fiat y
 * una moto» por una esquina. Eso se lee recién en el paso que pregunta dónde.
 *
 * La foto se verifica con visión y con un criterio más estricto que en los
 * otros trámites: en un vehículo, si no se lee la patente, se pide otra UNA
 * vez. Pero no bloquea: quien no tiene foto puede escribir «sin foto» y contar
 * lo que vio. Sin foto el reclamo vale menos, pero no vale cero, y el bot
 * anterior dejaba afuera a ese vecino (el documento del área lo marca como un
 * punto a revisar: «sin foto no hay pedido»).
 *
 * No promete fecha. Una denuncia no tiene el plazo de un retiro: el ticket
 * lleva el vencimiento de siempre para que el panel lo ordene, pero el texto
 * al vecino no lo nombra.
 */
import { calcularVencimiento } from "../reglas/sla.ts";
import { leerUbicacion, type MemoriaUbicacion, type Ubicacion } from "../reglas/ubicacion.ts";
import { configSla, leerTexto, tieneTexto } from "../datos/catalogo.ts";
import { interpolar, normalizar, recortar, sinPuntoFinal } from "../texto.ts";
import { decir, preguntar, textoEfectivo } from "../mensajeria.ts";
import type { CategoriaFoto, EstadoVeredicto, MensajeEntrante, MensajeSaliente } from "../mensajeria.ts";
import {
  alertaSinUbicacion,
  conPunto,
  INTENTOS_DE_UBICACION,
  mensajeSinSalida,
  notaDeUbicacion,
  resolverUbicacion,
  zonaDelLugar,
} from "./ubicacionEnFlujo.ts";
import type { Arranque, ContextoFlujo, DatosFlujo, DefinicionFlujo, Efecto, Transicion } from "./tipos.ts";

export type Quien = "vehiculo" | "persona";

type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto">;

interface DatosArrojo extends DatosFlujo {
  readonly quien?: Quien;
  readonly ubicacion?: Lugar;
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

/**
 * El lugar que mandó sin que se le pregunte: sólo un pin o un enlace de Google
 * Maps (ver el comentario de arriba). null si no mandó ninguno.
 */
function lugarSinPreguntar(entrante: MensajeEntrante): Lugar | null {
  const leida = leerUbicacion({ texto: entrante.texto ?? "", media: entrante.media ?? null }).ubicacion;
  if (leida === null || (leida.tipo !== "coordenadas" && leida.tipo !== "enlace")) return null;
  return conPunto(leida, entrante);
}

/**
 * Lo que trajo un turno que no es la respuesta del paso: si es el lugar, se
 * guarda como lugar —y pisa uno anterior: es una corrección—; si no, es relato.
 * Un enlace no es relato: en las notas del ticket sería ruido.
 */
function conLugarORelato(d: DatosArrojo, entrante: MensajeEntrante): { datos: DatosArrojo; lugar: Lugar | null } {
  const lugar = lugarSinPreguntar(entrante);
  return lugar === null ? { datos: conRelato(d, entrante), lugar } : { datos: { ...d, ubicacion: lugar }, lugar };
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
        zona: zonaDelLugar(ctx, lugar)?.nombre ?? null,
        punto: lugar?.punto ?? null,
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

/** Qué falta después de la foto: el lugar, o directamente cuándo pasó. */
function despuesDeLaFoto(d: DatosArrojo): Transicion {
  return { tipo: "avanzar", a: d.ubicacion ? "cuando" : "ubicacion", datos: d };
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
        const d = conLugarORelato(conFoto(previo, entrante), entrante).datos;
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
      const { datos: d, lugar } = conLugarORelato(previo, entrante);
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

  /** Lo que ya dijo al pedirlo —quién fue, dónde— no se vuelve a preguntar. */
  iniciar: (_ctx, datos, entrante): Arranque => {
    let d = datos as DatosArrojo;
    if (entrante !== null && entrante.seleccion == null) {
      const escrito = entrante.texto ?? "";
      d = conRelato(d, entrante);
      const quien = quienDe(escrito);
      if (quien !== null) d = { ...d, quien };
      const lugar = lugarSinPreguntar(entrante);
      if (lugar !== null) d = { ...d, ubicacion: lugar };
    }
    if (d.quien === undefined) return { tipo: "en", paso: "quien", datos: d };
    return { tipo: "en", paso: d.quien === "vehiculo" ? "foto_vehiculo" : "foto_persona", datos: d };
  },

  pasos: {
    quien: {
      abrir: (ctx) => [preguntar(texto(ctx, "arrojo_pedir_tipo", PEDIR_QUIEN), OPCIONES_QUIEN)],
      procesar: (_ctx, datos, entrante): Transicion => {
        const { datos: d, lugar } = conLugarORelato(datos as DatosArrojo, entrante);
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

    ubicacion: {
      abrir: (ctx) => [decir(texto(ctx, "arrojo_pedir_ubicacion", PEDIR_UBICACION), "texto")],
      maxIntentos: INTENTOS_DE_UBICACION,
      procesar: (ctx, datos, entrante): Transicion => {
        const d = datos as DatosArrojo;
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante);
        if (paso.tipo === "ubicada") {
          return { tipo: "avanzar", a: "cuando", datos: { ...d, ubicacion: paso.ubicacion, memoriaUbicacion: paso.memoria } };
        }
        const conTodo = { ...conRelato(d, entrante), memoriaUbicacion: paso.memoria };
        if (paso.tipo === "sin_salida") return cerrar(ctx, conTodo, null, entrante);
        return { tipo: "repetir", datos: conTodo, mensaje: paso.mensaje };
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
        const lugar = lugarSinPreguntar(entrante);
        if (lugar !== null) {
          return {
            tipo: "repetir",
            datos: { ...d, ubicacion: lugar },
            mensaje: decir(conEco(lugar, "¿Qué día y a qué hora pasó?"), "texto"),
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
