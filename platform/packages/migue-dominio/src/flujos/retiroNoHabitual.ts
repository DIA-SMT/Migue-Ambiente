/**
 * FLUJO A · Solicitud de retiro de residuos no habituales
 *
 *   requisitos → tipo → embolsado o suelto → cantidad → foto → dirección
 *
 * y al final una de dos cosas: se carga el pedido, o pasa a un asesor. Es el
 * orden que propuso el área el 21/12/2026 (puntos 2 a 7 de sus correcciones);
 * hasta entonces la foto iba primero, como en la Especificación MVP.
 *
 * QUÉ CARGA EL BOT Y QUÉ DECIDE UNA PERSONA (`razonesDelAsesor`):
 *
 *   escombros   se cargan embolsados y hasta el límite. Sueltos, si se pasan, o
 *               si la foto no coincide con lo que dijo el vecino: asesor.
 *   poda        se carga embolsada y hasta el límite. Suelta o con troncos —si
 *               hace falta una máquina lo ve el asesor—, o si se pasa: asesor.
 *   muebles     se cargan hasta el límite. Si se pasan, o si la foto no se puede
 *               analizar: asesor.
 *   otro        se carga hasta el límite; si se pasa, asesor.
 *
 * Los límites y qué hacer al pasarse salen de `limites_volumen`, que se edita
 * en Reglas. Con las otras dos acciones —retiro parcial con ticket, o derivar
 * sin tomarlo— el flujo hace lo de siempre.
 *
 * CUANDO PASA A UN ASESOR NO HAY TICKET. Se pide igual la foto y la dirección,
 * porque el asesor las necesita, y todo lo que se juntó va en el pedido de
 * asesor (`DatosRetiroParaAsesor`). Al vecino no se le promete día ni plazo, y
 * si la foto no coincidió no se le dice: es una estimación de un modelo.
 *
 * LO QUE YA DIJO NO SE VUELVE A PREGUNTAR. «Quiero que retiren 4 bolsas de
 * escombros de Lamadrid 550» ya trae el tipo, que está embolsado, la cantidad y
 * el lugar: después de eso sólo falta la foto. Por eso los pasos no saben cuál
 * viene después. Cada turno suma lo que trae y `pasoQueFalta` mira qué falta,
 * venga en el orden que venga: la foto antes del tipo, la dirección en el
 * epígrafe. Antes de la pregunta de la dirección el lugar se lee con
 * `ubicacionEnUnRelato`: en un pedido de retiro se enumeran cosas, y «ropero y
 * cama» tiene la forma de una esquina.
 *
 * Otras decisiones que no se ven en el código:
 *
 * · La foto tiene techo de intentos. La spec dice «loop hasta recibir imagen»,
 *   pero un bucle sin salida deja atrapado a quien no puede sacar la foto.
 * · «Otro tipo de residuo» se ofrece sólo si su límite está cargado, y no se
 *   pregunta si está embolsado: su límite ya es en bolsas.
 * · Si se sabe dónde queda el lugar en el mapa, se dice la zona, el día en que
 *   el pedido entra en la orden y el plazo contado desde ese día (ver
 *   `reglas/zonas.ts`). La zona sale del punto o, sin punto, del barrio que
 *   nombró el vecino si cae entero en una zona (`territorioDelLugar`). Si no se
 *   sabe se confirma con los días de todas las zonas: mejor eso que adivinar.
 * · En poda y en «otro», una foto que no coincide marca el ticket y no lo
 *   frena: el área lo definió sólo para escombros.
 */
import { interpretarCantidad } from "../reglas/cantidad.ts";
import { cantidadLegible, diferenciaConLaFoto } from "../reglas/fotoYDeclarado.ts";
import { llevaPresentacion, presentacionDicha, type Presentacion } from "../reglas/presentacion.ts";
import { ubicacionEnUnRelato, type MemoriaUbicacion } from "../reglas/ubicacion.ts";
import {
  aceptaUnNoSiFaltaElMapa,
  alertaSinUbicacion,
  anotarLugar,
  aperturaPorElMapa,
  cargaEnZona,
  direccionParaUbicar,
  INTENTOS_DE_UBICACION,
  mensajeSinSalida,
  notaDeUbicacion,
  paraElMapa,
  resolverUbicacion,
  territorioDelLugar,
  territorioParaElTicket,
} from "./ubicacionEnFlujo.ts";
import { nombraUnMueble } from "../reglas/muebles.ts";
import {
  detectarCategoria,
  interpretarPara,
  limiteDe,
  preguntaParaPrecisar,
  validarVolumen,
  type Categoria,
} from "../reglas/volumen.ts";
import { calcularVencimiento, describirPlazo, formatearFechaLocal } from "../reglas/sla.ts";
import { diaLegible, fechaYHoraLegible } from "../reglas/zonas.ts";
import type { Ubicacion } from "../reglas/ubicacion.ts";
import {
  configSla,
  describirPuntosVerdes,
  leerConfig,
  leerTexto,
  textoConRespaldo,
  textoOpcional,
  tieneTexto,
} from "../datos/catalogo.ts";
import { interpolar, normalizar, recortar, sinPuntoFinal } from "../texto.ts";
import { decir, preguntar, textoEfectivo, tieneImagen } from "../mensajeria.ts";
import type {
  CantidadVista,
  CategoriaFoto,
  EstadoVeredicto,
  MensajeEntrante,
  MensajeSaliente,
  OpcionRespuesta,
  Embolsado,
} from "../mensajeria.ts";
import type {
  Arranque,
  ContextoFlujo,
  DatosFlujo,
  DefinicionFlujo,
  DefinicionPaso,
  LugarParaElMapa,
  Transicion,
} from "./tipos.ts";

/** Lo que el flujo va acumulando. Guardado en Redis entre mensajes. */
interface DatosRetiro extends DatosFlujo {
  readonly fotoReferencia?: string;
  /** Todo lo que el vecino dijo, turno a turno, con los botones que tocó. */
  readonly texto?: string;
  /** Sólo lo que ESCRIBIÓ. Es lo que lee el asesor: un id de botón no le sirve. */
  readonly escrito?: string;
  readonly categoria?: Categoria;
  /** Cómo preguntar cuánto es, si lo que dijo hay que precisarlo. */
  readonly preguntaCantidad?: string;
  /** Escombros y poda: si está en bolsas o suelto. */
  readonly presentacion?: Presentacion | undefined;
  readonly cantidadValor?: number | undefined;
  readonly cantidadUnidad?: string | undefined;
  /** Lo suelto no se cuenta en bolsas: se guarda como lo dijo. */
  readonly cantidadDicha?: string | undefined;
  readonly excedeLimite?: boolean;
  readonly retiroParcial?: boolean;
  /** Se pasó de un límite cuya acción es pasarlo al asesor: «12 bolsas, y …». */
  readonly excesoParaAsesor?: string | undefined;
  /** Ya se le avisó que lo ve un asesor. Se dice una vez. */
  readonly avisado?: boolean;
  /** Lo que la visión dijo de la foto aceptada. Va al ticket. */
  readonly fotoVeredicto?: EstadoVeredicto;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
  /** Cuánto se ve en la foto y cómo está, según la visión. Para comparar al cerrar. */
  readonly fotoCantidad?: CantidadVista | null;
  readonly fotoEmbolsado?: Embolsado | null;
  /** Ya se le pidió otra foto una vez: la próxima se acepta. */
  readonly fotoObjetada?: boolean;
  /** La mitad de una dirección, o que ya se le explicó cómo mandar el pin. */
  readonly memoriaUbicacion?: MemoriaUbicacion;
  /** El lugar, si lo dijo antes de que se le pregunte. Con él no se pregunta. */
  readonly lugar?: Lugar | undefined;
  /** No pudo decir dónde es: se sigue igual, y lo contacta una persona. */
  readonly sinLugar?: boolean;
  /** El mail que dejó en el chat web. null: se le pidió y no lo quiso dar. */
  readonly email?: string | null;
  readonly mailRepreguntado?: boolean;
}

function leer(datos: DatosFlujo): DatosRetiro {
  return datos as DatosRetiro;
}

/**
 * Opciones de tipificación. Se repiten en dos lugares, así que van una vez.
 *
 * Los nombres y los ejemplos son los del área (correcciones del 21/12/2026):
 * con «Escombros / material de construcción» el vecino no sabía qué entraba
 * en cada una. La etiqueta va corta —WhatsApp corta el título de una fila en
 * 24 caracteres— y los ejemplos van en `descripcion`.
 */
const OPCIONES_BASE = [
  { id: "escombros", etiqueta: "Escombros", descripcion: "Restos de obra, ladrillos, cerámicos, tierra" },
  { id: "poda", etiqueta: "Poda o residuos verdes", descripcion: "Ramas, hojas, pasto" },
  {
    id: "voluminosos",
    etiqueta: "Muebles y artefactos",
    descripcion: "Muebles, electrodomésticos o colchones",
  },
] as const;

const OPCION_OTRO = { id: "otro", etiqueta: "Otro tipo de residuo" } as const;

const CATEGORIAS: readonly Categoria[] = ["escombros", "poda", "voluminosos", "otro"];

/**
 * «Otro» se ofrece sólo si su límite está cargado y activo. Ofrecerlo sin
 * límite llevaría al vecino a «ese tipo de residuo no se gestiona por este
 * canal» después de haberlo elegido de una lista nuestra.
 */
function opcionesCategoria(ctx: ContextoFlujo) {
  return limiteDe("otro", ctx.catalogo.limitesVolumen) === null
    ? OPCIONES_BASE
    : [...OPCIONES_BASE, OPCION_OTRO];
}

/**
 * «Suelta o con troncos» en la poda: el área trata el tronco como poda suelta, y
 * quien tiene uno no lo asocia con «suelto». Veinte caracteres, que es donde
 * WhatsApp corta el título de un botón.
 */
const OPCIONES_PRESENTACION: Readonly<Record<string, readonly OpcionRespuesta[]>> = {
  poda: [
    { id: "embolsado", etiqueta: "En bolsas" },
    { id: "suelto", etiqueta: "Suelta o con troncos" },
  ],
  escombros: [
    { id: "embolsado", etiqueta: "En bolsas" },
    { id: "suelto", etiqueta: "Suelto" },
  ],
};

const SIN_MAIL = { id: "sin_mail", etiqueta: "Seguir sin mail" } as const;

// Los respaldos de los textos de la 051, por si el deploy llega antes.
const AVISO_OTRO =
  "Para «otro tipo de residuo», el retiro es de hasta {limite}. Si es más, te contacta un asesor. No incluye lo que necesite equipamiento especial para cargarlo.";
const PEDIR_PRESENTACION = "¿Está en bolsas o suelto?";
const PEDIR_CANTIDAD_SUELTO =
  "¿Cuánto es, más o menos? Decilo como te salga: por ejemplo «una carretilla» o «media camioneta».";
const PASA_AL_ASESOR =
  "Este retiro lo tiene que ver un asesor del área. Te pido un par de datos más, así le llega completo.";
const ASESOR_CONFIRMACION =
  "✅ Listo, le pasé tu pedido a un asesor.\n\n👤 Un asesor se va a comunicar con vos.\n\n⚠️ Mientras tanto, NO saques los residuos a la vereda.";
const VOLVER_AL_CHAT =
  "💬 Si te contesta por acá, vas a ver la respuesta cuando vuelvas a entrar a este chat desde el mismo navegador, dentro de los próximos 30 días.";
const PEDIR_MAIL =
  "Si querés, dejame un mail para que el asesor también te pueda escribir ahí. Si preferís no darlo, tocá «Seguir sin mail».";
const MAIL_NO_VALIDO =
  "No me quedó claro el mail. Escribilo así: nombre@ejemplo.com. O tocá «Seguir sin mail».";

/** Respaldo de `retiro_confirmacion_zona`. */
const CONFIRMACION_CON_ZONA =
  "✅ Solicitud registrada.\n\n📍 {direccion} está en {zona}.\n📋 Tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.\n\nCuando pase el servicio, escribime «listo» ✅";

// ---------------------------------------------------------------------------
// Definición
// ---------------------------------------------------------------------------

/** Dónde es, con lo que hace falta para la confirmación y el ticket. */
type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto" | "sinVerificar">;

/**
 * ¿Es la respuesta a «cuánto es», con forma de calle y altura?
 *
 * «son 12», «poda 6», «muebles 3» y «2 sillones y 1 cama» son una palabra y un
 * número, igual que «Lamadrid 550», y antes de la pregunta de la dirección el
 * bot está preguntando cantidades. Sin esto contestaba «Anoté el lugar: son 12»
 * y no volvía a pedir dónde era.
 */
const CUENTA_COSAS =
  /(?<![\p{L}\p{N}])(?:son|seran|serian|somos|como|aprox|aproximadamente|casi|embolsad[oa]s?|suelt[oa]s?|bolsit[ao]s?|poda|ramas?|hojas|pasto|troncos?|ladrillos?|cascotes?)(?![\p{L}\p{N}])/u;

function cuentaCosas(lugar: string): boolean {
  return CUENTA_COSAS.test(normalizar(lugar)) || nombraUnMueble(lugar);
}

/**
 * Un lugar dicho antes de que se lo pregunte. Se lee como relato, y no con la
 * lectura del paso de la dirección: ver `cuentaCosas` y la cabecera.
 */
function leerAdelantado(entrante: MensajeEntrante): Ubicacion | null {
  const leida = ubicacionEnUnRelato({ texto: textoEfectivo(entrante), media: entrante.media ?? null });
  return leida === null || cuentaCosas(leida.texto) ? null : leida;
}

/**
 * Qué se busca en el mapa. Lo mismo que se va a guardar como lugar, y nada más:
 * sale a un servicio de afuera. Lo que se escribe en el paso del mail no sale
 * nunca, ni aunque tenga forma de dirección.
 */
function lugarParaElMapa(
  paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  entrante: MensajeEntrante,
): LugarParaElMapa | null {
  if (paso === "mail" || entrante.seleccion != null) return null;
  return paso === "direccion" ? direccionParaUbicar(datos, entrante) : paraElMapa(leerAdelantado(entrante));
}

/**
 * El lugar que trae este turno, dicho antes de la pregunta de la dirección, si
 * es nuevo: el primero, o uno distinto, que corrige al anterior.
 *
 * Si el mapa no lo encontró, no queda como lugar sino esperando la ubicación:
 * el paso de la dirección abre pidiéndosela, cuando le toque. Preguntarla en el
 * momento cortaría la charla sobre los residuos.
 */
function lugarAdelantado(ctx: ContextoFlujo, d: DatosRetiro, entrante: MensajeEntrante): DatosRetiro {
  const leida = leerAdelantado(entrante);
  if (leida === null || leida.texto === d.lugar?.texto || leida.texto === d.memoriaUbicacion?.sinMapa?.texto) {
    return {};
  }
  // Una altura redonda o un lugar de otro municipio no se anotan: el paso de
  // la dirección lo va a pedir y, si lo repite, le explica por qué.
  const anotado = anotarLugar(ctx, leida, entrante, d.memoriaUbicacion);
  if (anotado === null) return {};
  return anotado.tipo === "lugar"
    ? { lugar: anotado.lugar }
    : { lugar: undefined, memoriaUbicacion: anotado.memoria };
}

/** El lugar que trajo un turno, esté o no en el mapa. */
function lugarDicho(turno: DatosRetiro): Pick<Lugar, "legible"> | undefined {
  return turno.lugar ?? turno.memoriaUbicacion?.sinMapa;
}

/** «Anoté el lugar: …», para que sepa que no se lo van a volver a pedir. */
function ecoDelLugar(turno: DatosRetiro): MensajeSaliente[] {
  const lugar = lugarDicho(turno);
  return lugar === undefined ? [] : [decir(`Anoté el lugar: ${lugar.legible}.`, "nada")];
}

/** `repetir` lleva un solo mensaje: lo que iba suelto va adelante, en el mismo globo. */
function enUnGlobo(antes: readonly MensajeSaliente[], pregunta: MensajeSaliente): MensajeSaliente {
  return { ...pregunta, texto: [...antes.map((m) => m.texto), pregunta.texto].join("\n\n") };
}

/** Lo que trae este turno: las palabras y, si dice dónde, el lugar. */
function sumarTurno(ctx: ContextoFlujo, previo: DatosRetiro, entrante: MensajeEntrante): DatosRetiro {
  const juntar = (...partes: (string | null | undefined)[]) => partes.filter(Boolean).join(" · ");
  return {
    // EL EPÍGRAFE NO SE TIRA. En Telegram mandar la foto con el texto encima es
    // el caso NORMAL: «Lamadrid 50, son 4 bolsas» iba en el epígrafe, se perdía
    // entero, y el bot preguntaba las dos cosas que el vecino acababa de escribir.
    texto: juntar(previo.texto, textoEfectivo(entrante)),
    escrito: juntar(previo.escrito, entrante.seleccion == null ? entrante.texto?.trim() : null),
    ...lugarAdelantado(ctx, previo, entrante),
  };
}

/** La foto de este turno, con lo que dijo la visión. */
function datosDeLaFoto(entrante: MensajeEntrante): DatosRetiro {
  const v = entrante.media!.veredicto ?? null;
  return {
    fotoReferencia: entrante.media!.referencia,
    fotoVeredicto: v?.veredicto ?? "no_evaluada",
    fotoCategoria: v?.categoria ?? null,
    fotoDetalle: v?.detalle ?? null,
    fotoCantidad: v?.cantidad ?? null,
    fotoEmbolsado: v?.embolsado ?? null,
  };
}

/**
 * La foto que llega ANTES de que se la pida. Se guarda, salvo que la visión
 * diga que no muestra residuos: ésa se ignora, y el paso de la foto la pide
 * como si no hubiera llegado, con su repregunta de siempre.
 */
function fotoAdelantada(entrante: MensajeEntrante): DatosRetiro {
  if (!tieneImagen(entrante) || entrante.media!.veredicto?.veredicto === "no_corresponde") return {};
  return datosDeLaFoto(entrante);
}

/** Lo que se ve en la foto contra lo declarado, en una frase, o null. */
function fotoContraLoDeclarado(ctx: ContextoFlujo, d: DatosRetiro): string | null {
  // Con el límite de hoy, como el resto del pedido: si mañana cambia, la marca
  // de este pedido sigue diciendo lo que valía cuando se registró.
  return diferenciaConLaFoto({
    categoria: d.categoria ?? null,
    declaradoValor: d.cantidadValor ?? null,
    declaradoUnidad: d.cantidadUnidad ?? null,
    excedeLimite: d.excedeLimite ?? false,
    vista: d.fotoCantidad ?? null,
    embolsado: d.fotoEmbolsado ?? null,
    presentacion: d.presentacion ?? null,
    limite: d.categoria ? limiteDe(d.categoria, ctx.catalogo.limitesVolumen) : null,
  });
}

const SUELTO_LEGIBLE: Readonly<Record<Categoria, string>> = {
  escombros: "El escombro está suelto",
  poda: "La poda está suelta o tiene troncos",
  voluminosos: "Está suelto",
  otro: "No está en bolsas",
};

/**
 * Por qué este retiro no lo carga el bot. Vacío: se carga.
 *
 * Se calcula y no se guarda: la foto puede llegar antes que la cantidad, y lo
 * que no coincidía con «3 bolsas» deja de no coincidir si después dijo «12».
 */
function razonesDelAsesor(ctx: ContextoFlujo, d: DatosRetiro): string[] {
  const razones: string[] = [];
  if (d.presentacion === "suelto" && d.categoria) razones.push(SUELTO_LEGIBLE[d.categoria]);
  if (d.excesoParaAsesor) razones.push(d.excesoParaAsesor);
  if (d.fotoReferencia === undefined) return razones;

  // Si el veredicto se perdió (un estado de antes del deploy), nadie la miró.
  const veredicto = d.fotoVeredicto ?? "no_evaluada";
  const detalle = sinPuntoFinal(d.fotoDetalle ?? null);
  const loQueSeVe = detalle ? ` (${detalle})` : "";
  if (d.categoria === "escombros") {
    const diferencia =
      veredicto === "no_corresponde"
        ? `no se ven residuos${loQueSeVe}`
        : fotoContraLoDeclarado(ctx, d);
    if (diferencia !== null) razones.push(`La foto no coincide con lo que dijo: ${diferencia}`);
  }
  if (d.categoria === "voluminosos" && veredicto !== "valida") {
    razones.push(`La foto no se pudo analizar${loQueSeVe}`);
  }
  return razones;
}

/** El texto con que se le pide el mail, o null si no corresponde pedirlo. */
function pedidoDeMail(ctx: ContextoFlujo, entrante: MensajeEntrante): string | null {
  // Sólo en el chat web: es el único canal donde el vecino puede cerrar la
  // página y no enterarse de que le contestaron. En Telegram le llega solo.
  return entrante.canal === "web" ? textoOpcional(ctx.catalogo, "retiro_pedir_mail", PEDIR_MAIL) : null;
}

/** El primer dato que falta, en el orden en que se piden. null: está todo. */
function pasoQueFalta(ctx: ContextoFlujo, d: DatosRetiro, entrante: MensajeEntrante): string | null {
  if (!d.categoria) return "residuo";
  if (llevaPresentacion(d.categoria) && !d.presentacion) return "presentacion";
  if (d.cantidadValor === undefined && d.cantidadDicha === undefined) return "cantidad";
  if (!d.fotoReferencia) return "foto";
  if (!d.lugar && d.sinLugar !== true) return "direccion";
  if (
    d.email === undefined &&
    razonesDelAsesor(ctx, d).length > 0 &&
    pedidoDeMail(ctx, entrante) !== null
  ) {
    return "mail";
  }
  return null;
}

/** Va a pedir lo que falta o, si está todo, cierra. */
function seguir(
  ctx: ContextoFlujo,
  previo: DatosRetiro,
  nuevos: DatosRetiro,
  entrante: MensajeEntrante,
  mensajes: readonly MensajeSaliente[] = [],
): Transicion {
  const d = { ...previo, ...nuevos };
  const falta = pasoQueFalta(ctx, d, entrante);
  if (falta !== null) {
    return {
      tipo: "avanzar",
      a: falta,
      datos: nuevos,
      // El lugar sólo se confirma si se sigue preguntando: al cerrar ya lo dice
      // la confirmación.
      mensajes: [...ecoDelLugar(nuevos), ...mensajes],
    };
  }
  const cierre = cerrar(ctx, d, entrante);
  return cierre.tipo === "terminar" ? { ...cierre, mensajes: [...mensajes, ...cierre.mensajes] } : cierre;
}

/**
 * Lee el tipo, si está embolsado y la cantidad de todo lo dicho, y sigue.
 *
 * Es el procesador de los tres pasos que preguntan eso y también el del primer
 * mensaje: un vecino contesta la pregunta que quiere, y «8 bolsas de poda»
 * tiene que servir igual si se le preguntó el tipo o la cantidad. `paso` es
 * donde está parado, para repreguntar ahí mismo en vez de avanzar al mismo
 * paso, que pondría los intentos en cero y no terminaría nunca.
 */
function leerDeclarado(
  ctx: ContextoFlujo,
  previo: DatosRetiro,
  turno: DatosRetiro,
  entrante: MensajeEntrante,
  paso: string | null,
): Transicion {
  const textoTurno = textoEfectivo(entrante);
  const texto = turno.texto ?? "";
  const limites = ctx.catalogo.limitesVolumen;
  const eco = ecoDelLugar(turno);

  const pedir = (
    a: string,
    datos: DatosRetiro,
    pregunta: MensajeSaliente,
    antes: readonly MensajeSaliente[] = [],
  ): Transicion =>
    paso === a
      ? { tipo: "repetir", datos, mensaje: enUnGlobo([...eco, ...antes], pregunta) }
      : { tipo: "avanzar", a, datos, mensajes: [...eco, ...antes] };

  // --- El tipo ---------------------------------------------------------------
  // Puede venir de un botón, del texto, o de un turno previo.
  const elegida = CATEGORIAS.includes(entrante.seleccion as Categoria)
    ? (entrante.seleccion as Categoria)
    : null;
  const categoria = previo.categoria ?? elegida ?? detectarCategoria(texto, limites);
  if (categoria === null) {
    // Se conserva lo acumulado: sin esto, «8 bolsas» se perdía mientras se
    // aclaraba de qué eran.
    return pedir(
      "residuo",
      turno,
      preguntar(
        textoTurno === ""
          ? leerTexto(ctx.catalogo, "retiro_pedir_tipo")
          : "No me quedó claro de qué tipo de residuo se trata. ¿Cuál de estos es?",
        opcionesCategoria(ctx),
      ),
    );
  }

  const limite = limiteDe(categoria, limites);
  if (limite === null) {
    // La categoría existe pero su límite está desactivado en el panel.
    return {
      tipo: "abandonar",
      motivo: `sin_limite_configurado:${categoria}`,
      mensajes: [
        decir(
          "Ese tipo de residuo no se está gestionando por este canal en este momento. " +
            "Un agente de Ambiente puede orientarte mejor.",
          "nada",
        ),
      ],
    };
  }

  // El aviso de «otro» va UNA vez, en el turno en que lo eligió: dice el límite
  // y lo que no entra, antes de preguntarle cuánto tiene.
  const avisos: MensajeSaliente[] =
    elegida === "otro" && previo.categoria !== "otro"
      ? [
          decir(
            interpolar(textoConRespaldo(ctx.catalogo, "retiro_otro_aviso", AVISO_OTRO), {
              limite: cantidadLegible(limite.limiteValor, limite.limiteUnidad),
            }),
            "nada",
          ),
        ]
      : [];

  // --- Embolsado o suelto ----------------------------------------------------
  // Los ids de los botones son las mismas palabras, así que se leen igual que lo
  // escrito. Decir que hay algo suelto vale en cualquier momento («4 bolsas y el
  // resto suelto»); nombrar una bolsa no alcanza para dejar de estarlo.
  const enElTurno = presentacionDicha(textoTurno, categoria);
  const dicha =
    enElTurno === "suelto"
      ? enElTurno
      : (previo.presentacion ?? enElTurno ?? presentacionDicha(texto, categoria) ?? undefined);
  // En «otro» no se pregunta, pero si contó que no está en bolsas no se lo puede
  // medir en bolsas: como el escombro. Un mueble no va en ninguna de las dos.
  const presentacion =
    llevaPresentacion(categoria) || (categoria === "otro" && dicha === "suelto") ? dicha : undefined;

  if (llevaPresentacion(categoria) && presentacion === undefined) {
    return pedir(
      "presentacion",
      { ...turno, categoria },
      preguntaDePresentacion(ctx, categoria),
      avisos,
    );
  }

  const conTipo: DatosRetiro = { ...turno, categoria, presentacion };
  const avisoAsesor = (): MensajeSaliente[] => {
    if (previo.avisado === true) return [];
    const aviso = textoOpcional(ctx.catalogo, "retiro_pasa_al_asesor", PASA_AL_ASESOR);
    return aviso === null ? [] : [decir(aviso, "nada")];
  };

  // --- La cantidad de lo suelto ----------------------------------------------
  // No se compara con nada: cualquier cantidad la ve un asesor. Se pide para que
  // sepa qué va a encontrar, y se guarda como la dijo.
  if (presentacion === "suelto") {
    const nuevos: DatosRetiro = { ...conTipo, avisado: true, excedeLimite: false, retiroParcial: false };
    const leida = interpretarCantidad(texto);
    if (leida.valor !== null && leida.valor > 0 && leida.unidad !== null) {
      return seguir(
        ctx,
        previo,
        { ...nuevos, cantidadValor: leida.valor, cantidadUnidad: leida.unidad },
        entrante,
        [...avisos, ...avisoAsesor()],
      );
    }
    // Cualquier respuesta sirve, si se le hizo ESTA pregunta: a quien recién ahora
    // dice que está suelto todavía no se le preguntó. Un lugar contesta otra cosa.
    if (paso === "cantidad" && previo.presentacion === "suelto" && textoTurno !== "" && !lugarDicho(turno)) {
      return seguir(ctx, previo, { ...nuevos, cantidadDicha: recortar(textoTurno, 200) }, entrante);
    }
    return pedir("cantidad", nuevos, preguntaDeCantidad(ctx, nuevos), [...avisos, ...avisoAsesor()]);
  }

  // --- La cantidad contra el límite ------------------------------------------
  // QUÉ CANTIDAD GANA, en tres escalones. Acumular texto y quedarse con
  // cualquier número es peligroso en las dos direcciones:
  //
  //   · A ciegas con lo acumulado, «no sé cuántas bolsas» seguía ganando
  //     después de que el vecino dijera «8».
  //   · A ciegas con el turno, «Lamadrid 50» —que es la ALTURA— pisaba las
  //     «4 bolsas» del epígrafe y el pedido pasaba a ser de 50 bolsas.
  //
  // Una cantidad CON unidad es un dato; un número suelto es un candidato. Así
  // el vecino puede corregirse («en realidad son 8 bolsas») sin que una
  // dirección se disfrace de cantidad.
  const delTurno = interpretarPara(limite, textoTurno);
  const deTodo = interpretarPara(limite, texto);
  const cantidad =
    delTurno.valor !== null && delTurno.unidad !== null
      ? delTurno
      : deTodo.valor !== null && deTodo.unidad !== null
        ? deTodo
        : // Un número suelto vale si contesta a estas preguntas («escombros, 4»).
          // En el primer mensaje o sobre la foto puede ser cualquier otra cosa:
          // «somos 4 vecinos», una altura.
          paso !== null && paso !== "foto" && !lugarDicho(turno)
          ? delTurno
          : { ...delTurno, valor: null, valorMaximo: null, esRango: false };
  const resultado = validarVolumen(cantidad, limite);

  if (resultado.tipo === "precisar") {
    return paso === "cantidad"
      ? pedir("cantidad", conTipo, decir(preguntaParaPrecisar(resultado), "texto"), avisos)
      : // Fuera del paso la pregunta va con él: es la misma, salvo que ya haya
        // dicho algo que hay que precisar.
        {
          tipo: "avanzar",
          a: "cantidad",
          datos: { ...conTipo, preguntaCantidad: preguntaParaPrecisar(resultado) },
          mensajes: [...eco, ...avisos],
        };
  }

  const nuevos: DatosRetiro = {
    ...conTipo,
    cantidadValor: resultado.valorEvaluado,
    cantidadUnidad: resultado.unidadEvaluada,
    cantidadDicha: undefined,
    excedeLimite: resultado.tipo === "excede",
    retiroParcial: resultado.tipo === "excede" && resultado.accion === "parcial_con_ticket",
    excesoParaAsesor: undefined,
  };

  if (resultado.tipo === "dentro") return seguir(ctx, previo, nuevos, entrante, avisos);

  // Se pasa. Qué hacer lo decide la tabla, no el código.
  switch (resultado.accion) {
    case "derivar_sin_ticket":
      return {
        tipo: "abandonar",
        motivo: "excede_limite_derivado",
        mensajes: [
          ...avisos,
          decir(resultado.texto, "nada"),
          decir(`Podés acercarlo a un Punto Verde:\n${describirPuntosVerdes(ctx.catalogo)}`, "nada"),
        ],
      };
    case "derivar_a_asesor":
      return seguir(
        ctx,
        previo,
        {
          ...nuevos,
          avisado: true,
          excesoParaAsesor:
            `Se pasa del límite: ${cantidadLegible(resultado.valorEvaluado, resultado.unidadEvaluada)}, ` +
            `y se cargan hasta ${cantidadLegible(limite.limiteValor, limite.limiteUnidad)}`,
        },
        entrante,
        [...avisos, ...avisoAsesor()],
      );
    case "parcial_con_ticket":
      return seguir(ctx, previo, nuevos, entrante, [...avisos, decir(resultado.texto, "nada")]);
  }
}

function preguntaDePresentacion(ctx: ContextoFlujo, categoria: Categoria): MensajeSaliente {
  return preguntar(
    textoConRespaldo(ctx.catalogo, "retiro_pedir_presentacion", PEDIR_PRESENTACION),
    OPCIONES_PRESENTACION[categoria] ?? [],
  );
}

/** La pregunta de cuánto es: con sus palabras si está suelto, contra el límite si no. */
function preguntaDeCantidad(ctx: ContextoFlujo, d: DatosRetiro): MensajeSaliente {
  if (d.presentacion === "suelto") {
    return decir(textoConRespaldo(ctx.catalogo, "retiro_pedir_cantidad_suelto", PEDIR_CANTIDAD_SUELTO), "texto");
  }
  const limite = d.categoria ? limiteDe(d.categoria, ctx.catalogo.limitesVolumen) : null;
  return decir(
    d.preguntaCantidad ??
      (limite === null ? "¿Cuánto es?" : preguntaParaPrecisar({ limite, motivo: "sin_cantidad" })),
    "texto",
  );
}

/**
 * ¿El epígrafe de la foto corrige lo que ya había dicho?
 *
 * Declaró 3 bolsas y sobre la foto escribe «son 12 bolsas»: vale lo último. Con
 * los muebles sólo hacia arriba, porque «mirá la heladera» sobre una de las
 * fotos nombra uno de los tres y no dice que sea uno solo. Y lo suelto no vuelve
 * a ser embolsado por nombrar una bolsa.
 */
function corrigeLoDeclarado(ctx: ContextoFlujo, d: DatosRetiro, textoTurno: string): boolean {
  if (textoTurno === "" || !d.categoria || d.presentacion === "suelto" || d.cantidadValor === undefined) {
    return false;
  }
  if (llevaPresentacion(d.categoria) && presentacionDicha(textoTurno, d.categoria) === "suelto") return true;
  const limite = limiteDe(d.categoria, ctx.catalogo.limitesVolumen);
  if (limite === null) return false;
  const c = interpretarPara(limite, textoTurno);
  if (c.valor === null || c.unidad !== limite.limiteUnidad) return false;
  return c.unidad === "unidades" ? c.valor > d.cantidadValor : c.valor !== d.cantidadValor;
}

/** Para volver a leer la cantidad de lo que acaba de decir. */
function sinCantidad(d: DatosRetiro): DatosRetiro {
  return { ...d, cantidadValor: undefined, cantidadUnidad: undefined, excesoParaAsesor: undefined };
}

/** Está todo: se carga el pedido, o se le pasa a un asesor. */
function cerrar(ctx: ContextoFlujo, d: DatosRetiro, entrante: MensajeEntrante): Transicion {
  const lugar = d.lugar ?? null;
  const razones = razonesDelAsesor(ctx, d);
  if (razones.length > 0) return pasarAlAsesor(ctx, d, lugar, razones, entrante);

  const cierre = cerrarRetiro(ctx, d, lugar, notaDeUbicacion(lugar));
  if (lugar !== null || cierre.tipo !== "terminar") return cierre;
  // Se registra igual —la foto y la cantidad ya están— y una persona lo contacta
  // para saber dónde. Sin la confirmación: no hay a dónde prometerle el camión.
  return {
    ...cierre,
    mensajes: [mensajeSinSalida(ctx)],
    efectos: [
      ...(cierre.efectos ?? []),
      alertaSinUbicacion(entrante, d.memoriaUbicacion ?? {}, "retiro no habitual"),
    ],
  };
}

/** La foto se baja DESPUÉS de crear la fila que la espera. Ver `cerrarRetiro`. */
function bajarLaFoto(d: DatosRetiro) {
  return d.fotoReferencia
    ? [{ tipo: "guardar_media", referencia: d.fotoReferencia, proposito: "retiro_no_habitual" } as const]
    : [];
}

/** El pedido de asesor, con todo lo que se juntó. Sin ticket. */
function pasarAlAsesor(
  ctx: ContextoFlujo,
  d: DatosRetiro,
  lugar: Lugar | null,
  razones: readonly string[],
  entrante: MensajeEntrante,
): Transicion {
  const dichos = (d.memoriaUbicacion?.dichos ?? []).filter((x) => x.trim() !== "");
  const sinDonde =
    lugar === null
      ? [`No pudo indicar dónde es${dichos.length > 0 ? `. Dijo: «${dichos.join("» / «")}»` : ""}`]
      : [];
  const volver =
    entrante.canal === "web"
      ? textoOpcional(ctx.catalogo, "retiro_asesor_volver_al_chat", VOLVER_AL_CHAT)
      : null;

  return {
    tipo: "terminar",
    mensajes: [
      decir(textoConRespaldo(ctx.catalogo, "retiro_asesor_confirmacion", ASESOR_CONFIRMACION), "nada"),
      ...(volver === null ? [] : [decir(volver, "nada")]),
    ],
    efectos: [
      {
        tipo: "crear_alerta_asesor",
        datos: {
          telefono: entrante.telefono ?? null,
          motivo: d.escrito ? recortar(d.escrito, 500) : null,
          retiro: {
            razon: recortar(`${[...razones, ...sinDonde].join(". ")}.`, 1000),
            tipoResiduo: d.categoria ?? null,
            presentacion: d.presentacion ?? null,
            cantidadValor: d.cantidadValor ?? null,
            cantidadUnidad: d.cantidadUnidad ?? null,
            cantidadDicha: d.cantidadDicha ?? null,
            fotoReferencia: d.fotoReferencia ?? null,
            fotoDetalle: d.fotoDetalle ?? null,
            direccion: lugar?.texto ?? null,
            punto: lugar?.punto ?? null,
            sinVerificar: lugar?.sinVerificar === true,
            ...territorioParaElTicket(territorioDelLugar(ctx, lugar)),
            email: d.email ?? null,
          },
        },
      },
      ...bajarLaFoto(d),
    ],
  };
}

/** El ticket del pedido, con todo lo que se juntó. */
function cerrarRetiro(
  ctx: ContextoFlujo,
  d: DatosRetiro,
  lugar: Lugar | null,
  nota: string | null = null,
): Transicion {
  const sla = configSla(ctx.catalogo);
  const direccion = lugar?.texto ?? "";
  const legible = lugar?.legible ?? "";
  const empresa = leerConfig(ctx.catalogo, "empresa_recoleccion", "la empresa");

  // Con zona y día de carga, la confirmación dice qué día y hasta cuándo. Sin
  // eso, la de siempre: el plazo desde ahora y los días de todas las zonas.
  const territorio = territorioDelLugar(ctx, lugar);
  const zona = territorio.zona;
  const carga = zona === null ? null : cargaEnZona(ctx, zona);
  const vencimiento = carga?.vencimiento ?? calcularVencimiento(ctx.ahora, sla);

  const confirmacion =
    zona !== null && carga !== null
      ? interpolar(
          tieneTexto(ctx.catalogo, "retiro_confirmacion_zona")
            ? leerTexto(ctx.catalogo, "retiro_confirmacion_zona")
            : CONFIRMACION_CON_ZONA,
          {
            direccion: legible,
            zona: zona.nombre,
            dia_carga: diaLegible(carga.dia),
            hora_sacar: zona.horaSacar ?? "la hora de siempre",
            vencimiento: fechaYHoraLegible(carga.vencimiento),
            plazo: describirPlazo(sla),
            empresa,
          },
        )
      : interpolar(leerTexto(ctx.catalogo, "retiro_confirmacion"), {
          plazo: describirPlazo(sla),
          vencimiento: formatearFechaLocal(vencimiento),
          empresa,
          direccion: legible,
        });

  return {
    tipo: "terminar",
    mensajes: [decir(confirmacion, "nada")],
    efectos: [
      {
        tipo: "crear_ticket",
        datos: {
          tipo: "Pedido No Habitual",
          direccion,
          tipoResiduo: d.categoria ?? null,
          cantidadValor: d.cantidadValor ?? null,
          cantidadUnidad: d.cantidadUnidad ?? null,
          excedeLimite: d.excedeLimite ?? false,
          retiroParcial: d.retiroParcial ?? false,
          fotoReferencia: d.fotoReferencia ?? null,
          diasSinServicio: null,
          vencimiento,
          derivadoA: null,
          // Si hubo foto pero el veredicto se perdió (estado viejo en Redis de
          // antes del deploy), «no_evaluada» es la verdad: nadie la miró.
          fotoVeredicto: d.fotoVeredicto ?? (d.fotoReferencia ? "no_evaluada" : null),
          fotoCategoria: d.fotoCategoria ?? null,
          fotoDetalle: d.fotoDetalle ?? null,
          fotoCantidad: d.fotoCantidad ?? null,
          fotoEmbolsado: d.fotoEmbolsado ?? null,
          fotoNoCoincide: fotoContraLoDeclarado(ctx, d),
          notas: nota,
          ...territorioParaElTicket(territorio),
          punto: lugar?.punto ?? null,
          sinVerificar: lugar?.sinVerificar === true,
          diaCarga: carga?.dia ?? null,
        },
      },
      // La descarga se encola DESPUÉS del ticket y en el mismo array a
      // propósito: `aplicarEfectos` corre en serie, así el trabajo nace con la
      // fila ya insertada y `registrarMediaGuardada` la encuentra. Es el mismo
      // patrón del reclamo. El file_id aguanta sin problema los minutos que
      // separan la foto del cierre.
      ...bajarLaFoto(d),
    ],
  };
}

/** Los tres pasos que preguntan qué es y cuánto leen lo mismo. */
function pasoDeLoDeclarado(paso: string): DefinicionPaso["procesar"] {
  return (ctx, datos, entrante) => {
    const previo = leer(datos);
    const turno = { ...sumarTurno(ctx, previo, entrante), ...fotoAdelantada(entrante) };
    return leerDeclarado(ctx, previo, turno, entrante, paso);
  };
}

/** Un mail, en cualquier parte de lo que escribió: «es ana@ejemplo.com». */
const MAIL = /[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/i;
/** «no», «no tengo», «sin mail», «prefiero no». */
const DICE_QUE_NO = /^\s*(?:nop?|nada|ninguno|sin mail|paso|prefiero (?:que )?no)(?![\p{L}\p{N}])/iu;

export const flujoRetiroNoHabitual: DefinicionFlujo = {
  nombre: "retiro_no_habitual",
  pasoInicial: "residuo",
  lugarParaElMapa,

  /**
   * Primero los requisitos, siempre. Después, lo que escribió al pedirlo
   * cuenta: arranca en el primer dato que falta y no en el primero de la lista.
   */
  iniciar: (ctx, datos, entrante): Arranque => {
    const requisitos = decir(leerTexto(ctx.catalogo, "retiro_requisitos"), "nada");
    if (entrante === null || entrante.seleccion != null || textoEfectivo(entrante) === "") {
      return { tipo: "en", paso: "residuo", mensajes: [requisitos] };
    }
    const previo = leer(datos);
    const t = leerDeclarado(ctx, previo, sumarTurno(ctx, previo, entrante), entrante, null);
    switch (t.tipo) {
      case "avanzar":
        return {
          tipo: "en",
          paso: t.a,
          datos: t.datos ?? {},
          mensajes: [requisitos, ...(t.mensajes ?? [])],
        };
      // Ya se sabe que no se toma: los requisitos de un pedido que no va a haber
      // sólo confunden.
      case "abandonar":
        return {
          tipo: "terminar",
          mensajes: t.mensajes,
          efectos: [{ tipo: "cerrar_conversacion", motivo: t.motivo }],
        };
      default:
        return { tipo: "en", paso: "residuo", mensajes: [requisitos] };
    }
  },

  pasos: {
    residuo: {
      abrir: (ctx) => [preguntar(leerTexto(ctx.catalogo, "retiro_pedir_tipo"), opcionesCategoria(ctx))],
      procesar: pasoDeLoDeclarado("residuo"),
    },

    presentacion: {
      abrir: (ctx, datos) => [preguntaDePresentacion(ctx, leer(datos).categoria ?? "escombros")],
      procesar: pasoDeLoDeclarado("presentacion"),
    },

    cantidad: {
      abrir: (ctx, datos) => [preguntaDeCantidad(ctx, leer(datos))],
      procesar: pasoDeLoDeclarado("cantidad"),
    },

    // -----------------------------------------------------------------------
    foto: {
      abrir: (ctx) => [decir(leerTexto(ctx.catalogo, "retiro_pedir_foto"), "imagen")],
      maxIntentos: 4,
      procesar: (ctx, datos, entrante): Transicion => {
        const previo = leer(datos);
        const turno = sumarTurno(ctx, previo, entrante);
        // «En realidad son 12 bolsas» vale con foto o sin ella.
        const corregido = corrigeLoDeclarado(ctx, previo, textoEfectivo(entrante));

        if (!tieneImagen(entrante)) {
          if (corregido) return leerDeclarado(ctx, sinCantidad(previo), turno, entrante, "foto");
          return {
            tipo: "repetir",
            datos: turno,
            mensaje: decir(
              [...ecoDelLugar(turno).map((m) => m.texto), leerTexto(ctx.catalogo, "retiro_foto_faltante")].join(" "),
              "imagen",
            ),
          };
        }

        // UX decidida con el área: si la visión dice que la foto NO muestra
        // residuos, se pide otra UNA vez; a la segunda se acepta. «dudosa» y
        // «no_evaluada» avanzan siempre: repreguntar de más echa a un vecino
        // con un pedido legítimo.
        // Vaciar `retiro_foto_no_corresponde` desde el panel apaga la repregunta.
        const v = entrante.media!.veredicto ?? null;
        if (
          v?.veredicto === "no_corresponde" &&
          previo.fotoObjetada !== true &&
          tieneTexto(ctx.catalogo, "retiro_foto_no_corresponde")
        ) {
          return {
            tipo: "repetir",
            datos: { ...turno, fotoObjetada: true },
            mensaje: decir(
              interpolar(leerTexto(ctx.catalogo, "retiro_foto_no_corresponde"), {
                detalle: sinPuntoFinal(v.detalle) ?? "no llego a distinguir residuos en la imagen",
              }),
              "imagen",
            ),
          };
        }

        // La descarga NO se encola acá: va junto al ticket, en el cierre.
        // Encolarla en este turno creaba una carrera — el worker guardaba la
        // foto antes de que el ticket existiera, `registrarMediaGuardada`
        // actualizaba cero filas y `photo_url` quedaba null para siempre.
        const nuevos: DatosRetiro = { ...turno, ...datosDeLaFoto(entrante) };
        return corregido
          ? leerDeclarado(ctx, sinCantidad(previo), nuevos, entrante, "foto")
          : seguir(ctx, previo, nuevos, entrante);
      },
    },

    // -----------------------------------------------------------------------
    direccion: {
      // Si ya dijo dónde y el mapa no lo encontró, se le pide la ubicación.
      abrir: (ctx, datos) =>
        aperturaPorElMapa(ctx, leer(datos).memoriaUbicacion) ?? [
          decir(leerTexto(ctx.catalogo, "retiro_pedir_direccion"), "texto"),
        ],

      maxIntentos: INTENTOS_DE_UBICACION,
      aceptaUnNo: aceptaUnNoSiFaltaElMapa,

      procesar: (ctx, datos, entrante): Transicion => {
        const d = leer(datos);
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante);

        switch (paso.tipo) {
          case "falta":
            return {
              tipo: "repetir",
              datos: { memoriaUbicacion: paso.memoria },
              mensaje: paso.mensaje,
              sinContar: paso.sinContar === true,
            };
          // Otro municipio: no se carga (punto 13 de las correcciones del área).
          case "fuera_de_la_ciudad":
            return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
          case "sin_salida":
            return seguir(ctx, d, { sinLugar: true, memoriaUbicacion: paso.memoria }, entrante);
          case "ubicada": {
            const { texto, legible, aproximada, punto, sinVerificar } = paso.ubicacion;
            const lugar: Lugar = {
              texto,
              legible,
              aproximada,
              ...(punto ? { punto } : {}),
              ...(sinVerificar ? { sinVerificar } : {}),
            };
            const t = seguir(ctx, d, { lugar }, entrante);
            // Lo acaba de contestar: repetirle «anoté el lugar» no le dice nada.
            return t.tipo === "avanzar" ? { ...t, mensajes: [] } : t;
          }
        }
      },
    },

    // -----------------------------------------------------------------------
    // Sólo en el chat web y sólo si lo va a ver un asesor. Es opcional, así que
    // NUNCA puede costarle el pedido: a la segunda que no se entiende, se sigue
    // sin mail en vez de agotar los intentos y tirar la foto y la dirección.
    mail: {
      aceptaUnNo: true,
      abrir: (ctx) => [
        preguntar(textoOpcional(ctx.catalogo, "retiro_pedir_mail", PEDIR_MAIL) ?? PEDIR_MAIL, [SIN_MAIL]),
      ],
      procesar: (ctx, datos, entrante): Transicion => {
        const d = leer(datos);
        const dicho = entrante.texto ?? "";
        const mail = MAIL.exec(dicho)?.[0] ?? null;
        const noQuiere = entrante.seleccion === SIN_MAIL.id || DICE_QUE_NO.test(dicho);
        if (mail === null && !noQuiere && d.mailRepreguntado !== true) {
          return {
            tipo: "repetir",
            datos: { mailRepreguntado: true },
            mensaje: preguntar(textoConRespaldo(ctx.catalogo, "retiro_mail_no_valido", MAIL_NO_VALIDO), [SIN_MAIL]),
          };
        }
        return seguir(ctx, d, { email: mail }, entrante);
      },
    },
  },
};
