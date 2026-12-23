/**
 * Orquestador: decide qué responde el bot a cada mensaje.
 *
 * Es el bucle central y NO conoce ningún canal. Recibe un mensaje canónico y
 * devuelve mensajes canónicos; quien traduce a Telegram o a WhatsApp es el
 * adaptador. Esa frontera es la que permitió sumar WhatsApp y el chat web como
 * adaptadores, sin un orquestador por canal.
 *
 * Orden de resolución, y el orden es la política:
 *
 *   1. Exclusiones      un olor a gas se deriva antes de preguntar nada más
 *   2. Voto             si tocó el pulgar, se registra y se contesta eso
 *   2c. Su pedido       «ya pasaron», o la respuesta a «¿se hizo el servicio?»
 *   2d. Su dirección    quiere corregir la del retiro que tiene en curso
 *   3. Flujo activo     si hay una conversación a medias, se continúa
 *   4. Router           se clasifica y se decide
 *   5. Conocimiento     o se responde, o se admite que no se sabe
 *
 * Todas las dependencias con efectos —base de datos, Redis, modelos— entran
 * por parámetro. Eso hace que la suite pruebe el bucle completo, incluida la
 * generación de tickets, sin levantar nada.
 */
import { evaluarExclusiones, corta, type ReglaExclusion } from "../reglas/exclusiones.ts";
import {
  avanzarFlujo,
  cancelar,
  iniciarFlujo,
  quiereSalir,
} from "../flujos/motor.ts";
import { flujoRetiroNoHabitual } from "../flujos/retiroNoHabitual.ts";
import { flujoReclamoRecoleccion } from "../flujos/reclamoRecoleccion.ts";
import { flujoReclamoBasural } from "../flujos/reclamoBasural.ts";
import { flujoReclamoArrojo } from "../flujos/reclamoArrojo.ts";
import { flujoCorregirDireccion } from "../flujos/corregirDireccion.ts";
import {
  avisoDePedido,
  flujoPedidoActivo,
  INTENCION_DEL_AVISO,
  type ResumenPedido,
} from "../flujos/pedidoActivo.ts";
import { pideCorregirLaDireccion } from "../reglas/correccion.ts";
import { mensajeDeAsesor } from "../flujos/asesor.ts";
import { diceQueSeCumplio, respuestaSiNo } from "../reglas/cumplimiento.ts";
import { enLocal } from "../reglas/sla.ts";
import {
  flujoProgramaEduca,
  flujoProgramaSepara,
  flujoProgramaTransforma,
} from "../flujos/programas.ts";
import {
  correccionDe,
  cumplimientoDe,
  OPCIONES_MENU,
  opcionesDeVoto,
  opcionesDeVotoTramite,
  OPCIONES_VALORACION,
  OPCIONES_VALORACION_TRAMITE,
  type SobreQue,
  resolverOpcion,
  votoDe,
  type Voto,
} from "../flujos/opciones.ts";
import { decidir, type Clasificacion } from "../ia/router.ts";
import {
  leerConfig,
  leerTexto,
  textoConRespaldo,
  tieneTexto,
  type Catalogo,
} from "../datos/catalogo.ts";
import { interpolar, recortar } from "../texto.ts";
import {
  decir,
  preguntar,
  textoEfectivo,
  type Canal,
  type MensajeEntrante,
  type VeredictoFoto,
  type MensajeSaliente,
  type OpcionRespuesta,
} from "../mensajeria.ts";
import { almacenEnMemoria, claveDeEstado, type AlmacenEstado } from "./almacen.ts";
import { presentacion } from "./presentacion.ts";
import type { DefinicionFlujo, Efecto, EstadoFlujo, NombreFlujo } from "../flujos/tipos.ts";
import type { FlujoConVision } from "../ia/vision.ts";
import type { Respuesta } from "../conocimiento/responder.ts";
import type { EntranteRegistrado, OrigenRespuesta, TrazaMensaje } from "../datos/conversaciones.ts";
import type { MotivoSinRespuesta, Procedencia } from "../datos/registros.ts";
import type { ResultadoEfecto } from "../datos/efectos.ts";

/** Los flujos, indexados por nombre. El Record obliga a registrar todos. */
const FLUJOS: Readonly<Record<NombreFlujo, DefinicionFlujo>> = {
  retiro_no_habitual: flujoRetiroNoHabitual,
  reclamo_recoleccion: flujoReclamoRecoleccion,
  reclamo_basural: flujoReclamoBasural,
  reclamo_arrojo: flujoReclamoArrojo,
  programa_educa: flujoProgramaEduca,
  programa_transforma: flujoProgramaTransforma,
  programa_separa: flujoProgramaSepara,
  pedido_activo: flujoPedidoActivo,
  corregir_direccion: flujoCorregirDireccion,
};

// ---------------------------------------------------------------------------
// Puertos
// ---------------------------------------------------------------------------

/** Escritura durable. Se inyecta para poder falsearla en las pruebas. */
export interface Persistencia {
  abrirConversacion(entrante: MensajeEntrante): Promise<{ id: string; esNueva: boolean }>;
  registrarEntrante(conversacionId: string, entrante: MensajeEntrante): Promise<EntranteRegistrado>;
  registrarSaliente(
    conversacionId: string,
    saliente: MensajeSaliente,
    traza: TrazaMensaje,
  ): Promise<string>;
  /**
   * El `origen_respuesta` del último saliente de la conversación, o null si no
   * hay ninguno. El aviso del pedido en curso no cuenta: acompaña a la
   * respuesta, y contarlo taparía el menú que va antes.
   *
   * Se usa para saber si ya se mostró el menú y el vecino insistió. Se lee de la
   * BASE y no de un contador en Redis a propósito: el estado del flujo vive en
   * Redis con vencimiento, y un contador que se pierde al vencer haría que el
   * bot vuelva a mostrar el menú para siempre — que es exactamente el bucle que
   * la derivación viene a cortar. La base ya tiene el dato.
   */
  ultimoOrigenSaliente(conversacionId: string): Promise<string | null>;
  actualizarFlujo(conversacionId: string, flujo: string | null, paso: string | null): Promise<void>;
  cerrarConversacion(conversacionId: string, estado: "cerrada" | "derivada" | "abandonada"): Promise<void>;
  aplicarEfectos(efectos: readonly Efecto[], procedencia: Procedencia): Promise<ResultadoEfecto[]>;
  /**
   * El pedido en curso más reciente de este vecino, o null. Lo usan el saludo
   * (menú de pedido activo), el «ya pasaron» (paso 2c) y el aviso que acompaña
   * cada respuesta (`avisoDelPedido`). Si falla, el
   * orquestador sigue como si no hubiera pedido: es contexto, no una condición.
   */
  pedidoAbierto(canal: Canal, canalUsuarioId: string): Promise<ResumenPedido | null>;
  /**
   * El retiro en curso al que este vecino le puede corregir la dirección: el del
   * botón que tocó, o el último si lo pidió escribiendo (`ticketId` null). null
   * si no hay, si no es suyo o si ya se hizo.
   */
  retiroParaCorregir(
    canal: Canal,
    canalUsuarioId: string,
    ticketId: string | null,
  ): Promise<ResumenPedido | null>;
  registrarSinRespuesta(opciones: {
    pregunta: string;
    motivo: MotivoSinRespuesta;
    conversacionId: string | null;
    mensajeId: string | null;
    confianza: number | null;
  }): Promise<unknown>;
  /**
   * Guarda el voto sobre la última respuesta.
   *
   * Los tres desenlaces son distintos y el bot los trata distinto:
   *
   *   { id: "…", yaHabiaVotado: false }  se registró ahora  -> agradecer
   *   { id: "…", yaHabiaVotado: true }   ya estaba          -> callarse
   *   { id: null, yaHabiaVotado: false } no había qué votar -> callarse
   *
   * El segundo caso es el que arregla la 029: el primer toque gana, y sin este
   * dato el bot no puede callarse en el momento correcto — o agradece de nuevo
   * en cada toque, que es el bug, o no agradece nunca.
   */
  registrarVoto(
    conversacionId: string,
    voto: Voto,
    mensajeId: string | null,
    sobre: SobreQue,
  ): Promise<{ id: string | null; yaHabiaVotado: boolean }>;
  /**
   * Intenta pegar este texto como explicación del último voto negativo.
   * Devuelve si correspondía: cuando es false, el texto era otra cosa.
   */
  comentarVoto(conversacionId: string, comentario: string): Promise<boolean>;
}

export interface Puertos {
  readonly almacen: AlmacenEstado;
  readonly obtenerCatalogo: () => Promise<Catalogo>;
  readonly clasificar: (texto: string, catalogo: Catalogo) => Promise<Clasificacion>;
  readonly responder: (consulta: string, catalogo: Catalogo) => Promise<Respuesta>;
  /**
   * Verifica la foto con el modelo de visión. Lo implementa el bot: descarga
   * los bytes del canal y llama a `evaluarFoto`. null significa «no se pudo»
   * y el flujo lo trata como no_evaluada. No debería lanzar, pero el
   * orquestador igual lo envuelve en catch: una foto jamás tumba el turno.
   */
  readonly analizarFoto: (
    referencia: string,
    contexto: {
      readonly flujo: FlujoConVision;
      /** La referencia es opaca y por canal: el bot elige de dónde descargar. */
      readonly canal: Canal;
      /** El paso que espera la foto: el reclamo por arrojo juzga distinto según el paso. */
      readonly paso?: string;
    },
  ) => Promise<VeredictoFoto | null>;
  /**
   * Ubica una dirección escrita en el mapa. Lo implementa el bot
   * (`geocodificador.ts`, contra OpenStreetMap). «no_encontrada» es que el mapa
   * no la tiene, y el trámite le pide al vecino su ubicación; null es que no se
   * pudo preguntar, y el trámite sigue sin punto y sin pedirle nada.
   * Opcional: las pruebas y la demo no salen a internet.
   */
  readonly ubicarDireccion?: (
    direccion: string,
  ) => Promise<{ lat: number; lon: number } | "no_encontrada" | null>;
  readonly persistencia: Persistencia;
  /** Inyectado y no `new Date()`: es lo que hace testeables los plazos. */
  readonly ahora: () => Date;
}

/**
 * En qué paso de qué flujo vale la pena mirar la foto.
 *
 * El gate es (flujo, paso) y no sólo el flujo: una foto tardía en un paso que
 * la ignora pagaría descarga y modelo para que nadie lea el veredicto.
 */
const PASOS_CON_VISION: ReadonlyMap<FlujoConVision, ReadonlySet<string>> = new Map([
  // Todos los pasos hasta la foto: ahora se pide después del tipo y la
  // cantidad, y quien la manda antes no la tiene que mandar de nuevo.
  ["retiro_no_habitual", new Set(["residuo", "presentacion", "cantidad", "foto"])],
  ["reclamo_recoleccion", new Set(["diagnostico", "ubicacion"])],
  ["reclamo_basural", new Set(["ubicacion", "foto"])],
  // También el lugar: la foto que aparece tarde decide si es un reclamo o un
  // aviso sin evidencia clara.
  ["reclamo_arrojo", new Set(["foto_vehiculo", "foto_persona", "ubicacion"])],
]);

/**
 * Con qué paso mirar la foto que llegó, o null si no hay que mirarla. El reclamo
 * por arrojo juzga distinto un vehículo y una persona, así que en el paso del
 * lugar se le dice cuál es; y si ya tiene una foto que sirve, otra no agrega.
 */
function pasoDeVision(estado: EstadoFlujo): string | null {
  if (!tieneVision(estado.flujo) || !PASOS_CON_VISION.get(estado.flujo)!.has(estado.paso)) return null;
  if (estado.flujo !== "reclamo_arrojo" || estado.paso !== "ubicacion") return estado.paso;
  if (estado.datos["fotoVeredicto"] === "valida") return null;
  return estado.datos["quien"] === "vehiculo" ? "foto_vehiculo" : "foto_persona";
}

function tieneVision(flujo: NombreFlujo): flujo is FlujoConVision {
  return PASOS_CON_VISION.has(flujo as FlujoConVision);
}

export interface Resultado {
  readonly salientes: readonly MensajeSaliente[];
  readonly conversacionId: string;
  readonly origenRespuesta: OrigenRespuesta;
  readonly flujoActivo: NombreFlujo | null;
  readonly efectos: readonly ResultadoEfecto[];
  /**
   * true si el entrante era un reintento ya visto (mismo canalMensajeId): no
   * hubo turno. Los salientes vienen vacíos; el campo existe para que el
   * adaptador pueda loguear la verdad en vez de un «atendido» que no pasó.
   */
  readonly duplicado?: boolean;
  /**
   * El teclado del mensaje que se acaba de tocar ya no sirve: el canal tiene
   * que quitarlo.
   *
   * Existe porque Telegram deja los botones vivos para siempre. Con la encuesta
   * eso se notaba: el vecino votaba, y podía seguir tocando 👍 👎 👍 sin que
   * nada le dijera que su voto ya estaba tomado.
   *
   * La DECISIÓN vive acá y la MANERA vive en el canal, que es la única división
   * que se sostiene: Telegram borra el teclado con `editMessageReplyMarkup`, y
   * WhatsApp no puede editar un mensaje ya enviado —ahí el bloqueo lo hace sólo
   * la base—. Un adaptador que decidiera esto por su cuenta tendría que saber
   * qué es un voto, y eso es del dominio.
   */
  readonly quitarBotones: boolean;
}

// ---------------------------------------------------------------------------
// Bucle principal
// ---------------------------------------------------------------------------

export async function procesarMensaje(
  entrante: MensajeEntrante,
  puertos: Puertos,
): Promise<Resultado> {
  const catalogo = await puertos.obtenerCatalogo();
  const conversacion = await puertos.persistencia.abrirConversacion(entrante);
  const registrado = await puertos.persistencia.registrarEntrante(conversacion.id, entrante);

  // Un reintento del canal (mismo wamid) corta ACÁ: antes de las exclusiones,
  // del voto, del flujo y del modelo. Cero efectos y cero salientes — la
  // primera entrega ya contestó. Es la otra mitad del dedupe de la 035.
  if (registrado.duplicado) {
    return {
      salientes: [],
      conversacionId: conversacion.id,
      origenRespuesta: "fallback",
      flujoActivo: null,
      efectos: [],
      quitarBotones: false,
      duplicado: true,
    };
  }
  const mensajeId = registrado.id;

  const texto = textoEfectivo(entrante);
  const clave = claveDeEstado(entrante.canal, entrante.canalUsuarioId);
  const procedencia: Procedencia = {
    canal: entrante.canal,
    canalUsuarioId: entrante.canalUsuarioId,
    nombreUsuario: entrante.nombreUsuario ?? null,
    conversacionId: conversacion.id,
  };

  const estadoPrevio = await puertos.almacen.leer(clave);

  // -------------------------------------------------------------------------
  // 1 · Exclusiones
  // -------------------------------------------------------------------------
  // Corren ANTES del flujo activo, y eso es deliberado: si un vecino escribe
  // «hay olor a gas» en medio de un pedido de escombros, corresponde derivarlo
  // ya, no terminar de preguntarle cuántas bolsas tiene. Por eso la regla de
  // gas tiene la prioridad más alta.
  //
  // Configurable porque tiene un costo: una palabra genérica cargada en el
  // panel podría interrumpir flujos legítimos. Si eso molesta, se apaga sin
  // deploy.
  const exclusionesEnFlujo =
    leerConfig(catalogo, "exclusiones_durante_flujo", true) === true;

  if (texto !== "" && (estadoPrevio === null || exclusionesEnFlujo)) {
    const coincidencia = evaluarExclusiones(texto, catalogo.reglasExclusion);
    if (coincidencia !== null && corta(coincidencia)) {
      await puertos.almacen.borrar(clave);
      await puertos.persistencia.cerrarConversacion(conversacion.id, "derivada");

      return await responderCon(
        [decir(coincidencia.regla.respuesta, "nada")],
        {
          conversacionId: conversacion.id,
          origenRespuesta: "exclusion",
          flujoActivo: null,
          efectos: [],
        },
        { intencion: coincidencia.regla.nombre, origenRespuesta: "exclusion" },
        puertos,
        esPorGas(coincidencia.regla) ? null : await avisoDelPedido(entrante, catalogo, puertos),
      );
    }
  }

  // -------------------------------------------------------------------------
  // 2 · ¿Votó?
  // -------------------------------------------------------------------------
  // Va ANTES del flujo activo, y no es una preferencia de orden: Telegram deja
  // los teclados en línea viejos VIVOS para siempre. El vecino puede recibir una
  // respuesta con los botones de pulgar, después arrancar un pedido de retiro, y
  // recién entonces subir en el historial y tocar el pulgar. Si esto estuviera
  // después, ese toque entraría como respuesta al paso actual del flujo —
  // «voto_util» como dirección, por ejemplo— y el vecino recibiría un «no
  // entendí» por haber usado un botón que el bot le ofreció.
  //
  // Y por eso mismo el voto NO toca el estado del flujo ni lo cierra: se
  // registra, se contesta, y la conversación a medias sigue exactamente donde
  // estaba. El siguiente mensaje la continúa.
  const reconocido = votoDe(entrante);
  if (reconocido !== null) {
    const { voto, sobre, mensajeId } = reconocido;
    // `mensajeId` viene del botón. Si es null —emoji suelto, o un teclado de
    // antes de este cambio— la base cae a su respaldo por conversación.
    const { id: idDelVoto, yaHabiaVotado } = await puertos.persistencia.registrarVoto(
      conversacion.id,
      voto,
      mensajeId,
      sobre,
    );

    // Tras un pulgar abajo se pide el detalle; tras uno arriba se agradece y se
    // corta. Los dos textos son opcionales: vaciarlos desde el panel deja el
    // voto registrándose en silencio, sin que Migue conteste nada.
    //
    // Si el voto NO se pudo guardar, no se agradece. Decirle «¡Buenísimo!» a
    // alguien cuyo voto se perdió lo confirma de algo que no pasó, y para el
    // área es una medición perdida sin ningún síntoma. Se calla y el mensaje
    // sigue su curso normal, así que al menos el vecino recibe algo útil.
    // Tras un pulgar abajo la pregunta depende de QUÉ se calificó. «¿Qué te falta
    // saber?» no tiene sentido cuando lo que estuvo difícil fue el trámite: ahí
    // lo que hace falta saber es qué paso se complicó.
    const clave_texto =
      voto === "util"
        ? "voto_gracias_util"
        : sobre === "tramite"
          ? "voto_tramite_detalle"
          : "voto_pedir_detalle";

    // Y si el voto YA ESTABA, tampoco se contesta. Esto es el arreglo de lo que
    // se vio probando: los botones de Telegram quedan vivos, el vecino tocaba
    // 👍 👎 👍 y Migue agradecía cada vez, como si cada toque contara. Ahora el
    // primer toque gana en la base (029) y el bot se calla en los siguientes.
    //
    // Callarse es mejor que decir «ya lo registré»: el teclado desaparece en el
    // mismo turno, así que un segundo toque sólo puede venir de un mensaje
    // viejo del historial, y contestarle algo a eso reabre una conversación que
    // el vecino ya cerró.
    const salientes =
      idDelVoto !== null && !yaHabiaVotado && tieneTexto(catalogo, clave_texto)
        ? [decir(leerTexto(catalogo, clave_texto), voto === "util" ? "nada" : "texto")]
        : [];

    return await responderCon(
      salientes,
      {
        conversacionId: conversacion.id,
        origenRespuesta: "flujo",
        // El teclado se quita en cuanto el voto quedó tomado —ahora o antes—.
        // Si NO se pudo tomar (`idDelVoto === null`, un botón de una charla que
        // ya no existe) se dejan los botones: quitarlos le sacaría al vecino la
        // única manera de reintentar sin decirle que algo falló.
        quitarBotones: idDelVoto !== null,
        // Se informa el flujo que sigue abierto, si había uno. Decir null acá
        // haría que el panel mostrara la conversación como charla libre cuando
        // en realidad tiene un pedido a medias.
        flujoActivo: estadoPrevio?.flujo ?? null,
        efectos: [],
      },
      { intencion: `voto_${voto}`, origenRespuesta: "flujo" },
      puertos,
    );
  }

  // -------------------------------------------------------------------------
  // Un menú a medias no retiene a nadie
  // -------------------------------------------------------------------------
  // El menú de pedido activo es un flujo (`soloOpciones`) sólo para que un «2»
  // escrito se entienda contra SUS opciones. Si el vecino escribe otra cosa —
  // una pregunta, «ya pasaron»—, se suelta acá y el mensaje sigue su curso
  // normal, en vez de recibir «elegí una opción».
  let estadoVigente = estadoPrevio;
  if (estadoVigente !== null && FLUJOS[estadoVigente.flujo]?.soloOpciones === true) {
    const ofrecidas = estadoVigente.opcionesOfrecidas ?? [];
    const elige =
      (entrante.seleccion != null && ofrecidas.some((o) => o.id === entrante.seleccion)) ||
      resolverOpcion(entrante.texto, ofrecidas) !== null;
    if (!elige) {
      await puertos.almacen.borrar(clave);
      await puertos.persistencia.actualizarFlujo(conversacion.id, null, null);
      estadoVigente = null;
    }
  }

  // -------------------------------------------------------------------------
  // 2c · ¿Está contestando por su pedido?
  // -------------------------------------------------------------------------
  // Dos caminos, los dos del bot de WhatsApp del área:
  //
  //   · Tocó «Sí» o «No» en la pregunta que se manda al vencer el plazo
  //     (`seguimientoPlazo.ts`). El botón trae el id del ticket. Como el voto,
  //     vale aunque haya un trámite a medias y no lo toca.
  //   · Escribió «ya pasaron», «listo», o «sí»/«no» a esa pregunta. Sólo sin
  //     trámite a medias —ahí un «sí» contesta otra cosa— y sólo si tiene un
  //     pedido en curso. La base se consulta únicamente cuando el texto lo
  //     justifica: un «sí» suelto no cuesta un viaje si no hay pedido.
  //
  // Un «listo» recién hecho el pedido es un «listo, gracias», no un aviso de
  // que pasó el camión: cuenta sólo si el servicio ya pudo haber pasado (ver
  // `puedeHaberPasado`). Si no cuenta, el mensaje sigue su curso normal.
  const tocado = cumplimientoDe(entrante);
  let sobrePedido: { pedido: ResumenPedido | null; ticketId: string; cumplido: boolean } | null = null;
  if (tocado !== null && tocado.ticketId !== null) {
    sobrePedido = { pedido: null, ticketId: tocado.ticketId, cumplido: tocado.cumplido };
  } else if (estadoVigente === null && entrante.seleccion == null && texto !== "") {
    const siNo = respuestaSiNo(texto);
    const avisa = diceQueSeCumplio(texto);
    if (siNo !== null || avisa) {
      const pedido = await puertos.persistencia
        .pedidoAbierto(entrante.canal, entrante.canalUsuarioId)
        .catch(() => null);
      if (pedido !== null && pedido.esperaRespuesta && siNo !== null) {
        sobrePedido = { pedido, ticketId: pedido.id, cumplido: siNo === "si" };
      } else if (pedido !== null && avisa && puedeHaberPasado(pedido, puertos.ahora())) {
        sobrePedido = { pedido, ticketId: pedido.id, cumplido: true };
      }
    }
  }

  if (sobrePedido !== null) {
    const { pedido, ticketId, cumplido } = sobrePedido;
    const declarados: Efecto[] = [{ tipo: "registrar_cumplimiento", ticketId, cumplido }];
    if (!cumplido) {
      // El incumplimiento llega al área como un pedido de asesor: es la lista
      // que alguien ya mira todos los días. Lleva el pedido para que quien lo
      // atienda empiece por ahí.
      declarados.push({
        tipo: "crear_alerta_asesor",
        datos: {
          telefono: entrante.telefono ?? null,
          motivo: recortar(
            pedido !== null
              ? `🚨 Incumplimiento: el vecino dice que no se hizo su pedido (${pedido.tipo} en ${pedido.direccion}).`
              : `🚨 Incumplimiento: el vecino dice que no se hizo su pedido (ticket ${ticketId}).`,
            500,
          ),
        },
      });
    }
    const efectos = await puertos.persistencia.aplicarEfectos(declarados, procedencia);
    const claveTexto = cumplido ? "seguimiento_cumplido" : "seguimiento_incumplido";
    const respaldo = cumplido ? GRACIAS_POR_AVISAR : LAMENTAMOS_INCUMPLIMIENTO;

    return await responderCon(
      [decir(tieneTexto(catalogo, claveTexto) ? leerTexto(catalogo, claveTexto) : respaldo, "nada")],
      {
        conversacionId: conversacion.id,
        origenRespuesta: "flujo",
        // El botón se quita en cuanto se tomó la respuesta, como el del voto.
        quitarBotones: tocado !== null,
        // Un trámite a medias sigue donde estaba.
        flujoActivo: estadoVigente?.flujo ?? null,
        efectos,
      },
      { intencion: cumplido ? "pedido_cumplido" : "pedido_incumplido", origenRespuesta: "flujo" },
      puertos,
    );
  }

  // -------------------------------------------------------------------------
  // 2d · ¿Quiere corregir la dirección de su retiro?
  // -------------------------------------------------------------------------
  // Tocó el botón del aviso, o lo escribió. El botón vale aunque haya un
  // trámite a medias, porque queda en la charla: ahí no se lo pisa, se le dice
  // que lo termine primero. Escrito cuenta sólo sin trámite —en el paso de la
  // dirección, «me equivoqué de dirección» habla de la que está dando— y sólo si
  // tiene un retiro en curso; si no, el mensaje sigue su camino.
  const correccionTocada = correccionDe(entrante);
  if (correccionTocada !== null || (estadoVigente === null && pideCorregirLaDireccion(entrante.texto))) {
    if (estadoVigente !== null && estadoVigente.flujo !== "corregir_direccion") {
      return await responderCon(
        [decir(textoConRespaldo(catalogo, "correccion_en_tramite", CORRECCION_EN_TRAMITE), "nada")],
        {
          conversacionId: conversacion.id,
          origenRespuesta: "flujo",
          flujoActivo: estadoVigente.flujo,
          efectos: [],
        },
        { intencion: "corregir_direccion", origenRespuesta: "flujo" },
        puertos,
      );
    }

    const pedido = await puertos.persistencia
      .retiroParaCorregir(entrante.canal, entrante.canalUsuarioId, correccionTocada)
      .catch(() => null);

    if (pedido !== null) {
      const datos = { pedido };
      const inicio = iniciarFlujo(
        flujoCorregirDireccion,
        { catalogo, ahora: puertos.ahora() },
        datos,
        await conPuntoDeLaDireccion(entrante, "corregir_direccion", null, datos, catalogo, puertos),
      );
      await guardarAvance(inicio.estado, clave, conversacion.id, puertos);
      const hecho = await aplicar(inicio, entrante, catalogo, procedencia, puertos);
      return await responderCon(
        hecho.salientes,
        {
          conversacionId: conversacion.id,
          origenRespuesta: "flujo",
          flujoActivo: inicio.estado?.flujo ?? null,
          efectos: hecho.efectos,
        },
        { intencion: "corregir_direccion", origenRespuesta: "flujo" },
        puertos,
      );
    }

    if (correccionTocada !== null) {
      return await responderCon(
        [decir(textoConRespaldo(catalogo, "correccion_sin_pedido", CORRECCION_SIN_PEDIDO), "nada")],
        {
          conversacionId: conversacion.id,
          origenRespuesta: "flujo",
          // Ese botón ya no sirve: el pedido se hizo o se cerró.
          quitarBotones: true,
          flujoActivo: estadoVigente?.flujo ?? null,
          efectos: [],
        },
        { intencion: "corregir_direccion", origenRespuesta: "flujo" },
        puertos,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 2b · ¿Este texto explica un pulgar abajo reciente?
  // -------------------------------------------------------------------------
  // Se pregunta en CADA mensaje con texto y la base decide, en vez de que el bot
  // recuerde que dejó un voto esperando. Cuesta una consulta indexada por
  // mensaje —nada, al lado de la llamada al modelo que viene después— y a cambio
  // no hay estado que se desincronice ni que se pierda si Redis se vacía.
  //
  // No se corta el procesamiento si el comentario se guardó: «yo pregunté por
  // escombros, no por poda» es a la vez la explicación del voto Y una consulta
  // nueva. Guardarla y contestar «gracias» dejaría al vecino sin respuesta por
  // segunda vez, que es exactamente lo que se estaba midiendo.
  // Dos guardas, y las dos vienen de fallas concretas:
  //
  //   `entrante.seleccion` — `texto` es en realidad `textoEfectivo()`, que
  //   devuelve `seleccion ?? texto`. Un toque de botón dejaba el ID INTERNO
  //   guardado como la explicación del vecino: «retiro_no_habitual» aparecía en
  //   la lista de conversaciones como lo que dijo que le faltaba.
  //
  //   `estadoPrevio` — con un trámite abierto, el texto es la respuesta a un
  //   paso, no una explicación. Se guardaba «Lamadrid 550» como el motivo por el
  //   que la respuesta no sirvió: además de mentir, copiaba la dirección de un
  //   vecino a una tabla que no es la del pedido, y de ahí a la LISTA de
  //   conversaciones. Y consumía el cupo de comentario, así que la explicación
  //   real, si llegaba después, ya no entraba.
  if (texto !== "" && entrante.seleccion == null && estadoVigente === null) {
    await puertos.persistencia.comentarVoto(conversacion.id, texto);
  }

  // -------------------------------------------------------------------------
  // 3 · Flujo activo
  // -------------------------------------------------------------------------
  if (estadoVigente !== null) {
    const definicion = FLUJOS[estadoVigente.flujo];

    // Un flujo o un paso guardado que ya no existe en el código —por un cambio
    // entre deploys— no puede dejar al vecino atascado: el motor lanzaría en
    // cada mensaje hasta que venza el estado en Redis.
    if (definicion?.pasos[estadoVigente.paso] === undefined) {
      await puertos.almacen.borrar(clave);
      await puertos.persistencia.actualizarFlujo(conversacion.id, null, null);
    } else {
      // Si el turno trae una foto y el paso la espera, se evalúa con visión
      // ANTES de avanzar, y el veredicto viaja pegado a la media: el reductor
      // sigue puro —lo lee como dato— y el fallo degrada a «sin veredicto»,
      // que el flujo registra como no_evaluada. Nunca bloquea ni lanza.
      const saliendo = quiereSalir(entrante, definicion.pasos[estadoVigente.paso], estadoVigente.datos);
      let paraElFlujo = entrante;
      const pasoConVision = pasoDeVision(estadoVigente);
      if (
        !saliendo &&
        entrante.media?.tipo === "imagen" &&
        tieneVision(estadoVigente.flujo) &&
        pasoConVision !== null
      ) {
        const veredicto = await puertos
          .analizarFoto(entrante.media.referencia, {
            flujo: estadoVigente.flujo,
            canal: entrante.canal,
            paso: pasoConVision,
          })
          .catch(() => null);
        if (veredicto !== null) {
          paraElFlujo = { ...entrante, media: { ...entrante.media, veredicto } };
        }
      }

      // La dirección escrita se ubica en el mapa ANTES del reductor, por lo
      // mismo que la foto: el reductor es puro, y el punto le llega como dato.
      if (!saliendo) {
        paraElFlujo = await conPuntoDeLaDireccion(
          paraElFlujo,
          estadoVigente.flujo,
          estadoVigente.paso,
          estadoVigente.datos,
          catalogo,
          puertos,
        );
      }

      const ctxFlujo = { catalogo, ahora: puertos.ahora() };
      const pasoDado = saliendo
        ? cancelar(definicion.siNoSeCompleta?.(ctxFlujo, estadoVigente.datos))
        : avanzarFlujo(definicion, estadoVigente, paraElFlujo, ctxFlujo);

      // El flujo pidió seguir en otro —el reclamo cuya foto era un volcadero—:
      // se arranca el destino con lo que ya se sabía, en el mismo turno.
      const destino = pasoDado.cambiarA ? FLUJOS[pasoDado.cambiarA.flujo] : undefined;
      const inicioDestino =
        pasoDado.cambiarA && destino
          ? iniciarFlujo(destino, ctxFlujo, pasoDado.cambiarA.datos)
          : null;
      const avance =
        inicioDestino === null
          ? pasoDado
          : {
              ...inicioDestino,
              salientes: [...pasoDado.salientes, ...inicioDestino.salientes],
              efectos: [...pasoDado.efectos, ...inicioDestino.efectos],
            };

      await guardarAvance(avance.estado, clave, conversacion.id, puertos);

      const { salientes: delTramite, efectos } = await aplicar(
        avance,
        entrante,
        catalogo,
        procedencia,
        puertos,
      );

      // ¿El trámite se COMPLETÓ? Se pregunta por los efectos y no por
      // `avance.estado === null`, que también es null cuando el vecino cancela o
      // abandona — y preguntarle «¿te resultó fácil?» a alguien que se fue a la
      // mitad es peor que no preguntar nada.
      //
      // Si se creó el ticket o la solicitud, el trámite salió. Es el único
      // momento en que la pregunta tiene sentido: el vecino acaba de pasar por
      // cinco pasos y sabe mejor que nadie si el camino fue claro.
      const seCompleto =
        avance.estado === null &&
        efectos.some(
          (e) =>
            e.ok &&
            // El aviso también: para el vecino es lo mismo que un reclamo, y
            // que no le llegue la pregunta sería una forma de decirle que no.
            (e.efecto === "crear_ticket" ||
              e.efecto === "crear_solicitud_programa" ||
              e.efecto === "crear_aviso"),
        );

      // Va como mensaje APARTE, igual que la del voto de respuestas: la
      // confirmación del pedido se tiene que poder reenviar o guardar sin
      // arrastrar una pregunta de cortesía.
      const encuesta: MensajeSaliente[] =
        seCompleto && tieneTexto(catalogo, "seguimiento_tras_tramite")
          ? [
              preguntar(
                leerTexto(catalogo, "seguimiento_tras_tramite"),
                OPCIONES_VALORACION_TRAMITE,
              ),
            ]
          : [];

      return await responderCon(
        [...delTramite, ...encuesta],
        {
          conversacionId: conversacion.id,
          origenRespuesta: "flujo",
          flujoActivo: avance.estado?.flujo ?? null,
          efectos,
        },
        { intencion: estadoVigente.flujo, origenRespuesta: "flujo" },
        puertos,
      );
    }
  }

  // -------------------------------------------------------------------------
  // 4 · Media sin contexto
  // -------------------------------------------------------------------------
  // Alguien manda una foto sin flujo activo y sin texto. Pasa seguido: la
  // gente saca la foto primero. Preguntarle qué necesita es mejor que mandarle
  // el mensaje de «no entendí» por algo que sí es un intento válido.
  if (texto === "" && entrante.media !== null && entrante.media !== undefined) {
    const queLlego = entrante.media.tipo === "ubicacion" ? "la ubicación" : "la foto";
    return await responderCon(
      [
        decir(
          `Recibí ${queLlego}. Contame qué necesitás: ¿es un pedido de retiro, ` +
            "un reclamo porque no pasó el camión, o un aviso de basural o volcadero?",
          "texto",
        ),
      ],
      {
        conversacionId: conversacion.id,
        origenRespuesta: "fallback",
        flujoActivo: null,
        efectos: [],
      },
      { origenRespuesta: "fallback" },
      puertos,
      await avisoDelPedido(entrante, catalogo, puertos),
    );
  }

  // -------------------------------------------------------------------------
  // 5 · ¿Eligió del menú?
  //
  // Si el vecino tocó un botón del menú o escribió su número, ya dijo qué
  // quiere: llamar al clasificador para que lo adivine sería gastar una llamada
  // al modelo en algo que está dicho.
  //
  // Se hace SÓLO cuando no hay un flujo activo, que es exactamente la situación
  // en la que el bot muestra el menú. Y sólo con elecciones autocontenidas —un
  // número, el id de un botón—: buscar palabras sueltas haría que «¿cuándo pasa
  // el camión?» arrancara el flujo de reclamo, cuando es una consulta. Eso lo
  // distingue el clasificador y tiene la regla escrita.
  //
  // Lo que se asume: que un «1» sin flujo activo se refiere al menú. Puede
  // fallar si el primer mensaje de alguien es un número suelto sin haber visto
  // el menú; el costo de equivocarse es que arranca un flujo que se puede
  // cancelar escribiendo «cancelar», y el beneficio es que deja de haber un
  // bucle donde el vecino escribe el número y el bot le vuelve a mostrar el
  // menú.
  // -------------------------------------------------------------------------
  const delMenu = resolverOpcion(entrante.seleccion ?? texto, OPCIONES_MENU);

  const clasificacion: Clasificacion =
    delMenu !== null
      ? {
          intencion: delMenu as Clasificacion["intencion"],
          // Certeza total: no se adivinó nada, el vecino lo eligió.
          confianza: 1,
          modelo: "menu",
          // Es un atajo, igual que los saludos: no pasó por el modelo. Lo que
          // mide `porAtajo` es cuántos mensajes se resolvieron sin gastar una
          // llamada, y una elección del menú cuenta.
          porAtajo: true,
          tokensEntrada: 0,
          tokensSalida: 0,
          costoUsd: 0,
          latenciaMs: 0,
        }
      : await puertos.clasificar(texto, catalogo);

  const decision = decidir(clasificacion, catalogo);

  const trazaRouter: TrazaMensaje = {
    intencion: clasificacion.intencion,
    confianza: clasificacion.confianza,
    modelo: clasificacion.modelo,
    tokensEntrada: clasificacion.tokensEntrada,
    tokensSalida: clasificacion.tokensSalida,
    costoUsd: clasificacion.costoUsd,
    latenciaMs: clasificacion.latenciaMs,
  };

  // -------------------------------------------------------------------------
  // 5b · «Otra consulta» no es una consulta: es alguien que va a hacer una
  // -------------------------------------------------------------------------
  // ESTO ES EL ARREGLO DE UN BUG QUE SE VIO PROBANDO EL BOT, y vale escribir por
  // qué: tocar «Otra consulta» en el menú devolvía «no tengo esa información con
  // la certeza suficiente», sin que el vecino hubiera preguntado nada.
  //
  // El camino era éste. `texto` es `textoEfectivo()`, o sea `seleccion ?? texto`,
  // así que el toque del botón deja `texto = "consulta_libre"`. Eso viajaba a
  // `puertos.responder()`, que buscaba en el corpus la frase «consulta_libre»,
  // no encontraba nada —claro— y contestaba la disculpa. Con dos daños más:
  //
  //   · Se pagaba una llamada al modelo para buscar un id interno.
  //   · Y quedaba una fila en `sin_respuesta` con la pregunta «consulta_libre»,
  //     que es la tabla del circuito de mejora del panel: el área veía como
  //     hueco de conocimiento algo que nunca preguntó ningún vecino.
  //
  // Lo que corresponde es invitarlo a escribir y esperar. No hace falta guardar
  // estado: el mensaje siguiente entra por el camino normal —clasificador y
  // cadena de conocimiento— que es exactamente lo que tiene que pasar con una
  // pregunta escrita con las palabras del vecino.
  //
  // Se pregunta por `delMenu` y no por la intención, y ahí está la distinción
  // importante: `delMenu` es no nulo SÓLO cuando el mensaje ES la elección —el
  // botón, el «6», la etiqueta exacta— porque `resolverOpcion` no busca palabras
  // sueltas dentro de una frase. Quien ESCRIBE una pregunta cae en
  // `consultar_conocimiento` como siempre y se le responde.
  //
  // El origen es `flujo` y no `fallback` por el mismo motivo que el menú del
  // saludo: `yaVioElMenu` mira el origen del último saliente, y dejar `fallback`
  // acá haría que la próxima pregunta mal clasificada se derivara a Migue. El
  // vecino usó el menú como se esperaba; no hubo ningún fallo nuestro.
  if (delMenu === "consulta_libre") {
    return await responderCon(
      [decir(leerTexto(catalogo, "consulta_invitacion"), "texto")],
      { conversacionId: conversacion.id, origenRespuesta: "flujo", flujoActivo: null, efectos: [] },
      { ...trazaRouter, origenRespuesta: "flujo" },
      puertos,
      await avisoDelPedido(entrante, catalogo, puertos),
    );
  }

  switch (decision.tipo) {
    case "saludar":
      // La bienvenida y DETRÁS el menú, y cada mensaje hace UNA cosa: el
      // primero presenta a Migue, el segundo pregunta y ofrece las opciones.
      //
      // Antes la bienvenida también enumeraba en prosa lo que Migue puede
      // hacer, y eso venía de cuando el menú era un texto numerado. Desde la
      // 020 el menú se manda con opciones de verdad —botones en Telegram, lista
      // en WhatsApp—, así que la prosa repetía las mismas cuatro cosas que el
      // vecino ve abajo como seis opciones, y los dos mensajes le preguntaban
      // qué necesitaba. La 038 reparte: uno presenta, el otro pregunta.
      //
      // El origen sigue siendo `flujo` y el menú va SEGUNDO, así que
      // `registrarSaliente` le pone origen null. Es deliberado y es la parte
      // delicada: `yaVioElMenu` mira el origen del último saliente, y si acá
      // quedara `fallback` el próximo mensaje que el clasificador leyera mal se
      // derivaría a Migue directo. La política de la 026 es que el menú se
      // ofrece una vez ANTE UN FALLO NUESTRO, y saludar no es un fallo.
      //
      // Consecuencia aceptada: si después del saludo el vecino escribe algo que
      // no encaja, ve el menú una segunda vez. Es preferible a mandarlo a otro
      // número por un error de clasificación.
      //
      // Con un pedido en curso, en vez del menú van las opciones de ese pedido
      // (`pedidoActivo.ts`): es lo que hacía el bot de WhatsApp del área, y el
      // vecino que vuelve casi siempre vuelve por su pedido. Si la consulta
      // falla, el saludo de siempre: el pedido es contexto, no una condición.
      {
        const pedido = await puertos.persistencia
          .pedidoAbierto(entrante.canal, entrante.canalUsuarioId)
          .catch(() => null);
        if (pedido !== null) {
          const inicio = iniciarFlujo(flujoPedidoActivo, { catalogo, ahora: puertos.ahora() }, { pedido });
          if (inicio.estado !== null) await guardarAvance(inicio.estado, clave, conversacion.id, puertos);
          const [bienvenida] = presentacion(catalogo);
          return await responderCon(
            [...(bienvenida ? [bienvenida] : []), ...inicio.salientes],
            {
              conversacionId: conversacion.id,
              origenRespuesta: "flujo",
              flujoActivo: inicio.estado?.flujo ?? null,
              efectos: [],
            },
            { ...trazaRouter, origenRespuesta: "flujo" },
            puertos,
          );
        }
      }
      return await responderCon(
        presentacion(catalogo),
        { conversacionId: conversacion.id, origenRespuesta: "flujo", flujoActivo: null, efectos: [] },
        { ...trazaRouter, origenRespuesta: "flujo" },
        puertos,
      );

    case "despedir":
      await puertos.persistencia.cerrarConversacion(conversacion.id, "cerrada");
      return await responderCon(
        [decir(leerTexto(catalogo, "despedida"), "nada")],
        { conversacionId: conversacion.id, origenRespuesta: "flujo", flujoActivo: null, efectos: [] },
        { ...trazaRouter, origenRespuesta: "flujo" },
        puertos,
        await avisoDelPedido(entrante, catalogo, puertos),
      );

    case "derivar": {
      // El clasificador entendió el pedido y sabe que no es de Ambiente. Acá no
      // hace falta que el vecino insista: hacerle elegir entre opciones que
      // ninguna le sirve es hacerlo perder tiempo.
      const derivado = await derivarAMigue(
        conversacion.id,
        entrante,
        texto,
        catalogo,
        trazaRouter,
        puertos,
      );
      if (derivado !== null) return derivado;

      // Sin enlace cargado no se puede derivar: cae al menú. Mejor eso que
      // decirle «escribile a Migue» sin decirle a dónde.
      return await responderCon(
        [preguntar(leerTexto(catalogo, "menu_principal"), OPCIONES_MENU)],
        { conversacionId: conversacion.id, origenRespuesta: "fallback", flujoActivo: null, efectos: [] },
        { ...trazaRouter, origenRespuesta: "fallback" },
        puertos,
        await avisoDelPedido(entrante, catalogo, puertos),
      );
    }

    case "mostrar_menu": {
      // ¿Ya le mostramos el menú y volvió a escribir algo que no encaja? Si es
      // así, insistir con el menú es el bucle sin salida que este bot tenía: se
      // deriva a Migue, el asistente general del municipio.
      //
      // El menú va PRIMERO y la derivación segunda por una razón que está en los
      // datos: de los tres mensajes reales que cayeron acá, uno era `/start`,
      // otro un número de menú y el tercero un reclamo que el clasificador leyó
      // mal. Derivando al primer fallo, ese tercer vecino habría sido mandado a
      // otro número por un error NUESTRO. El menú es la red: si elige una
      // opción, era nuestro.
      const yaVioElMenu =
        (await puertos.persistencia.ultimoOrigenSaliente(conversacion.id)) === "fallback";

      if (yaVioElMenu) {
        const derivado = await derivarAMigue(
          conversacion.id,
          entrante,
          texto,
          catalogo,
          trazaRouter,
          puertos,
        );
        if (derivado !== null) return derivado;
        // Sin enlace cargado no se puede derivar: cae al menú. Mejor repetirlo
        // que decirle «escribile a Migue» sin decirle a dónde.
      }

      return await responderCon(
        [preguntar(leerTexto(catalogo, "menu_principal"), OPCIONES_MENU)],
        { conversacionId: conversacion.id, origenRespuesta: "fallback", flujoActivo: null, efectos: [] },
        { ...trazaRouter, origenRespuesta: "fallback" },
        puertos,
        await avisoDelPedido(entrante, catalogo, puertos),
      );
    }

    case "alertar_asesor": {
      // Pidió una persona: se registra la alerta —que es lo que enciende el
      // panel— y se le confirma en el mismo turno. No hay nada que preguntarle:
      // en Telegram decidimos no pedir teléfono (no hay a quién llamarlo desde
      // afuera igual; la respuesta le llega por este chat), y en WhatsApp el
      // número viene con el mensaje — `entrante.telefono` lo trae el adaptador.
      //
      // El guard de `seleccion` es el de comentarVoto y derivarAMigue: el id
      // de un botón no es un motivo que valga la pena archivar.
      const efectos = await puertos.persistencia.aplicarEfectos(
        [
          {
            tipo: "crear_alerta_asesor",
            datos: {
              telefono: entrante.telefono ?? null,
              motivo: entrante.seleccion == null && texto !== "" ? recortar(texto, 500) : null,
            },
          },
        ],
        procedencia,
      );

      // Dentro del horario, «un asesor te va a contactar»; fuera, la verdad: el
      // pedido quedó registrado y lo atienden al volver. Ver `asesor.ts`.
      return await responderCon(
        [mensajeDeAsesor(catalogo, puertos.ahora())],
        { conversacionId: conversacion.id, origenRespuesta: "flujo", flujoActivo: null, efectos },
        { ...trazaRouter, origenRespuesta: "flujo" },
        puertos,
        await avisoDelPedido(entrante, catalogo, puertos),
      );
    }

    case "iniciar_flujo": {
      const definicion = FLUJOS[decision.flujo];
      // El mensaje viaja al flujo sólo si el vecino lo ESCRIBIÓ: una elección
      // del menú no trae nada que leer. Con él, el flujo que sabe hacerlo no
      // vuelve a preguntar lo que ya está dicho —«vivo en 9 de Julio y Matheu y
      // tiran basura en la esquina» ya dice dónde—.
      // Si el pedido ya dice la dirección, se ubica en el mapa antes de
      // arrancar, igual que en los pasos del flujo.
      const inicio = iniciarFlujo(
        definicion,
        { catalogo, ahora: puertos.ahora() },
        {},
        delMenu === null
          ? await conPuntoDeLaDireccion(entrante, decision.flujo, null, null, catalogo, puertos)
          : null,
      );

      // Un flujo puede resolverse en su apertura sin necesitar más mensajes.
      if (inicio.estado !== null) await guardarAvance(inicio.estado, clave, conversacion.id, puertos);

      const efectos = await puertos.persistencia.aplicarEfectos(inicio.efectos, procedencia);

      return await responderCon(
        inicio.salientes,
        {
          conversacionId: conversacion.id,
          origenRespuesta: "flujo",
          flujoActivo: inicio.estado?.flujo ?? null,
          efectos,
        },
        { ...trazaRouter, origenRespuesta: "flujo" },
        puertos,
      );
    }

    case "consultar_conocimiento": {
      const respuesta = await puertos.responder(texto, catalogo);

      // Lo que el bot no pudo responder se registra SIEMPRE. Es la tabla que
      // alimenta el circuito de mejora del panel: cada fila es un vecino que
      // se fue sin respuesta.
      if (respuesta.tipo === "sin_respuesta") {
        await puertos.persistencia.registrarSinRespuesta({
          pregunta: texto,
          motivo: respuesta.motivo,
          conversacionId: conversacion.id,
          mensajeId,
          confianza: respuesta.traza.confianza,
        });
      }

      const origen: OrigenRespuesta =
        respuesta.tipo === "fija"
          ? "respuesta_fija"
          : respuesta.tipo === "sintetizada"
            ? origenDeSintesis(respuesta)
            : "fallback";

      // Después de responder, preguntar si sirvió — con los dos botones de
      // pulgar, para que la respuesta quede MEDIDA y no perdida en el texto de
      // la charla. Antes esto era texto libre: el vecino contestaba «sí,
      // gracias» y nadie lo contaba, así que se sabía cuántas veces habló Migue
      // pero no si servía.
      //
      // Va como mensaje APARTE y no pegado a la respuesta: así la respuesta se
      // puede leer, copiar o reenviar sin arrastrar una pregunta de cortesía, y
      // los botones quedan junto a la pregunta y no debajo de un texto largo.
      //
      // Sólo cuando hubo respuesta de verdad. Después de un «no tengo esa
      // información» un «¿te sirvió?» es sal en la herida, y además el voto no
      // agregaría nada: esa falla ya quedó registrada en `sin_respuesta`.
      //
      // Se lee con `tieneTexto`, así que vaciarlo desde el panel apaga el voto
      // sin necesidad de un deploy.
      const cierre: MensajeSaliente[] =
        respuesta.tipo !== "sin_respuesta" && tieneTexto(catalogo, "seguimiento_tras_responder")
          ? [
              preguntar(
                leerTexto(catalogo, "seguimiento_tras_responder"),
                OPCIONES_VALORACION,
              ),
            ]
          : [];

      return await responderCon(
        [decir(respuesta.texto, "texto"), ...cierre],
        { conversacionId: conversacion.id, origenRespuesta: origen, flujoActivo: null, efectos: [] },
        {
          intencion: clasificacion.intencion,
          confianza: respuesta.traza.confianza ?? clasificacion.confianza,
          origenRespuesta: origen,
          modelo: respuesta.traza.modelo ?? clasificacion.modelo,
          // Se suman los dos: el router corre en cada mensaje y su costo tiene
          // que quedar contado, no diluido.
          tokensEntrada: clasificacion.tokensEntrada + respuesta.traza.tokensEntrada,
          tokensSalida: clasificacion.tokensSalida + respuesta.traza.tokensSalida,
          costoUsd: sumar(clasificacion.costoUsd, respuesta.traza.costoUsd),
          latenciaMs: clasificacion.latenciaMs + respuesta.traza.latenciaMs,
          fragmentosCitados:
            respuesta.tipo === "sintetizada"
              ? respuesta.coincidencias.map((c) => c.id)
              : null,
        },
        puertos,
        await avisoDelPedido(entrante, catalogo, puertos),
      );
    }
  }
}

/** Respaldo de `seguimiento_cumplido`, el agradecimiento del bot del área. */
const GRACIAS_POR_AVISAR =
  "¡Muchas gracias por avisarnos! 🙏💚 Nos alegra que el servicio se haya realizado. Cualquier otra cosa que necesites, escribime.";

/** Respaldo de `seguimiento_incumplido`. */
const LAMENTAMOS_INCUMPLIMIENTO =
  "Lamentamos que todavía no se haya hecho 🙏 Ya le avisé al equipo de Ambiente: una persona va a tomar tu caso y te responde por este chat.";

// Respaldos de los textos de la corrección (052).
const CORRECCION_EN_TRAMITE =
  "Primero terminemos lo que estamos haciendo. Si preferís dejarlo, escribí «cancelar», y después volvé a tocar «Corregir la dirección».";
const CORRECCION_SIN_PEDIDO =
  "Ese pedido ya no está en curso, así que no le puedo cambiar la dirección. Si necesitás otro retiro, escribime «hola» y lo cargamos.";
const CORRECCION_NO_SE_PUDO =
  "No pude cambiar la dirección de tu pedido 😕 Ya le pasé la nueva al equipo de Ambiente: una persona lo revisa y te responde por este chat.";

/** Deja guardado dónde quedó el trámite, o que ya no hay ninguno. */
async function guardarAvance(
  estado: EstadoFlujo | null,
  clave: string,
  conversacionId: string,
  puertos: Puertos,
): Promise<void> {
  if (estado === null) {
    await puertos.almacen.borrar(clave);
    await puertos.persistencia.actualizarFlujo(conversacionId, null, null);
    return;
  }
  await puertos.almacen.guardar(clave, estado);
  await puertos.persistencia.actualizarFlujo(conversacionId, estado.flujo, estado.paso);
}

/**
 * Aplica los efectos de un trámite, y corrige lo que se le va a decir al vecino
 * si la dirección no se pudo cambiar.
 *
 * Es el único efecto cuyo fallo cambia el mensaje. Un ticket que no se guardó se
 * revisa después y el vecino no pierde nada con la confirmación; acá, «listo, la
 * corregí» lo dejaría esperando un camión que va a la dirección equivocada. Pasa
 * si el pedido se cerró entre la pregunta y la respuesta, o si falla la base. La
 * dirección nueva llega igual al área, como un pedido de asesor.
 */
async function aplicar(
  avance: { readonly salientes: readonly MensajeSaliente[]; readonly efectos: readonly Efecto[] },
  entrante: MensajeEntrante,
  catalogo: Catalogo,
  procedencia: Procedencia,
  puertos: Puertos,
): Promise<{ salientes: readonly MensajeSaliente[]; efectos: readonly ResultadoEfecto[] }> {
  const efectos = await puertos.persistencia.aplicarEfectos(avance.efectos, procedencia);
  const correccion = avance.efectos.find((e) => e.tipo === "corregir_direccion");
  if (!correccion || efectos.every((e) => e.efecto !== "corregir_direccion" || e.ok)) {
    return { salientes: avance.salientes, efectos };
  }

  const alerta = await puertos.persistencia.aplicarEfectos(
    [
      {
        tipo: "crear_alerta_asesor",
        datos: {
          telefono: entrante.telefono ?? null,
          motivo: recortar(
            `Corrigió la dirección de su retiro y no se pudo guardar. Tenía: ${correccion.datos.anterior}. La correcta: ${correccion.datos.direccion}.`,
            500,
          ),
        },
      },
    ],
    procedencia,
  );
  return {
    salientes: [decir(textoConRespaldo(catalogo, "correccion_no_se_pudo", CORRECCION_NO_SE_PUDO), "nada")],
    efectos: [...efectos, ...alerta],
  };
}

/**
 * El aviso del pedido en curso, que acompaña cada respuesta que no es parte de
 * un trámite (punto 9 de las correcciones del área, 21/12/2026). null si no
 * tiene pedido, si el área apagó el texto o si la consulta falla: es contexto, y
 * no puede dejar al vecino sin su respuesta.
 *
 * Va DESPUÉS de la respuesta y antes de «¿te sirvió?», para que esa pregunta y
 * sus botones queden al final. Donde NO va, a propósito:
 *   · En el saludo: el menú ya abre nombrando el pedido.
 *   · En la derivación por olor a gas (`esPorGas`).
 *   · En el «gracias» de un voto y en la respuesta por el servicio (2 y 2c): la
 *     primera sigue a una respuesta que ya lo llevó, y la segunda habla
 *     justamente de ese pedido.
 */
async function avisoDelPedido(
  entrante: MensajeEntrante,
  catalogo: Catalogo,
  puertos: Puertos,
): Promise<MensajeSaliente | null> {
  const pedido = await puertos.persistencia
    .pedidoAbierto(entrante.canal, entrante.canalUsuarioId)
    .catch(() => null);
  return pedido === null ? null : avisoDePedido(catalogo, pedido, puertos.ahora());
}

/**
 * La regla de olor a gas. «Alejate del lugar y no acciones interruptores» no
 * puede llevar abajo una línea sobre escombros. Se la reconoce por sus palabras
 * y no por el nombre, que se edita desde el panel.
 */
function esPorGas(regla: ReglaExclusion): boolean {
  return regla.palabras.some((p) => /\bgas\b/i.test(p));
}

/**
 * Cuánto tiene que pasar desde el pedido para que un «listo» se lea como «ya
 * pasaron». Una hora: el «listo, gracias» que sigue a la confirmación llega en
 * segundos, y ningún servicio sale en menos.
 */
const MINUTOS_ANTES_DE_CUMPLIR = 60;

/**
 * ¿El servicio ya pudo haber pasado? No antes de una hora del pedido, y si es
 * un retiro con día de carga, no antes de ese día: un «ya pasaron» el lunes por
 * un retiro que entra el miércoles habla de otra cosa.
 */
function puedeHaberPasado(pedido: ResumenPedido, ahora: Date): boolean {
  const creado = Date.parse(pedido.creadoEn);
  if (Number.isFinite(creado) && ahora.getTime() - creado < MINUTOS_ANTES_DE_CUMPLIR * 60_000) return false;
  return pedido.diaCarga === null || enLocal(ahora).iso >= pedido.diaCarga;
}

/**
 * El mensaje con lo que el mapa dice del lugar que escribió: el punto, o que no
 * lo tiene. Nunca lanza ni demora el turno más de lo que tarde el
 * geocodificador, que tiene su propio tiempo máximo.
 *
 * Qué lugar buscar lo decide cada trámite con `lugarParaElMapa`. El punto dice
 * la zona (y con ella el día de carga del retiro) y pone el pedido en el mapa
 * del panel; sin él, el trámite le pide la ubicación al vecino. Un lugar que el
 * buscador no entiende —una esquina— no sale a ningún lado: ya se sabe que no
 * está. Y si el buscador falla, el mensaje va sin `geo`, que es «no se sabe».
 *
 * Se apaga desde el panel con `geocodificar_direcciones`: es lo que sale a
 * internet con la dirección del vecino (sólo la dirección, sin nombre ni
 * teléfono).
 */
async function conPuntoDeLaDireccion(
  entrante: MensajeEntrante,
  flujo: NombreFlujo,
  /** El paso en que está el trámite; null si recién arranca. */
  paso: string | null,
  datos: Readonly<Record<string, unknown>> | null,
  catalogo: Catalogo,
  puertos: Puertos,
): Promise<MensajeEntrante> {
  const lugarParaElMapa = FLUJOS[flujo].lugarParaElMapa;
  if (!puertos.ubicarDireccion || !lugarParaElMapa) return entrante;
  if (leerConfig(catalogo, "geocodificar_direcciones", true) !== true) return entrante;
  if (entrante.seleccion != null) return entrante;
  const lugar = lugarParaElMapa(paso, datos, entrante);
  if (lugar === null) return entrante;
  const respuesta = lugar.buscable
    ? await puertos.ubicarDireccion(lugar.texto).catch(() => null)
    : "no_encontrada";
  if (respuesta === null) return entrante;
  return {
    ...entrante,
    geo: { consulta: lugar.texto, punto: respuesta === "no_encontrada" ? null : respuesta },
  };
}

/** Si la síntesis se apoyó en una FAQ, eso es más confiable que un PDF. */
function origenDeSintesis(
  respuesta: Extract<Respuesta, { tipo: "sintetizada" }>,
): OrigenRespuesta {
  return respuesta.coincidencias.some((c) => c.origen === "faq") ? "faq" : "documentos";
}

function sumar(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

/**
 * Registra los mensajes salientes y devuelve el resultado.
 *
 * La traza va SÓLO en el primer mensaje. Si un turno manda tres mensajes
 * —como la apertura del flujo A— repetir tokens y costo en cada uno inflaría
 * las métricas por tres.
 */
async function responderCon(
  salientes: readonly MensajeSaliente[],
  // `quitarBotones` es opcional acá y obligatorio en `Resultado`: lo pide un
  // solo camino —el del voto— y hacérselo declarar a los otros trece sería
  // ruido que no dice nada. El default explícito de abajo es el contrato.
  resultado: Omit<Resultado, "salientes" | "quitarBotones"> & { quitarBotones?: boolean },
  traza: TrazaMensaje,
  puertos: Puertos,
  /** El aviso del pedido en curso, si este turno lo lleva. Va segundo. */
  aviso: MensajeSaliente | null = null,
): Promise<Resultado> {
  // El id del PRIMER saliente del turno, que es la respuesta. Los botones de
  // voto del segundo lo llevan pegado, así que el voto no se infiere: se sabe.
  let idDeLaRespuesta: string | null = null;
  const enviados: MensajeSaliente[] = [];

  const todos =
    aviso === null ? salientes : [...salientes.slice(0, 1), aviso, ...salientes.slice(1)];

  for (const [indice, saliente] of todos.entries()) {
    // Los salientes que siguen al primero NO llevan origen: son cortesía, no
    // respuestas. Antes se les copiaba `origenRespuesta` y eso rompió el voto —
    // la migración 022 buscaba «el último saliente con origen no nulo» para
    // saltear justamente el «¿te sirvió?», y con la columna llena en los dos el
    // último no nulo era la propia pregunta de cortesía. Sigue siendo un
    // respaldo y no el mecanismo principal, pero ahora es un respaldo correcto.
    const conBotones =
      indice === 0 || idDeLaRespuesta === null || saliente.opciones === undefined
        ? saliente
        : { ...saliente, opciones: conReferente(saliente.opciones, idDeLaRespuesta) };

    const id = await puertos.persistencia.registrarSaliente(
      resultado.conversacionId,
      conBotones,
      // El aviso va marcado para que `ultimoOrigenSaliente` lo saltee.
      indice === 0
        ? traza
        : { origenRespuesta: null, ...(saliente === aviso ? { intencion: INTENCION_DEL_AVISO } : {}) },
    );

    if (indice === 0) idDeLaRespuesta = id ?? null;
    enviados.push(conBotones);
  }

  return { quitarBotones: false, ...resultado, salientes: enviados };
}

/**
 * Le pega el id del mensaje valorado a los botones de voto.
 *
 * Sólo a los de voto: el resto de las opciones —el menú, las categorías de un
 * trámite— se resuelven por su id tal cual y agregarles un sufijo rompería
 * `resolverOpcion`.
 */
function conReferente(
  opciones: readonly OpcionRespuesta[],
  mensajeId: string,
): readonly OpcionRespuesta[] {
  if (opciones.length === 0) return opciones;
  const esVotoRespuesta = opciones.every(
    (o) => o.id === "voto_util" || o.id === "voto_no_util",
  );
  if (esVotoRespuesta) return opcionesDeVoto(mensajeId);

  const esVotoTramite = opciones.every(
    (o) => o.id === "voto_tramite_util" || o.id === "voto_tramite_no_util",
  );
  if (esVotoTramite) return opcionesDeVotoTramite(mensajeId);

  return opciones;
}

/**
 * Deriva a Migue, el asistente general del municipio.
 *
 * Devuelve null si NO se puede derivar, y el llamador cae al menú. Hay dos
 * motivos para que no se pueda, y los dos son legítimos:
 *
 *   · `enlace_migue` está vacío. Arranca así a propósito: hasta que el área
 *     cargue el enlace en Reglas, decirle al vecino «escribile a Migue» sin
 *     decirle a dónde es peor que repetir el menú.
 *   · el texto `derivar_a_migue` está vacío. Es la forma de APAGAR la derivación
 *     desde el panel, sin un deploy.
 *
 * Y registra la pregunta en `sin_respuesta` con motivo `fuera_de_alcance`. Eso no
 * es para escribir una respuesta: es para que el área pueda contestar la pregunta
 * que importa —«¿esto era nuestro y lo derivamos mal?»— mirando lo que de verdad
 * pasó y no lo que suponemos.
 */
async function derivarAMigue(
  conversacionId: string,
  entrante: MensajeEntrante,
  texto: string,
  catalogo: Catalogo,
  trazaRouter: TrazaMensaje,
  puertos: Puertos,
): Promise<Resultado | null> {
  const enlace = leerConfig(catalogo, "enlace_migue", "").trim();
  if (enlace === "" || !tieneTexto(catalogo, "derivar_a_migue")) return null;

  const mensaje = interpolar(leerTexto(catalogo, "derivar_a_migue"), { migue: enlace });

  // Se registra ANTES de contestar: si la escritura falla, el vecino igual
  // recibe la derivación. Al revés perderíamos el dato Y el mensaje.
  //
  // Y se excluye el toque de botón. `texto` es en realidad `textoEfectivo()`,
  // que devuelve `seleccion ?? texto`, así que un botón dejaba el ID INTERNO
  // guardado como la pregunta del vecino: la lista se habría llenado de
  // «reclamo_recoleccion» en lugar de preguntas. Es el mismo error que ya se
  // cometió con el comentario del voto, y lo encontró la prueba de esta función.
  if (texto.trim() !== "" && entrante.seleccion == null) {
    await puertos.persistencia.registrarSinRespuesta({
      conversacionId,
      pregunta: texto,
      motivo: "fuera_de_alcance",
      // No hay un mensaje al que colgarla —la derivación no cita nada— ni una
      // confianza del buscador, porque no se llegó a buscar.
      mensajeId: null,
      confianza: null,
    });
  }

  return await responderCon(
    [decir(mensaje, "nada")],
    {
      conversacionId,
      origenRespuesta: "exclusion",
      flujoActivo: null,
      efectos: [],
    },
    { ...trazaRouter, origenRespuesta: "exclusion", intencion: "derivada_a_migue" },
    puertos,
    await avisoDelPedido(entrante, catalogo, puertos),
  );
}

// ---------------------------------------------------------------------------
// Utilidades para pruebas
// ---------------------------------------------------------------------------

/** Almacén en memoria, reexportado para armar puertos de prueba. */
export { almacenEnMemoria, claveDeEstado };

/** Los flujos registrados, para inspección. */
export function flujosRegistrados(): readonly NombreFlujo[] {
  return Object.keys(FLUJOS) as NombreFlujo[];
}

export type { EstadoFlujo };
