/**
 * Tipos de las tablas que toca el panel.
 *
 * Escritos a mano y no generados. El proyecto no tiene tipos generados de
 * Supabase, y para las cinco tablas del panel son unas cuarenta columnas:
 * generarlos exigiría sumar la CLI de Supabase al flujo de trabajo y un paso de
 * regeneración que se va a olvidar. Escribirlos acá los deja al lado del código
 * que los usa.
 *
 * REGLA: los nombres de columna van EN INGLÉS y en snake_case, tal como están
 * en la base. Traducirlos acá obligaría a un mapeo en cada consulta y a
 * recordar de qué lado del mapeo estoy. El nombre de la propiedad tiene que
 * poder buscarse en las migraciones.
 */

/** `documentos.estado` — el check de la migración 002. */
export type EstadoDocumento = "pendiente" | "procesando" | "listo" | "error";

/** `documentos.formato` — el check de la migración 002. */
export type FormatoDocumento = "pdf" | "docx" | "txt" | "md";

export interface Documento {
  id: string;
  titulo: string;
  descripcion: string | null;
  nombre_archivo: string;
  formato: FormatoDocumento;
  ruta_storage: string;
  bytes: number;
  hash_sha256: string | null;
  paginas: number | null;
  estado: EstadoDocumento;
  error_detalle: string | null;
  cantidad_fragmentos: number;
  activo: boolean;
  subido_por: string | null;
  creado_en: string;
  actualizado_en: string;
}

export interface Fragmento {
  id: string;
  orden: number;
  texto: string;
  pagina: number | null;
  titulo_seccion: string | null;
  tokens_aprox: number | null;
}

/** `trabajos` — la cola que consume el worker. */
export interface Trabajo {
  id: string;
  tipo: string;
  estado: "pendiente" | "tomado" | "listo" | "error";
  intentos: number;
  max_intentos: number;
  error_detalle: string | null;
  creado_en: string;
  finalizado_en: string | null;
  tomado_por: string | null;
}

/** Lo que devuelve `personal_nombres()`: sin el correo, a propósito. */
export interface PersonaNombre {
  usuario_id: string;
  nombre: string | null;
  rol: "operador" | "supervisor" | "admin";
}

/**
 * Cuánto puede quedarse un documento en pendiente o procesando antes de que
 * haya que sospechar.
 *
 * `recuperar_trabajos_colgados` (migración 006) devuelve el trabajo a la cola
 * pasados 15 minutos, pero NO toca `documentos.estado`. Así que un worker que
 * muere deja el documento en «procesando» para siempre, y sin este umbral el
 * panel mostraría un spinner eterno. Un panel que miente es peor que uno que no
 * muestra nada.
 */
export const MINUTOS_PARA_SOSPECHAR = 15;

export interface EstadoVisible {
  readonly etiqueta: string;
  readonly tono: "ok" | "curso" | "pend" | "alerta";
  /** Si conviene ofrecer el botón de reintentar. */
  readonly reintentable: boolean;
  readonly detalle: string | null;
}

/**
 * Traduce el estado de la base a algo que entienda quien no programa.
 *
 * «procesando» no le dice nada a nadie del área. Y el conteo de fragmentos en
 * la etiqueta es el dato que realmente importa: un documento «listo» con 0
 * fragmentos no está listo para nada.
 */
export function estadoVisible(d: Documento, ahora = Date.now()): EstadoVisible {
  const minutosQuieto = (ahora - new Date(d.actualizado_en).getTime()) / 60_000;
  const enCurso = d.estado === "pendiente" || d.estado === "procesando";

  if (enCurso && minutosQuieto > MINUTOS_PARA_SOSPECHAR) {
    return {
      etiqueta: "parece colgado",
      tono: "alerta",
      reintentable: true,
      detalle:
        `Hace ${Math.round(minutosQuieto)} minutos que no avanza. ` +
        `Lo más probable es que el worker se haya reiniciado a mitad del trabajo.`,
    };
  }

  switch (d.estado) {
    case "pendiente":
      return { etiqueta: "en cola", tono: "pend", reintentable: false, detalle: null };
    case "procesando":
      return { etiqueta: "leyendo el archivo", tono: "curso", reintentable: false, detalle: null };
    case "listo":
      return d.cantidad_fragmentos > 0
        ? {
            // Singular cuando corresponde. Se ve poco pero se ve: un documento
            // con un solo fragmento decía «1 fragmentos».
            etiqueta: `${d.cantidad_fragmentos} ${d.cantidad_fragmentos === 1 ? "fragmento" : "fragmentos"}`,
            tono: "ok",
            reintentable: false,
            detalle: null,
          }
        : {
            etiqueta: "sin contenido",
            tono: "alerta",
            reintentable: true,
            detalle: "Se leyó el archivo pero no salió ningún fragmento indexable.",
          };
    case "error":
      return {
        etiqueta: "no se pudo leer",
        tono: "alerta",
        reintentable: true,
        detalle: d.error_detalle,
      };
  }
}

/** Tamaño legible. Los documentos del corpus van de 8 KB a 8 MB. */
export function tamanoLegible(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Fecha corta en formato local, sin la hora cuando no aporta.
 *
 * La hora se normaliza antes de devolverla, y eso NO es cosmética. En `es-AR`,
 * `toLocaleTimeString` separa el «a.» del «m.» con un espacio DURO, y cuál usa
 * lo decide el ICU de quien formatea. Medido con la misma fecha y la misma zona
 * horaria: Node devuelve U+00A0 y Chrome un espacio común. El texto se ve
 * idéntico y el byte no lo es, así que un `title` renderizado en el servidor no
 * coincidía con el que armaba el navegador, y React lo reportaba en la pantalla
 * de Alertas: «some attributes of the server rendered HTML didn't match ...
 * This won't be patched up» — o sea que además se quedaba con el del servidor.
 *
 * Sólo pasa con `conHora`: la fecha sola coincide byte a byte en los dos lados.
 * `fechaCorta` tampoco lo necesita porque usa `hour12: false` y nunca escribe
 * «a. m.».
 */
export function fechaLegible(iso: string, conHora = false): string {
  const f = new Date(iso);
  const fecha = f.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
  if (!conHora) return fecha;
  const hora = f
    .toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })
    // Los dos espacios duros que usan las distintas versiones de ICU acá. Se
    // cubren los dos para que actualizar Node o el navegador no lo reabra.
    .replace(/[\u00A0\u202F]/g, " ");
  return `${fecha} ${hora}`;
}

/**
 * Fecha y hora sin el año, para listas largas.
 *
 * En una bitácora de consultas el año es ruido: son todas de esta semana y
 * repetirlo en cada fila come el ancho que necesita la pregunta del vecino —
 * medido, 177px contra 90px—. El año completo sigue estando en la transcripción,
 * y el filtro por rango de fechas cubre el caso de mirar hacia atrás.
 */
export function fechaCorta(iso: string): string {
  const f = new Date(iso);
  const fecha = f.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" });
  // 24 horas: es como se lee una bitácora, y el «a. m.» cuesta treinta píxeles
  // por fila que necesita la pregunta del vecino.
  const hora = f.toLocaleTimeString("es-AR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${fecha} ${hora}`;
}

/**
 * Texto comparable: sin tildes y en minúsculas.
 *
 * Acá se busca sobre todo por DIRECCIÓN, y nadie escribe «Córdoba» con tilde
 * en un buscador. El de Interacciones no normaliza porque ahí se busca sobre
 * lo que escribió el vecino, que ya viene como lo escribió.
 */
export function comparable(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Todo lo que de un caso tiene sentido buscar, en una sola cadena.
 *
 * El barrio, para «¿qué hay en Villa Luján?», y el código, que es lo que
 * figura en la orden del día impresa: con él se vuelve al pedido desde el
 * papel. La dirección anterior también: quien tiene una orden impresa antes de
 * que el vecino la corrigiera busca por la que lee ahí.
 */
export function textoDelCaso(t: Ticket): string {
  return comparable(
    [
      t.address,
      t.previous_address,
      t.ticket_type,
      t.user_name,
      t.waste_type,
      t.quantity,
      t.status,
      t.notes,
      t.neighborhood,
      t.id.slice(0, 8),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

/* ------------------------------------------------------------- respuestas --- */

/**
 * Una FAQ: la busca el buscador y el modelo redacta con ella.
 *
 * `buscar_conocimiento` le da el doble de peso que a un fragmento de PDF
 * (p_impulso_faq = 2.0): una respuesta escrita por alguien del área ya está
 * redactada para un vecino y alguien la revisó.
 */
export interface Faq {
  id: string;
  pregunta: string;
  respuesta: string;
  etiquetas: string[];
  activa: boolean;
  veces_usada: number;
  creada_por: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** Modos de coincidencia de una respuesta fija. Check de la migración 002. */
export type ModoDisparador = "exacto" | "contiene" | "regex";

/**
 * Una respuesta fija: se envía TEXTUAL, sin pasar por el modelo.
 *
 * Es para lo que no admite interpretación —un teléfono, una dirección, una
 * suspensión de servicio—. La contracara es que si el disparador está mal, el
 * vecino recibe una respuesta que no tiene nada que ver.
 */
export interface RespuestaFija {
  id: string;
  nombre: string;
  disparadores: string[];
  modo: ModoDisparador;
  respuesta: string;
  prioridad: number;
  activa: boolean;
  veces_usada: number;
  notas: string | null;
  creada_por: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** Lo que devuelve `probar_disparadores`. */
export interface PruebaDisparadores {
  coincide_el_texto: boolean;
  mensajes_mirados: number;
  mensajes_atrapados: number;
  ejemplos: string[];
}

/** Lo que devuelve `probar_conocimiento`, igual que lo que ve el bot. */
export interface Coincidencia {
  origen: "faq" | "fragmento" | "respuesta_fija";
  id: string;
  titulo: string | null;
  texto: string;
  documento_titulo: string | null;
  pagina: number | null;
  rank: number;
  difuso: boolean;
}

/**
 * Qué tan riesgoso es un disparador, según cuántos mensajes reales atrapa.
 *
 * El umbral en un tercio no es arbitrario: una respuesta fija que se dispara en
 * más de un tercio de lo que escribe la gente ya no es una respuesta a una
 * pregunta puntual, es el comportamiento por defecto del bot. Y ese no se
 * configura desde acá.
 */
export function riesgoDelDisparador(p: PruebaDisparadores): {
  tono: "ok" | "curso" | "alerta";
  mensaje: string;
} {
  if (p.mensajes_mirados === 0) {
    return {
      tono: "curso",
      mensaje: "Todavía no hay mensajes de vecinos con los que comparar.",
    };
  }
  const proporcion = p.mensajes_atrapados / p.mensajes_mirados;

  if (proporcion >= 0.34) {
    return {
      tono: "alerta",
      mensaje:
        `Atrapa ${p.mensajes_atrapados} de los últimos ${p.mensajes_mirados} mensajes. ` +
        `Eso es demasiado: dejaría de ser una respuesta puntual y pasaría a ser lo que el bot ` +
        `contesta casi siempre.`,
    };
  }
  if (p.mensajes_atrapados === 0) {
    return {
      tono: "curso",
      mensaje:
        `No coincide con ninguno de los últimos ${p.mensajes_mirados} mensajes. ` +
        `Puede estar bien si es para algo que todavía nadie preguntó, pero conviene revisar ` +
        `que la palabra sea la que usa la gente.`,
    };
  }
  return {
    tono: "ok",
    mensaje: `Atrapa ${p.mensajes_atrapados} de los últimos ${p.mensajes_mirados} mensajes.`,
  };
}

/* ------------------------------------------------- pedidos y reclamos --- */

export interface Ticket {
  id: string;
  ticket_type: string;
  status: string;
  address: string | null;
  user_name: string | null;
  chat_id: string | null;
  channel: string | null;
  waste_type: string | null;
  quantity: string | null;
  quantity_value: number | null;
  quantity_unit: string | null;
  exceeds_limit: boolean | null;
  partial_pickup: boolean | null;
  days_without_service: number | null;
  derived_to: string | null;
  photo_ref: string | null;
  photo_url: string | null;
  // Lo que el modelo de visión dijo de la foto (037). Lo escribe el bot;
  // el panel lo MUESTRA y no lo edita: es la opinión del modelo.
  photo_verdict: "valida" | "dudosa" | "no_corresponde" | "no_evaluada" | null;
  photo_category: string | null;
  photo_detail: string | null;
  notes: string | null;
  sla_deadline: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  conversation_id: string | null;
  // Lo que se supo del lugar y el seguimiento del plazo (045). Opcionales: el
  // deploy puede llegar antes que la migración, y sin ella no vienen. Los
  // escribe el bot; lo que contestó el vecino es evidencia y el panel no lo
  // edita (la 044 le deja sólo estado, resolución y notas).
  zone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  pickup_date?: string | null;
  followup_sent_at?: string | null;
  fulfillment?: "cumplido" | "incumplido" | null;
  fulfillment_at?: string | null;
  // El barrio y el número de distrito del lugar (047), con las capas del GIS
  // municipal que usa CIMBA. Opcionales por lo mismo que los de la 045, y
  // tampoco los edita el panel.
  neighborhood?: string | null;
  district?: number | null;
  // Lo que la visión estimó de la foto del retiro y, si no coincide con lo
  // declarado, por qué (049). Opcionales por lo mismo que los de la 045, y
  // tampoco los edita el panel: son la opinión del modelo sobre la evidencia.
  photo_estimate_value?: number | null;
  photo_estimate_unit?: "bolsas" | "m3" | "unidades" | null;
  photo_packaging?: "embolsado" | "suelto" | "mixto" | null;
  photo_mismatch?: string | null;
  // La dirección que el mapa no encontró, y la corrección que hizo el vecino
  // (052). Opcionales por lo mismo que los de la 045, y tampoco los edita el
  // panel: son el rastro de lo que el vecino dijo antes.
  address_unverified?: boolean;
  previous_address?: string | null;
  address_corrected_at?: string | null;
  // Alguien tira basura: cuándo mandó la foto el vecino (053). No es la hora del
  // hecho: los canales le borran a la foto su fecha original.
  reported_at?: string | null;
}

/* ------------------------------------------- avisos sin evidencia clara --- */

/**
 * Espejo de `avisos_sin_evidencia` (053): alguien que tira basura, sin una foto
 * que sirva de prueba. NO son reclamos, y por eso no están en `tickets`.
 */
export interface AvisoSinEvidencia {
  id: string;
  conversacion_id: string | null;
  canal: string;
  nombre_usuario: string | null;
  quien: "vehiculo" | "persona";
  relato: string | null;
  patente: string | null;
  direccion: string | null;
  direccion_sin_verificar: boolean;
  nota: string | null;
  zona: string | null;
  barrio: string | null;
  distrito: number | null;
  foto_ref: string | null;
  foto_url: string | null;
  foto_veredicto: Ticket["photo_verdict"];
  foto_detalle: string | null;
  /** Cuándo mandó la foto o, sin foto, cuándo empezó a avisar. */
  avisado_en: string;
  estado: "pendiente" | "reclamo" | "descartado";
  ticket_id: string | null;
  resuelto_por: string | null;
  resuelto_en: string | null;
}

/* ---------------------------------------------------- pedidos de asesor --- */

/**
 * Espejo de `alertas_asesor` (037 y 051): un vecino esperando que le conteste
 * una persona, porque lo pidió o porque su retiro no lo carga Migue solo.
 */
export interface AlertaAsesor {
  id: string;
  conversacion_id: string | null;
  canal: string;
  nombre_usuario: string | null;
  /** El número que el vecino dictó, si dictó uno. Se le contesta por el canal. */
  telefono: string | null;
  motivo: string | null;
  estado: "pendiente" | "atendida" | "descartada";
  atendida_por: string | null;
  atendida_en: string | null;
  notas: string | null;
  creado_en: string;
  actualizado_en: string;
  // Desde la 051. Opcionales: el panel puede llegar antes que la migración.
  origen?: "pedido" | "retiro";
  /** Por qué el retiro no lo carga Migue. Es para el área, al vecino no se le dice. */
  razon?: string | null;
  tipo_residuo?: string | null;
  presentacion?: "embolsado" | "suelto" | null;
  cantidad_valor?: number | null;
  cantidad_unidad?: string | null;
  /** Con las palabras del vecino, cuando está suelto: «media camioneta». */
  cantidad_dicha?: string | null;
  foto_ref?: string | null;
  foto_url?: string | null;
  foto_detalle?: string | null;
  direccion?: string | null;
  zona?: string | null;
  barrio?: string | null;
  distrito?: number | null;
  /** Sólo en el chat web, y sólo si el vecino quiso darlo. */
  email?: string | null;
  /** El mapa no encontró la dirección y el vecino no pudo mandar la ubicación (052). */
  direccion_sin_verificar?: boolean;
}

/**
 * Espejo de `respuestas_asesor` (051): lo que alguien del área le contestó al
 * vecino. La escribe `responder_alerta()` y la entrega el bot, que anota acá
 * cómo le fue.
 */
export interface RespuestaAsesor {
  id: string;
  alerta_id: string;
  texto: string;
  /** null sólo en una base restaurada donde esa cuenta no se volvió a crear. */
  escrita_por: string | null;
  creada_en: string;
  entrega: "pendiente" | "enviando" | "entregada" | "fallida";
  entregada_en: string | null;
  error_entrega: string | null;
}

/**
 * El veredicto de la foto, dicho como se lee.
 *
 * null cuando no hay nada que mostrar: ticket sin foto, o anterior a la 037.
 * `valida` también devuelve chip —tono ok— porque confirma que alguien (el
 * modelo) miró la foto; la ausencia de chip queda para «nadie la miró».
 */
export function veredictoDeFoto(
  t: Pick<Ticket, "photo_verdict">,
): { etiqueta: string; tono: "ok" | "curso" | "pend" | "alerta" } | null {
  switch (t.photo_verdict) {
    case "valida":
      return { etiqueta: "foto verificada", tono: "ok" };
    case "dudosa":
      return { etiqueta: "foto dudosa", tono: "curso" };
    case "no_corresponde":
      return { etiqueta: "la foto no corresponde", tono: "alerta" };
    case "no_evaluada":
      return { etiqueta: "foto sin evaluar", tono: "pend" };
    default:
      return null;
  }
}

/**
 * Lo que la visión estimó que se ve en la foto: «unas 12 bolsas, embolsado».
 * null si no estimó nada (otro trámite, foto anterior a la 049, o no se pudo).
 * Dice «unas» porque es una estimación del modelo, no una cuenta.
 */
export function loQueSeVe(
  t: Pick<Ticket, "photo_estimate_value" | "photo_estimate_unit" | "photo_packaging">,
): string | null {
  const partes: string[] = [];
  const valor = t.photo_estimate_value;
  if (valor != null && t.photo_estimate_unit) {
    const n = String(Math.round(Number(valor) * 10) / 10).replace(".", ",");
    const unidad =
      t.photo_estimate_unit === "m3"
        ? "m³"
        : t.photo_estimate_unit === "bolsas"
          ? Number(valor) === 1 ? "bolsa" : "bolsas"
          : Number(valor) === 1 ? "unidad" : "unidades";
    partes.push(`unas ${n} ${unidad}`);
  }
  if (t.photo_packaging) partes.push(t.photo_packaging);
  return partes.length > 0 ? partes.join(", ") : null;
}

/** La categoría que vio el modelo, en palabras del área. */
export const CATEGORIA_FOTO_LEGIBLE: Readonly<Record<string, string>> = {
  basural: "basural",
  volcadero: "volcadero",
  rnh: "retiro no habitual",
  barrido: "barrido",
  limpieza_cestos: "cesto desbordado",
  otros: "otros residuos",
};

export interface SolicitudPrograma {
  id: string;
  program_type: string;
  status: string;
  institution_name: string | null;
  responsible_person: string | null;
  contact_phone: string | null;
  student_count: number | null;
  address: string | null;
  preferred_time: string | null;
  additional_info: string | null;
  user_name: string | null;
  chat_id: string | null;
  channel: string | null;
  // La 012 se las agregó a las dos tablas: TRANSFORMÁ recibe fotos de
  // relevamiento del espacio a intervenir.
  photo_ref: string | null;
  photo_url: string | null;
  created_at: string;
  resolved_at: string | null;
  conversation_id: string | null;
  /** Igual que en `Ticket` (052). */
  address_unverified?: boolean;
}

/**
 * Los estados a los que el panel puede mover un ticket.
 *
 * `tickets.status` es texto libre sin restricción, y en la base hay valores que
 * dejó el bot anterior: "Pendiente Validación Imagen" en 15 de 20 tickets, y
 * "Pendiente Verificación GPS" en otro. El panel los MUESTRA tal como están
 * —esconderlos sería mentir sobre lo que hay— pero para moverlos ofrece esta
 * lista corta. Así se van normalizando sin una migración que decida por el área
 * qué significaba cada estado viejo.
 */
export const ESTADOS_TICKET = [
  "En Proceso",
  "Derivado",
  "Resuelto",
  "No corresponde",
] as const;

export const ESTADOS_PROGRAMA = ["Pendiente", "Contactado", "Coordinado", "Resuelto"] as const;

/**
 * ¿El panel conoce este estado?
 *
 * Reemplazó a `esEstadoHeredado()`, que distinguía los estados del bot anterior
 * de ManyChat. Ese bot ya no existe y sus 19 casos se borraron, así que la
 * distinción no tenía a qué referirse — y una pantalla que explica una diferencia
 * que ya no existe confunde más de lo que ayuda.
 *
 * Pero la parte defensiva sí valía la pena conservarla, y ahora es mejor: sale de
 * `ESTADOS_TICKET`, la misma lista que el panel ofrece en el desplegable, en vez
 * de una lista aparte de estados viejos. Si aparece un estado que el panel no
 * ofrece —cargado por SQL, o de una integración futura— se muestra igual pero
 * marcado, en lugar de aparentar ser uno normal.
 *
 * O sea: antes decía «esto viene del bot viejo». Ahora dice «esto no lo puse yo»,
 * que es la pregunta que de verdad le sirve a quien mira la bandeja.
 */
export function esEstadoConocido(estado: string): boolean {
  return (ESTADOS_TICKET as readonly string[]).includes(estado);
}

/**
 * Estados en los que el caso ya no espera nada de nadie.
 *
 * Se usa para no mostrar como vencido algo que ya se cerró. Al cerrar desde el
 * panel se sella `resolved_at`, pero los casos del bot anterior tienen el estado
 * puesto y la fecha en null.
 */
const TERMINALES: readonly string[] = ["Resuelto", "No corresponde", "Cerrado"];

export function esEstadoTerminal(estado: string): boolean {
  return TERMINALES.includes(estado);
}

/**
 * ¿El caso ya se cerró?
 *
 * UNA sola función para esto, y la razón es concreta: había dos lugares
 * preguntándolo de formas distintas —uno miraba `resolved_at`, el otro el
 * estado— y con los tickets del bot anterior daban resultados distintos. La
 * bandeja decía «20 abiertos» y «13 vencidos» sobre los mismos datos, contando
 * un ticket resuelto como abierto.
 */
export function estaCerrado(c: { status: string; resolved_at: string | null }): boolean {
  return c.resolved_at !== null || esEstadoTerminal(c.status);
}

export interface SituacionSla {
  readonly etiqueta: string;
  readonly tono: "ok" | "curso" | "pend" | "alerta";
  /** Para ordenar: lo más urgente primero. */
  readonly urgencia: number;
}

/**
 * Cómo está un caso contra el plazo que el bot ya le prometió al vecino.
 *
 * El plazo NO es una meta interna: el texto de confirmación le dice al vecino
 * una fecha concreta. Que se venza es una promesa incumplida, y por eso esta
 * pantalla ordena por esto y no por fecha de creación.
 */
export function situacionSla(t: Ticket, ahora = Date.now()): SituacionSla {
  // Se miran las DOS cosas, y hace falta: el bot anterior dejó tickets con
  // estado «Resuelto» y `resolved_at` en null. Mirando sólo la fecha, ese ticket
  // aparecía abierto y vencido hace medio año en la bandeja del área.
  //
  // El panel, cuando cierra un caso, sella la fecha; así que a futuro las dos
  // señales coinciden. Esto es para los que ya estaban.
  if (estaCerrado(t)) {
    return { etiqueta: "resuelto", tono: "ok", urgencia: 4 };
  }
  if (t.sla_deadline === null) {
    // Los tickets del bot anterior no tienen plazo cargado. Calcularlo hacia
    // atrás sería mostrar una fecha que nadie le prometió a nadie.
    return { etiqueta: "sin plazo", tono: "pend", urgencia: 3 };
  }

  const horas = (new Date(t.sla_deadline).getTime() - ahora) / 3_600_000;

  if (horas < 0) {
    const dias = Math.floor(-horas / 24);
    return {
      etiqueta: dias >= 1 ? `vencido hace ${dias} día${dias === 1 ? "" : "s"}` : "vencido",
      tono: "alerta",
      urgencia: 0,
    };
  }
  if (horas < 24) {
    return { etiqueta: `vence en ${Math.max(1, Math.round(horas))} h`, tono: "curso", urgencia: 1 };
  }
  return { etiqueta: `${Math.round(horas / 24)} días`, tono: "ok", urgencia: 2 };
}

/**
 * Qué datos le faltan a un ticket.
 *
 * Es el caso de los 17 tickets que dejó el bot anterior: sin tipo de residuo ni
 * cantidad. Un caso a medias no se puede resolver, y quien lo abre tiene que ver
 * qué falta antes de intentarlo.
 */
export function datosFaltantes(t: Ticket): string[] {
  const faltan: string[] = [];
  if (!t.address) faltan.push("dirección");
  if (t.ticket_type === "Pedido No Habitual") {
    if (!t.waste_type) faltan.push("tipo de residuo");
    if (t.quantity_value === null && !t.quantity) faltan.push("cantidad");
    if (!t.photo_ref && !t.photo_url) faltan.push("foto");
  }
  return faltan;
}

/* ------------------------------------------------- preguntas sin responder --- */

/**
 * Por qué Migue no supo contestar. Cada motivo pide una acción distinta, y por
 * eso se guarda el motivo y no sólo el hecho de que falló:
 *
 *   sin_coincidencia   el buscador no encontró NADA. Falta material: hay que
 *                      escribir una respuesta o cargar el documento.
 *   confianza_baja     encontró algo pero flojo. Suele significar que existe la
 *                      información pero está redactada con otras palabras.
 *   fuera_de_alcance   se DERIVÓ a Migue, el asistente general del municipio.
 *                      Desde la 026 el bot no repite el menú: si el vecino
 *                      insiste con algo que no es de Ambiente, lo manda al otro
 *                      número y registra la pregunta acá. Lo que hay que decidir
 *                      no es qué escribir, es si estuvo bien derivado.
 *   error_modelo       falló el proveedor. No es un problema de contenido y no
 *                      hay que responderlo: es para mirar en Métricas.
 */
export type MotivoSinRespuesta =
  | "sin_coincidencia"
  | "confianza_baja"
  | "fuera_de_alcance"
  | "error_modelo";

export type EstadoSinRespuesta = "pendiente" | "resuelta" | "descartada";

/** Una fila de `v_sin_respuesta` (migración 021). */
export interface PreguntaSinResponder {
  id: string;
  pregunta: string;
  motivo: MotivoSinRespuesta;
  confianza: number | null;
  veces_repetida: number;
  estado: EstadoSinRespuesta;
  notas: string | null;
  creado_en: string;
  actualizado_en: string;
  resuelta_con_faq_id: string | null;
  resuelta_con_fija_id: string | null;
  respuesta_titulo: string | null;
  respuesta_publicada: boolean | null;
  respuesta_tipo: "faq" | "fija" | null;
}

export const MOTIVOS_SIN_RESPUESTA: Record<
  MotivoSinRespuesta,
  { etiqueta: string; tono: string; queHacer: string; accionable: boolean }
> = {
  sin_coincidencia: {
    etiqueta: "no encontró nada",
    tono: "alerta",
    queHacer: "Falta material sobre el tema. Escribir una respuesta es lo más directo.",
    accionable: true,
  },
  confianza_baja: {
    etiqueta: "encontró poco",
    tono: "curso",
    queHacer:
      "Probablemente la información exista pero con otras palabras. Una pregunta frecuente escrita como la hace el vecino lo arregla.",
    accionable: true,
  },
  fuera_de_alcance: {
    etiqueta: "derivada a Migue",
    tono: "pend",
    // EL REENCUADRE DE LA 026. Antes esto decía «no hay nada que responder».
    // Ahora el bot ya derivó al vecino al asistente general del municipio, y la
    // pregunta que le queda al área es distinta —y más útil— que «hay que
    // escribir esto»: es si la derivación estuvo bien.
    //
    // Importa porque las dos respuestas correctas son OPUESTAS: escribir la
    // respuesta, o no hacer nada. Presentarlo como «falta escribir esto» empuja
    // a redactar una pregunta frecuente sobre licencias de conducir.
    queHacer:
      "El bot ya lo mandó a Migue, el asistente general. La pregunta acá es otra: ¿esto era " +
      "nuestro y lo derivamos mal? Si era nuestro, escribí la respuesta y la próxima vez lo " +
      "atendemos. Si no era nuestro, marcalo como bien derivado.",
    accionable: true,
  },
  error_modelo: {
    etiqueta: "falló el proveedor",
    tono: "alerta",
    queHacer:
      "No es un problema de contenido: escribir una respuesta no lo arregla. Se revisa en Métricas.",
    accionable: false,
  },
};

/**
 * Qué mostrar del estado de una pregunta.
 *
 * El caso que importa es el tercero: una pregunta marcada «resuelta» cuya
 * respuesta quedó en borrador NO está contestada — el vecino que vuelva a
 * preguntar lo mismo va a fallar igual. Sin distinguirlo, la lista dice que el
 * trabajo está hecho cuando falta el paso que lo hace servir.
 */
export function estadoDeLaPregunta(p: PreguntaSinResponder): {
  etiqueta: string;
  tono: string;
  detalle: string | null;
} {
  if (p.estado === "descartada") {
    return { etiqueta: "descartada", tono: "pend", detalle: p.notas };
  }
  if (p.estado === "resuelta") {
    if (p.respuesta_tipo === null) {
      // Se marcó resuelta sin vincular nada. Pasa si alguien la resolvió por
      // fuera del panel; queda visible en vez de darla por buena.
      return { etiqueta: "resuelta sin respuesta vinculada", tono: "curso", detalle: p.notas };
    }
    return p.respuesta_publicada
      ? { etiqueta: "respondida", tono: "ok", detalle: p.respuesta_titulo }
      : {
          etiqueta: "falta publicar",
          tono: "alerta",
          detalle: `El borrador «${p.respuesta_titulo}» está escrito pero Migue todavía no lo usa.`,
        };
  }
  return { etiqueta: "pendiente", tono: "curso", detalle: null };
}

/* ------------------------------------------------------ conversaciones --- */

export type CanalConversacion = "telegram" | "whatsapp" | "web";
export type EstadoConversacion = "abierta" | "cerrada" | "derivada" | "abandonada";

/** Una fila de `v_conversaciones` (migración 023). */
export interface Conversacion {
  id: string;
  canal: CanalConversacion;
  // `canal_usuario_id` NO está, y la ausencia es deliberada: en WhatsApp es el
  // teléfono del vecino, ningún componente lo usaba, y viajaba a cada navegador
  // que abre la lista. La 023 lo sacó de la vista.
  nombre_usuario: string | null;
  estado: EstadoConversacion;
  flujo_activo: string | null;
  cantidad_mensajes: number;
  iniciada_en: string;
  ultima_actividad_en: string;
  votos_utiles: number;
  votos_no_utiles: number;
  /**
   * De los pulgares abajo, cuántos califican una RESPUESTA.
   *
   * Se arregla escribiendo una respuesta mejor. Va separado del de trámite
   * porque los dos arreglos son opuestos y los hace gente distinta: mezclarlos
   * en un solo porcentaje deja al área con un número que no dice qué hacer.
   */
  votos_respuesta_mala: number;
  /** De los pulgares abajo, cuántos dicen que el TRÁMITE fue complicado. */
  votos_tramite_dificil: number;
  ultimo_comentario: string | null;
  primer_mensaje: string | null;
  /**
   * Las que todavía nadie resolvió. Es la accionable: baja cuando el área
   * escribe la respuesta.
   *
   * Antes había una sola columna, `preguntas_sin_responder`, que contaba TODAS
   * las filas de `sin_respuesta` sin mirar el estado. El número era monótono
   * creciente: hacer el trabajo no lo bajaba. Es la misma forma del bug que
   * hizo que una pantalla dijera «20 abiertos» y «13 vencidos» sobre las
   * mismas filas.
   */
  preguntas_pendientes: number;
  /**
   * Todas las que alguna vez fallaron, resueltas incluidas.
   *
   * Historia, no tarea. Va aparte y con otro nombre porque una sola columna que
   * se puede leer de las dos maneras es cómo nació el bug.
   */
  preguntas_falladas: number;
}

/** Una fila de `transcripcion(id)` (migración 022). */
export interface MensajeTranscripto {
  id: string;
  direccion: "entrante" | "saliente";
  texto: string | null;
  media_tipo: string | null;
  media_ruta: string | null;
  intencion: string | null;
  confianza: number | null;
  origen_respuesta: string | null;
  costo_usd: number | null;
  creado_en: string;
  voto: "util" | "no_util" | null;
  comentario: string | null;
}

/**
 * Cómo le fue a esta conversación, en una etiqueta.
 *
 * El orden de las ramas ES la política de qué mirar primero, y la primera es la
 * que importa: un pulgar abajo pesa más que cualquier otra señal, porque es el
 * vecino diciendo explícitamente que no le servimos. Todo lo demás son
 * inferencias nuestras; eso es un dato.
 *
 * Y un pulgar abajo no se compensa con dos arriba. Una charla donde Migue
 * acertó dos veces y falló una vez sigue teniendo una falla que hay que
 * arreglar: promediarlas la escondería.
 */
export function comoLeFue(c: Conversacion): {
  etiqueta: string;
  tono: string;
  urgencia: number;
} {
  // Un pulgar abajo sobre una RESPUESTA es lo más urgente: el vecino dijo que
  // lo que le contestamos no le sirvió, y se arregla escribiendo.
  if (c.votos_respuesta_mala > 0) {
    return {
      etiqueta:
        c.votos_respuesta_mala === 1
          ? "no le sirvió la respuesta"
          : `no le sirvieron ${c.votos_respuesta_mala} respuestas`,
      tono: "alerta",
      urgencia: 0,
    };
  }

  // Un trámite difícil es otra cosa: la gestión salió —hay un ticket— pero el
  // camino costó. Se arregla cambiando los pasos o los textos del flujo, no
  // escribiendo una respuesta, así que va aparte y con menos urgencia.
  if (c.votos_tramite_dificil > 0) {
    return {
      etiqueta:
        c.votos_tramite_dificil === 1
          ? "el trámite le costó"
          : `${c.votos_tramite_dificil} trámites le costaron`,
      tono: "curso",
      urgencia: 1,
    };
  }

  // Un pulgar abajo que no cae en ninguna de las dos: viene de antes de que se
  // separaran, o de un emoji suelto. Se muestra igual en vez de esconderlo.
  if (c.votos_no_utiles > 0) {
    return {
      etiqueta:
        c.votos_no_utiles === 1 ? "no le sirvió" : `no le sirvió (${c.votos_no_utiles})`,
      tono: "alerta",
      urgencia: 0,
    };
  }
  if (c.preguntas_pendientes > 0) {
    // No votó, pero el bot no supo contestarle. Es una falla igual, sólo que
    // detectada por nosotros y no reportada por el vecino.
    //
    // Se mira la PENDIENTE y no el total: una pregunta que alguien ya resolvió
    // no es una tarea abierta, y contarla dejaba esta etiqueta pegada para
    // siempre.
    return {
      etiqueta:
        c.preguntas_pendientes === 1
          ? "quedó una sin responder"
          : `quedaron ${c.preguntas_pendientes} sin responder`,
      tono: "curso",
      urgencia: 2,
    };
  }
  // Falló y ya se arregló. Vale distinguirlo de una charla que salió bien de
  // entrada: no es una tarea, pero tampoco es un éxito.
  if (c.preguntas_falladas > 0 && c.votos_no_utiles === 0) {
    return { etiqueta: "falló y se resolvió", tono: "pend", urgencia: 3 };
  }
  if (c.votos_utiles > 0) {
    return {
      etiqueta: c.votos_utiles === 1 ? "le sirvió" : `le sirvió (${c.votos_utiles})`,
      tono: "ok",
      urgencia: 3,
    };
  }
  // Lo más común, y por eso NO dice «bien»: que nadie se haya quejado no es lo
  // mismo que haber ayudado. Decir «sin datos» es la verdad.
  return { etiqueta: "sin voto", tono: "pend", urgencia: 2 };
}

/** De dónde salió la respuesta, en palabras del área y no del esquema. */
export const ORIGENES_RESPUESTA: Record<string, string> = {
  respuesta_fija: "respuesta textual",
  faq: "pregunta frecuente",
  documentos: "documentos cargados",
  flujo: "trámite guiado",
  exclusion: "derivación automática",
  fallback: "no supo",
};

/**
 * Recorta un texto a lo que entra en una celda, cortando por palabra.
 *
 * Corta en el espacio anterior al límite y no en el carácter exacto: partir una
 * palabra al medio hace que el texto parezca dañado en vez de recortado, y en
 * una lista de preguntas de vecinos eso se lee como si el dato estuviera roto.
 */
export function recortarTexto(texto: string, maximo: number): string {
  const limpio = texto.replace(/\s+/g, " ").trim();
  if (limpio.length <= maximo) return limpio;
  const corte = limpio.lastIndexOf(" ", maximo);
  return `${limpio.slice(0, corte > maximo * 0.6 ? corte : maximo)}…`;
}

/* ---------------------------------------------------- textos del bot --- */

/**
 * Una fila de `textos_bot`: una frase fija que el bot envía tal cual.
 *
 * Las claves son FIJAS. El código las busca por nombre con `leerTexto()`, así
 * que se edita el texto pero no se agregan ni se borran filas desde el panel.
 */
export interface TextoBot {
  clave: string;
  texto: string;
  descripcion: string | null;
  /**
   * Si puede quedar vacía.
   *
   * Sale de la columna `opcional` (migración 020) y NO de una lista en el
   * código. Había una, `PUEDEN_IR_VACIAS`, con una sola clave — y ya se había
   * desincronizado: producción tiene cinco opcionales. El efecto era que vaciar
   * `seguimiento_tras_responder` para apagar el voto, que es la forma
   * documentada de apagarlo, lo rechazaba el panel con un mensaje falso.
   *
   * El resto se lee con `leerTexto()`, que devuelve «[falta texto: clave]»
   * cuando no hay nada. Vaciar una obligatoria es mandarle eso a un vecino.
   */
  opcional: boolean;
  actualizado_en: string;
}

/* --------------------------------------------------------------- reglas --- */

/** Una fila de `configuracion`. El valor es `jsonb`: puede ser cualquier cosa. */
export interface FilaConfiguracion {
  clave: string;
  valor: unknown;
  descripcion: string | null;
  actualizado_por: string | null;
  actualizado_en: string;
}

/**
 * Una fila de `limites_volumen`.
 *
 * NO tiene `id`: la clave primaria es `categoria`, y el CHECK la limita a las
 * que el flujo de retiro sabe ofrecer. Agregar otra no se puede desde el panel —
 * hace falta una migración y además tocar el tipo `Categoria` del dominio y las
 * opciones del flujo de retiro, como hizo la 045 con «otro». La pantalla lo dice
 * en vez de ofrecer un botón que fallaría con un 23514.
 */
export interface FilaLimite {
  categoria: "escombros" | "poda" | "voluminosos" | "otro";
  etiqueta: string;
  limite_valor: number;
  limite_unidad: string;
  peso_max_bolsa_kg: number | null;
  accion_al_exceder: "parcial_con_ticket" | "derivar_sin_ticket" | "derivar_a_asesor";
  texto_exceso: string | null;
  activo: boolean;
  palabras: string[];
  actualizado_en: string;
}

/** Una fila de `reglas_exclusion`. */
export interface FilaExclusion {
  id: string;
  nombre: string;
  palabras: string[];
  organismo: string | null;
  respuesta: string;
  accion: "derivar" | "advertir";
  prioridad: number;
  activa: boolean;
  veces_aplicada: number;
  actualizado_en: string;
}

/** Una fila de `puntos_verdes`. */
export interface FilaPuntoVerde {
  id: string;
  nombre: string | null;
  direccion: string;
  tipo: string | null;
  horario: string | null;
  materiales: string[] | null;
  observaciones: string | null;
  activo: boolean;
  orden: number;
}

/** Una fila de `zonas_recoleccion`. */
export interface FilaZona {
  id: string;
  nombre: string;
  dias: string[];
  hora_sacar: string | null;
  observaciones: string | null;
  activo: boolean;
}

/* ------------------------------------------------------------- personal --- */

export type RolPanel = "operador" | "supervisor" | "admin";

/** Una fila de `personal_panel` (migraciones 017 y 027). */
export interface Persona {
  usuario_id: string;
  correo: string;
  nombre: string | null;
  rol: RolPanel;
  activo: boolean;
  creado_en: string;
  creado_por: string | null;
  actualizado_en: string;
  notas: string | null;
}

/** Una cuenta de Supabase que todavía no está en el padrón (`cuentas_sin_padron`). */
export interface CuentaSinPadron {
  usuario_id: string;
  correo: string;
  creada_en: string;
  confirmada: boolean;
  ultimo_ingreso: string | null;
}

/**
 * Qué puede hacer cada rol, en palabras del área.
 *
 * El orden de las claves es el de menor a mayor permiso, y los textos describen
 * lo que la persona VA A PODER, no la implementación. Quien asigna un rol tiene
 * que poder decidir sin leer las políticas de RLS.
 */
export const ROLES_PANEL: Record<
  RolPanel,
  { rotulo: string; puede: string; tono: string }
> = {
  operador: {
    rotulo: "Operador",
    puede:
      "Escribe respuestas y las deja como borrador. Ve los pedidos, los documentos y las " +
      "conversaciones. No publica ni borra.",
    tono: "pend",
  },
  supervisor: {
    rotulo: "Supervisor",
    puede:
      "Todo lo del operador, y además PUBLICA y borra respuestas: lo que apruebe empieza a " +
      "recibirlo un vecino. También administra quién entra al panel.",
    tono: "curso",
  },
  admin: {
    rotulo: "Administrador",
    puede:
      "Lo mismo que el supervisor: publica, borra respuestas y administra quién entra al " +
      "panel, incluidos otros administradores.",
    tono: "alerta",
  },
};

/**
 * Si este rol puede administrar el padrón: dar de alta, cambiar roles, dar de
 * baja y ver las cuentas pendientes.
 *
 * Supervisor Y admin, igual que `es_admin_panel()` en la base (migración 017),
 * que es la que decide de verdad. Hasta diciembre de 2026 el panel lo
 * restringía sólo a admin mientras la base dejaba pasar al supervisor: la
 * pantalla prometía un límite que la API no cumplía. Ver
 * docs/auditoria/2026-12-base-y-rls.md, hallazgo A1. Si alguna vez la regla
 * cambia, se cambia primero en la base.
 */
export function administraElPadron(rol: RolPanel): boolean {
  return rol === "admin" || rol === "supervisor";
}

/**
 * Por qué esta persona no se puede editar desde acá.
 *
 * Devuelve null si sí se puede. El motivo lo decide la base con un trigger
 * (migración 027) y esto sólo lo anticipa en la interfaz: dejar el botón activo
 * para que falle con un error de Postgres es peor que explicarlo antes.
 *
 * La regla es que nadie se toca a sí mismo el rol ni el estado. Verificado que
 * sin eso el único admin podía bajarse el rol, darse de baja y borrarse, y
 * después no podía revertir ninguna de las tres.
 */
export function porQueNoSePuedeEditar(
  persona: Persona,
  yoSoy: string,
): string | null {
  if (persona.usuario_id !== yoSoy) return null;
  return (
    "Sos vos. Nadie puede cambiarse el rol ni darse de baja a sí mismo: si fueras la única " +
    "persona que administra el padrón, el panel quedaría sin nadie que lo administre y no " +
    "habría forma de arreglarlo desde acá. Pedile a otro supervisor o administrador que lo haga."
  );
}

/*
 * Vive acá y no en `app/personal/acciones.ts` por una regla de Next que no
 * avisa: un módulo `"use server"` sólo puede exportar funciones async. Todo
 * lo demás que exporte se convierte en una referencia al servidor, así que
 * este arreglo llegaba al navegador como un proxy y `.map` no existía —
 * la pantalla entera reventaba al abrirla. No lo agarró ni el typecheck ni
 * el build; sólo se ve al renderizarla.
 */
/**
 * Lo que esta pantalla NO hace, y por qué.
 *
 * Se exporta para mostrarlo en la interfaz. Son los límites reales, y decirlos
 * evita que alguien busque un botón que no existe o tome una decisión que rompe
 * el registro.
 */
export const LO_QUE_NO_SE_PUEDE: readonly { que: string; porQue: string }[] = [
  {
    que: "Crear una cuenta",
    porQue:
      "Se hace en Supabase → Authentication → Users → Add user, marcando «Auto Confirm». El " +
      "registro público está deshabilitado a propósito: fue el agujero que dejaba a cualquiera " +
      "leer datos de vecinos. Una vez creada la cuenta, aparece acá para darle acceso.",
  },
  {
    que: "Cambiar una contraseña",
    porQue:
      "También es de Supabase. El panel nunca ve ni guarda contraseñas, y no debería empezar a " +
      "hacerlo.",
  },
  {
    que: "Cambiarte el rol a vos mismo, o darte de baja",
    porQue:
      "Lo impide la base. Si fueras la única persona que administra el padrón, el panel quedaría " +
      "sin nadie que lo administre y no habría forma de arreglarlo desde acá. Otro supervisor o " +
      "administrador sí puede.",
  },
  {
    que: "Borrar a alguien del padrón",
    porQue:
      "Se da de baja, no se borra: la fila es el registro de que esa persona tuvo acceso, y sin " +
      "eso el control de acceso no es auditable. Y OJO — borrar la cuenta en Supabase SÍ se lleva " +
      "esta fila con ella. La regla es no borrar cuentas en Supabase: darlas de baja acá.",
  },
];
