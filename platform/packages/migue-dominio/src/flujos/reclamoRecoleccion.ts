/**
 * FLUJO B · Reclamo por falta de recolección del servicio diario
 *
 * Pasos B1 a B3 de la Especificación Funcional MVP.
 *
 * Diferencia importante con el flujo A: acá la foto es OPCIONAL. La spec lo
 * dice explícitamente («opcional pero deseable») y tiene sentido operativo —
 * el reclamo es que el camión no pasó, y eso se verifica con el GPS del
 * interno, no con la foto. Exigirla dejaría afuera al vecino que ya guardó la
 * bolsa.
 *
 * Lo único bloqueante es la dirección: sin ella no se puede cruzar con el
 * recorrido.
 *
 * LOS DOMINGOS NO HAY RECOLECCIÓN (correcciones del área del 21/12/2026,
 * punto 14). En la prueba, «el recolector no pasa los domingos» generó un
 * reclamo con plazo a la empresa. Ahora, si el reclamo es por un domingo y no
 * nombra otro día, se le aclara y no se carga; lo que ya dijo —el lugar, la
 * foto— queda, y si después cuenta que no pasó otro día, se registra sin
 * volver a pedírselo. Ver `reclamaPorElDomingo`.
 *
 * NOTA sobre la validación temporal: un borrador propone preguntar a qué hora
 * sacó la basura y cuál es su turno habitual, para educar al vecino si sacó
 * tarde. No está implementado porque mapear una dirección a uno de los 46
 * servicios con sus turnos requiere un dato que no tenemos. Se puede agregar
 * cuando Ambiente nos pase esa tabla; hasta entonces preguntarlo sería
 * interrogar sin poder usar la respuesta.
 */
import { palabraANumero } from "../reglas/cantidad.ts";
import type { MemoriaUbicacion, Ubicacion } from "../reglas/ubicacion.ts";
import { calcularVencimiento, describirPlazo, formatearFechaLocal } from "../reglas/sla.ts";
import { configSla, leerConfig, leerTexto, textoConRespaldo, tieneTexto } from "../datos/catalogo.ts";
import { enumerar, interpolar, normalizar, sinPuntoFinal } from "../texto.ts";
import { decir, preguntar, textoEfectivo } from "../mensajeria.ts";
import {
  aceptaUnNoSiFaltaElMapa,
  alertaSinUbicacion,
  INTENTOS_DE_UBICACION,
  lugarParaElMapa,
  mensajeSinSalida,
  notaDeUbicacion,
  resolverUbicacion,
  territorioDelLugar,
  territorioParaElTicket,
} from "./ubicacionEnFlujo.ts";
import type {
  Arranque,
  ContextoFlujo,
  DatosFlujo,
  DefinicionFlujo,
  DefinicionPaso,
  Efecto,
  Transicion,
} from "./tipos.ts";
import type {
  CategoriaFoto,
  EstadoVeredicto,
  MensajeEntrante,
  MensajeSaliente,
  VeredictoFoto,
} from "../mensajeria.ts";

/** El lugar del reclamo, con su punto si se sabe. */
type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto" | "sinVerificar">;

interface DatosReclamo extends DatosFlujo {
  /** Lo que va al campo dirección del ticket. */
  readonly direccion?: string;
  /** Cómo nombrarla en la confirmación: «la ubicación que me mandaste». */
  readonly direccionLegible?: string;
  readonly direccionAproximada?: boolean;
  /**
   * Dónde cae en el mapa, si se sabe: el pin, o lo que el geocodificador
   * encontró para la dirección. Da la zona del ticket y su lugar en el mapa
   * del panel (045).
   */
  readonly direccionPunto?: Lugar["punto"];
  /** El mapa no la encontró y no pudo mandar la ubicación. */
  readonly direccionSinVerificar?: boolean;
  /**
   * Dijo dónde al pedir el reclamo y hubo que pedirle la ubicación: todavía no
   * se le pidió la foto ni desde cuándo. Ver `iniciar`.
   */
  readonly faltaCompletar?: boolean;
  /** La mitad de una dirección, o que ya se le explicó cómo mandar el pin. */
  readonly memoriaUbicacion?: MemoriaUbicacion;
  readonly diasSinServicio?: number | null;
  /**
   * Lo que dijo del tiempo cuando no entra en un reclamo del servicio diario:
   * «5 meses». No va a `days_without_service` —falsearía las métricas— pero
   * SÍ lo dijo, y el aviso no puede contestarle que quedó registrado sin eso.
   */
  readonly tiempoDicho?: string | null;
  /** Ya se le preguntó si la foto del volcadero era un basural. */
  readonly fotoAclarada?: boolean;
  /**
   * El reclamo es por un domingo y todavía no nombró otro día. Mientras sea
   * así no se registra: los domingos no hay recolección.
   */
  readonly porDomingo?: boolean;
  readonly fotoReferencia?: string | null;
  /**
   * Lo que la visión dijo de la foto. Acá NUNCA se repregunta —la foto es
   * opcional, y objetar un dato optativo es hacer ruido— pero el veredicto va
   * al ticket para que el panel marque los reclamos con foto que no acompaña.
   */
  readonly fotoVeredicto?: EstadoVeredicto | null;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
}

/**
 * Cuántos días hace que no pasa el servicio.
 *
 * Se reutiliza el intérprete de cantidades porque el problema es el mismo:
 * extraer un número de texto libre y no confundirlo con otro número de la
 * frase. «Lavalle 500, hace 3 días» tiene dos números y sólo uno es la
 * respuesta.
 */
export function interpretarDias(texto: string): { dias: number | null; dicho: string | null } {
  // El número tiene que estar PEGADO a la palabra de tiempo. Es lo que evita
  // que «Muñecas 200, hace una semana» lea el 200 de la dirección como
  // cantidad de días.
  const patron = /([\wáéíóúñ]+)\s+(dias?|días?|semanas?|meses?|mes|años?|anos?)\b/giu;
  let dicho: string | null = null;

  for (const m of texto.matchAll(patron)) {
    const cantidad = palabraANumero(m[1]!);
    if (cantidad === null) continue;

    const unidad = normalizar(m[2]!);
    const dias = unidad.startsWith("semana")
      ? cantidad * 7
      : unidad.startsWith("mes")
        ? cantidad * 30
        : unidad.startsWith("an")
          ? cantidad * 365
          : cantidad;

    // Un reclamo de más de 60 días no es una falla del servicio diario:
    // es otro problema y no debería registrarse como éste.
    if (dias >= 1 && dias <= 60) return { dias: Math.round(dias), dicho: m[0] };
    dicho ??= m[0];
  }
  return { dias: null, dicho };
}

/**
 * Lo que el reclamo NO pudo registrar, dicho en voz alta.
 *
 * POR QUÉ EXISTE. El texto de apertura promete tres cosas y este flujo sólo
 * frena por la dirección: la foto es opcional por spec y los días también. Lo
 * que estaba mal no era eso —está bien no frenar— sino que el vecino mandaba la
 * dirección y recibía «Reclamo generado» a secas, exactamente igual que si
 * hubiera mandado todo. Se iba creyendo que el reclamo tenía su foto.
 *
 * NO INVITA A MANDARLO. Una vez creado el ticket el flujo se cierra, y no hay
 * ningún paso esperando: si el mensaje dijera «mandámelo ahora», el vecino
 * mandaría la foto a un flujo que ya no existe y el bot le contestaría
 * cualquier otra cosa. Prometer un turno que no existe es la misma falla que
 * esto viene a arreglar, del otro lado.
 *
 * Devuelve `null` cuando no falta nada, o cuando el área vació la plantilla
 * desde el panel: ahí el reclamo cierra como antes, sin aviso.
 */
function avisoDeLoQueFalta(ctx: ContextoFlujo, datos: DatosReclamo): string | null {
  if (!tieneTexto(ctx.catalogo, "pedido_pendientes")) return null;
  const faltantes = loQueFalta(ctx, datos);
  if (faltantes.length === 0) return null;
  return interpolar(leerTexto(ctx.catalogo, "pedido_pendientes"), {
    faltante: enumerar(faltantes),
  });
}

/** Lo opcional que todavía no dio: la foto y desde cuándo, con los textos del área. */
function loQueFalta(ctx: ContextoFlujo, datos: DatosReclamo): string[] {
  const faltantes: string[] = [];
  if ((datos.fotoReferencia ?? null) === null) {
    faltantes.push(leerTexto(ctx.catalogo, "dato_foto_reclamo"));
  }
  // «Desde hace 5 meses» SÍ es un dato aunque no entre en la columna: el área
  // lo vio probando, el vecino lo había dicho y el bot le contestó «Quedó
  // registrado sin desde cuándo no pasa el camión».
  if ((datos.diasSinServicio ?? null) === null && (datos.tiempoDicho ?? null) === null) {
    faltantes.push(leerTexto(ctx.catalogo, "dato_dias"));
  }
  return faltantes;
}

/**
 * ¿El reclamo es porque no pasó un domingo, y sólo eso?
 *
 * No alcanza con que diga «domingo»: «desde el domingo no pasa» son varios
 * días, y «el domingo y el lunes no pasó» incluye un día con servicio. Tampoco
 * cuando cuenta varios días («hace 3 días, desde el domingo»). Ante la duda se
 * registra: un reclamo de más se revisa, uno de menos deja a un vecino sin
 * recolección.
 */
export function reclamaPorElDomingo(texto: string): boolean {
  const norm = normalizar(texto);
  if (!/\bdomingos?\b/.test(norm)) return false;
  if (/\bdesde\s+(?:el\s+)?domingo\b/.test(norm)) return false;
  return !nombraOtroDia(texto);
}

/** Nombra un día con servicio, o cuenta más de un día sin recolección. */
function nombraOtroDia(texto: string): boolean {
  const norm = normalizar(texto);
  if (/\b(?:lunes|martes|miercoles|jueves|viernes|sabados?)\b/.test(norm)) return true;
  return (interpretarDias(texto).dias ?? 0) >= 2;
}

/** Respaldo de `reclamo_domingo`, con el texto del área. */
const DOMINGO =
  "Te informamos que los domingos no hay servicio de recolección. Si el recolector no pasó otro día, contanos qué día fue y lo registramos.\n\nPodés consultar los horarios de tu zona acá:\nhttps://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/";

function mensajeDomingo(ctx: ContextoFlujo): MensajeSaliente {
  return decir(tieneTexto(ctx.catalogo, "reclamo_domingo") ? leerTexto(ctx.catalogo, "reclamo_domingo") : DOMINGO, "texto");
}

/** Respaldo de `reclamo_completar`, por si el deploy llega antes que la 046. */
const COMPLETAR =
  "Anoté el lugar: {direccion}. Para completar el reclamo, ¿me pasás {faltante}? Si no tenés, contestame igual y lo registro con lo que hay.";

/** Las dos respuestas a «¿es un basural o no pasó el camión?». */
/**
 * La pregunta de la foto de volcadero. `reclamo_foto_parece_basural` es
 * OPCIONAL: vaciarlo desde el panel apaga la pregunta. Si todavía no está en
 * la base (la 043 llega después que el código), se usa este respaldo.
 */
const FOTO_PARECE_BASURAL =
  "En la foto veo {detalle}. Eso parece un basural o volcadero, y no la basura de tu casa sin retirar. ¿Qué querés reportar?";

function preguntaPorLaFoto(ctx: ContextoFlujo): string | null {
  const clave = "reclamo_foto_parece_basural";
  if (tieneTexto(ctx.catalogo, clave)) return leerTexto(ctx.catalogo, clave);
  return ctx.catalogo.textos.has(clave) ? null : FOTO_PARECE_BASURAL;
}

const OPCIONES_ACLARAR = [
  { id: "es_basural", etiqueta: "Basural o volcadero" },
  { id: "no_paso_camion", etiqueta: "No pasó el camión" },
] as const;

/** ¿Contestó que es un basural, con el botón o con sus palabras? */
function diceQueEsBasural(entrante: MensajeEntrante): boolean {
  if (entrante.seleccion === "es_basural") return true;
  if (entrante.seleccion != null) return false;
  const norm = normalizar(entrante.texto ?? "");
  return /\b(basural|volcadero|microbasural|tiran|tira|tiraron|vuelcan|basurero)\b/.test(norm);
}

/**
 * Todo lo que el reclamo aprende de un turno, y qué hace con eso.
 *
 * Es el procesador de los dos pasos que esperan datos —el diagnóstico y el
 * pedido de ubicación— porque los dos aceptan exactamente lo mismo: foto,
 * días y dónde es, en cualquier orden y en cualquier turno.
 */
function procesarReclamo(ctx: ContextoFlujo, datos: DatosFlujo, entrante: MensajeEntrante): Transicion {
  const previo = datos as DatosReclamo;
  const { aprendido, lugar, paso, foto, v } = aprender(ctx, previo, entrante);

  // Otro municipio: no se carga (punto 13 de las correcciones del área).
  if (paso?.tipo === "fuera_de_la_ciudad") {
    return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
  }

  if (esFotoDeVolcadero(ctx, previo, foto, v)) {
    return { tipo: "avanzar", a: "aclarar_foto", datos: { ...aprendido, fotoAclarada: true } };
  }

  // Por un domingo no se registra: se aclara y se espera que diga otro día.
  if (aprendido.porDomingo) return { tipo: "repetir", datos: aprendido, mensaje: mensajeDomingo(ctx) };

  if (lugar === null) {
    if (paso?.tipo === "sin_salida") {
      return cerrarReclamo(ctx, { ...previo, ...aprendido }, null, entrante);
    }
    return {
      tipo: "repetir",
      // Se conserva TODO lo aprendido, no sólo la foto: si el vecino la
      // mandó primero y la dirección después, no hay que volver a pedirle
      // nada de lo que ya dijo.
      datos: aprendido,
      mensaje: paso?.tipo === "falta" ? paso.mensaje : decir("Necesito saber dónde es.", "texto"),
      sinContar: paso?.tipo === "falta" && paso.sinContar === true,
    };
  }

  const d: DatosReclamo = { ...previo, ...aprendido };
  if (previo.faltaCompletar === true) {
    const pregunta = pedirLoQueFalta(ctx, d, lugar);
    if (pregunta !== null) {
      return { tipo: "repetir", datos: { ...aprendido, faltaCompletar: false }, mensaje: pregunta };
    }
  }
  return cerrarReclamo(ctx, d, lugar, entrante);
}

/** Con el lugar ya anotado, lo que falta para el reclamo. null si está todo. */
function pedirLoQueFalta(ctx: ContextoFlujo, d: DatosReclamo, lugar: Lugar): MensajeSaliente | null {
  const faltantes = loQueFalta(ctx, d);
  if (faltantes.length === 0) return null;
  return decir(
    interpolar(textoConRespaldo(ctx.catalogo, "reclamo_completar", COMPLETAR), {
      direccion: lugar.legible,
      faltante: enumerar(faltantes),
    }),
    "texto",
  );
}

/**
 * ¿La foto muestra un volcadero? Escombros o material tirado en un espacio
 * abierto no es «el camión no pasó»: es otro trámite, y lo atiende otro
 * equipo. Se pregunta UNA vez —la visión puede equivocarse y el vecino sabe
 * qué fotografió— y sólo con «volcadero»: un «basural» de bolsas puede ser
 * justamente lo que dejó un camión que no pasó.
 */
function esFotoDeVolcadero(
  ctx: ContextoFlujo,
  previo: DatosReclamo,
  foto: string | null,
  v: VeredictoFoto | null,
): boolean {
  return (
    foto !== null &&
    previo.fotoAclarada !== true &&
    v?.veredicto === "valida" &&
    v.categoria === "volcadero" &&
    preguntaPorLaFoto(ctx) !== null
  );
}

/** Lo que el reclamo aprende de un turno: la foto, los días y dónde es. */
function aprender(ctx: ContextoFlujo, previo: DatosReclamo, entrante: MensajeEntrante) {
  const texto = textoEfectivo(entrante);

  // La foto llega cuando llega: se guarda sin bloquear el avance.
  const foto = entrante.media?.tipo === "imagen" ? entrante.media.referencia : null;
  const fotoReferencia = foto ?? previo.fotoReferencia ?? null;

  // El veredicto acompaña a la foto del turno; si la foto vino antes, se
  // conserva el de aquel turno. Sin foto no hay veredicto que guardar.
  const v = foto !== null ? (entrante.media!.veredicto ?? null) : null;
  const fotoVeredicto =
    foto !== null ? (v?.veredicto ?? "no_evaluada") : (previo.fotoVeredicto ?? null);
  const fotoCategoria = foto !== null ? (v?.categoria ?? null) : (previo.fotoCategoria ?? null);
  const fotoDetalle = foto !== null ? (v?.detalle ?? null) : (previo.fotoDetalle ?? null);

  // Los días se interpretan SIEMPRE, aunque todavía no se pueda avanzar.
  // Antes se leían recién en la rama del cierre, así que decirlos en un
  // turno y la dirección en el siguiente los perdía: el campo estaba
  // declarado, se usaba al armar el ticket, y no se escribía nunca.
  const tiempo = interpretarDias(texto);
  const diasSinServicio = tiempo.dias ?? previo.diasSinServicio ?? null;

  // Un domingo solo no es reclamo; nombrar otro día lo vuelve a ser.
  const porDomingo = reclamaPorElDomingo(texto) ? true : nombraOtroDia(texto) ? false : (previo.porDomingo ?? false);
  const tiempoDicho = tiempo.dias === null ? (tiempo.dicho ?? previo.tiempoDicho ?? null) : null;

  // Dónde es. Se acepta todo lo que alcanza para una cuadrilla —calle y
  // altura, una esquina, el pin, un enlace de Google Maps— y lo que el vecino
  // ya dijo en un turno anterior no se vuelve a pedir.
  const yaUbicada = previo.direccion !== undefined && previo.direccion !== "";
  const paso = yaUbicada
    ? null
    : resolverUbicacion(ctx, previo.memoriaUbicacion, entrante, { fotoRecibida: foto !== null });
  const ubicada = paso?.tipo === "ubicada" ? paso.ubicacion : null;
  const lugar: Lugar | null =
    yaUbicada
      ? {
          texto: previo.direccion!,
          legible: previo.direccionLegible ?? previo.direccion!,
          aproximada: previo.direccionAproximada ?? false,
          punto: previo.direccionPunto ?? null,
          sinVerificar: previo.direccionSinVerificar === true,
        }
      : ubicada;

  const aprendido = {
    fotoReferencia,
    porDomingo,
    diasSinServicio,
    tiempoDicho,
    fotoVeredicto,
    fotoCategoria,
    fotoDetalle,
    ...(paso !== null && "memoria" in paso ? { memoriaUbicacion: paso.memoria } : {}),
    ...(lugar !== null
      ? {
          direccion: lugar.texto,
          direccionLegible: lugar.legible,
          direccionAproximada: lugar.aproximada,
          direccionPunto: lugar.punto ?? null,
          direccionSinVerificar: lugar.sinVerificar === true,
        }
      : {}),
  };

  return { aprendido, lugar, paso, foto, v };
}

/** El ticket, la confirmación y el aviso de lo que faltó. */
function cerrarReclamo(
  ctx: ContextoFlujo,
  d: DatosReclamo,
  lugar: Lugar | null,
  entrante: MensajeEntrante,
): Transicion & { tipo: "terminar" } {
  const sla = configSla(ctx.catalogo);
  const vencimiento = calcularVencimiento(ctx.ahora, sla);
  const fotoReferencia = d.fotoReferencia ?? null;
  const diasSinServicio = d.diasSinServicio ?? null;

  const notas = [
    notaDeUbicacion(lugar),
    d.tiempoDicho ? `El vecino dice que no pasa desde hace ${d.tiempoDicho}.` : null,
  ].filter((n): n is string => n !== null);

  const efectos: Efecto[] = [
    {
      tipo: "crear_ticket",
      datos: {
        tipo: "Falta de Recolección",
        direccion: lugar?.texto ?? "",
        tipoResiduo: null,
        cantidadValor: null,
        cantidadUnidad: null,
        excedeLimite: false,
        retiroParcial: false,
        fotoReferencia,
        diasSinServicio,
        vencimiento,
        derivadoA: null,
        fotoVeredicto: d.fotoVeredicto ?? null,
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
    efectos.push({
      tipo: "guardar_media",
      referencia: fotoReferencia,
      proposito: "reclamo_recoleccion",
    });
  }

  // Sin ubicación no hay GPS que cruzar ni plazo que prometer: se registra,
  // se avisa a una persona y se le dice eso al vecino, sin la confirmación.
  if (lugar === null) {
    efectos.push(alertaSinUbicacion(entrante, d.memoriaUbicacion ?? {}, "reclamo porque no pasó el camión"));
    return { tipo: "terminar", mensajes: [mensajeSinSalida(ctx)], efectos };
  }

  const confirmacion = interpolar(leerTexto(ctx.catalogo, "reclamo_confirmacion"), {
    plazo: describirPlazo(sla),
    vencimiento: formatearFechaLocal(vencimiento),
    empresa: leerConfig(ctx.catalogo, "empresa_recoleccion", "la empresa"),
    direccion: lugar.legible,
  });

  // El aviso va como mensaje APARTE de la confirmación: la confirmación se
  // tiene que poder reenviar o guardar sin arrastrar nada más.
  const aviso = avisoDeLoQueFalta(ctx, d);

  return {
    tipo: "terminar",
    mensajes:
      aviso === null
        ? [decir(confirmacion, "nada")]
        : [decir(confirmacion, "nada"), decir(aviso, "nada")],
    efectos,
  };
}

/**
 * El enlace al mapa de recorridos y la salida para quien sólo quería saber su
 * turno. Es opcional: si el área lo vacía desde el panel, no se manda.
 */
function infoTurnos(ctx: ContextoFlujo): MensajeSaliente[] {
  return tieneTexto(ctx.catalogo, "reclamo_info_turnos")
    ? [decir(leerTexto(ctx.catalogo, "reclamo_info_turnos"), "texto")]
    : [];
}

/** Los dos pasos que esperan datos comparten procesador y techo. */
const pasoDeDatos = (abrir?: DefinicionPaso["abrir"]): DefinicionPaso => ({
  ...(abrir ? { abrir } : {}),
  maxIntentos: INTENTOS_DE_UBICACION,
  aceptaUnNo: aceptaUnNoSiFaltaElMapa,
  procesar: procesarReclamo,
});

export const flujoReclamoRecoleccion: DefinicionFlujo = {
  nombre: "reclamo_recoleccion",
  pasoInicial: "diagnostico",
  lugarParaElMapa,

  /**
   * Lo que ya dijo al pedirlo —dónde, desde cuándo, la foto— no se vuelve a
   * preguntar. Al probarlo (diciembre de 2026), «no pasa el camión por Lamadrid
   * 550 hace 3 días» recibía igual la lista de las tres cosas que hacen falta.
   *
   * Con el lugar y todo lo demás, se registra. Con el lugar y algo que falte,
   * se le pide sólo eso y se registra con lo que conteste: no se registra sin
   * darle un turno, porque el aviso de `reclamo_info_turnos` le ofrece
   * cancelar si sólo quería saber su turno. Sin el lugar, se le pide el lugar;
   * y si el mensaje no traía nada, se le muestra la lista de siempre.
   */
  iniciar: (ctx, datos, entrante): Arranque => {
    if (entrante === null || entrante.seleccion != null) return { tipo: "en", paso: "diagnostico" };
    const previo = datos as DatosReclamo;
    const { aprendido, lugar, paso, foto, v } = aprender(ctx, previo, entrante);
    const d: DatosReclamo = { ...previo, ...aprendido };

    // Otro municipio: no se carga (punto 13 de las correcciones del área).
    if (paso?.tipo === "fuera_de_la_ciudad") return { tipo: "terminar", mensajes: [paso.mensaje] };

    if (esFotoDeVolcadero(ctx, previo, foto, v)) {
      return { tipo: "en", paso: "aclarar_foto", datos: { ...aprendido, fotoAclarada: true } };
    }

    // Por un domingo no se registra: se aclara y se espera que diga otro día.
    if (aprendido.porDomingo) return { tipo: "en", paso: "ubicacion", datos: aprendido, mensajes: [mensajeDomingo(ctx)] };

    if (lugar === null) {
      const memoria = paso !== null && "memoria" in paso ? paso.memoria : {};
      const supoAlgo =
        foto !== null ||
        d.diasSinServicio != null ||
        d.tiempoDicho != null ||
        memoria.calle != null ||
        memoria.numero != null ||
        memoria.sinMapa != null;
      if (!supoAlgo || paso?.tipo !== "falta") return { tipo: "en", paso: "diagnostico", datos: aprendido };
      return {
        tipo: "en",
        paso: "ubicacion",
        // Dijo dónde y el mapa no lo encontró: primero la ubicación, y con el
        // lugar resuelto se le pide lo demás, igual que a quien sí encontró.
        datos: { ...aprendido, faltaCompletar: memoria.sinMapa != null },
        mensajes: [paso.mensaje, ...infoTurnos(ctx)],
      };
    }

    const completar = pedirLoQueFalta(ctx, d, lugar);
    if (completar === null) return cerrarReclamo(ctx, d, lugar, entrante);

    return {
      tipo: "en",
      // El paso de ubicación no tiene apertura y, con el lugar ya anotado,
      // registra el reclamo con lo que conteste.
      paso: "ubicacion",
      datos: aprendido,
      mensajes: [completar, ...infoTurnos(ctx)],
    };
  },

  pasos: {
    diagnostico: pasoDeDatos((ctx) => {
      return [decir(leerTexto(ctx.catalogo, "reclamo_diagnostico"), "texto"), ...infoTurnos(ctx)];
    }),

    // Mismo procesador que el diagnóstico, sin apertura: se llega acá desde la
    // aclaración de la foto, que ya trae su propia repregunta.
    ubicacion: pasoDeDatos(),

    aclarar_foto: {
      abrir: (ctx, datos) => {
        const d = datos as DatosReclamo;
        const detalle = sinPuntoFinal(d.fotoDetalle) ?? "escombros o basura tirada en un espacio abierto";
        return [
          preguntar(
            interpolar(preguntaPorLaFoto(ctx) ?? FOTO_PARECE_BASURAL, { detalle }),
            OPCIONES_ACLARAR,
          ),
        ];
      },
      maxIntentos: 2,
      procesar: (ctx, datos, entrante): Transicion => {
        const d = datos as DatosReclamo;

        if (diceQueEsBasural(entrante)) {
          return {
            tipo: "cambiar_flujo",
            a: "reclamo_basural",
            // Sólo lo que el otro trámite usa: el lugar, la foto y su veredicto.
            datos: {
              ...(d.direccion
                ? {
                    ubicacion: {
                      texto: d.direccion,
                      legible: d.direccionLegible ?? d.direccion,
                      aproximada: d.direccionAproximada ?? false,
                      punto: d.direccionPunto ?? null,
                      sinVerificar: d.direccionSinVerificar === true,
                    },
                  }
                : {}),
              memoriaUbicacion: d.memoriaUbicacion ?? {},
              fotoReferencia: d.fotoReferencia ?? null,
              fotoVeredicto: d.fotoVeredicto ?? null,
              fotoCategoria: d.fotoCategoria ?? null,
              fotoDetalle: d.fotoDetalle ?? null,
              ...(d.tiempoDicho ? { relato: `Desde hace ${d.tiempoDicho}` } : {}),
            },
            mensajes: [decir("Dale, entonces lo registro como basural o volcadero.", "nada")],
          };
        }

        // No es un basural: sigue el reclamo. El botón no es un dato —su id no
        // es una dirección—, pero si ESCRIBIÓ, lo escrito puede serlo.
        const comoDato =
          entrante.seleccion != null ? { ...entrante, seleccion: null, texto: null } : entrante;
        const t = procesarReclamo(ctx, datos, comoDato);
        // Si todavía falta dónde, se sigue en el paso de ubicación: quedarse
        // acá volvería a ofrecer los botones de la foto.
        return t.tipo === "repetir"
          ? { tipo: "avanzar", a: "ubicacion", datos: t.datos ?? {}, mensajes: [t.mensaje] }
          : t;
      },
    },
  },
};
