/**
 * FLUJO D · Aviso de un basural o volcadero
 *
 * No estaba en la Especificación MVP. Lo pidió el área después de probar el bot
 * (diciembre de 2026): «¿No estaría la opción de volcadero o basural?». En la
 * prueba, un vecino escribió «vivo en 9 de Julio y Matheu; desde hace 5 meses
 * están usando la esquina para dejar residuos en la vereda», el clasificador lo
 * mandó a «el camión no pasó» —era el único reclamo que existía— y el ticket
 * quedó como falta de recolección de una casa. Después escribió «necesito que
 * limpien un volcadero» y Migue le contestó que no tenía esa información.
 *
 * Qué lo distingue de los otros dos trámites:
 *
 *   · No es la basura DEL vecino (eso es el retiro no habitual) ni un camión
 *     que no pasó por su casa (el reclamo): es un lugar donde tiran otros.
 *   · La dirección casi nunca es calle y altura. Es una esquina, un baldío, la
 *     orilla de un canal. Por eso se acepta todo lo que acepta
 *     `ubicacionEnFlujo.ts`, empezando por la esquina y el pin.
 *   · La foto importa más que en el reclamo —dice qué hace falta para limpiarlo,
 *     una pala o un camión— pero no bloquea: se pide una vez, y si no tiene, se
 *     registra igual.
 *
 *   ubicacion  dónde es (se saltea si lo dijo al pedir el trámite)
 *   foto       una foto, opcional y pedida una sola vez
 */
import { calcularVencimiento, describirPlazo, formatearFechaLocal } from "../reglas/sla.ts";
import {
  leerUbicacion,
  ubicacionDelPrimerMensaje,
  type MemoriaUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { configSla, leerConfig, leerTexto, tieneTexto } from "../datos/catalogo.ts";
import { interpolar, normalizar, recortar } from "../texto.ts";
import { decir, textoEfectivo } from "../mensajeria.ts";
import type {
  CategoriaFoto,
  EstadoVeredicto,
  MensajeEntrante,
  MensajeSaliente,
} from "../mensajeria.ts";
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
  resolverUbicacion,
  territorioDelLugar,
  territorioParaElTicket,
  type LugarAnotado,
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

/**
 * El lugar, como se guarda entre turnos. El punto viaja con él para que el
 * ticket quede en el mapa del panel y con su zona (045).
 */
type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto" | "sinVerificar">;

interface DatosBasural extends DatosFlujo {
  readonly ubicacion?: Lugar | undefined;
  readonly memoriaUbicacion?: MemoriaUbicacion;
  readonly fotoReferencia?: string | null;
  readonly fotoVeredicto?: EstadoVeredicto | null;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
  /** Lo que el vecino contó, turno a turno. Va a las notas del ticket. */
  readonly relato?: string;
  /** Ya se le repreguntó la foto: lo próximo que mande cierra el aviso. */
  readonly fotoRepreguntada?: boolean;
}

// ---------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------
//
// Los tres se pueden editar desde el panel, y los tres tienen respaldo acá: la
// migración que los siembra puede llegar a la base después que el código, y un
// vecino no puede recibir «[falta texto: …]». El de la ubicación va en
// renglones, igual que en la base desde la migración 048.

const PEDIR_UBICACION =
  "Para que una cuadrilla lo encuentre necesito saber dónde está:\n\n📍 una esquina (por ejemplo, 9 de Julio y Matheu)\n🏠 calle y altura\n🗺️ o la ubicación de Google Maps\n\n📸 Si tenés una foto del lugar, mandala también.";

const PEDIR_FOTO =
  "¿Tenés una foto del lugar? Ayuda al equipo a saber qué hace falta para limpiarlo. Si no tenés, escribí «sin foto» y lo registro igual.";

const CONFIRMACION =
  "✅ Listo, registré el aviso del basural en {direccion}. El equipo de Ambiente lo va a revisar para programar la limpieza.";

function texto(ctx: ContextoFlujo, clave: string, respaldo: string): string {
  return tieneTexto(ctx.catalogo, clave) ? leerTexto(ctx.catalogo, clave) : respaldo;
}

/**
 * ¿Se pide la foto? `basural_pedir_foto` es OPCIONAL: vaciarlo desde el panel
 * apaga el paso, y el aviso se registra apenas se sabe dónde es.
 */
function pideFoto(ctx: ContextoFlujo): boolean {
  return !(ctx.catalogo.textos.has("basural_pedir_foto") && !tieneTexto(ctx.catalogo, "basural_pedir_foto"));
}

// ---------------------------------------------------------------------------
// Lo que trae cada turno
// ---------------------------------------------------------------------------

/** La foto del turno y su veredicto; si no trajo, lo que ya había. */
function conFoto(d: DatosBasural, entrante: MensajeEntrante): DatosBasural {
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

/** Suma lo que escribió al relato. Los ids de botones no son relato. */
function conRelato(d: DatosBasural, entrante: MensajeEntrante): DatosBasural {
  if (entrante.seleccion != null) return d;
  const t = (entrante.texto ?? "").trim();
  if (t === "") return d;
  return { ...d, relato: recortar([d.relato, t].filter(Boolean).join(" · "), 1000) };
}

/** Un lugar distinto del anotado, escrito o mandado en este turno. */
function lugarNuevo(
  ctx: ContextoFlujo,
  d: DatosBasural,
  entrante: MensajeEntrante,
  actual: Lugar,
): LugarAnotado | null {
  const leida = leerUbicacion({ texto: entrante.texto ?? "", media: entrante.media ?? null }).ubicacion;
  if (leida === null || leida.texto === actual.texto) return null;
  return anotarLugar(ctx, leida, entrante, d.memoriaUbicacion);
}

/**
 * Qué se busca en el mapa. Sólo el paso que pregunta dónde combina lo escrito
 * con el turno anterior; el primer mensaje y la corrección se leen solos.
 */
function lugarParaElMapa(
  paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
  return direccionParaUbicar(paso === "ubicacion" ? datos : null, entrante);
}

/** «no», «no tengo», «sin foto», «después»: no hay foto, y está bien. */
function diceQueNoTieneFoto(textoTurno: string): boolean {
  const norm = normalizar(textoTurno);
  return /^(no|nop|nope|no tengo|sin foto|no tengo foto|no puedo|despues|mas tarde|ahora no|no hay|listo|asi esta bien|registralo|registralo asi)\b/.test(
    norm,
  ) || /\b(sin foto|no tengo foto|no tengo fotos|no puedo sacar)\b/.test(norm);
}

// ---------------------------------------------------------------------------
// Cierre
// ---------------------------------------------------------------------------

function cerrarAviso(
  ctx: ContextoFlujo,
  d: DatosBasural,
  lugar: Lugar | null,
  entrante: MensajeEntrante | null,
): Transicion & { tipo: "terminar" } {
  const sla = configSla(ctx.catalogo);
  const vencimiento = calcularVencimiento(ctx.ahora, sla);
  const fotoReferencia = d.fotoReferencia ?? null;
  const categoria = d.fotoCategoria ?? null;

  const notas = [
    notaDeUbicacion(lugar),
    d.relato ? `Lo que contó el vecino: «${recortar(d.relato, 600)}»` : null,
  ].filter((n): n is string => n !== null);

  const efectos: Efecto[] = [
    {
      tipo: "crear_ticket",
      datos: {
        tipo: "Basural o Volcadero",
        direccion: lugar?.texto ?? "",
        // Lo que se ve, si la visión lo pudo decir. El área distingue basural
        // (bolsas de varias casas) de volcadero (escombros, material masivo)
        // porque se limpian con equipos distintos.
        tipoResiduo: categoria === "basural" || categoria === "volcadero" ? categoria : null,
        cantidadValor: null,
        cantidadUnidad: null,
        excedeLimite: false,
        retiroParcial: false,
        fotoReferencia,
        diasSinServicio: null,
        vencimiento,
        derivadoA: null,
        fotoVeredicto: d.fotoVeredicto ?? (fotoReferencia ? "no_evaluada" : null),
        fotoCategoria: categoria,
        fotoDetalle: d.fotoDetalle ?? null,
        notas: notas.length > 0 ? notas.join(" ") : null,
        ...territorioParaElTicket(territorioDelLugar(ctx, lugar)),
        punto: lugar?.punto ?? null,
        sinVerificar: lugar?.sinVerificar === true,
      },
    },
  ];
  if (fotoReferencia !== null) {
    efectos.push({ tipo: "guardar_media", referencia: fotoReferencia, proposito: "reclamo_basural" });
  }

  if (lugar === null) {
    if (entrante !== null) {
      efectos.push(alertaSinUbicacion(entrante, d.memoriaUbicacion ?? {}, "aviso de basural o volcadero"));
    }
    return { tipo: "terminar", mensajes: [mensajeSinSalida(ctx)], efectos };
  }

  const confirmacion = interpolar(texto(ctx, "basural_confirmacion", CONFIRMACION), {
    direccion: lugar.legible,
    plazo: describirPlazo(sla),
    vencimiento: formatearFechaLocal(vencimiento),
    empresa: leerConfig(ctx.catalogo, "empresa_recoleccion", "la empresa"),
  });

  return { tipo: "terminar", mensajes: [decir(confirmacion, "nada")], efectos };
}

/** Con el lugar sabido: o se pide la foto, o se cierra. */
function despuesDelLugar(ctx: ContextoFlujo, d: DatosBasural, lugar: Lugar, entrante: MensajeEntrante | null): Transicion {
  const conLugar = { ...d, ubicacion: lugar };
  if ((d.fotoReferencia ?? null) !== null || !pideFoto(ctx)) {
    return cerrarAviso(ctx, conLugar, lugar, entrante);
  }
  return { tipo: "avanzar", a: "foto", datos: conLugar };
}

// ---------------------------------------------------------------------------
// Definición
// ---------------------------------------------------------------------------

export const flujoReclamoBasural: DefinicionFlujo = {
  nombre: "reclamo_basural",
  pasoInicial: "ubicacion",
  lugarParaElMapa,

  /**
   * Lo que el vecino ya dijo al pedirlo —el lugar, la foto, lo que pasa— no se
   * vuelve a preguntar. Llega por `entrante` si lo escribió, o por `datos` si
   * viene del reclamo de recolección con la foto del volcadero.
   */
  iniciar: (ctx, datos, entrante): Arranque => {
    let d = datos as DatosBasural;
    let lugar: Lugar | null = d.ubicacion ?? null;

    if (entrante !== null && entrante.seleccion == null) {
      d = conRelato(conFoto(d, entrante), entrante);
      const leido = ubicacionDelPrimerMensaje({
        texto: entrante.texto ?? "",
        media: entrante.media ?? null,
      });
      // Una altura redonda o un lugar de otro municipio no se anotan: el paso
      // de la dirección lo va a pedir y, si lo repite, le explica por qué.
      const anotado = lugar !== null || leido === null ? null : anotarLugar(ctx, leido, entrante, d.memoriaUbicacion);
      if (anotado?.tipo === "lugar") lugar = anotado.lugar;
      // El mapa no lo encontró: el paso de la dirección abre pidiendo la ubicación.
      if (anotado?.tipo === "falta_el_mapa") d = { ...d, memoriaUbicacion: anotado.memoria };
    }

    if (lugar === null) return { tipo: "en", paso: "ubicacion", datos: d };

    const t = despuesDelLugar(ctx, d, lugar, entrante);
    if (t.tipo === "terminar") return t;
    return { tipo: "en", paso: "foto", datos: t.tipo === "avanzar" ? (t.datos ?? d) : d };
  },

  pasos: {
    ubicacion: {
      abrir: (ctx, datos) =>
        aperturaPorElMapa(ctx, (datos as DatosBasural).memoriaUbicacion) ?? [
          decir(texto(ctx, "basural_pedir_ubicacion", PEDIR_UBICACION), "texto"),
        ],
      maxIntentos: INTENTOS_DE_UBICACION,
      aceptaUnNo: aceptaUnNoSiFaltaElMapa,
      procesar: (ctx, datos, entrante): Transicion => {
        const d = conFoto(datos as DatosBasural, entrante);
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante, {
          fotoRecibida: entrante.media?.tipo === "imagen",
        });

        if (paso.tipo === "ubicada") {
          // Si además contó algo —«… desde hace 5 meses tiran basura»—, va al
          // ticket. Una dirección sola o un enlace no son relato.
          const conMemoria = { ...d, memoriaUbicacion: paso.memoria };
          const datosConLugar = cuentaAlgoMas(entrante, paso.ubicacion) ? conRelato(conMemoria, entrante) : conMemoria;
          return despuesDelLugar(ctx, datosConLugar, paso.ubicacion, entrante);
        }

        // Otro municipio: no se carga (punto 13 de las correcciones del área).
        if (paso.tipo === "fuera_de_la_ciudad") {
          return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
        }
        // Lo que escribió mientras tanto es relato —«hace meses que tiran
        // escombros»— y va al ticket aunque todavía no se sepa dónde. El lugar
        // que se entendió y falta ubicar en el mapa, no: es el lugar.
        const esSoloElLugar =
          paso.tipo === "falta" && paso.leido !== undefined && !cuentaAlgoMas(entrante, paso.leido);
        const conTodo = { ...(esSoloElLugar ? d : conRelato(d, entrante)), memoriaUbicacion: paso.memoria };
        if (paso.tipo === "sin_salida") return cerrarAviso(ctx, conTodo, null, entrante);
        return {
          tipo: "repetir",
          datos: conTodo,
          mensaje: paso.mensaje,
          sinContar: paso.sinContar === true,
        };
      },
    },

    foto: {
      abrir: (ctx, datos) => {
        const lugar = (datos as DatosBasural).ubicacion;
        const mensajes: MensajeSaliente[] = [];
        // El eco del lugar es el único control de calidad del vecino: si el bot
        // entendió mal la esquina, es acá donde se da cuenta.
        if (lugar) mensajes.push(decir(`Anoté el lugar: ${lugar.legible}.`, "nada"));
        mensajes.push(decir(texto(ctx, "basural_pedir_foto", PEDIR_FOTO), "imagen"));
        return mensajes;
      },
      maxIntentos: 3,
      procesar: (ctx, datos, entrante): Transicion => {
        const d = conFoto(datos as DatosBasural, entrante);
        const actual = d.ubicacion ?? null;
        if (actual === null) {
          // No debería pasar —se llega acá con el lugar— pero un estado viejo
          // en Redis no puede dejar al vecino sin salida.
          return { tipo: "avanzar", a: "ubicacion", datos: d };
        }

        // Un lugar nuevo mientras se pide la foto es una CORRECCIÓN: el «Anoté
        // el lugar» está para eso. Pasó al probarlo: el vecino escribió «ivo en
        // 9 de Julio y Matheu», vio el eco mal, lo reescribió bien… y el aviso
        // se registró con el lugar viejo. Lo mismo con un pin, que vale más que
        // la esquina que el bot creyó entender.
        const nuevo = lugarNuevo(ctx, d, entrante, actual);
        if (nuevo?.tipo === "falta_el_mapa") {
          return {
            tipo: "avanzar",
            a: "ubicacion",
            datos: { ...d, ubicacion: undefined, memoriaUbicacion: nuevo.memoria },
          };
        }
        const corregido = nuevo?.lugar ?? null;
        const lugar = corregido ?? actual;
        const conLugar: DatosBasural = corregido === null ? d : { ...d, ubicacion: corregido };
        const escrito = textoEfectivo(entrante);

        if ((d.fotoReferencia ?? null) !== null && entrante.media?.tipo === "imagen") {
          return cerrarAviso(ctx, corregido === null ? conRelato(d, entrante) : conLugar, lugar, entrante);
        }
        if (diceQueNoTieneFoto(escrito)) return cerrarAviso(ctx, conLugar, lugar, entrante);
        if (corregido !== null) {
          return {
            tipo: "repetir",
            datos: conLugar,
            mensaje: decir(
              `Listo, cambié el lugar por ${corregido.legible}. ¿Me mandás una foto? Si no tenés, escribí «sin foto» y lo registro igual.`,
              "imagen",
            ),
          };
        }
        if (d.fotoRepreguntada === true) return cerrarAviso(ctx, conRelato(d, entrante), lugar, entrante);

        // Escribió otra cosa: se guarda como relato y se repregunta UNA vez.
        // A la segunda se registra sin foto: el lugar ya lo tenemos, y cerrar
        // el aviso sin registrar por una foto opcional sería perderlo.
        return {
          tipo: "repetir",
          datos: { ...conRelato(d, entrante), fotoRepreguntada: true },
          mensaje: decir("¿Me mandás la foto? Si no tenés, escribí «sin foto» y lo registro igual.", "imagen"),
        };
      },
    },
  },
};
