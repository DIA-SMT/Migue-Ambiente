/**
 * Dónde es: todo lo que alcanza para mandar una cuadrilla, no sólo calle y
 * altura.
 *
 * POR QUÉ EXISTE. El área lo pidió después de probar el bot (diciembre de 2026):
 *
 *   «Hay personas que viven en lugares que las calles no tienen nombre y
 *   altura; lo que se le suele pedir es la ubicación de Google Maps, para
 *   ubicarlos. Pasa seguido con la falta de recolección.»
 *
 * Y en la prueba se vio el resultado de no aceptarlo: una vecina mayor escribió
 * que su calle no tiene nombre, preguntó si podía mandar la ubicación de Google
 * Maps, y el bot le repitió tres veces «Necesito la dirección exacta: calle y
 * altura» hasta cerrar el pedido sin registrarlo.
 *
 * Lo que se acepta, del más preciso al menos:
 *
 *   coordenadas  el pin de Telegram o WhatsApp, el botón 📍 del chat web, o
 *                coordenadas pegadas a mano
 *   enlace       un enlace de Google Maps (de los cortos no se pueden sacar las
 *                coordenadas sin salir a internet, así que va el enlace tal cual)
 *   direccion    calle y altura, como siempre
 *   esquina      «9 de Julio y Matheu»
 *   referencia   cómo llegar, cuando no hay otra cosa: «barrio Oeste II,
 *                manzana C casa 14», o lo que el vecino describa después de
 *                decir que su calle no tiene nombre. Queda marcada aproximada.
 *
 * Todo es puro: entra el texto y la media del turno, más lo que quedó del turno
 * anterior, y sale qué se sabe y qué preguntar.
 */
import { normalizar } from "../texto.ts";
import type { Canal, MediaEntrante } from "../mensajeria.ts";
import {
  buscarDireccion,
  diceQueNoLaSabe,
  diceQueYaLaDio,
  formatearDireccion,
  interpretarDireccion,
  interpretarEsquina,
  preguntaPorDireccion,
  type DireccionInterpretada,
} from "./direccion.ts";

export type TipoUbicacion = "coordenadas" | "enlace" | "direccion" | "esquina" | "referencia";

export interface Ubicacion {
  readonly tipo: TipoUbicacion;
  /** Lo que va al campo dirección del ticket, en una línea. */
  readonly texto: string;
  /**
   * Cómo nombrarla frente al vecino: «9 de Julio y Matheu», «la ubicación que
   * me mandaste». Es lo que va en el `{direccion}` de una confirmación; un
   * enlace de 60 caracteres ahí no le dice nada a quien lo mandó.
   */
  readonly legible: string;
  /** La cuadrilla va a tener que confirmar con el vecino antes de salir. */
  readonly aproximada: boolean;
  /**
   * El punto en el mapa, cuando se sabe: viene con el pin o las coordenadas, o
   * lo agrega el flujo si el geocodificador ubicó la dirección. Sirve para
   * saber la zona de recolección (`zonas.ts`) y para el mapa del panel.
   */
  readonly punto?: { readonly lat: number; readonly lon: number } | null;
  /**
   * El mapa no lo encontró y el vecino no mandó su ubicación: se carga como lo
   * escribió. En el panel lleva la marca «sin verificar en el mapa».
   */
  readonly sinVerificar?: boolean;
}

const POR_PIN = "la ubicación que me mandaste";
const POR_DESCRIPCION = "el lugar que me describiste";

/**
 * Lo que un paso de ubicación recuerda entre turnos. Serializable: vive en
 * Redis dentro de los datos del flujo.
 */
export interface MemoriaUbicacion {
  /** Media dirección de un turno anterior: la calle sin altura, o al revés. */
  readonly calle?: string | null;
  readonly numero?: string | null;
  /** Ya se le explicó cómo mandar la ubicación: lo próximo que describa vale. */
  readonly pidioReferencia?: boolean;
  /** Cuántas veces dijo que no tiene dirección o preguntó cómo mandarla. */
  readonly ayudas?: number;
  /** Lo que fue diciendo mientras tanto, para el ticket o para el asesor. */
  readonly dichos?: readonly string[];
  /**
   * La dirección con altura redonda que se le rechazó («Jujuy 4000»). Si
   * contesta «entre Lavaisse y Asunción», se lee junto con ella: sin esto la
   * calle se perdía y quedaba una esquina sin calle.
   */
  readonly redonda?: string;
  /**
   * El lugar que escribió y el mapa no encontró. Mientras está acá, lo que se
   * le preguntó es si puede mandar la ubicación (ver `ubicacionEnFlujo.ts`).
   */
  readonly sinMapa?: LugarSinMapa;
  /** Cuántas veces se le pidió la ubicación porque el mapa no encontró el lugar. */
  readonly pedidosDelMapa?: number;
}

/** Un lugar que espera la ubicación del vecino. */
export interface LugarSinMapa {
  readonly tipo: TipoUbicacion;
  readonly texto: string;
  readonly legible: string;
  readonly aproximada: boolean;
  /** Por dónde escribe: cómo se manda la ubicación cambia con el canal. */
  readonly canal: Canal;
  /** Ya contestó algo que no era ni la ubicación ni un «no». */
  readonly insistida?: boolean;
}

export type Senal = "no_tiene" | "ya_la_dio" | "pregunta_como";

export interface LecturaUbicacion {
  readonly ubicacion: Ubicacion | null;
  /** Lo que hay que guardar para el turno siguiente si todavía no alcanza. */
  readonly memoria: MemoriaUbicacion;
  /** Qué dijo el vecino que no es un lugar, y cambia la repregunta. */
  readonly senal: Senal | null;
  /** El intento por calle y altura, para la repregunta clásica. */
  readonly direccion: DireccionInterpretada;
}

// ---------------------------------------------------------------------------
// Coordenadas y enlaces
// ---------------------------------------------------------------------------

function coordenadasValidas(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    // 0,0 es lo que manda un GPS que no tiene señal, y queda en el Atlántico.
    !(Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01)
  );
}

/**
 * La dirección escrita y, al lado, la ubicación que mandó: la cuadrilla lee la
 * calle y abre el mapa. El panel vuelve enlace la segunda parte.
 */
export function conUbicacionCompartida(escrita: string, compartida: string): string {
  return `${escrita} · ${compartida}`;
}

/** Lo que escribió, sin la ubicación compartida. Vacío si sólo mandó la ubicación. */
export function parteEscrita(direccion: string): string {
  return direccion.replace(/(?:^|\s*·\s*)Ubicación compartida:.*$/s, "").trim();
}

/**
 * La dirección guardada, como se le nombra al vecino: sin el enlace, sin el
 * «Esquina» ni el «Referencia del vecino:» que se agregan para el equipo.
 */
export function direccionParaElVecino(direccion: string): string {
  // Se cargó sin lugar: no pudo decirlo, y una persona lo está averiguando.
  if (direccion.trim() === "") return "un lugar que falta confirmar";
  const escrita = parteEscrita(direccion);
  if (escrita === "") return "la ubicación que mandaste";
  if (escrita.startsWith("Referencia del vecino:")) return "el lugar que describiste";
  return escrita.replace(/^Esquina\s+/, "");
}

/** El enlace que abre cualquier teléfono en el mapa, sin depender de la app. */
export function enlaceDeMapa(lat: number, lon: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/**
 * La referencia de una media de ubicación: «lat,lon» o «lat,lon,precisión».
 *
 * Telegram y WhatsApp mandan las dos primeras; el chat web suma la precisión
 * que da el navegador en metros, porque en una compu sin GPS la ubicación sale
 * de la red y puede errarle por kilómetros.
 */
export function leerPin(referencia: string): Ubicacion | null {
  const partes = referencia.split(",").map((p) => Number(p.trim()));
  if (partes.length < 2 || partes.length > 3) return null;
  const [lat, lon, precision] = partes as [number, number, number | undefined];
  if (!coordenadasValidas(lat, lon)) return null;

  const imprecisa = precision !== undefined && Number.isFinite(precision) && precision > 150;
  return {
    tipo: "coordenadas",
    texto:
      `Ubicación compartida: ${enlaceDeMapa(lat, lon)}` +
      (imprecisa ? ` (precisión aproximada: ${Math.round(precision!)} m)` : ""),
    legible: POR_PIN,
    aproximada: imprecisa,
    // Con una precisión de kilómetros el punto puede caer en la otra zona: se
    // guarda para el mapa, pero el flujo no lo usa para decidir la zona.
    punto: { lat, lon },
  };
}

/**
 * Enlaces de mapas: Google en todas sus formas, Apple, y el esquema geo:.
 *
 * El dominio se exige ENTERO y seguido de «/»: el enlace termina en el panel
 * como «Ver en el mapa», y lo abre alguien del equipo. Con un patrón laxo,
 * «maps.app.goo.gl.otrositio.com/…» habría pasado por un mapa de Google.
 */
const ENLACE_DE_MAPA =
  /(?:https?:\/\/)?(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(?:www\.|maps\.)?google\.(?:com(?:\.[a-z]{2})?|[a-z]{2})\/maps|maps\.google\.(?:com(?:\.[a-z]{2})?|[a-z]{2})\/|maps\.apple\.com\/)\S*|geo:-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?\S*/i;

/** Coordenadas dentro de un enlace: «@-26.83,-65.2», «q=-26.83,-65.2», «ll=…». */
const COORDENADAS_EN_ENLACE =
  /(?:@|[?&](?:q|ll|query|destination|daddr|center)=|geo:)(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i;

/** Coordenadas sueltas, como las copia la gente del mapa: «-26.8241, -65.2226». */
const COORDENADAS_SUELTAS = /(?<![\d.])(-?\d{1,2}\.\d{3,})\s*[,;]\s*(-?\d{1,3}\.\d{3,})(?![\d.])/;

export function leerEnlaceOCoordenadas(texto: string): Ubicacion | null {
  const enlace = ENLACE_DE_MAPA.exec(texto);
  if (enlace) {
    const url = enlace[0].replace(/[).,;]+$/, "");
    const c = COORDENADAS_EN_ENLACE.exec(url);
    if (c && coordenadasValidas(Number(c[1]), Number(c[2]))) {
      return {
        tipo: "coordenadas",
        texto: `Ubicación compartida: ${enlaceDeMapa(Number(c[1]), Number(c[2]))}`,
        legible: POR_PIN,
        aproximada: false,
        punto: { lat: Number(c[1]), lon: Number(c[2]) },
      };
    }
    // Un enlace corto (maps.app.goo.gl/…) no trae las coordenadas: hay que
    // abrirlo. No se lo sigue desde acá —sería salir a internet en medio de un
    // turno, con un enlace que escribió cualquiera—; se guarda tal cual y quien
    // lo abre es la persona del equipo, desde el panel.
    // Siempre https: el panel sólo vuelve enlace lo que va cifrado.
    const conProtocolo = url.startsWith("geo:") ? url : `https://${url.replace(/^https?:\/\//i, "")}`;
    return { tipo: "enlace", texto: `Ubicación compartida: ${conProtocolo}`, legible: POR_PIN, aproximada: false };
  }

  const suelta = COORDENADAS_SUELTAS.exec(texto);
  if (suelta && coordenadasValidas(Number(suelta[1]), Number(suelta[2]))) {
    return {
      tipo: "coordenadas",
      texto: `Ubicación compartida: ${enlaceDeMapa(Number(suelta[1]), Number(suelta[2]))}`,
      legible: POR_PIN,
      aproximada: false,
      punto: { lat: Number(suelta[1]), lon: Number(suelta[2]) },
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Lo que el vecino dice que no es un lugar
// ---------------------------------------------------------------------------

/**
 * «Mi calle no tiene nombre», «no sé mi domicilio». No es un fracaso del
 * vecino: es la situación que el área describió, y la respuesta es enseñarle
 * a mandar la ubicación.
 */
const NO_TIENE = [
  "no tiene nombre", "sin nombre", "no tiene numero", "no tiene altura",
  "sin altura", "no hay numero", "no hay nombre", "no tengo direccion",
  "no tengo numero", "no tengo domicilio", "no sabe su domicilio",
  "no sabe su direccion", "no se mi direccion", "no se mi domicilio",
  "no se la direccion", "no se donde", "no tiene direccion", "no tiene calle",
];

/** Pregunta u ofrece mandar la ubicación: «¿puedo pasarte la de Google Maps?». */
const HABLA_DE_UBICACION = [
  "maps", "google", "ubicacion", "gps", "mapa", "pin", "coordenadas",
  "localizacion", "link", "enlace",
];

function senalDe(texto: string): Senal | null {
  const norm = normalizar(texto);
  if (norm === "") return null;
  if (diceQueYaLaDio(texto)) return "ya_la_dio";
  const conEspacios = ` ${norm} `;
  if (HABLA_DE_UBICACION.some((p) => conEspacios.includes(` ${p} `))) return "pregunta_como";
  if (NO_TIENE.some((f) => conEspacios.includes(` ${f} `)) || diceQueNoLaSabe(texto)) {
    return "no_tiene";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Referencias
// ---------------------------------------------------------------------------

/**
 * Direcciones de barrio: manzana y casa, o manzana y lote. En muchos barrios de
 * Tucumán es LA dirección, y no tiene forma de calle y altura.
 */
const MANZANA = /\b(?:manzana|mza?\.?|mz\.?)\s*[a-z0-9]{1,4}\b/i;
const CASA_O_LOTE = /\b(?:casa|lote|lt\.?|block|monoblock|dpto\.?|depto\.?|departamento)\s*n?[°º]?\s*[a-z0-9]{1,4}\b/i;

function esReferenciaDeBarrio(texto: string): boolean {
  return MANZANA.test(texto) && CASA_O_LOTE.test(texto);
}

/**
 * ¿Esto describe cómo llegar? Sólo se pregunta DESPUÉS de que el vecino dijo
 * que no tiene dirección y el bot le pidió que describa: antes, cualquier frase
 * con tres palabras se habría tomado como un lugar.
 */
function esDescripcion(texto: string): boolean {
  const limpio = texto.trim();
  if (limpio.includes("?")) return false;
  const palabras = normalizar(limpio).split(" ").filter((p) => p.length >= 2);
  return palabras.length >= 3 && limpio.length >= 12;
}

// ---------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------

function porDireccion(d: DireccionInterpretada): Ubicacion {
  const texto = formatearDireccion(d);
  return { tipo: "direccion", texto, legible: texto, aproximada: false };
}

function porEsquina(cruce: string): Ubicacion {
  return { tipo: "esquina", texto: `Esquina ${cruce}`, legible: cruce, aproximada: false };
}

function porReferencia(texto: string): Ubicacion {
  return {
    tipo: "referencia",
    texto: `Referencia del vecino: ${texto.trim()}`,
    legible: POR_DESCRIPCION,
    aproximada: true,
  };
}

/**
 * Las oraciones de un mensaje. Se corta en el punto seguido de espacio, salvo
 * después de las abreviaturas que aparecen en nombres de calles: «Av. Mate de
 * Luna 1200» es una sola cosa.
 */
function oraciones(texto: string): string[] {
  return texto
    .split(
      /(?<!\b(?:av|avda|bv|gral|pje|psje|dr|ing|pte|pres|sto|sta|nro|esq|prof|cnel|tte|sgto|mons|lic|sr|sra|b°|bº))[.!?\n]+\s*/i,
    )
    .map((o) => o.trim())
    .filter((o) => o.length >= 3);
}

/**
 * Una esquina en cualquier parte del mensaje.
 *
 * Además de cada oración y cada segmento entre comas, se prueba lo que sigue a
 * «en» y a «esquina»: en «están tirando basura en la esquina de Lavalle y
 * Salta» el cruce está al final de la frase, y la frase entera no es un cruce.
 * Cada candidato pasa igual por `interpretarEsquina`, que exige que las dos
 * mitades parezcan nombres de calle.
 */
function buscarEsquina(texto: string): string | null {
  const trozos = [texto, ...oraciones(texto)];
  for (const o of oraciones(texto)) trozos.push(...o.split(/[,;]/).map((s) => s.trim()));

  const candidatos: string[] = [];
  for (const t of trozos) {
    candidatos.push(t);
    for (const m of t.matchAll(/\b(?:en|esquina|esq\.?)\s+/gi)) {
      candidatos.push(t.slice(m.index! + m[0].length));
    }
  }

  for (const c of candidatos) {
    if (c.length < 5) continue;
    const e = interpretarEsquina(c);
    if (e !== null) return e.texto;
  }
  return null;
}

/** Calle y altura en cualquier oración del mensaje. */
function buscarDireccionEnOraciones(texto: string): DireccionInterpretada {
  const entera = buscarDireccion(texto);
  if (entera.completa) return entera;
  for (const o of oraciones(texto)) {
    const d = buscarDireccion(o);
    if (d.completa) return d;
  }
  return entera;
}

/**
 * Lee dónde es, con lo que trae este turno y lo que quedó del anterior.
 *
 * Con la memoria vacía es la lectura del mensaje con el que el vecino ARRANCÓ
 * el trámite: ahí no hay nada que combinar ni se toma una descripción, porque
 * todavía nadie le preguntó dónde.
 */
export function leerUbicacion(
  turno: { readonly texto: string; readonly media?: MediaEntrante | null },
  previa: MemoriaUbicacion = {},
): LecturaUbicacion {
  const texto = turno.texto.trim();
  const dichos = texto === "" ? (previa.dichos ?? []) : [...(previa.dichos ?? []), texto].slice(-6);
  const base = { ...previa, dichos };
  const direccionVacia = interpretarDireccion("");

  const listo = (ubicacion: Ubicacion, direccion = direccionVacia): LecturaUbicacion => ({
    ubicacion,
    memoria: base,
    senal: null,
    direccion,
  });

  // 1 · El pin. Es lo más preciso que hay y no admite malas interpretaciones.
  if (turno.media?.tipo === "ubicacion") {
    const pin = leerPin(turno.media.referencia);
    if (pin !== null) return listo(pin);
  }
  if (texto === "") {
    return { ubicacion: null, memoria: base, senal: null, direccion: direccionVacia };
  }

  // 2 · Un enlace o coordenadas pegadas.
  const enlace = leerEnlaceOCoordenadas(texto);
  if (enlace !== null) return listo(enlace);

  // 3 · Calle y altura.
  const direccion = buscarDireccionEnOraciones(texto);
  if (direccion.completa) {
    return listo(porDireccion(direccion), direccion);
  }

  // 4 · La otra mitad de una dirección que empezó en el turno anterior.
  //     «1400» y después «9 de julio»: antes cada mitad se leía sola, el bot
  //     pedía la otra, y al tercer intento cerraba el pedido.
  const sola = interpretarDireccion(texto);
  if (previa.calle && sola.calle === null && sola.numero !== null) {
    const unida = interpretarDireccion(`${previa.calle} ${sola.numero}`);
    if (unida.completa) {
      return listo(porDireccion(unida), unida);
    }
  }
  if (previa.numero && sola.calle !== null && sola.numero === null) {
    const unida = interpretarDireccion(`${sola.calle} ${previa.numero}`);
    if (unida.completa) {
      return listo(porDireccion(unida), unida);
    }
  }
  //     «Lavalle» y después «esquina Salta» o «y Salta».
  const otraEsquina = /^(?:y|e|esq(?:uina|\.)?(?:\s+con)?|casi)\s+(.+)$/i.exec(texto);
  if (previa.calle && otraEsquina) {
    const e = interpretarEsquina(`${previa.calle} y ${otraEsquina[1]}`);
    if (e !== null) return listo(porEsquina(e.texto));
  }

  // 5 · Una esquina.
  const esquina = buscarEsquina(texto);
  if (esquina !== null) return listo(porEsquina(esquina));

  // 6 · Manzana y casa.
  if (esReferenciaDeBarrio(texto)) {
    return listo(porReferencia(texto));
  }

  // 7 · Nada todavía. ¿Qué dijo en lugar de un lugar?
  const senal = senalDe(texto);

  // Después de que se le explicó cómo mandar la ubicación, lo que describa
  // vale: mejor un ticket que la cuadrilla tiene que confirmar que un vecino
  // que se va sin poder hacer el pedido.
  if (senal === null && previa.pidioReferencia && esDescripcion(texto)) {
    return listo(porReferencia(texto));
  }

  const memoria: MemoriaUbicacion = {
    ...base,
    calle: sola.calle !== null && sola.numero === null ? sola.calle : (previa.calle ?? null),
    numero: sola.numero !== null && sola.calle === null ? sola.numero : (previa.numero ?? null),
    pidioReferencia: previa.pidioReferencia === true || senal === "no_tiene" || senal === "pregunta_como",
    ayudas: (previa.ayudas ?? 0) + (senal === "no_tiene" || senal === "pregunta_como" ? 1 : 0),
  };

  return { ubicacion: null, memoria, senal, direccion: sola };
}

/**
 * Dónde es, leído del mensaje con el que el vecino ARRANCÓ el trámite.
 *
 * Sin memoria previa, así que sólo sale lo inequívoco: un pin, un enlace, calle
 * y altura, una esquina, o manzana y casa. Una descripción suelta no, porque
 * todavía nadie le preguntó dónde.
 */
export function ubicacionDelPrimerMensaje(
  turno: { readonly texto: string; readonly media?: MediaEntrante | null },
): Ubicacion | null {
  return leerUbicacion(turno).ubicacion;
}

/**
 * El lugar que el vecino PRESENTÓ como lugar, en un mensaje que contestaba otra
 * cosa: un pin, un enlace, o lo que sigue a «en», «por», «sobre», «frente a» o
 * «esquina».
 *
 * Es para los pasos que no preguntan dónde y en los que el vecino describe
 * cosas con números. Cuando el bot pide la foto de la patente, «fue en Lamadrid
 * 550» dice dónde; «un Corsa 2008», no, aunque el lector lo pueda tomar por
 * calle y altura: no hay padrón de calles que los distinga.
 */
export function ubicacionNombrada(
  turno: { readonly texto: string; readonly media?: MediaEntrante | null },
): Ubicacion | null {
  const directa = leerUbicacion(turno).ubicacion;
  if (directa !== null && (directa.tipo === "coordenadas" || directa.tipo === "enlace")) return directa;
  const texto = turno.texto.trim();
  for (const m of texto.matchAll(/\b(?:en|por|sobre|frente\s+al?|esquina(?:\s+de)?)\s+/gi)) {
    const resto = texto.slice(m.index! + m[0].length);
    const leida = leerUbicacion({ texto: resto, media: null }).ubicacion;
    if (leida !== null) return leida;
  }
  return null;
}

/**
 * El lugar dentro de un mensaje que cuenta otra cosa, como el pedido de un
 * retiro: calle y altura en cualquier parte, un pin, un enlace, o un lugar
 * presentado como lugar (`ubicacionNombrada`).
 *
 * Una esquina suelta no: «ropero y cama» tiene la forma de un cruce, y el
 * lector no tiene un padrón de calles para saber que no lo es. Una esquina
 * cuenta si viene presentada: «en 9 de Julio y Matheu».
 */
export function ubicacionEnUnRelato(
  turno: { readonly texto: string; readonly media?: MediaEntrante | null },
): Ubicacion | null {
  const leida = leerUbicacion(turno).ubicacion;
  if (leida !== null && (leida.tipo === "direccion" || leida.tipo === "coordenadas" || leida.tipo === "enlace")) {
    return leida;
  }
  return ubicacionNombrada(turno);
}

// ---------------------------------------------------------------------------
// Qué preguntar
// ---------------------------------------------------------------------------

/** Cómo se manda la ubicación en cada canal. Es del canal, no del área. */
export function comoMandarLaUbicacion(canal: Canal): string {
  switch (canal) {
    case "web":
      return "tocá el botón 📍 que está al lado del clip y aceptá compartir la ubicación (si estás en el lugar), o pegá acá el enlace de Google Maps.";
    case "whatsapp":
      return "tocá el clip 📎 (o el +), elegí «Ubicación» y mandá tu ubicación actual, o pegá acá el enlace de Google Maps.";
    case "telegram":
      return "tocá el clip 📎, elegí «Ubicación» y mandá tu ubicación actual (o mové el mapa hasta el lugar), o pegá acá el enlace de Google Maps.";
  }
}

/**
 * El respaldo de `ubicacion_sin_direccion`, por si el área vacía el texto. Con
 * la misma forma que le dio la migración 048 en la base.
 */
export const SIN_DIRECCION_POR_DEFECTO =
  "No hay problema.\n\n📍 Mandame la ubicación del lugar: {como}\n\n🧭 Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.";

/**
 * La repregunta cuando todavía no se sabe dónde. UNA pregunta, como pide el
 * QA, y la que corresponde a lo que el vecino acaba de decir.
 *
 * `sinDireccion` es el texto que el área puede editar para el caso de quien no
 * tiene dirección; trae el marcador `{como}`, que se completa según el canal.
 */
export function pedirUbicacion(
  lectura: LecturaUbicacion,
  canal: Canal,
  sinDireccion: string = SIN_DIRECCION_POR_DEFECTO,
): string {
  if (lectura.senal === "no_tiene" || lectura.senal === "pregunta_como") {
    const como = comoMandarLaUbicacion(canal);
    const texto = sinDireccion.includes("{como}")
      ? sinDireccion.replace("{como}", como)
      : `${sinDireccion} Para mandar la ubicación, ${como}`;
    return lectura.senal === "pregunta_como" ? texto.replace(/^No hay problema\.\s*/, "¡Sí, claro! ") : texto;
  }
  if (lectura.senal === "ya_la_dio") {
    return "Perdón, en este pedido no me quedó guardada. ¿Me la pasás de nuevo? Calle y altura, una esquina, o la ubicación de Google Maps.";
  }
  if (lectura.memoria.calle && !lectura.memoria.numero) {
    return `Me falta la altura de ${lectura.memoria.calle}. ¿A qué número queda? Si no sabés, decime con qué calle hace esquina.`;
  }
  if (lectura.memoria.numero && !lectura.memoria.calle) {
    return `Me falta el nombre de la calle del ${lectura.memoria.numero}. ¿Cuál es?`;
  }
  if (lectura.memoria.pidioReferencia) {
    return `Todavía no sé dónde es. Podés mandarme la ubicación (${comoMandarLaUbicacion(canal)}) o contarme el barrio y algo que esté cerca.`;
  }
  return (
    preguntaPorDireccion(lectura.direccion) ??
    "Necesito la dirección: calle y altura (por ejemplo, Lavalle al 500) o una esquina (9 de Julio y Matheu)."
  ).concat(" Si la calle no tiene nombre, mandame la ubicación de Google Maps.");
}
