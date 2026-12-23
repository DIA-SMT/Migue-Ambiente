/**
 * Interpretación de direcciones escritas por el vecino.
 *
 * Esto tiene que aguantar cómo escribe la gente de verdad: «Lavalle al 500»,
 * «Muñecas 200 entre Salta y Corrientes», «25 de Mayo 300», «vivo en 9 de
 * Julio y Matheu».
 *
 * La spec descartaba la ubicación por GPS —«para evitar errores de precisión,
 * el usuario debe escribirla»— y el área la pidió de vuelta en diciembre de
 * 2026: hay barrios donde las calles no tienen nombre ni altura, y lo que el
 * equipo les pide en esos casos es la ubicación de Google Maps. Los pines y los
 * enlaces se leen en `ubicacion.ts`; acá queda lo que se ESCRIBE.
 *
 * No valida contra un padrón de calles: no tenemos ese dato. Sólo verifica que
 * la dirección tenga la forma mínima que una cuadrilla necesita para salir —
 * calle y altura— y que no sea una frase suelta.
 */
import { normalizar } from "../texto.ts";
import { dondeDiceCuando } from "./cuando.ts";

export interface DireccionInterpretada {
  readonly calle: string | null;
  /** Cadena y no número: existen «1200 bis», «s/n», «450 A». */
  readonly numero: string | null;
  readonly entreCalles: string | null;
  readonly referencia: string | null;
  /** Tiene lo mínimo para que una cuadrilla la encuentre. */
  readonly completa: boolean;
  readonly textoOriginal: string;
}

const SIN_DATO: Omit<DireccionInterpretada, "textoOriginal"> = {
  calle: null,
  numero: null,
  entreCalles: null,
  referencia: null,
  completa: false,
};

/** Palabras que anteceden a la altura sin ser parte del nombre de la calle. */
const ANTES_DEL_NUMERO = new Set(["al", "nro", "nro.", "n", "no", "numero", "altura", "esq", "esquina"]);

/** Prefijos de vía que no aportan al nombre pero conviene conservar. */
const PREFIJOS_VIA = new Set(["av", "avda", "avenida", "calle", "pasaje", "psje", "bv", "boulevard"]);

/** Marcas de que lo que sigue es una referencia y no parte de la dirección. */
const MARCAS_REFERENCIA = ["entre", "e/", "casi", "frente a", "altura de", "barrio", "b°", "bº"];

function esNumeroDeCalle(token: string): boolean {
  // Hasta 5 dígitos, con sufijo opcional: 500, 1200, 450A, 12bis
  return /^\d{1,5}(\s?(bis|[a-z]))?$/i.test(token);
}

/**
 * Sustantivos que, cuando siguen a un número, lo convierten en una cantidad y
 * no en una altura.
 *
 * El rol de un número lo define lo que va DESPUÉS, no sólo lo que va antes.
 * Sin esta lista, «Escuela Normal, 30 alumnos» se leía como la dirección
 * «Escuela Normal 30» y registraba la solicitud sin pedir el domicilio.
 */
const SUSTANTIVOS_CONTADOS = new Set([
  "alumnos", "alumno", "chicos", "chicas", "estudiantes", "ninos", "ninas",
  "personas", "bolsas", "bolsa", "bolsones", "dias", "dia", "semanas", "semana",
  "meses", "mes", "anos", "kg", "kilos", "kilogramos", "metros", "metro", "m3",
  "cuadras", "cuadra", "horas", "hora", "unidades", "tarimas", "sillas",
]);

/**
 * Separa la parte «entre X y Y» del resto.
 *
 * Se hace primero porque los nombres de las calles cruzadas pueden contener
 * números («entre 24 de Septiembre y Muñecas») y confundirían la búsqueda de
 * la altura.
 */
function separarEntreCalles(texto: string): { principal: string; entre: string | null } {
  // Se busca sobre el texto ORIGINAL, no el normalizado: normalizar convierte
  // "e/" en "e " y destruye la marca. "entre" no lleva tilde, así que buscar
  // en el original no pierde nada y evita hacer aritmética de índices entre
  // dos cadenas de largo distinto.
  // Exige algo ANTES de la marca: «Entre Ríos 300» es una calle de Tucumán, y
  // con `^` como alternativa se leía como «entre las calles Ríos 300».
  const patron = /[\s,;](?:entre|e\/)\s*/i;
  const m = patron.exec(texto);
  if (m?.index === undefined) return { principal: texto, entre: null };

  return {
    principal: texto.slice(0, m.index).trim().replace(/[,;]$/, ""),
    entre: texto.slice(m.index + m[0].length).trim() || null,
  };
}

/**
 * Marcas de que la dirección ya terminó y lo que sigue es otra cosa.
 *
 * Hacen falta porque en el flujo B el vecino escribe todo junto: «Lavalle 500,
 * hace 3 días que no pasan». Sin cortar acá, la búsqueda de la altura se
 * quedaba con el 3 de los días y la dirección terminaba siendo
 * «Lavalle 500 hace 3».
 */
/** Cortan la dirección y lo que sigue SE CONSERVA como referencia útil. */
const FIN_CON_REFERENCIA = [",", ";", "("];

/**
 * Cortan la dirección y lo que sigue SE DESCARTA.
 *
 * Son cláusulas temporales o causales del reclamo, no datos del domicilio.
 * Conservarlas como «referencia» hacía que el ticket guardara
 * «Lavalle 500, hace 3 dias que no pasan» en el campo dirección.
 */
const FIN_A_DESCARTAR = [" hace ", " desde ", " porque ", " y no ", " que no ", " ya que "];

/**
 * Palabras que nunca aparecen en el nombre de una calle.
 *
 * Sin este filtro, «no pasa el camion hace 3 dias» se leía como calle
 * «no pasa el camion hace» y altura 3 — y generaba un ticket con una dirección
 * a la que no se puede mandar una cuadrilla.
 */
const NO_ES_CALLE = new Set([
  // Vocabulario del reclamo
  "no", "pasa", "pasan", "paso", "pasaron", "tengo", "tenemos", "necesito",
  "quiero", "hay", "esta", "estan", "camion", "basura", "residuos", "bolsa",
  "bolsas", "recolector", "reclamo", "queja", "servicio", "vino", "vienen",
  // Etiquetas de datos de contacto. Sin estas, el segmento «tel 381 4440012»
  // de un mensaje con varios datos se leía como calle «tel», altura 381 — y
  // ganaba sobre la dirección real, que venía en un segmento posterior.
  "tel", "telefono", "tel.", "cel", "celular", "cel.", "whatsapp", "wsp",
  "contacto", "mail", "email", "dni", "nombre", "soy", "llamar", "alumnos",
  // Conjunciones y adverbios con los que arranca una queja. Sin esto,
  // «hace 3 dias que no pasan» se leía como la calle «hace 3 dias» y el bot
  // contestaba «Me falta la altura de hace 3 dias. ¿A qué número queda?».
  "hace", "desde", "que", "porque", "cuando", "vecino", "vecina",
  // Saludos y muletillas. Mismo síntoma con «hola»: no hay forma de distinguir
  // «Lavalle» de «hola» sin un padrón de calles, que no tenemos; esta lista
  // cubre lo que la gente escribe de verdad.
  "hola", "buenas", "buenos", "buen", "che", "chau", "gracias", "ok", "dale",
  "listo", "bueno", "perdon", "disculpa", "consulta",
  // Lo que se cuenta en el reclamo por alguien que tira basura: el vehículo, su
  // marca, la patente y cuándo pasó. Sin esto «un Fiat 147», «Peugeot 208»,
  // «una Hilux patente AE 456» o «ayer a las 20» se leían como calle y altura,
  // y el reclamo quedaba registrado en un lugar que no existe (lo vimos al
  // probarlo, en diciembre de 2026). Los colores no van: «Blanco Encalada» es
  // una calle.
  "un", "una", "unos", "unas",
  "auto", "autos", "camioneta", "camionetas", "camiones", "moto", "motos",
  "carro", "carros", "carreta", "carretas", "vehiculo", "vehiculos",
  "patente", "flete", "fletes", "utilitario", "modelo",
  "fiat", "ford", "chevrolet", "peugeot", "renault", "toyota", "volkswagen",
  "vw", "citroen", "nissan", "hilux", "amarok", "kangoo", "berlingo",
  "ayer", "anoche", "anteayer", "hoy", "recien",
  "tiro", "tiraron", "tirando", "arroja", "arrojan", "arrojo", "arrojando",
  "escombros", "escombro",
  // «la camioneta de la casa 5» no es la calle «la casa». Manzana y casa se
  // siguen leyendo: eso lo resuelve `esReferenciaDeBarrio`, no esta lista.
  "casa",
]);

/**
 * Frases enteras que quedan delante de un número sin ser una calle: «a las 20»
 * es una hora. Ni «a» ni «las» se pueden prohibir solas: «Las Heras» es una
 * calle.
 */
const NO_ES_CALLE_ENTERA = new Set(["a las", "a la", "las", "la"]);

/**
 * Corta el texto donde la dirección deja de ser dirección.
 *
 * La coma sólo corta si lo que quedó ANTES ya tiene un número. Así
 * «Lavalle 500, hace 3 días» corta bien, y «Lavalle, 500» —donde la coma
 * separa la calle de la altura— no se parte por la mitad.
 */
function separarReferencia(texto: string): { principal: string; referencia: string | null } {
  let corte = -1;
  let conservar = false;

  const evaluar = (marcas: readonly string[], seConserva: boolean) => {
    for (const marca of marcas) {
      const idx = texto.toLowerCase().indexOf(marca);
      if (idx <= 0) continue;
      // Sin altura todavía, cortar destruiría la dirección: «Lavalle, 500».
      if (!/\d/.test(texto.slice(0, idx))) continue;
      if (corte === -1 || idx < corte) {
        corte = idx;
        conservar = seConserva;
      }
    }
  };

  evaluar(FIN_CON_REFERENCIA, true);
  evaluar(FIN_A_DESCARTAR, false);

  // «Lamadrid 550, ayer a la noche»: cuándo pasó no es parte de la dirección.
  const cuando = dondeDiceCuando(texto);
  if (cuando > 0 && /\d/.test(texto.slice(0, cuando)) && (corte === -1 || cuando <= corte)) {
    corte = cuando;
    conservar = false;
  }

  if (corte === -1) return { principal: texto, referencia: null };

  const cola = texto.slice(corte).replace(/^[,;\s]+/, "").trim();

  // Aunque el corte lo haya hecho una coma, la cola se descarta si ES una
  // cláusula del reclamo: en «Lavalle 500, hace 3 días que no pasan» la coma
  // aparece antes del «hace», así que sin este chequeo la cola se conservaba
  // como referencia y terminaba dentro del campo dirección del ticket.
  const colaEsClausula = FIN_A_DESCARTAR.some((m) => normalizar(cola).startsWith(m.trim()));

  return {
    principal: texto.slice(0, corte).trim().replace(/[,;]$/, ""),
    referencia:
      conservar && !colaEsClausula && !esUnaCantidad(cola) && !esLaQueja(cola) && cola !== "" ? cola : null,
  };
}

/**
 * Palabras de la queja que no aparecen en una seña del lugar. Lo que sigue a la
 * coma se conserva porque suele ayudar a la cuadrilla («Lavalle 523, frente a
 * la plaza»), pero hasta el 21/12/2026 «Lavalle 523, el recolector no pasó»
 * también se guardaba entero como dirección.
 *
 * Sólo se descarta lo que es seguro: ante la duda la seña se queda, porque
 * perder «casa de rejas verdes» le cuesta más a la cuadrilla que leer una queja
 * de más. Por eso no están «pasado» ni «pasando» («pasando el puente» es una
 * seña), ni «no» suelto («no tiene número» también lo es).
 */
const PALABRAS_DE_LA_QUEJA = new Set([
  "recolector", "recolectores", "recoleccion", "basurero", "basureros",
  "pasan", "pasaron", "pasaba", "pasaban", "vino", "vinieron",
  "levantan", "levantaron", "retiran", "retiraron", "recogen", "recogieron",
  "tiran", "tiraron", "arrojan", "arrojaron",
  "reclamo", "reclame", "reclamamos", "queja",
]);

/**
 * Las que sólo son de la queja con el «no» delante: «paso» solo puede ser
 * «paso a nivel», y «viene» puede ser «la casa que viene después del kiosco».
 */
const FRASES_DE_LA_QUEJA = ["no pasa", "no paso", "no viene", "no vienen"];

/** ¿Lo que sigue a la coma es la queja del vecino y no una seña del lugar? */
function esLaQueja(cola: string): boolean {
  const norm = normalizar(cola);
  if (norm.split(/\s+/).some((p) => PALABRAS_DE_LA_QUEJA.has(p))) return true;
  if (FRASES_DE_LA_QUEJA.some((f) => contieneFrase(norm, f))) return true;
  return DIA_CON_ARTICULO.test(norm);
}

/**
 * ¿La cola es lo que hay que retirar, y no una seña del lugar? En el epígrafe
 * de una foto, «Lamadrid 550, son 4 bolsas de escombros», la cantidad
 * terminaba en el campo dirección del ticket, y en «Anoté el lugar: …».
 */
function esUnaCantidad(cola: string): boolean {
  const palabras = normalizar(cola).split(/\s+/);
  if (palabras[0] === "son") return true;
  return palabras.some((p, i) => /^\d+$/.test(p) && SUSTANTIVOS_CONTADOS.has(palabras[i + 1] ?? ""));
}

/**
 * Frases con las que el vecino dice que NO sabe la dirección.
 *
 * Sin este filtro, «no se la direccion» se tomaba como nombre de calle y el
 * bot repreguntaba «Me falta la altura de no se la direccion», que además de
 * absurdo hace que el vecino piense que el bot no lo entendió.
 */
const NO_SABE = ["no se", "no lo se", "no tengo", "ni idea", "no me acuerdo", "desconozco"];

/**
 * Frases con las que el vecino dice que la dirección YA la dio.
 *
 * Lo vio el área probando: el vecino había pasado su dirección en el trámite
 * anterior, el bot se la volvió a pedir, contestó «ya te la pase» y Migue le
 * preguntó «Me falta la altura de ya te la pase». No es una calle: es una queja,
 * y quien la contesta es `ubicacion.ts`.
 */
const YA_LA_DIO = [
  "ya te la", "ya te lo", "ya la pase", "ya lo pase", "ya te dije", "ya te pase",
  "te la pase", "te la di", "ya la di", "ya la mande", "te la mande", "ya te escribi",
  "la misma", "la de antes", "la que te dije", "la que te pase", "ya lo dije", "ya la dije",
];

/** ¿El vecino dice que la dirección ya la había dado? */
export function diceQueYaLaDio(texto: string): boolean {
  const norm = normalizar(texto);
  return norm !== "" && YA_LA_DIO.some((f) => contieneFrase(norm, f));
}

/** ¿El vecino dice que no sabe la dirección? */
export function diceQueNoLaSabe(texto: string): boolean {
  const norm = normalizar(texto);
  return norm !== "" && NO_SABE.some((f) => contieneFrase(norm, f));
}

/** La frase como palabras enteras: «no se» no tiene que encontrarse en «no seas». */
function contieneFrase(norm: string, frase: string): boolean {
  return ` ${norm} `.includes(` ${frase} `);
}

/**
 * Lo que la gente escribe ANTES de la dirección.
 *
 * «vivo en Lavalle 500» se leía como la calle «vivo en Lavalle», y el ticket
 * quedaba con eso. Se quitan sólo al principio y de a una, hasta que no quede
 * ninguna: «hola, mi dirección es Lavalle 500» pierde las dos.
 *
 * El «es» suelto es lo que se escribe al corregirla —«es Lavalle 532», «la
 * correcta es Lavalle 532»—, y hasta el 23/12/2026 quedaba adentro de la calle:
 * «es Lavalle» no está en ningún mapa.
 */
const PREAMBULO =
  /^(?:(?:yo\s+)?vivo\s+en|estoy\s+en|queda\s+en|es\s+en|est[aá]\s+en|mi\s+(?:direcci[oó]n|domicilio|casa)\s+(?:es|queda\s+en|est[aá]\s+en)|(?:la\s+|el\s+)?(?:direcci[oó]n\s+|domicilio\s+|calle\s+)?(?:correct[ao]\s+|nuev[ao]\s+|buen[ao]\s+)?(?:es|era|ser[ií]a)|direcci[oó]n|domicilio|en)\s*:?\s+/i;

/**
 * Lo que queda antes de un «en» suelto, si son una a tres palabras sin
 * números: «ivo en 9 de Julio y Matheu» —un «vivo» al que le faltó la v, que
 * terminó en un ticket como la calle «ivo en 9 de Julio»—, «che vivo en Lavalle
 * 500», «la basura está en Salta 300». Ninguna calle lleva «en» como palabra
 * suelta («Entre Ríos» no la lleva), y con un número antes —«Lavalle 500 en el
 * barrio Sur»— la dirección ya empezó y no se toca.
 */
const ANTES_DE_UN_EN = /^(?:[^\s\d]+\s+){1,3}?en\s+(?=\S)/i;

/** Comillas, signos y guiones con los que arranca un texto pegado. */
const BORDE_SUELTO_INICIO = /^[\s«»"“”'‘’¿¡\-–—•*]+/;
const BORDE_SUELTO_FIN = /[\s«»"“”'‘’]+$/;

export function sinPreambulo(texto: string): string {
  let resto = texto.replace(BORDE_SUELTO_INICIO, "").replace(BORDE_SUELTO_FIN, "").trim();
  for (let i = 0; i < 4; i++) {
    let siguiente = resto.replace(PREAMBULO, "");
    if (siguiente === resto) siguiente = resto.replace(ANTES_DE_UN_EN, "");
    if (siguiente === resto) break;
    resto = siguiente.trim();
  }
  return resto;
}

/** Los meses: «9 de Julio», «25 de Mayo», «24 de Septiembre» son calles. */
const MESES = new Set([
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "setiembre", "octubre", "noviembre", "diciembre",
]);

export function interpretarDireccion(texto: string): DireccionInterpretada {
  if (!texto || normalizar(texto) === "") {
    return { ...SIN_DATO, textoOriginal: texto };
  }

  const norm = normalizar(texto);
  if (NO_SABE.some((f) => norm.includes(f)) || diceQueYaLaDio(texto)) {
    return { ...SIN_DATO, textoOriginal: texto };
  }

  const { principal: sinEntre, entre } = separarEntreCalles(sinPreambulo(texto));
  const { principal, referencia: referenciaDeCorte } = separarReferencia(sinEntre);

  // «sin número» y «s/n» son respuestas válidas: hay terrenos sin altura.
  const normPrincipal = normalizar(principal);
  const sinNumeroExplicito = /(^|\s)(s\s?n|sin numero|sin altura)(\s|$)/.test(normPrincipal);

  const tokens = principal.split(/[\s,]+/).filter(Boolean);

  // La altura es el ÚLTIMO número de la parte principal. Esto es lo que hace
  // que «25 de Mayo 300» se lea como calle «25 de Mayo» y altura 300, en vez
  // de tomar el 25 como altura.
  let indiceNumero = -1;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (!esNumeroDeCalle(tokens[i]!)) continue;
    // Un número seguido de un sustantivo contable es una cantidad, no una
    // altura: se descarta y se sigue buscando hacia atrás.
    const siguiente = tokens[i + 1];
    if (siguiente !== undefined && SUSTANTIVOS_CONTADOS.has(normalizar(siguiente))) continue;
    // Y seguido de «de» es parte del nombre: «9 de Julio», «25 de Mayo». Antes
    // «9 de julio», escrito solo, se leía como altura 9 de una calle sin nombre
    // y el bot preguntaba «Me falta el nombre de la calle» al vecino que
    // acababa de dárselo.
    if (siguiente !== undefined && normalizar(siguiente) === "de") continue;
    indiceNumero = i;
    break;
  }

  let numero: string | null = null;
  let tokensCalle: string[] = tokens;
  let esquinaDeLaAltura: string | null = null;

  if (indiceNumero >= 0) {
    numero = tokens[indiceNumero]!;
    // Un sufijo suelto tipo «bis» o «A» que quedó como token aparte
    let resto = tokens.slice(indiceNumero + 1);
    // «y» y «e» no: son el conector de una esquina («1400 y Matheu»). Ni la «a»
    // de «523 a la vuelta de la plaza», que no es la puerta A.
    const esUnaSena = /^a$/i.test(resto[0] ?? "") && /^(la|las|los|una?|\d+)$/i.test(resto[1] ?? "");
    if (resto[0] && /^(bis|[a-z])$/i.test(resto[0]) && !/^[ye]$/i.test(resto[0]) && !esUnaSena) {
      numero = `${numero} ${resto[0]}`;
      resto = resto.slice(1);
    }
    // «9 de Julio 1400 y Matheu»: la esquina después de la altura se perdía, y
    // es justo lo que ayuda a la cuadrilla a encontrar la casa.
    //
    // Pero después de la «y» también sigue la queja: «vivo en Lavalle 523 y el
    // recolector no pasó» se guardaba como «Lavalle 523, esquina el recolector
    // no pasó», y eso llegaba al ticket. Lo que sigue tiene que pasar la misma
    // prueba que la segunda calle de una esquina suelta; si no la pasa, es
    // parte del relato y no de la dirección.
    const conector = resto[0] ? normalizar(resto[0]).replace(/\.$/, "") : "";
    if (resto.length >= 2 && (conector === "y" || conector === "esq" || conector === "esquina")) {
      const segunda = segundaCalleDeLaEsquina(resto.slice(1).join(" "));
      if (segunda !== null) esquinaDeLaAltura = `esquina ${segunda}`;
    }
    tokensCalle = tokens.slice(0, indiceNumero);
  } else if (sinNumeroExplicito) {
    numero = "s/n";
    tokensCalle = tokens.filter((t) => !/^(s\/?n|sin|numero|altura)$/i.test(t));
  }

  // Sacar los conectores que anteceden a la altura sin ser parte del nombre.
  while (tokensCalle.length > 0) {
    const ultimo = normalizar(tokensCalle[tokensCalle.length - 1]!);
    if (ANTES_DEL_NUMERO.has(ultimo)) tokensCalle.pop();
    else break;
  }

  const calle = tokensCalle.join(" ").replace(/[,;.]$/, "").trim() || null;

  // Tres condiciones para aceptar algo como nombre de calle:
  //
  // 1. Al menos una palabra que no sea sólo prefijo de vía: «Av. 500» no es
  //    una dirección, «Av. Sarmiento 500» sí.
  // 2. Ninguna palabra del vocabulario del reclamo: sin esto, «no pasa el
  //    camion hace 3 dias» generaba un ticket con calle «no pasa el camion
  //    hace» y altura 3, y una cuadrilla no puede salir a eso.
  // 3. Un techo de palabras. Los nombres largos existen («Av. Presidente
  //    Roque Sáenz Peña» son cinco), pero una frase entera nunca es una calle.
  const palabrasCalle = calle === null ? [] : calle.split(/\s+/).map((p) => normalizar(p));
  const calleUtil =
    calle !== null &&
    palabrasCalle.length <= 5 &&
    palabrasCalle.some((p) => !PREFIJOS_VIA.has(p) && p.length >= 3) &&
    !palabrasCalle.some((p) => NO_ES_CALLE.has(p)) &&
    !NO_ES_CALLE_ENTERA.has(palabrasCalle.join(" "));

  const referencias = [esquinaDeLaAltura, referenciaDeCorte].filter(
    (r): r is string => r !== null && r !== "",
  );

  return {
    calle: calleUtil ? calle : null,
    numero,
    entreCalles: entre,
    referencia: referencias.length > 0 ? referencias.join(", ") : null,
    completa: calleUtil && numero !== null,
    textoOriginal: texto,
  };
}

// ---------------------------------------------------------------------------
// Esquinas
// ---------------------------------------------------------------------------

export interface EsquinaInterpretada {
  readonly calle1: string;
  readonly calle2: string;
  /** Lista para el ticket: «9 de Julio y Matheu». */
  readonly texto: string;
}

/**
 * Palabras que no aparecen en el nombre de una calle y sí en lo que el vecino
 * cuenta. Se suman a `NO_ES_CALLE` sólo para las esquinas: la «y» parte
 * cualquier frase en dos, y «tiran escombros y basura» no es un cruce.
 */
const NO_ES_CALLE_EN_ESQUINA = new Set([
  "escombros", "escombro", "ramas", "poda", "muebles", "colchon", "colchones",
  "tierra", "vereda", "terreno", "baldio", "canal", "tiran", "tira", "dejan",
  "volcadero", "basural", "mugre", "olor", "ratas", "perros", "humo", "quema",
  "plaza", "esquina", "casa", "aca", "ahi", "alli", "donde", "mi", "su",
  "nombre", "altura", "numero", "sin", "calle", "maps", "google", "ubicacion",
  "barrio", "villa", "zona", "cuadra", "frente", "lado", "atras", "cerca",
  // Lo que se escribe en un pedido de EDUCÁ: «responsable Ana y Pedro» no es un
  // cruce, ni «Escuela Normal y Colegio Nacional».
  "responsable", "docente", "director", "directora", "profesor", "profesora",
  "profe", "seno", "maestra", "maestro", "escuela", "colegio", "jardin",
  "instituto", "grado", "curso", "taller", "charla", "chicos", "ninos",
  // Verbos y nexos de una frase, no de un nombre: «ivo en 9 de Julio» no es
  // una calle aunque el preámbulo no se haya podido quitar.
  "en", "vivo", "vive", "estoy", "queda", "hay", "hace", "desde", "que", "es",
  // Lo que se pide retirar: «ropero y cama» o «heladera y lavarropas» no son
  // un cruce de calles.
  "heladera", "heladeras", "lavarropas", "ropero", "roperos", "cama", "camas",
  "sillon", "sillones", "mesa", "mesas", "silla", "sillas", "placard",
  "televisor", "tele", "computadora", "computadoras", "monitor", "escritorio",
  "puerta", "puertas", "ventana", "ventanas", "inodoro", "termotanque",
  "calefon", "cocina", "microondas", "retiro", "retirar",
  // Lo que sigue a «y» cuando el vecino ya dio la altura y sigue contando:
  // «Lavalle 523 y todavía no pasó», «… y la municipalidad no viene».
  "todavia", "nunca", "siempre", "tampoco", "recolectores", "basurero",
  "basureros", "municipalidad", "municipio", "muni",
]);

/**
 * «el domingo», «los sábados»: un día, no una calle. Se mira con el artículo
 * porque hay nombres propios que empiezan con un día («Domingo …»).
 */
const DIA_CON_ARTICULO =
  /(?:^|\s)(?:el|los|este|cada)\s+(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)(?:\s|$)/;

/** El conector entre las dos calles de un cruce. */
const CONECTOR_ESQUINA = /\s+(?:y|e|esq\.?|esquina(?:\s+con)?|casi(?:\s+esquina)?)\s+/i;

/**
 * Donde termina el nombre de la segunda calle y sigue la queja, o una seña:
 * en «Matheu frente a la plaza» la calle es «Matheu».
 */
const FIN_DE_LA_SEGUNDA_CALLE =
  /[,;.!?(]|\s(?=(?:hace|desde|porque|que|donde|hay|tiran|tira|dejan|para|con|cuando|y|e|no|ya|estan|esta|frente|enfrente)\s)|\s(?=(?:ayer|anoche|anteayer|hoy|reci[eé]n)(?:[\s,.;]|$))|\s(?=a\s+(?:las?\s+\d|la\s+(?:ma[ñn]ana|tarde|noche|madrugada|siesta)))/i;

/**
 * La segunda calle de un cruce, sacada de lo que sigue al conector, o null si
 * lo que sigue no es una calle. La usan las esquinas sueltas («9 de Julio y
 * Matheu») y la esquina que se agrega después de una altura («Lavalle 523 y
 * Salta»), para que las dos acepten y rechacen lo mismo.
 */
function segundaCalleDeLaEsquina(cola: string): string | null {
  const b = cola.split(FIN_DE_LA_SEGUNDA_CALLE)[0]!.trim().replace(/[,;.]$/, "");
  return esNombreDeCalle(b) ? b : null;
}

function esNombreDeCalle(texto: string): boolean {
  const palabras = texto.split(/\s+/).filter(Boolean);
  if (palabras.length === 0 || palabras.length > 5) return false;

  const norm = palabras.map((p) => normalizar(p));
  // Números sólo como en «9 de Julio»: un número seguido de «de» y un mes.
  for (let i = 0; i < norm.length; i++) {
    if (!/\d/.test(norm[i]!)) continue;
    if (!(/^\d{1,2}$/.test(norm[i]!) && norm[i + 1] === "de" && MESES.has(norm[i + 2] ?? ""))) {
      return false;
    }
  }
  if (!norm.some((p) => p.length >= 3 && !PREFIJOS_VIA.has(p) && !/\d/.test(p))) return false;
  if (norm.some((p) => NO_ES_CALLE.has(p) || NO_ES_CALLE_EN_ESQUINA.has(p))) return false;
  if (DIA_CON_ARTICULO.test(norm.join(" "))) return false;
  return !NO_SABE.some((f) => contieneFrase(norm.join(" "), f));
}

/**
 * Un cruce de calles: «9 de Julio y Matheu», «esquina Lavalle y Salta»,
 * «Viamonte e Italia», «Mendoza esq. Laprida».
 *
 * Una esquina ES una dirección para una cuadrilla, y para un basural suele ser
 * la única que hay: nadie sabe la altura de una esquina donde tiran basura. El
 * bot la rechazaba por no tener número y el vecino se quedaba sin cómo decirlo.
 *
 * Devuelve null ante la duda. Las dos mitades tienen que parecer nombres de
 * calle —cortas, sin el vocabulario del reclamo— para que «no pasó el camión y
 * tengo la basura afuera» no se lea como un cruce.
 */
export function interpretarEsquina(texto: string): EsquinaInterpretada | null {
  let resto = sinPreambulo(texto.trim())
    .replace(/^(?:en\s+)?(?:la\s+)?esq(?:uina|\.)?\s+(?:de\s+)?/i, "")
    .replace(/[.!?;:,]+$/, "")
    .trim();
  // «en la esquina de X y Y» deja el «X y Y»; un segundo preámbulo también.
  resto = sinPreambulo(resto);

  // El PRIMER conector separa las dos calles. Lo que sigue a la segunda puede
  // ser el resto de la queja —«9 de Julio y Matheu hace 5 meses que tiran»— y
  // se corta en la primera palabra que no puede ser parte de un nombre.
  const conector = CONECTOR_ESQUINA.exec(resto);
  if (conector === null || conector.index === 0) return null;

  const a = resto.slice(0, conector.index).trim().replace(/[,;.]$/, "");
  const b = segundaCalleDeLaEsquina(resto.slice(conector.index + conector[0].length));
  if (b === null || !esNombreDeCalle(a)) return null;
  if (normalizar(a) === normalizar(b)) return null;

  // Se respeta el conector del vecino: «Viamonte e Italia», «Lavalle casi Salta».
  const como = normalizar(conector[0]).startsWith("casi") ? "casi" : normalizar(conector[0]) === "e" ? "e" : "y";
  return { calle1: a, calle2: b, texto: `${a} ${como} ${b}` };
}

/**
 * Qué falta para poder despachar una cuadrilla.
 *
 * Devuelve UNA pregunta, no una lista de faltantes: la crítica del QA al bot
 * anterior era que preguntaba de más. Si falta todo, se pide todo junto en una
 * sola frase.
 */
export function preguntaPorDireccion(d: DireccionInterpretada): string | null {
  if (d.completa) return null;
  if (d.calle === null && d.numero === null) {
    return "Necesito la dirección: calle y altura (por ejemplo, Lavalle al 500) o una esquina (9 de Julio y Matheu).";
  }
  if (d.calle !== null && d.numero === null) {
    return `Me falta la altura de ${d.calle}. ¿A qué número queda? Si no sabés, decime con qué calle hace esquina.`;
  }
  return "Me falta el nombre de la calle. ¿Cuál es?";
}

/** Dirección lista para guardar en el ticket, en una línea. */
export function formatearDireccion(d: DireccionInterpretada): string {
  if (!d.completa) return d.textoOriginal.trim();
  const partes = [`${d.calle} ${d.numero}`];
  if (d.entreCalles) partes.push(`entre ${d.entreCalles}`);
  if (d.referencia) partes.push(d.referencia);
  return partes.join(", ");
}

/**
 * Busca una dirección DENTRO de un texto que trae varios datos juntos.
 *
 * `interpretarDireccion` asume que todo el texto es la dirección, y sirve
 * cuando el bot preguntó justamente eso. Pero en los flujos de programas el
 * vecino manda todo en un mensaje —«Escuela Normal, Muñecas 200, responsable
 * Ramiro, 30 alumnos, tel 3814440055»— y ahí el texto completo no es una
 * dirección: hay tres números y sólo uno es la altura.
 *
 * Estrategia: primero se prueba el texto entero, y si no da, se prueba
 * segmento por segmento. El primer segmento que resuelve en una dirección
 * completa gana. Si tampoco, se prueba lo que sigue a cada palabra que
 * presenta un lugar —«en», «por», «sobre», y al final «de»—: en «una camioneta
 * tira escombros en Lamadrid 550» o «no pasa el camión por Lamadrid 550 hace 3
 * días» la frase entera tiene demasiadas palabras para ser una calle, y no hay
 * coma que la corte. «de» va última porque es parte de muchos nombres
 * («9 de Julio»); sirve para «4 bolsas de escombros de Lamadrid 550».
 *
 * Sin esto, el bot le pedía la dirección que el vecino ya había escrito, que
 * es exactamente la queja del documento de QA.
 */
export function buscarDireccion(texto: string): DireccionInterpretada {
  const completo = interpretarDireccion(texto);
  if (completo.completa) return completo;

  const segmentos = texto
    .split(/[,;·\n|]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);

  for (const segmento of segmentos) {
    const d = interpretarDireccion(segmento);
    if (d.completa) return d;
  }

  for (const marca of [/\b(?:en|por|sobre)\s+/gi, /\bde\s+/gi]) {
    for (const m of texto.matchAll(marca)) {
      const resto = texto.slice(m.index! + m[0].length);
      if (resto.length < 3) continue;
      const d = interpretarDireccion(resto);
      if (d.completa) return d;
    }
  }

  // Ninguno resolvió: se devuelve el intento sobre el texto completo, que es
  // el que produce el mensaje de repregunta más útil.
  return completo;
}

/**
 * ¿La dirección tiene una altura redonda —termina en 00— y no dice entre qué
 * calles está?
 *
 * POR QUÉ. En la prueba del área del 21/12/2026 el bot aceptó «Jujuy al 4000»
 * y «25 de mayo al 2000»: son una cuadra, no una casa, y la cuadrilla no sabe
 * a qué puerta ir. El área pidió aceptar sólo alturas cuyos dos últimos dígitos
 * estén entre 01 y 99, y pedirle al vecino el número exacto o entre qué calles
 * está.
 *
 * Con «entre» no es redonda: es la salida que propone el área para quien no
 * sabe el número. Y «1200 bis» tampoco: el «bis» ya dice que es una casa.
 *
 * Una casa real con número terminado en 00 queda frenada hasta que el vecino
 * diga entre qué calles está: es el costo de la regla, y el área lo eligió.
 */
export function esAlturaRedonda(texto: string): boolean {
  const d = interpretarDireccion(texto);
  if (!d.completa || d.numero === null || d.entreCalles !== null) return false;
  const numero = d.numero.trim();
  return /^\d*00$/.test(numero) && Number(numero) > 0;
}
