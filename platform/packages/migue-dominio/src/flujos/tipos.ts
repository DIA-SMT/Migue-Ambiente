/**
 * Tipos del motor de flujos.
 *
 * Decisión central: el motor es un REDUCTOR PURO. No escribe en la base, no
 * llama a Telegram, no descarga fotos. Recibe estado más mensaje entrante y
 * devuelve estado nuevo, mensajes a enviar y una lista de EFECTOS declarados
 * que el orquestador ejecuta.
 *
 * El motivo es poder testear los cuatro flujos completos —incluida la
 * generación de tickets— sin base de datos, sin red y sin canal conectado. Un
 * flujo con efectos secundarios adentro sólo se puede probar levantando todo.
 */
import type { Catalogo } from "../datos/catalogo.ts";
import type { Presentacion } from "../reglas/presentacion.ts";
import type { Categoria } from "../reglas/volumen.ts";
import type {
  CantidadVista,
  CategoriaFoto,
  EstadoVeredicto,
  MensajeEntrante,
  MensajeSaliente,
  Embolsado,
} from "../mensajeria.ts";

/**
 * Los flujos que existen, como VALOR y no solo como tipo.
 *
 * El tipo se deriva de este array porque hay codigo que necesita la lista en
 * tiempo de ejecucion —las opciones del menu tienen que corresponderse con
 * flujos reales— y un array separado del tipo se desincroniza. Ya paso: el menu
 * ofrecia una opcion «programas» que no era ningun flujo, y elegirla hacia que
 * `iniciarFlujo` recibiera undefined.
 *
 * SEPARA no esta como flujo en la spec —figura como informacion— pero el
 * documento de QA agrega un caso que si requiere capturar datos: los domicilios
 * FUERA de las 4 avenidas, donde el recorrido no llega y hay que coordinar el
 * retiro con el equipo.
 */
export const NOMBRES_FLUJO = [
  "retiro_no_habitual",
  "reclamo_recoleccion",
  // El aviso de un basural o volcadero: un lugar donde OTROS tiran basura. Lo
  // pidió el área al probar el bot (diciembre de 2026): «¿no estaría la opción
  // de volcadero o basural?». Sin ella, ese aviso caía en «el camión no pasó»
  // y quedaba registrado como una falta de recolección.
  "reclamo_basural",
  "reclamo_arrojo",
  "programa_educa",
  "programa_transforma",
  "programa_separa",
  // No lo arranca el router ni está en el menú: lo abre el orquestador cuando
  // saluda a un vecino que ya tiene un pedido en curso. Es un flujo para que un
  // «2» escrito se entienda contra SUS opciones y no contra las del menú.
  "pedido_activo",
  // Tampoco está en el menú: lo abre el botón del aviso del pedido en curso, o
  // el vecino escribiendo que quiere corregir la dirección. Cambia un ticket que
  // ya existe en vez de crear uno.
  "corregir_direccion",
] as const;

export type NombreFlujo = (typeof NOMBRES_FLUJO)[number];

/** Datos que el flujo fue capturando. Serializable: vive en Redis. */
export type DatosFlujo = Readonly<Record<string, unknown>>;

export interface EstadoFlujo {
  readonly flujo: NombreFlujo;
  readonly paso: string;
  readonly datos: DatosFlujo;
  /** Veces que se repitió el paso actual. Corta los bucles infinitos. */
  readonly intentos: number;
  readonly iniciadoEn: string;
  /**
   * Las opciones que el último mensaje le ofreció al vecino.
   *
   * Se guardan para poder entender una respuesta escrita: si el vecino contesta
   * «1» en vez de tocar el botón, hay que saber cuál era la primera opción.
   * Antes de esto, escribir el número no hacía nada y el bot repreguntaba.
   */
  readonly opcionesOfrecidas?:
    | readonly { readonly id: string; readonly etiqueta: string }[]
    | undefined;
}

// ---------------------------------------------------------------------------
// Efectos
// ---------------------------------------------------------------------------

export interface DatosTicket {
  readonly tipo:
    | "Pedido No Habitual"
    | "Falta de Recolección"
    | "Basural o Volcadero"
    | "Vehículo arrojando basura"
    | "Persona arrojando basura";
  readonly direccion: string;
  readonly tipoResiduo: string | null;
  readonly cantidadValor: number | null;
  readonly cantidadUnidad: string | null;
  readonly excedeLimite: boolean;
  readonly retiroParcial: boolean;
  readonly fotoReferencia: string | null;
  readonly diasSinServicio: number | null;
  readonly vencimiento: Date;
  readonly derivadoA: string | null;
  /**
   * Lo que el modelo de visión dijo de la foto. Opcionales: un ticket sin foto
   * no tiene veredicto, y los constructores viejos no se rompen.
   */
  readonly fotoVeredicto?: EstadoVeredicto | null;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
  /**
   * Sólo el retiro: lo que la visión estimó que se ve —cuánto y si está
   * embolsado o suelto— y, si no coincide con lo declarado, por qué (ver
   * `reglas/fotoYDeclarado.ts`). Es para marcar el pedido en el panel, no
   * para decidir nada.
   */
  readonly fotoCantidad?: CantidadVista | null;
  readonly fotoEmbolsado?: Embolsado | null;
  readonly fotoNoCoincide?: string | null;
  /**
   * Lo que la cuadrilla tiene que saber y no entra en otra columna: que la
   * ubicación es aproximada, lo que contó el vecino de un basural, desde
   * cuándo. Va a `notes`, que el panel muestra en la ficha.
   */
  readonly notas?: string | null;
  /**
   * La zona de recolección del lugar, si se supo (ver `reglas/zonas.ts`), y el
   * punto en el mapa. Opcionales por lo mismo que el veredicto.
   */
  readonly zona?: string | null;
  readonly punto?: { readonly lat: number; readonly lon: number } | null;
  /**
   * El mapa no encontró la dirección y el vecino no pudo mandar su ubicación:
   * va como la escribió, y el panel la marca «sin verificar en el mapa» (052).
   */
  readonly sinVerificar?: boolean;
  /**
   * Alguien tira basura: cuándo avisó el vecino. Es el momento en que mandó la
   * foto, que no siempre es el del hecho: los canales le borran a la foto su
   * fecha original (053).
   */
  readonly avisadoEn?: Date | null;
  /** Retiro no habitual: el día (YYYY-MM-DD) en que entra en la orden de su zona. */
  readonly diaCarga?: string | null;
  /**
   * El barrio y el número de distrito del lugar, con las capas del GIS
   * municipal que usa CIMBA (ver `reglas/territorio.ts`). Por el punto, o por el
   * barrio que nombró el vecino. Opcionales por lo mismo que la zona.
   */
  readonly barrio?: string | null;
  readonly distrito?: number | null;
}

/**
 * Un aviso de alguien que tira basura que no alcanza para un reclamo: sin foto,
 * con una donde no se ve quién fue, o con una que no se pudo analizar. El área
 * lo ve aparte, y decide si lo pasa a reclamo o lo descarta (053). NO es un
 * ticket: no entra en la bandeja, ni en la orden, ni en las métricas.
 */
export interface DatosAviso {
  readonly quien: "vehiculo" | "persona";
  /** null si el vecino no pudo decir dónde. */
  readonly direccion: string | null;
  readonly sinVerificar: boolean;
  readonly punto: { readonly lat: number; readonly lon: number } | null;
  readonly zona: string | null;
  readonly barrio: string | null;
  readonly distrito: number | null;
  /** Lo que contó, con sus palabras. Cuándo pasó, si lo dijo, está acá. */
  readonly relato: string | null;
  readonly patente: string | null;
  /** La advertencia sobre el lugar, si es aproximado. */
  readonly nota: string | null;
  readonly fotoReferencia: string | null;
  readonly fotoVeredicto: EstadoVeredicto | null;
  readonly fotoCategoria: CategoriaFoto | null;
  readonly fotoDetalle: string | null;
  /** Cuándo mandó la foto o, si no mandó, cuándo empezó a avisar. */
  readonly avisadoEn: Date;
}

/** La dirección nueva de un retiro en curso (ver `corregirDireccion.ts`). */
export interface DatosCorreccion {
  readonly direccion: string;
  /** La que tenía. Va a la ficha del panel y al pedido de asesor si falla. */
  readonly anterior: string;
  readonly punto: { readonly lat: number; readonly lon: number } | null;
  readonly sinVerificar: boolean;
  readonly barrio: string | null;
  readonly distrito: number | null;
  /**
   * La zona nueva y su orden, sólo si la dirección cambió de zona. null: el
   * pedido queda en la orden que tenía, con el mismo plazo.
   */
  readonly zonaNueva: {
    readonly zona: string;
    /** null si la zona no tiene días cargados en Reglas. */
    readonly diaCarga: string | null;
    readonly vencimiento: Date | null;
  } | null;
  /** La advertencia para la cuadrilla, si la ubicación es aproximada. */
  readonly nota: string | null;
}

export interface DatosSolicitudPrograma {
  readonly programa: "educa" | "transforma" | "separa";
  readonly institucion: string | null;
  readonly responsable: string | null;
  readonly cantidadAlumnos: number | null;
  readonly direccion: string;
  /** Igual que en el ticket: el mapa no la encontró. */
  readonly sinVerificar: boolean;
  readonly telefonoContacto: string | null;
  readonly informacionAdicional: string | null;
  /**
   * Referencia de la foto en el canal, o null si no mandó.
   *
   * Faltaba, y la ausencia tenía un costo silencioso: los flujos emitían
   * `guardar_media` igual, el worker subía el archivo al bucket, y al no haber
   * `photo_ref` en la fila el update de `photo_url` no encontraba a quién
   * pegarle. La foto quedaba huérfana en Storage y el panel decía «sin foto».
   */
  readonly fotoReferencia: string | null;
}

export interface DatosAlertaAsesor {
  /**
   * Teléfono de contacto. En Telegram es siempre null —el canal no lo da y
   * DECIDIMOS no pedírselo al vecino: se lo contesta por el chat—. El campo
   * queda porque en WhatsApp el número viene con el mensaje, salvo que el vecino
   * lo tenga oculto.
   */
  readonly telefono: string | null;
  /** Con qué palabras pidió el asesor, para dar contexto al responder. */
  readonly motivo: string | null;
  /** Sólo si es un retiro que el bot no carga solo. Ver `retiroNoHabitual.ts`. */
  readonly retiro?: DatosRetiroParaAsesor;
}

/**
 * Un retiro que decide un asesor: todo lo que el vecino ya contó, para que
 * quien lo atienda no tenga que preguntárselo de nuevo. NO hay ticket: lo que
 * se junta va acá o se pierde.
 */
export interface DatosRetiroParaAsesor {
  /** Por qué no se cargó solo. Es para el área: al vecino no se le dice. */
  readonly razon: string;
  readonly tipoResiduo: Categoria | null;
  readonly presentacion: Presentacion | null;
  readonly cantidadValor: number | null;
  readonly cantidadUnidad: string | null;
  /** Lo suelto no se cuenta en bolsas: «media camioneta», con sus palabras. */
  readonly cantidadDicha: string | null;
  readonly fotoReferencia: string | null;
  readonly fotoDetalle: string | null;
  readonly direccion: string | null;
  readonly punto: { readonly lat: number; readonly lon: number } | null;
  /** Igual que en el ticket: el mapa no la encontró. */
  readonly sinVerificar: boolean;
  readonly zona: string | null;
  readonly barrio: string | null;
  readonly distrito: number | null;
  /** Sólo en el chat web, y sólo si lo quiso dejar. */
  readonly email: string | null;
}

export type Efecto =
  | { readonly tipo: "crear_ticket"; readonly datos: DatosTicket }
  | { readonly tipo: "crear_solicitud_programa"; readonly datos: DatosSolicitudPrograma }
  /** Alguien tira basura, sin una foto que sirva de prueba. Ver `DatosAviso`. */
  | { readonly tipo: "crear_aviso"; readonly datos: DatosAviso }
  /**
   * Encola la descarga de una foto. El flujo NO espera: guarda la referencia y
   * sigue, para que un vecino no quede esperando la bajada de 5 MB.
   */
  | { readonly tipo: "guardar_media"; readonly referencia: string; readonly proposito: string }
  /**
   * Registra que un vecino pidió hablar con una persona. Canal, nombre y
   * conversación no van acá: salen de la Procedencia, igual que en el ticket.
   */
  | { readonly tipo: "crear_alerta_asesor"; readonly datos: DatosAlertaAsesor }
  /**
   * El vecino dijo si el servicio de su pedido se hizo. Ver
   * `reglas/cumplimiento.ts`: «sí» lo deja resuelto, «no» lo marca incumplido.
   */
  | { readonly tipo: "registrar_cumplimiento"; readonly ticketId: string; readonly cumplido: boolean }
  /**
   * El vecino corrigió la dirección de un retiro que todavía no se hizo. Es el
   * único efecto cuyo fallo SÍ cambia lo que se le dice: confirmarle un cambio
   * que no quedó manda el camión a la dirección equivocada.
   */
  | { readonly tipo: "corregir_direccion"; readonly ticketId: string; readonly datos: DatosCorreccion }
  | { readonly tipo: "cerrar_conversacion"; readonly motivo: string };

// ---------------------------------------------------------------------------
// Definición de un flujo
// ---------------------------------------------------------------------------

export interface ContextoFlujo {
  readonly catalogo: Catalogo;
  /** Inyectado, no `new Date()`: es lo que hace testeable el cálculo de plazos. */
  readonly ahora: Date;
}

export type Transicion =
  /** Pasa al paso `a`. El motor agrega solo el mensaje de apertura del destino. */
  | {
      readonly tipo: "avanzar";
      readonly a: string;
      readonly datos?: DatosFlujo;
      readonly mensajes?: readonly MensajeSaliente[];
      readonly efectos?: readonly Efecto[];
    }
  /**
   * Se queda en el mismo paso. Incrementa el contador de intentos.
   *
   * `datos` existe porque un paso puede aprender algo aunque no pueda avanzar:
   * en «tengo escombros, no sé cuántas bolsas» ya quedó determinada la
   * categoría, y hay que guardarla. Sin esto, el vecino contesta «8» en el
   * turno siguiente y el flujo ya no sabe de qué eran.
   */
  | {
      readonly tipo: "repetir";
      readonly mensaje: MensajeSaliente;
      readonly datos?: DatosFlujo;
      /**
       * No suma un intento. Para la repregunta que no viene de un error del
       * vecino: escribió bien la dirección y es el mapa el que no la tiene. Si
       * sumara, a quien le costó llegar hasta ahí se le cerraría el pedido con
       * la dirección ya dicha. Quien la usa tiene que ponerle su propio techo.
       */
      readonly sinContar?: boolean;
    }
  /** Cierra el flujo con éxito. */
  | {
      readonly tipo: "terminar";
      readonly mensajes: readonly MensajeSaliente[];
      readonly efectos?: readonly Efecto[];
    }
  /** Cierra el flujo sin completarlo (derivación, abandono). */
  | {
      readonly tipo: "abandonar";
      readonly mensajes: readonly MensajeSaliente[];
      readonly motivo: string;
      readonly efectos?: readonly Efecto[];
    }
  /**
   * Cierra este flujo y arranca otro, llevándose lo que ya se sabe.
   *
   * Existe por el reclamo que resultó ser un basural: el vecino eligió «el
   * camión no pasó», mandó la foto, y la foto mostraba un volcadero. Hacerlo
   * empezar de nuevo y volver a mandar la foto y la dirección es justo lo que
   * el QA le criticaba al bot anterior. El motor no conoce los otros flujos, así
   * que devuelve el pedido y el orquestador arranca el destino.
   */
  | {
      readonly tipo: "cambiar_flujo";
      readonly a: NombreFlujo;
      readonly datos: DatosFlujo;
      readonly mensajes?: readonly MensajeSaliente[];
    };

/**
 * Cómo arranca un flujo que sabe leer el mensaje con que lo pidieron.
 *
 *   en         empieza en `paso` con lo que ya se sabe; el motor agrega la
 *              apertura de ese paso detrás de `mensajes`.
 *   terminar   ya estaba todo en el pedido: se cierra en el mismo turno.
 */
export type Arranque =
  | {
      readonly tipo: "en";
      readonly paso: string;
      readonly datos?: DatosFlujo;
      readonly mensajes?: readonly MensajeSaliente[];
    }
  | {
      readonly tipo: "terminar";
      readonly mensajes: readonly MensajeSaliente[];
      readonly efectos?: readonly Efecto[];
    };

export interface DefinicionPaso {
  /**
   * Mensaje con que se abre el paso. Puede devolver varios: el flujo A manda
   * los requisitos y el pedido de foto como dos mensajes seguidos, que es como
   * lo describe la spec.
   */
  readonly abrir?: (ctx: ContextoFlujo, datos: DatosFlujo) => readonly MensajeSaliente[];
  /** Procesa la respuesta del vecino. */
  readonly procesar: (
    ctx: ContextoFlujo,
    datos: DatosFlujo,
    entrante: MensajeEntrante,
  ) => Transicion;
  /**
   * Intentos permitidos antes de ofrecer una salida.
   *
   * La spec dice «loop hasta recibir imagen» para la foto del flujo A. Un
   * bucle sin techo deja al vecino atrapado: si no puede sacar la foto, no
   * tiene forma de salir más que abandonar la conversación. Con techo, el bot
   * le ofrece una alternativa.
   */
  readonly maxIntentos?: number;
  /**
   * En este paso decir que no es una respuesta, no una salida.
   *
   * «No quiero» y «nada» cancelan el trámite (`quiereSalir`), y está bien
   * mientras el bot pide algo que hace falta. Cuando lo que pide es opcional,
   * como el mail, «no quiero» contesta la pregunta: tirar un pedido con la foto
   * y la dirección ya cargadas por eso sería al revés de lo que el vecino dijo.
   *
   * Puede depender de lo que se sabe: en el paso de la dirección, «no quiero»
   * es una salida, salvo cuando lo que se le pidió es la ubicación de un lugar
   * que ya escribió.
   */
  readonly aceptaUnNo?: boolean | ((datos: DatosFlujo) => boolean);
}

export interface DefinicionFlujo {
  readonly nombre: NombreFlujo;
  readonly pasoInicial: string;
  readonly pasos: Readonly<Record<string, DefinicionPaso>>;
  /**
   * El flujo es un menú, no un trámite: si el vecino no elige ninguna de las
   * opciones ofrecidas —escribe una pregunta, saluda, cuenta otra cosa—, el
   * orquestador lo suelta y procesa el mensaje como si no hubiera flujo.
   * Repreguntar «elegí una opción» a quien preguntó otra cosa es el bucle que
   * el QA le criticaba al bot anterior.
   */
  readonly soloOpciones?: boolean;
  /**
   * Opcional: decide dónde arranca a partir de lo que ya se sabe.
   *
   * `entrante` es el mensaje con el que el vecino PIDIÓ el trámite, cuando lo
   * escribió con sus palabras —«vivo en 9 de Julio y Matheu y tiran basura en
   * la esquina»—; es null si lo eligió del menú o si viene de otro flujo, y en
   * ese caso lo que se sabe llega en `datos`. Sin esto el bot le preguntaba
   * dónde era a quien se lo acababa de decir.
   */
  readonly iniciar?: (
    ctx: ContextoFlujo,
    datos: DatosFlujo,
    entrante: MensajeEntrante | null,
  ) => Arranque;
  /**
   * Qué se le dice si lo cancela o si no se logra avanzar. Sin esto, los
   * mensajes del motor: «cancelé el pedido», «lo dejo sin registrar». Los dos
   * mienten en un trámite que cambia un pedido ya cargado: el vecino leería que
   * se quedó sin su retiro.
   */
  readonly siNoSeCompleta?: (ctx: ContextoFlujo, datos: DatosFlujo) => MensajeSaliente;
  /**
   * Opcional, para los trámites que piden un lugar: el que se escribió en este
   * mensaje y conviene ubicar en el mapa, o null. `paso` es null en el mensaje
   * con que lo pidió.
   *
   * El orquestador la busca ANTES del reductor, que es puro y no sale a
   * internet, y el punto le llega pegado al mensaje (`entrante.geo`). Por eso
   * tiene que leer exactamente lo que va a leer el paso: el punto se usa sólo
   * si la consulta es el mismo texto que el paso guarda como dirección. Y lo
   * que no se va a guardar como lugar no se manda a buscar: sale a un servicio
   * de afuera.
   */
  readonly lugarParaElMapa?: (
    paso: string | null,
    datos: Readonly<Record<string, unknown>> | null,
    entrante: MensajeEntrante,
  ) => LugarParaElMapa | null;
}

/** Un lugar escrito, para preguntarle al mapa. */
export interface LugarParaElMapa {
  /** El texto exacto que el flujo va a guardar como dirección. */
  readonly texto: string;
  /**
   * ¿El buscador entiende esta forma de decir un lugar? Sólo calle y altura.
   * Una esquina o «manzana B casa 12» no las resuelve: ésas no se mandan a
   * ningún lado y cuentan como que no están en el mapa.
   */
  readonly buscable: boolean;
}

export interface ResultadoAvance {
  /** null = el flujo terminó y hay que limpiar el estado. */
  readonly estado: EstadoFlujo | null;
  readonly salientes: readonly MensajeSaliente[];
  readonly efectos: readonly Efecto[];
  /** Presente sólo si el flujo cerró sin completarse. */
  readonly abandonadoPor?: string;
  /** El flujo pidió seguir en otro, con estos datos. Lo arranca el orquestador. */
  readonly cambiarA?: { readonly flujo: NombreFlujo; readonly datos: DatosFlujo };
}
