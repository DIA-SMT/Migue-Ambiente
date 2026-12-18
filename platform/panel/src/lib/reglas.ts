/**
 * Qué es cada regla, qué valores admite, y qué pasa si se pone mal.
 *
 * Es el archivo más importante de la pantalla Reglas, y no porque sea el más
 * largo: es el único lugar donde está escrito qué significa cada clave de
 * `configuracion`. La tabla guarda `jsonb` sin ninguna restricción por
 * clave, así que sin esto la pantalla sería un editor de JSON crudo — y un valor
 * mal puesto acá no da un error de base, da un error EN LA CARA DEL VECINO.
 *
 * El caso concreto, verificado en el código: `calcularVencimiento()` (sla.ts) es
 * un `switch` sobre tres modos SIN rama por defecto. Con un `sla_modo` que no sea
 * exactamente uno de los tres devuelve `undefined`, y el paso siguiente hace
 * `formatearFechaLocal(undefined)` → `undefined.getTime()` → TypeError. Ocurre en
 * el ÚLTIMO paso del flujo de retiro, después de que el vecino ya mandó la foto y
 * la dirección. Variante silenciosa: `sla_horas_habiles` con un valor no numérico
 * da `NaN`, y Migue manda «un plazo de hasta NaN días hábiles».
 *
 * Por eso la validación vive acá y no en un CHECK de la base. Un CHECK devuelve
 * un 23514 que nadie entiende, y la pantalla igual tendría que validar antes para
 * poder explicar en castellano. La base como red de contención se puede agregar
 * después; el mensaje útil sólo puede estar de este lado.
 */

export type TipoValor =
  | "booleano"
  | "entero"
  | "decimal"
  | "texto"
  /**
   * Texto de varias líneas, guardado como UNA cadena.
   *
   * No es `lista`: aquélla parte por líneas y guarda un array, y hay claves —el
   * estilo de redacción de Migue— cuyo valor es un bloque de texto que el bot
   * mete tal cual en el prompt. Guardarlo como array lo rompería en silencio:
   * `leerConfig` devolvería un array donde el código espera una cadena.
   */
  | "texto_largo"
  | "opcion"
  | "lista";

export interface DefinicionClave {
  readonly clave: string;
  /** El nombre en palabras del área, no el de la columna. */
  readonly rotulo: string;
  /** Qué cambia si se toca. En términos de lo que recibe un vecino. */
  readonly queHace: string;
  readonly tipo: TipoValor;
  readonly opciones?: readonly { valor: string; rotulo: string }[];
  readonly minimo?: number;
  readonly maximo?: number;
  readonly unidad?: string;
  /**
   * Qué se rompe si se pone un valor inválido. Se muestra al editar, no después
   * de guardar: la idea es que nadie lo descubra por un vecino.
   */
  readonly siSeRompe?: string;
  /**
   * Si el código NO lee esta clave. El texto explica qué pasa en realidad.
   *
   * No se ocultan. Un control escondido vuelve a aparecer la próxima vez que
   * alguien lea la tabla, y entonces nadie sabe por qué no funcionaba. Mostrarlo
   * marcado es lo que evita que un operador cambie el valor, vea que el bot
   * sigue igual, y deje de creerle a toda la pantalla.
   */
  readonly huerfana?: string;
  /** `alta` = cambia lo que el vecino lee o recibe. Se pide confirmación. */
  readonly consecuencia?: "alta";
}

export interface GrupoDeReglas {
  readonly rotulo: string;
  readonly explicacion: string;
  readonly claves: readonly DefinicionClave[];
}

const MODOS_SLA = [
  { valor: "dias_habiles", rotulo: "Días hábiles" },
  { valor: "horas_corridas", rotulo: "Horas corridas (incluye fines de semana)" },
  { valor: "horas_habiles", rotulo: "Horas hábiles (sólo dentro de la jornada)" },
] as const;

export const GRUPOS_DE_REGLAS: readonly GrupoDeReglas[] = [
  {
    rotulo: "A dónde se deriva lo que no es de Ambiente",
    explicacion:
      "Este bot es de la Secretaría de Ambiente. Cuando un vecino insiste con algo que no es " +
      "nuestro, en lugar de repetirle el menú se lo manda a Migue, el asistente general del " +
      "municipio. Es el grupo más importante de esta pantalla: sin el enlace cargado, la " +
      "derivación no funciona y el bot vuelve al menú.",
    claves: [
      {
        clave: "enlace_migue",
        rotulo: "Enlace o número de Migue",
        queHace:
          "El número de WhatsApp de Migue. Escribilo como lo tenés en la agenda —por ejemplo " +
          "3812067777— y el panel arma el enlace solo. También podés pegar un enlace completo si " +
          "preferís.",
        tipo: "texto",
        siSeRompe:
          "Mientras esté vacío el bot NO deriva: vuelve a mostrar el menú. Es a propósito — " +
          "decirle «escribile a Migue» sin decirle a dónde lo deja peor que antes.",
        consecuencia: "alta",
      },
      {
        clave: "derivar_tras_intentos",
        rotulo: "Cuántas veces mostrar el menú antes de derivar",
        queHace:
          "Con 1, el vecino ve el menú una vez y si insiste con algo que no encaja se lo deriva. " +
          "Con 0 se deriva en el primer mensaje que no se entienda.",
        tipo: "entero",
        minimo: 0,
        maximo: 3,
        unidad: "veces",
        siSeRompe:
          "En 0, cada error de clasificación se convierte en una derivación injusta: un vecino " +
          "que preguntó algo que SÍ era nuestro se va a otro número porque el bot lo leyó mal. " +
          "El menú actúa de red.",
        consecuencia: "alta",
      },
    ],
  },
  {
    rotulo: "El plazo que Migue promete",
    explicacion:
      "Con esto se calcula la fecha que el bot le dice al vecino cuando toma un pedido. Es lo " +
      "que el municipio se está comprometiendo a cumplir, así que es el grupo de mayor " +
      "consecuencia de toda la pantalla.",
    claves: [
      {
        clave: "sla_modo",
        rotulo: "Cómo se cuenta el plazo",
        queHace:
          "Define si las horas del plazo se cuentan corridas, sólo en días hábiles, o sólo " +
          "dentro del horario de trabajo.",
        tipo: "opcion",
        opciones: MODOS_SLA,
        siSeRompe:
          "Un valor distinto de estos tres hace que el bot se caiga en el último paso del " +
          "pedido, después de que el vecino ya mandó la foto y la dirección. No hay reintento: " +
          "el pedido se pierde.",
        consecuencia: "alta",
      },
      {
        clave: "sla_horas_habiles",
        rotulo: "Duración del plazo",
        queHace: "Cuántas horas o días hábiles tiene el área para resolver un pedido.",
        tipo: "entero",
        minimo: 1,
        maximo: 720,
        unidad: "horas",
        siSeRompe:
          "Un valor que no sea un número hace que Migue le diga al vecino «un plazo de hasta " +
          "NaN días hábiles», con la fecha de vencimiento puesta en este mismo momento.",
        consecuencia: "alta",
      },
      {
        clave: "sla_jornada_desde",
        rotulo: "La jornada empieza",
        queHace: "Desde qué hora se cuentan las horas hábiles.",
        tipo: "entero",
        minimo: 0,
        maximo: 23,
        unidad: "h",
      },
      {
        clave: "sla_jornada_hasta",
        rotulo: "La jornada termina",
        queHace: "Hasta qué hora se cuentan las horas hábiles.",
        tipo: "entero",
        minimo: 1,
        maximo: 24,
        unidad: "h",
      },
      {
        clave: "sla_sabado_habil",
        rotulo: "El sábado cuenta como hábil",
        queHace: "Si los sábados se descuentan del plazo o no.",
        tipo: "booleano",
      },
      {
        clave: "feriados",
        rotulo: "Feriados",
        queHace:
          "Los días que no cuentan para el plazo. Se escriben uno por línea, en formato " +
          "2026-12-25.",
        tipo: "lista",
        siSeRompe:
          "Si esto no es una lista de fechas, el bot se cae al calcular cualquier plazo. " +
          "Vacío está bien: significa que no hay feriados cargados.",
        consecuencia: "alta",
      },
      {
        clave: "orden_hora_corte",
        rotulo: "Hora de corte de la orden del día",
        queHace:
          "Un pedido de retiro que entra antes de esta hora, en un día de carga de su zona, va " +
          "en la orden de ese mismo día; después, en la del próximo día de carga. Se escribe " +
          "como 12:50. Sólo cuenta cuando Migue sabe la zona del vecino.",
        tipo: "texto",
        siSeRompe:
          "Una hora mal escrita no rompe nada: Migue vuelve a las 12:50, que es la que usaba el " +
          "bot del área. Pero el vecino recibe el día de esa regla y no el que quisieron poner.",
        consecuencia: "alta",
      },
      {
        clave: "plazo_desde_hora",
        rotulo: "Desde qué hora del día de carga corre el plazo",
        queHace:
          "Cuando Migue sabe la zona, el plazo no se cuenta desde el pedido sino desde esta " +
          "hora del día de carga: con 16, tres días hábiles desde el jueves a las 16:00.",
        tipo: "entero",
        minimo: 0,
        maximo: 23,
        unidad: "h",
        consecuencia: "alta",
      },
    ],
  },
  {
    rotulo: "Cuándo Migue se anima a responder",
    explicacion:
      "Dos umbrales de confianza. Bajarlos hace que el bot responda más seguido y se equivoque " +
      "más; subirlos hace que diga «no tengo esa información» más seguido. No hay valor " +
      "correcto: depende de qué error es más caro para el área.",
    claves: [
      {
        clave: "umbral_confianza",
        rotulo: "Confianza mínima para responder una consulta",
        queHace:
          "Por debajo de esto, Migue prefiere decir que no sabe y registrar la pregunta en " +
          "«Sin responder» antes que arriesgar una respuesta.",
        tipo: "decimal",
        minimo: 0,
        maximo: 1,
        consecuencia: "alta",
      },
      {
        clave: "umbral_confianza_router",
        rotulo: "Confianza mínima para arrancar un trámite",
        queHace:
          "Por debajo de esto, en vez de arrancar un trámite Migue muestra el menú y pregunta.",
        tipo: "decimal",
        minimo: 0,
        maximo: 1,
      },
      {
        clave: "responder_antes_de_preguntar",
        rotulo: "Intentar responder antes de mostrar el menú",
        queHace:
          "Con esto activado, ante una consulta dudosa Migue primero busca una respuesta; " +
          "desactivado, va directo al menú.",
        tipo: "booleano",
      },
      {
        clave: "expansion_consulta_activa",
        rotulo: "Reformular la consulta antes de buscar",
        queHace:
          "Migue reescribe lo que preguntó el vecino con palabras del expediente antes de " +
          "buscar. Encuentra más, pero cuesta una llamada al modelo por consulta.",
        tipo: "booleano",
      },
      {
        clave: "max_fragmentos_contexto",
        rotulo: "Cuánto material lee para redactar",
        queHace:
          "Cuántos fragmentos de documento o preguntas frecuentes se le pasan al modelo. Más " +
          "material puede dar mejores respuestas y cuesta más por consulta.",
        tipo: "entero",
        minimo: 1,
        maximo: 20,
        unidad: "fragmentos",
      },
    ],
  },
  {
    rotulo: "Los modelos que usa",
    explicacion:
      "Dos modelos distintos: uno chico y barato que sólo clasifica de qué se trata el mensaje, " +
      "y uno más capaz que redacta la respuesta. Cambiarlos cambia el costo y la calidad de " +
      "todo lo que Migue dice.",
    claves: [
      {
        clave: "modelo_respuesta",
        rotulo: "Modelo que redacta las respuestas",
        queHace: "El que escribe lo que lee el vecino. Identificador de OpenRouter.",
        tipo: "texto",
        siSeRompe:
          "Un identificador que OpenRouter no reconozca hace que toda consulta libre falle. " +
          "Los trámites guiados siguen funcionando, porque no usan el modelo.",
        consecuencia: "alta",
      },
      {
        clave: "modelo_router",
        rotulo: "Modelo que clasifica los mensajes",
        queHace: "El que decide si un mensaje es un pedido, un reclamo o una consulta.",
        tipo: "texto",
        siSeRompe:
          "Si falla, Migue deja de entender de qué se trata cada mensaje y muestra el menú " +
          "siempre.",
        consecuencia: "alta",
      },
    ],
  },
  {
    rotulo: "Quién es Migue",
    explicacion:
      "Cómo se presenta y cómo escribe. NO cambia QUÉ contesta: eso lo deciden las " +
      "respuestas, las preguntas frecuentes y los documentos. Lo que el bot no deja tocar " +
      "desde acá es la regla de contestar sólo con lo que tiene cargado, y el formato de la " +
      "respuesta: son las dos cosas que impiden que invente un dato o que deje de contestar.",
    claves: [
      {
        clave: "nombre_area",
        rotulo: "Cómo se llama el área",
        queHace:
          "Migue lo dice al presentarse y cuando deriva a otra parte. Verificado contra los " +
          "Planes Rectores del municipio, que dicen «Secretaría de Ambiente y Desarrollo " +
          "Sustentable».",
        tipo: "texto",
        consecuencia: "alta",
        siSeRompe:
          "Vacío hace que el bot caiga al nombre por defecto, no que se rompa. Pero un nombre " +
          "equivocado se lo lleva el vecino en la primera frase de cada charla.",
      },
      {
        clave: "estilo_respuesta",
        rotulo: "Cómo escribe Migue",
        queHace:
          "Una instrucción de redacción por línea. Se le pasan al modelo tal cual, debajo de " +
          "«Cómo escribir la respuesta».",
        tipo: "texto_largo",
        consecuencia: "alta",
        siSeRompe:
          "Vaciarlo NO rompe nada: el bot usa el estilo que trae de fábrica. Lo que sí cuesta " +
          "caro es pegar acá varios párrafos: se pagan en tokens en cada consulta y le compiten " +
          "la atención al material que el modelo tiene permitido usar.",
      },
    ],
  },
  {
    rotulo: "Otras",
    explicacion: "",
    claves: [
      {
        clave: "empresa_recoleccion",
        rotulo: "Empresa de recolección",
        queHace:
          "El nombre que Migue usa al confirmar un pedido. Reemplaza el marcador {empresa} en " +
          "los mensajes de confirmación.",
        tipo: "texto",
        consecuencia: "alta",
      },
      {
        clave: "conversacion_ventana_horas",
        rotulo: "Cuánto dura una conversación",
        queHace:
          "Después de este tiempo sin mensajes, el próximo mensaje del vecino empieza una " +
          "conversación nueva en lugar de continuar la anterior.",
        tipo: "entero",
        minimo: 1,
        maximo: 168,
        unidad: "horas",
      },
      {
        clave: "tipo_cambio_usd_ars",
        rotulo: "Tipo de cambio, para leer el costo en pesos",
        queHace:
          "Cuántos pesos vale un dólar. El costo de la IA llega de OpenRouter en dólares; el " +
          "tablero lo convierte con este valor y muestra siempre al lado la cotización usada y " +
          "desde cuándo está cargada. En 0 no convierte nada y pide que se cargue. " +
          "Es la única regla de esta pantalla que NO cambia nada de lo que recibe el vecino: " +
          "sólo afecta cómo se lee el tablero.",
        tipo: "decimal",
        minimo: 0,
        // Un tope alto pero finito: sirve para atajar el cero de más al tipear,
        // que convertiría un gasto de diez dólares en catorce millones de pesos.
        maximo: 1_000_000,
        unidad: "pesos por dólar",
        siSeRompe:
          "Con un valor equivocado el tablero muestra pesos que no son. No afecta al bot ni a " +
          "ningún vecino, pero sí a cualquier presupuesto que se saque de esa pantalla.",
      },
      {
        clave: "geocodificar_direcciones",
        rotulo: "Buscar en el mapa la zona de una dirección escrita",
        queHace:
          "Con esto activado, cuando el vecino escribe «Lamadrid 550» Migue la busca en " +
          "OpenStreetMap para saber si es zona Norte o Sur y decirle qué día pasa el camión. " +
          "Sólo se manda la calle y la altura, nunca el nombre ni el teléfono.",
        tipo: "booleano",
        siSeRompe:
          "Apagado, sólo se sabe la zona de quien manda la ubicación de Google Maps o nombra " +
          "su barrio. A los demás Migue les confirma el pedido como antes: con el plazo desde " +
          "ese momento y sin día de carga.",
      },
      {
        clave: "ubicar_por_barrio",
        rotulo: "Saber la zona por el barrio que nombra el vecino",
        queHace:
          "Para quien no tiene calle ni altura ni manda la ubicación: si escribe «barrio Oeste " +
          "II, manzana C casa 14» y ese barrio cae entero en una zona, Migue le dice el día de " +
          "la orden de esa zona. Si el barrio cruza el borde entre Norte y Sur, o hay dos " +
          "barrios con ese nombre en zonas distintas, no decide. Los barrios son los del GIS " +
          "municipal, los mismos que usa CIMBA. El barrio va al pedido igual, esté esto " +
          "encendido o no.",
        tipo: "booleano",
        siSeRompe:
          "Apagado, sin un punto en el mapa no hay zona: Migue confirma con el plazo desde el " +
          "pedido y los días de todas las zonas, como antes.",
      },
      {
        clave: "encuesta_final_minutos",
        rotulo: "Cuándo preguntar si le sirvió",
        queHace:
          "Minutos de silencio tras los que Migue manda la encuesta de cierre, con los dos " +
          "pulgares. Se pregunta UNA vez por conversación: si el vecino ya votó, no vuelve a " +
          "preguntar. Y sólo a quien tiene algo que contestar: el que recibió una respuesta " +
          "de la base de conocimiento o una derivación, y el que quedó parado a la mitad de " +
          "un trámite y no volvió. No a quien sólo saludó, no a quien recibió un «no sé», y " +
          "no a quien COMPLETÓ un trámite: a ése ya se le preguntó «¿te resultó fácil?» " +
          "cuando se creó el ticket.",
        tipo: "entero",
        minimo: 0,
        maximo: 1440,
        unidad: "minutos",
        siSeRompe:
          "En 0 se apaga la encuesta de cierre. Muy bajo molesta, y no es teórico: estuvo en " +
          "1 hasta diciembre de 2026, y un vecino que estaba buscando la foto de sus " +
          "escombros recibió «¿pudiste resolver lo que necesitabas?» a los 67 segundos, en " +
          "el medio del pedido. El reloj corre desde el último mensaje de la charla, incluso " +
          "si ese mensaje lo mandó Migue: por debajo de 5 el bot se interrumpe a sí mismo.",
      },
      {
        clave: "exclusiones_durante_flujo",
        rotulo: "Interrumpir un trámite si hay una urgencia",
        queHace:
          "Con esto activado, si alguien escribe «hay olor a gas» en medio de un pedido de " +
          "escombros, Migue lo deriva ya en lugar de seguir preguntándole cuántas bolsas tiene.",
        tipo: "booleano",
        consecuencia: "alta",
      },
    ],
  },
  {
    rotulo: "Cuando un vecino pide hablar con una persona",
    explicacion:
      "Migue toma el pedido, lo deja en «Pedidos de asesor» y le confirma al vecino. Acá se " +
      "carga a quién del área hay que avisarle cuando eso pasa, para que enterarse no dependa " +
      "de que alguien tenga esta pantalla abierta.",
    claves: [
      {
        clave: "asesor_avisar_a",
        rotulo: "A quién avisarle",
        queHace:
          "Los teléfonos de las personas del área que tienen que enterarse, uno por línea. " +
          "Escribilos como los tenés en la agenda —por ejemplo 3812067777— y el panel los " +
          "guarda en formato internacional. Cada número cargado recibe un mensaje por cada " +
          "pedido, así que conviene que sean pocos.",
        tipo: "lista",
        siSeRompe:
          "Vacío es válido y significa «no avisarle a nadie». El pedido queda igual en " +
          "«Pedidos de asesor», que es donde vive de verdad: el aviso avisa, no reemplaza a " +
          "esa lista.",
        huerfana:
          "Todavía no sale ningún aviso, y no falta código: para escribirle a alguien que no " +
          "le escribió primero al bot, WhatsApp exige el alta con Meta y una plantilla " +
          "aprobada por ellos. Lo que cargues acá queda guardado, y el día del alta empieza a " +
          "salir solo, sin volver a tocar esta pantalla.",
      },
      {
        clave: "asesor_dias",
        rotulo: "Días con atención de asesores",
        queHace:
          "Fuera de estos días —y fuera del horario de abajo— Migue le avisa al vecino que " +
          "quedó registrado y que le responden cuando haya alguien. Uno por línea: lunes, " +
          "martes, miércoles… Los feriados de la lista del plazo tampoco cuentan.",
        tipo: "lista",
        siSeRompe:
          "Vacío significa que nunca hay atención: todos los pedidos reciben el aviso de fuera " +
          "de horario.",
        consecuencia: "alta",
      },
      {
        clave: "asesor_desde",
        rotulo: "Los asesores atienden desde",
        queHace: "La hora en que empieza la atención.",
        tipo: "entero",
        minimo: 0,
        maximo: 23,
        unidad: "h",
      },
      {
        clave: "asesor_hasta",
        rotulo: "Los asesores atienden hasta",
        queHace: "La hora en que termina: con 13, un pedido a las 13:05 ya recibe el aviso.",
        tipo: "entero",
        minimo: 1,
        maximo: 24,
        unidad: "h",
      },
    ],
  },
  {
    rotulo: "No conectadas",
    explicacion:
      "Estas claves están en la base y el código NO las lee. Cambiarlas no hace nada. Se " +
      "muestran igual, marcadas, porque una clave escondida vuelve a aparecer la próxima vez " +
      "que alguien mire la tabla y ahí nadie sabe por qué no funcionaba.",
    claves: [
      {
        clave: "foto_obligatoria_retiro",
        rotulo: "Exigir foto en un pedido de retiro",
        queHace: "Debería definir si la foto es obligatoria para pedir un retiro.",
        tipo: "booleano",
        huerfana:
          "El comportamiento está fijo en el código: el flujo de retiro arranca pidiendo la " +
          "foto y la repite hasta cuatro veces. Ponerlo en «no» no cambia nada.",
      },
      {
        clave: "foto_sugerida_reclamo",
        rotulo: "Sugerir foto en un reclamo",
        queHace: "Debería definir si en un reclamo se pide una foto.",
        tipo: "booleano",
        huerfana:
          "El comportamiento está fijo en el código: el reclamo guarda la foto si la manda, y " +
          "nunca la exige.",
      },
      {
        clave: "marcadores_disponibles",
        rotulo: "Marcadores disponibles",
        queHace: "Era la lista de marcadores que el panel ofrecía al editar los textos.",
        tipo: "lista",
        huerfana:
          "Ya no se usa, y se dejó de usar a propósito: afirmaba que los cuatro marcadores " +
          "servían en cualquier mensaje, y en realidad sólo se reemplazan en los dos mensajes " +
          "de confirmación de un trámite. Ahora eso lo sabe el código del bot y cada frase lo " +
          "dice al editarla, en «Conocimiento › Cómo habla Migue».",
      },
    ],
  },
];

/** Todas las definiciones, indexadas. */
export const DEFINICIONES: ReadonlyMap<string, DefinicionClave> = new Map(
  GRUPOS_DE_REGLAS.flatMap((g) => g.claves).map((d) => [d.clave, d]),
);

export type Validacion =
  | { readonly ok: true; readonly valor: unknown }
  | { readonly ok: false; readonly mensaje: string };

/**
 * Valida y convierte lo que se escribió en el campo al `jsonb` que va a la base.
 *
 * Devuelve el valor ya tipado, no el texto: la columna es `jsonb` y guardar
 * `"72"` cuando el código espera `72` funciona por casualidad —`Number("72")` da
 * 72— hasta que alguien escribe `"setenta y dos"`. El tipo se decide acá.
 */
export function validarValor(def: DefinicionClave, crudo: string): Validacion {
  const texto = crudo.trim();

  switch (def.tipo) {
    case "booleano":
      if (texto === "true") return { ok: true, valor: true };
      if (texto === "false") return { ok: true, valor: false };
      return { ok: false, mensaje: "Tiene que ser sí o no." };

    case "opcion": {
      const valida = (def.opciones ?? []).some((o) => o.valor === texto);
      return valida
        ? { ok: true, valor: texto }
        : {
            ok: false,
            mensaje: `Tiene que ser uno de: ${(def.opciones ?? []).map((o) => o.valor).join(", ")}.`,
          };
    }

    case "entero":
    case "decimal": {
      if (texto === "") return { ok: false, mensaje: "No puede quedar vacío." };
      // Se rechaza con una expresión y no con `Number()`: `Number("")` da 0,
      // `Number(" 5 ")` da 5, y `Number("5abc")` da NaN pero `parseInt` daría 5.
      const patron = def.tipo === "entero" ? /^-?\d+$/ : /^-?\d+([.,]\d+)?$/;
      if (!patron.test(texto)) {
        return {
          ok: false,
          mensaje:
            def.tipo === "entero"
              ? "Tiene que ser un número entero, sin coma."
              : "Tiene que ser un número. Se puede usar coma o punto.",
        };
      }
      const n = Number(texto.replace(",", "."));
      if (!Number.isFinite(n)) return { ok: false, mensaje: "No es un número válido." };
      if (def.minimo !== undefined && n < def.minimo) {
        return { ok: false, mensaje: `No puede ser menor que ${def.minimo}.` };
      }
      if (def.maximo !== undefined && n > def.maximo) {
        return { ok: false, mensaje: `No puede ser mayor que ${def.maximo}.` };
      }
      return { ok: true, valor: n };
    }

    case "texto_largo":
      // Vacío SÍ se admite: es como se apaga una clave desde el panel, y el
      // código cae a su valor por defecto. Se guarda el crudo sin recortar los
      // saltos internos, que son parte del valor.
      return { ok: true, valor: crudo.replace(/\r\n/g, "\n").trim() };

    case "texto":
      if (texto === "") return { ok: false, mensaje: "No puede quedar vacío." };
      if (def.clave === "orden_hora_corte") {
        // El bot la lee con `leerHora` y, si no puede, usa 12:50 sin avisar.
        // Por eso se rechaza acá: un «12.50» se guardaría y nadie sabría por
        // qué el corte sigue igual.
        const m = /^(\d{1,2}):(\d{2})$/.exec(texto);
        if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
          return { ok: false, mensaje: "Escribila como hora y minutos, por ejemplo 12:50." };
        }
        return { ok: true, valor: `${m[1]!.padStart(2, "0")}:${m[2]}` };
      }
      return { ok: true, valor: texto };

    case "lista": {
      // Vacío es una lista vacía y es válido: «no hay feriados cargados».
      if (texto === "") return { ok: true, valor: [] };
      const items = texto
        .split(/[\n,]/)
        .map((x) => x.trim())
        .filter((x) => x !== "");

      if (def.clave === "feriados") {
        // Se valida la FORMA y también que la fecha exista. «2026-02-30» pasa
        // una expresión regular y no es un día: `Date` lo acepta y rueda a marzo,
        // así que el feriado se aplicaría al día equivocado.
        const malas = items.filter((f) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return true;
          const d = new Date(`${f}T00:00:00Z`);
          return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== f;
        });
        if (malas.length > 0) {
          return {
            ok: false,
            mensaje: `Estas no son fechas válidas: ${malas.join(", ")}. El formato es 2026-12-25.`,
          };
        }
      }
      if (def.clave === "asesor_dias") {
        // Se guardan como los guarda `zonas_recoleccion`: sin acento y en
        // minúscula. «Miércoles» y «miercoles» son el mismo día para el bot,
        // pero «miercole» no es ninguno, y sin esto ese día quedaría sin
        // atención sin que nadie lo note.
        const dias = items.map((x) => diaDeSemana(x));
        const malos = items.filter((_, i) => dias[i] === null);
        if (malos.length > 0) {
          return {
            ok: false,
            mensaje: `Esto no es un día de la semana: ${malos.join(", ")}. Uno por línea: lunes, martes…`,
          };
        }
        const unicos = new Set(dias as string[]);
        return { ok: true, valor: DIAS_DE_LA_SEMANA.filter((d) => unicos.has(d)) };
      }
      if (def.clave === "asesor_avisar_a") {
        // Se normaliza al GUARDAR y no al enviar: así el número mal escrito se
        // ve acá, con alguien mirando la pantalla, y no en un aviso que nunca
        // salió y que nadie va a reclamar porque nadie sabe que existía.
        const malos = items.filter((x) => numeroParaAviso(x) === null);
        if (malos.length > 0) {
          return {
            ok: false,
            mensaje:
              `Esto no es un teléfono: ${malos.join(", ")}. Escribilo como lo tenés en la ` +
              `agenda —3812067777—, uno por línea y sólo el número: un interno o un nombre al ` +
              `lado se le pegan y dejan de ser el mismo teléfono. Un enlace de wa.me también ` +
              `sirve; una dirección web no, porque a una página no se le puede mandar un aviso.`,
          };
        }
        // Sin repetidos: dos veces el mismo número son dos mensajes a la misma
        // persona por cada pedido, y la forma de escribirlo puede diferir.
        return { ok: true, valor: [...new Set(items.map((x) => numeroParaAviso(x)!))] };
      }
      return { ok: true, valor: items };
    }
  }
}

const DIAS_DE_LA_SEMANA = [
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
  "domingo",
] as const;

/** «Miércoles» → «miercoles». null si no es un día. */
function diaDeSemana(texto: string): string | null {
  const limpio = texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  return (DIAS_DE_LA_SEMANA as readonly string[]).includes(limpio) ? limpio : null;
}

/** El valor de la base como texto editable. */
export function aTexto(def: DefinicionClave, valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  if (def.tipo === "lista") {
    return Array.isArray(valor) ? valor.join("\n") : String(valor);
  }
  if (def.tipo === "booleano") return valor === true ? "true" : "false";
  if (typeof valor === "string") return valor;
  return JSON.stringify(valor);
}

/**
 * El bot cachea el catálogo un minuto, y el panel no puede invalidarlo.
 *
 * `invalidarCatalogo()` existe en el dominio pero no está expuesta por ninguna
 * ruta ni RPC. Está bien así —un minuto no es nada— pero la pantalla tiene que
 * decirlo, o alguien guarda, prueba en Telegram tres segundos después, ve el
 * valor viejo y concluye que no se guardó.
 */
export const SEGUNDOS_DE_CACHE = 60;

/**
 * Convierte lo que se escriba en un enlace de WhatsApp que funcione.
 *
 * Existe porque pedirle a alguien que arme
 * `https://wa.me/5493812067777` a mano es pedirle que se equivoque. El formato
 * internacional argentino para celulares tiene dos trampas que no son obvias:
 *
 *   · va `54` (país) y después un `9` que NO está en el número que uno marca;
 *   · el `15` que se usa para llamar dentro del país NO va.
 *
 * Así que `3812067777` —como figura en una agenda— se convierte en
 * `5493812067777`. Y si alguien pega el enlace completo, se respeta.
 *
 * Devuelve null si no se puede interpretar, y la pantalla lo dice en vez de
 * guardar algo que no va a abrir ninguna conversación.
 */
export function enlaceDeWhatsapp(crudo: string): string | null {
  const texto = crudo.trim();
  if (texto === "") return null;

  // Ya es un enlace: se respeta tal cual. Puede ser wa.me, api.whatsapp.com, o
  // incluso un enlace a otra cosa si el área decide derivar a una web.
  if (/^https?:\/\//i.test(texto)) return texto;

  let d = texto.replace(/\D/g, "");
  if (d === "") return null;

  // El 0 de larga distancia nacional no va.
  if (d.startsWith("0")) d = d.slice(1);

  // Ya viene con país y el 9 de celular.
  if (d.startsWith("549")) {
    return d.length >= 12 ? `https://wa.me/${d}` : null;
  }

  // Viene con país pero sin el 9. Se agrega: sin eso WhatsApp no encuentra el
  // número, y el error que da es «número inválido», que no explica nada.
  if (d.startsWith("54")) {
    const resto = d.slice(2).replace(/^9/, "");
    return resto.length >= 9 ? `https://wa.me/549${resto}` : null;
  }

  // Un número nacional, con o sin el 15. `3812067777` o `38115206777`.
  // El 15 sólo puede estar en un número que lo LLEVA: los 10 dígitos
  // significativos más esos dos. Sin condicionar por largo, este `replace` no
  // buscaba el 15 de larga distancia sino el literal «15» en las posiciones 3
  // y 4, y con eso volteaba el bloque 381-5XX-XXXX entero —números de Tucumán,
  // el código de área de acá—: «3815551234» se rechazaba como «esto no es un
  // teléfono», mientras que el MISMO número escrito con el 15 entraba bien.
  const sinQuince = d.length === 12 ? d.replace(/^(\d{2,4})15/, "$1") : d;
  if (sinQuince.length >= 9 && sinQuince.length <= 11) {
    return `https://wa.me/549${sinQuince}`;
  }

  return null;
}

/** El número, para mostrarlo legible al lado del enlace. */
export function numeroDelEnlace(enlace: string): string | null {
  const m = /wa\.me\/(\d+)/.exec(enlace);
  if (!m) return null;
  const d = m[1]!;
  // 549 + area + numero. Se separa para que se pueda comparar con una agenda.
  const nacional = d.replace(/^549/, "");
  if (nacional.length < 9) return null;
  const area = nacional.slice(0, nacional.length - 7);
  return `+54 9 ${area} ${nacional.slice(-7, -4)}-${nacional.slice(-4)}`;
}

/**
 * ¿Es un celular argentino en formato internacional?
 *
 * Son 549 y diez dígitos más, siempre: las ocho formas que acepta la prueba de
 * `enlaceDeWhatsapp` dan exactamente eso, y es lo que documenta la migración.
 *
 * El largo es la única defensa contra lo que se cuela por el costado, y hace
 * falta porque el normalizador se queda SÓLO con los dígitos de la línea: un
 * interno («int 24»), un segundo número separado con una barra, o un teléfono
 * de otro país se volvían destinos de 14, 15 o 23 dígitos que se guardaban sin
 * una queja. El día del alta ese aviso saldría a un número que no existe, y
 * nadie lo reclamaría porque nadie sabe que existía.
 */
function esCelularArgentino(digitos: string): boolean {
  return /^549[0-9]{10}$/.test(digitos);
}

/**
 * El número al que se le puede MANDAR un aviso, como lo pide la API: los
 * dígitos en formato internacional, sin el «+».
 *
 * Valida la forma ENTERA y no sólo la salida de `enlaceDeWhatsapp`. Aquella
 * función es deliberadamente tolerante porque sirve a `enlace_migue`, donde un
 * enlace torcido lo ve el vecino y no lo abre. Acá la consecuencia es otra: un
 * destino mal guardado no se nota nunca, porque el aviso que no sale no se lo
 * reclama nadie.
 *
 * Las tres diferencias con `enlace_migue`, que se parecen en la pantalla:
 *
 *   · una dirección web no sirve —a una página no se le manda un aviso—,
 *     salvo que sea un enlace de wa.me, que es una forma razonable de pegar
 *     un contacto;
 *   · lo que tenga letras se rechaza en vez de tirarlas. Antes «381 206 7777
 *     Ana» se guardaba bien y «381 206 7777, Ana» se rechazaba: el resultado
 *     dependía de dónde hubiera caído la coma;
 *   · el largo tiene que ser el de un celular argentino.
 */
export function numeroParaAviso(crudo: string): string | null {
  const texto = crudo.trim();
  if (texto === "") return null;

  // Un enlace pegado: el número es lo que sigue a «wa.me/» hasta el primer
  // caracter que no sea un dígito. Se resuelve acá y no con
  // `enlaceDeWhatsapp`, que devuelve las URL tal cual — con eso, el mismo
  // enlace se aceptaba o no según si traía una cola «?text=».
  const trasWaMe = texto.split("wa.me/")[1];
  if (trasWaMe !== undefined) {
    const soloDigitos = /^[0-9]+/.exec(trasWaMe);
    if (soloDigitos === null) return null;
    return esCelularArgentino(soloDigitos[0]) ? soloDigitos[0] : null;
  }

  // Cualquier otra dirección web, no.
  if (texto.includes("://")) return null;

  // Letras: es una línea de agenda, no un teléfono.
  if (/[a-z]/i.test(texto)) return null;

  const enlace = enlaceDeWhatsapp(texto);
  if (enlace === null) return null;

  const PREFIJO = "https://wa.me/";
  if (!enlace.startsWith(PREFIJO)) return null;

  const digitos = enlace.slice(PREFIJO.length);
  return esCelularArgentino(digitos) ? digitos : null;
}

/*
 * Vive acá y no en `app/reglas/acciones.ts` por la misma regla de Next que
 * rompió la pantalla de Personal: un módulo `"use server"` sólo puede
 * exportar funciones async. Cualquier otra cosa que exporte llega al
 * navegador como una referencia al servidor, y `.map` sobre eso revienta la
 * pantalla entera al abrirla. El typecheck y el build no lo ven.
 */
/** Los días válidos, en el orden en que se leen. Coinciden con lo que guarda la base. */
export const DIAS_SEMANA = [
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
  "domingo",
] as const;

/**
 * Cómo se escribe cada día cuando se lee.
 *
 * `DIAS_SEMANA` guarda los valores sin acento porque es lo que hay en la
 * base y con lo que se compara. Pero al vecino y a quien carga la zona hay
 * que mostrarles «miércoles» y «sábado», no el valor crudo.
 */
export const DIA_LEGIBLE: Record<(typeof DIAS_SEMANA)[number], string> = {
  lunes: "Lunes",
  martes: "Martes",
  miercoles: "Miércoles",
  jueves: "Jueves",
  viernes: "Viernes",
  sabado: "Sábado",
  domingo: "Domingo",
};
