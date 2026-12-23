/**
 * Escritura de tickets, solicitudes de programa y preguntas sin responder.
 *
 * Las dos primeras tablas vienen del bot anterior en ManyChat y conservan sus
 * nombres de columna en inglés. El mapeo de español a inglés se concentra acá
 * a propósito: es la única frontera donde conviven las dos convenciones, y
 * tenerla en un solo archivo evita que se filtre por todo el código.
 */
import { obtenerCliente } from "./cliente.ts";
import { ErrorDeEscritura } from "./conversaciones.ts";
import { recortar } from "../texto.ts";
import type { Canal } from "../mensajeria.ts";
import { sinNotaDeUbicacion } from "../flujos/ubicacionEnFlujo.ts";
import type {
  DatosAlertaAsesor,
  DatosAviso,
  DatosCorreccion,
  DatosRetiroParaAsesor,
  DatosSolicitudPrograma,
  DatosTicket,
} from "../flujos/tipos.ts";
import type { ResumenPedido } from "../flujos/pedidoActivo.ts";

/** Datos del canal que acompañan a todo registro. */
export interface Procedencia {
  readonly canal: Canal;
  readonly canalUsuarioId: string;
  readonly nombreUsuario: string | null;
  readonly conversacionId: string | null;
}

/**
 * Estado inicial de un ticket.
 *
 * Se usa el mismo literal que las 19 filas heredadas de ManyChat («En
 * Proceso»), no una constante nueva: si el panel filtra por estado, tiene que
 * poder listar las viejas y las nuevas con el mismo criterio.
 */
const ESTADO_INICIAL = "En Proceso";

/** Cantidad legible para la columna `quantity`, que en el esquema viejo es texto. */
function cantidadLegible(datos: DatosTicket): string | null {
  if (datos.cantidadValor === null) return null;
  const unidad = datos.cantidadUnidad === "m3" ? "m³" : (datos.cantidadUnidad ?? "");
  return `${datos.cantidadValor} ${unidad}`.trim();
}

export async function crearTicket(
  datos: DatosTicket,
  procedencia: Procedencia,
): Promise<string> {
  const notas: string[] = [];
  if (datos.retiroParcial) {
    notas.push("Retiro parcial: excede el límite gratuito, se retira hasta el máximo permitido.");
  }
  if (datos.derivadoA) notas.push(`Derivado a: ${datos.derivadoA}`);
  if (datos.notas) notas.push(datos.notas);

  const fila = {
      ticket_type: datos.tipo,
      status: ESTADO_INICIAL,
      address: recortar(datos.direccion, 500),
      waste_type: datos.tipoResiduo,
      quantity: cantidadLegible(datos),
      quantity_value: datos.cantidadValor,
      quantity_unit: datos.cantidadUnidad,
      exceeds_limit: datos.excedeLimite,
      partial_pickup: datos.retiroParcial,
      days_without_service: datos.diasSinServicio,
      // Referencia del canal, no URL: el worker la resuelve y llena photo_url.
      photo_ref: datos.fotoReferencia,
      // El veredicto del modelo de visión (037). El panel lo muestra junto a
      // la foto; corregirlo a mano sería falsificar la evidencia.
      photo_verdict: datos.fotoVeredicto ?? null,
      photo_category: datos.fotoCategoria ?? null,
      photo_detail: datos.fotoDetalle ? recortar(datos.fotoDetalle, 500) : null,
      sla_deadline: datos.vencimiento.toISOString(),
      derived_to: datos.derivadoA,
      notes: notas.length > 0 ? recortar(notas.join(" "), 2000) : null,
      channel: procedencia.canal,
      chat_id: procedencia.canalUsuarioId,
      user_name: procedencia.nombreUsuario,
      conversation_id: procedencia.conversacionId,
  };

  // Las columnas de la 045: zona, punto y día de carga. Van aparte porque el
  // deploy no espera a la migración, y un insert con una columna que la base
  // todavía no tiene falla ENTERO: el vecino recibiría la confirmación de un
  // pedido que no quedó en ningún lado. Si la base no las conoce (PGRST204),
  // se reintenta sin ellas y el pedido se guarda como antes de la 045.
  const de045 = {
    zone: datos.zona ?? null,
    latitude: datos.punto?.lat ?? null,
    longitude: datos.punto?.lon ?? null,
    pickup_date: datos.diaCarga ?? null,
  };
  // Las de la 047: el barrio y el distrito, con las capas de CIMBA. Mismo
  // cuidado, un escalón más: sin la 047 se guarda como en la 045, y sin
  // ninguna de las dos, como antes.
  const de047 = {
    neighborhood: datos.barrio ?? null,
    district: datos.distrito ?? null,
  };
  // Las de la 049: lo que la visión estimó de la foto del retiro y, si no
  // coincide con lo declarado, por qué. Un escalón más del mismo cuidado: sin
  // la 049 el pedido se guarda igual, sin la marca.
  const de049 = {
    photo_estimate_value: datos.fotoCantidad?.valor ?? null,
    photo_estimate_unit: datos.fotoCantidad?.unidad ?? null,
    photo_packaging: datos.fotoEmbolsado ?? null,
    photo_mismatch: datos.fotoNoCoincide ? recortar(datos.fotoNoCoincide, 500) : null,
  };

  // La de la 052: el mapa no encontró la dirección y no hubo ubicación.
  const de052 = { address_unverified: datos.sinVerificar === true };

  // La de la 053: cuándo avisó el vecino. Sólo en «alguien tira basura».
  const de053 = { reported_at: datos.avisadoEn?.toISOString() ?? null };

  const insertar = (valores: Record<string, unknown>) =>
    obtenerCliente().from("tickets").insert(valores).select("id").single();

  // De la más nueva a la más vieja: se saca la capa de más arriba mientras la
  // base diga que no conoce alguna columna (PGRST204).
  const capas = [de045, de047, de049, de052, de053];
  let { data, error } = await insertar(Object.assign({}, fila, ...capas));
  for (let hasta = capas.length - 1; error?.code === "PGRST204" && hasta >= 0; hasta--) {
    ({ data, error } = await insertar(Object.assign({}, fila, ...capas.slice(0, hasta))));
  }

  if (error || !data) throw new ErrorDeEscritura("tickets", error?.message ?? "sin datos");
  return data.id as string;
}

// ---------------------------------------------------------------------------
// El pedido en curso y su seguimiento (045)
// ---------------------------------------------------------------------------

/** Estado de un pedido que todavía no se hizo. El mismo literal que el inicial. */
const EN_CURSO = ESTADO_INICIAL;

/**
 * Un pedido con más de esto no se considera «en curso» para el vecino, aunque
 * nadie le haya cambiado el estado en el panel. Sin techo, un ticket olvidado
 * de hace un año le cambiaría el saludo a alguien para siempre.
 */
const DIAS_EN_CURSO = 30;

/**
 * Los tipos de ticket que prometen un servicio con plazo: el retiro y el
 * reclamo porque no pasó el camión. Sólo esos tienen «pedido en curso» y
 * seguimiento. Un basural o una denuncia se registran para que el área los
 * revise, sin un plazo que el vecino pueda ver vencer: preguntarle «¿ya se
 * hizo?» sería prometer algo que nadie prometió, y su «sí» cerraría un caso
 * que sólo el área puede cerrar.
 */
export const TIPOS_CON_SEGUIMIENTO = ["Pedido No Habitual", "Falta de Recolección"] as const;

/**
 * La columna no existe: la 045 todavía no está aplicada. PostgREST devuelve el
 * código de Postgres cuando un filtro nombra una columna desconocida.
 */
function faltaLaMigracion(error: { code?: string } | null): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

function aResumen(f: Record<string, unknown>): ResumenPedido {
  return {
    id: String(f["id"]),
    tipo: String(f["ticket_type"] ?? "Pedido"),
    residuo: (f["waste_type"] ?? null) as string | null,
    direccion: String(f["address"] ?? ""),
    zona: (f["zone"] ?? null) as string | null,
    diaCarga: (f["pickup_date"] ?? null) as string | null,
    vencimiento: (f["sla_deadline"] ?? null) as string | null,
    creadoEn: String(f["created_at"]),
    esperaRespuesta: f["followup_sent_at"] != null && f["fulfillment"] == null,
  };
}

/**
 * El pedido en curso más reciente de este vecino en este canal, o null.
 *
 * `select("*")` y el filtro de cumplimiento en código, no en la consulta: si la
 * 045 no está aplicada, `fulfillment` no existe, y filtrar por una columna que
 * no existe es un error. Así, sin la migración, simplemente no hay seguimiento.
 */
export async function pedidoAbiertoDe(canal: Canal, canalUsuarioId: string): Promise<ResumenPedido | null> {
  const desde = new Date(Date.now() - DIAS_EN_CURSO * 86_400_000).toISOString();
  const { data, error } = await obtenerCliente()
    .from("tickets")
    .select("*")
    .eq("channel", canal)
    .eq("chat_id", canalUsuarioId)
    .eq("status", EN_CURSO)
    .in("ticket_type", [...TIPOS_CON_SEGUIMIENTO])
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw new ErrorDeEscritura("tickets", error.message);

  const fila = (data ?? []).find((f: Record<string, unknown>) => f["fulfillment"] == null);
  return fila ? aResumen(fila) : null;
}

/** El único trámite al que se le corrige la dirección: tiene zona y orden del día. */
const CORREGIBLE = "Pedido No Habitual";

/**
 * El retiro en curso al que este vecino le puede corregir la dirección, o null.
 *
 * Con `ticketId` —el del botón que tocó— busca ése; sin él, el último. En los
 * dos casos se filtra por el vecino que escribe: el id viaja en un botón, y el
 * chat web es público, así que un id que no es suyo no puede servir de nada.
 *
 * No mira si ya dijo que no pasaron: ése es justo el caso en que la dirección
 * puede estar mal. Alcanza con que siga En Proceso.
 */
export async function retiroParaCorregir(
  canal: Canal,
  canalUsuarioId: string,
  ticketId: string | null,
): Promise<ResumenPedido | null> {
  const consulta = obtenerCliente()
    .from("tickets")
    .select("*")
    .eq("channel", canal)
    .eq("chat_id", canalUsuarioId)
    .eq("status", EN_CURSO)
    .eq("ticket_type", CORREGIBLE);
  const desde = new Date(Date.now() - DIAS_EN_CURSO * 86_400_000).toISOString();
  const { data, error } = await (ticketId === null
    ? consulta.gte("created_at", desde)
    : consulta.eq("id", ticketId)
  )
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new ErrorDeEscritura("tickets", error.message);
  const fila = (data ?? [])[0] as Record<string, unknown> | undefined;
  return fila ? aResumen(fila) : null;
}

/**
 * Cambia la dirección de un retiro en curso, y guarda la anterior.
 *
 * Vuelve a exigir todo lo que miró `retiroParaCorregir` —el vecino, el trámite,
 * el estado—: entre la pregunta y la respuesta pueden pasar horas, y en el medio
 * pudo pasar el camión. Si ya no se puede LANZA, y el orquestador le dice al
 * vecino que no quedó en vez de confirmárselo.
 *
 * La dirección anterior se lee de la fila y no de lo que recordaba el trámite:
 * es la que el panel va a mostrar como «antes».
 *
 * Un plazo nuevo necesita su propio «¿ya pasaron?»: si la pregunta por el
 * anterior ya había salido, sin borrarle la marca nadie volvería a preguntar.
 */
export async function corregirDireccion(
  ticketId: string,
  datos: DatosCorreccion,
  procedencia: Procedencia,
): Promise<void> {
  const db = obtenerCliente();
  const { data: actual, error: alLeer } = await db
    .from("tickets")
    .select("address, notes")
    .eq("id", ticketId)
    .maybeSingle();
  if (alLeer) throw new ErrorDeEscritura("tickets", alLeer.message);
  const anterior = String(actual?.address ?? datos.anterior);
  const notas = [sinNotaDeUbicacion(String(actual?.notes ?? "")), datos.nota].filter(Boolean);

  const zona = datos.zonaNueva;
  const cambios = {
    address: recortar(datos.direccion, 500),
    neighborhood: datos.barrio,
    district: datos.distrito,
    latitude: datos.punto?.lat ?? null,
    longitude: datos.punto?.lon ?? null,
    ...(zona === null ? {} : { zone: zona.zona, pickup_date: zona.diaCarga }),
    ...(zona?.vencimiento
      ? { sla_deadline: zona.vencimiento.toISOString(), followup_sent_at: null }
      : {}),
  };
  const de052 = {
    address_unverified: datos.sinVerificar,
    previous_address: recortar(anterior, 500),
    address_corrected_at: new Date().toISOString(),
  };

  const actualizar = (mas: Record<string, unknown>, lasNotas: readonly (string | null)[]) =>
    db
      .from("tickets")
      .update({
        ...cambios,
        ...mas,
        notes: lasNotas.length > 0 ? recortar(lasNotas.join(" "), 2000) : null,
      })
      .eq("id", ticketId)
      .eq("channel", procedencia.canal)
      .eq("chat_id", procedencia.canalUsuarioId)
      .eq("ticket_type", CORREGIBLE)
      .eq("status", EN_CURSO)
      .select("id");

  let { data, error } = await actualizar(de052, notas);
  // Sin la 052 no hay dónde poner la anterior: va a las notas, que el panel ya
  // muestra. Lo que no puede faltar es la dirección nueva.
  if (faltaLaMigracion(error)) {
    ({ data, error } = await actualizar({}, [...notas, `El vecino corrigió la dirección. Antes: ${anterior}.`]));
  }
  if (error) throw new ErrorDeEscritura("tickets", error.message);
  if ((data ?? []).length === 0) {
    throw new ErrorDeEscritura("tickets", "el retiro ya no está en curso, o no es de este vecino");
  }
}

/**
 * Lo que dijo el vecino sobre si el servicio se hizo.
 *
 * «Sí» deja el pedido Resuelto, pero sólo si sigue En Proceso: si alguien del
 * área ya lo movió a «Derivado» o «No corresponde», el vecino no lo pisa. «No»
 * no toca el estado —el pedido sigue abierto, ahora con un incumplimiento— y la
 * alerta para el área la crea el orquestador como un pedido de asesor.
 */
export async function registrarCumplimiento(ticketId: string, cumplido: boolean): Promise<void> {
  const ahora = new Date().toISOString();
  const db = obtenerCliente();
  const { error } = await db
    .from("tickets")
    .update({ fulfillment: cumplido ? "cumplido" : "incumplido", fulfillment_at: ahora })
    .eq("id", ticketId);
  if (error) throw new ErrorDeEscritura("tickets", error.message);

  if (cumplido) {
    const r = await db
      .from("tickets")
      .update({ status: "Resuelto", resolved_at: ahora })
      .eq("id", ticketId)
      .eq("status", EN_CURSO);
    if (r.error) throw new ErrorDeEscritura("tickets", r.error.message);
  }
}

/** Un pedido vencido al que hay que preguntarle si se hizo. */
export interface PedidoParaSeguimiento extends ResumenPedido {
  readonly canal: Canal;
  readonly canalUsuarioId: string;
  readonly conversacionId: string | null;
}

/**
 * Pedidos En Proceso cuyo plazo venció hace poco y a los que todavía no se les
 * preguntó.
 *
 * «Hace poco» es una ventana de tres días: sin ella, el primer barrido después
 * del deploy les escribiría a todos los vecinos con un pedido viejo vencido, y
 * un «¿pasaron?» por algo de hace dos meses confunde más de lo que ayuda.
 */
export async function pedidosParaSeguimiento(
  canales: readonly Canal[],
  limite = 20,
  ahora: Date = new Date(),
): Promise<PedidoParaSeguimiento[]> {
  if (canales.length === 0) return [];
  const desde = new Date(ahora.getTime() - 3 * 86_400_000).toISOString();
  const { data, error } = await obtenerCliente()
    .from("tickets")
    .select("*")
    .eq("status", EN_CURSO)
    .in("ticket_type", [...TIPOS_CON_SEGUIMIENTO])
    .in("channel", canales as Canal[])
    .not("chat_id", "is", null)
    .is("followup_sent_at", null)
    .lte("sla_deadline", ahora.toISOString())
    .gte("sla_deadline", desde)
    .order("sla_deadline")
    .limit(limite);
  // Sin la 045 no hay `followup_sent_at` y no hay seguimiento: el barrido
  // espera callado a que alguien aplique la migración, en vez de llenar el log
  // de errores cada cinco minutos.
  if (faltaLaMigracion(error)) return [];
  if (error) throw new ErrorDeEscritura("tickets", error.message);

  return (data ?? []).map((f: Record<string, unknown>) => ({
    ...aResumen(f),
    canal: f["channel"] as Canal,
    canalUsuarioId: String(f["chat_id"]),
    conversacionId: (f["conversation_id"] ?? null) as string | null,
  }));
}

/**
 * Marca la pregunta como enviada. false si otro barrido ya la había marcado.
 * Se llama ANTES de mandar: es el mismo candado que la encuesta de cierre
 * (`marcarEncuestaEnviada`), por el mismo motivo.
 */
export async function marcarSeguimientoEnviado(ticketId: string): Promise<boolean> {
  const { data, error } = await obtenerCliente()
    .from("tickets")
    .update({ followup_sent_at: new Date().toISOString() })
    .eq("id", ticketId)
    .is("followup_sent_at", null)
    .select("id");
  if (error) throw new ErrorDeEscritura("tickets", error.message);
  return (data ?? []).length > 0;
}

export async function crearSolicitudPrograma(
  datos: DatosSolicitudPrograma,
  procedencia: Procedencia,
): Promise<string> {
  const fila = {
    program_type: datos.programa,
    // El esquema viejo usa «No especificado» en vez de null para estos dos
    // campos. Se respeta para que el panel muestre una sola cosa.
    institution_name: datos.institucion ?? "No especificado",
    responsible_person: datos.responsable ?? "No especificado",
    student_count: datos.cantidadAlumnos ?? 0,
    address: recortar(datos.direccion, 500),
    contact_phone: datos.telefonoContacto,
    additional_info: datos.informacionAdicional,
    // Sin esto el worker subía la foto al bucket y el update de photo_url no
    // encontraba la fila: la columna existe desde la 012 y nadie la escribía.
    photo_ref: datos.fotoReferencia,
    status: "Pendiente",
    channel: procedencia.canal,
    chat_id: procedencia.canalUsuarioId,
    user_name: procedencia.nombreUsuario,
    conversation_id: procedencia.conversacionId,
  };
  const insertar = (valores: Record<string, unknown>) =>
    obtenerCliente().from("program_requests").insert(valores).select("id").single();

  // Mismo cuidado que en `crearTicket`: sin la 052 se guarda sin la marca.
  let { data, error } = await insertar({ ...fila, address_unverified: datos.sinVerificar });
  if (faltaLaMigracion(error)) ({ data, error } = await insertar(fila));

  if (error || !data) {
    throw new ErrorDeEscritura("program_requests", error?.message ?? "sin datos");
  }
  return data.id as string;
}

/**
 * Registra que un vecino tiene que hablar con una persona: porque lo pidió, o
 * porque su retiro no lo puede cargar el bot.
 *
 * La fila es lo que el panel muestra hasta que alguien lo atiende. En el primer
 * caso lleva sólo lo necesario para devolver el llamado: nombre, canal, el
 * teléfono que el vecino dictó (o null) y sus palabras. En el segundo lleva
 * además todo el pedido, porque no hay ticket que lo guarde. La lee únicamente
 * el padrón, por RLS.
 *
 * SIN LA MIGRACIÓN 051 las columnas del pedido no existen. Se guarda igual, con
 * el resumen en `motivo`: al vecino ya se le dijo que lo van a contactar, y
 * perder la fila por un deploy adelantado sería no contactarlo nunca. La marca
 * «sin verificar» es de la 052 y se saca primero, sola: por ella no se puede
 * perder el resto del pedido.
 */
export async function crearAlertaAsesor(
  datos: DatosAlertaAsesor,
  procedencia: Procedencia,
): Promise<string> {
  const r = datos.retiro;
  const insertar = (motivo: string | null, mas: Record<string, unknown>) =>
    obtenerCliente()
      .from("alertas_asesor")
      .insert({
        conversacion_id: procedencia.conversacionId,
        canal: procedencia.canal,
        nombre_usuario: procedencia.nombreUsuario,
        telefono: datos.telefono,
        motivo: motivo ? recortar(motivo, 500) : null,
        ...mas,
        // `estado` lo pone el default de la tabla: 'pendiente'.
      })
      .select("id")
      .single();

  let { data, error } = await insertar(
    datos.motivo,
    r ? { ...columnasDelRetiro(r), direccion_sin_verificar: r.sinVerificar } : {},
  );
  if (r && faltaLaMigracion(error)) {
    ({ data, error } = await insertar(datos.motivo, columnasDelRetiro(r)));
  }
  if (r && faltaLaMigracion(error)) {
    ({ data, error } = await insertar(resumenDelRetiro(r), {}));
  }

  if (error || !data) {
    throw new ErrorDeEscritura("alertas_asesor", error?.message ?? "sin datos");
  }
  return data.id as string;
}

function columnasDelRetiro(r: DatosRetiroParaAsesor): Record<string, unknown> {
  // La base pide la cantidad y su unidad juntas, o ninguna.
  const conCantidad = r.cantidadValor !== null && r.cantidadUnidad !== null;
  return {
    origen: "retiro",
    razon: r.razon,
    tipo_residuo: r.tipoResiduo,
    presentacion: r.presentacion,
    cantidad_valor: conCantidad ? r.cantidadValor : null,
    cantidad_unidad: conCantidad ? r.cantidadUnidad : null,
    cantidad_dicha: r.cantidadDicha,
    foto_ref: r.fotoReferencia,
    foto_detalle: r.fotoDetalle,
    direccion: r.direccion,
    zona: r.zona,
    barrio: r.barrio,
    distrito: r.distrito,
    latitud: r.punto?.lat ?? null,
    longitud: r.punto?.lon ?? null,
    email: r.email,
  };
}

/** El pedido en una línea, para cuando no hay columnas donde ponerlo. */
function resumenDelRetiro(r: DatosRetiroParaAsesor): string {
  const cantidad = r.cantidadDicha ?? (r.cantidadValor !== null ? `${r.cantidadValor} ${r.cantidadUnidad ?? ""}`.trim() : null);
  return ["Retiro", r.tipoResiduo, cantidad, r.direccion, r.email, r.razon].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// Avisos sin evidencia clara (053)
// ---------------------------------------------------------------------------

/** El tipo del ticket según a quién denuncia. El mismo que usa `reclamoArrojo.ts`. */
const TIPO_DE_ARROJO = {
  vehiculo: "Vehículo arrojando basura",
  persona: "Persona arrojando basura",
} as const satisfies Record<DatosAviso["quien"], DatosTicket["tipo"]>;

/**
 * Guarda un aviso de alguien que tira basura sin una foto que sirva de prueba.
 *
 * SIN LA MIGRACIÓN 053 la tabla no existe. Se guarda como el ticket que era
 * antes, con la advertencia en las notas: queda mezclado con los reclamos, que
 * es lo que el área quiere evitar, pero al vecino ya se le agradeció y perderlo
 * sería peor.
 */
export async function crearAviso(datos: DatosAviso, procedencia: Procedencia): Promise<string> {
  const { data, error } = await obtenerCliente()
    .from("avisos_sin_evidencia")
    .insert({
      conversacion_id: procedencia.conversacionId,
      canal: procedencia.canal,
      canal_usuario_id: procedencia.canalUsuarioId,
      nombre_usuario: procedencia.nombreUsuario,
      quien: datos.quien,
      direccion: datos.direccion === null ? null : recortar(datos.direccion, 500),
      direccion_sin_verificar: datos.sinVerificar,
      latitud: datos.punto?.lat ?? null,
      longitud: datos.punto?.lon ?? null,
      zona: datos.zona,
      barrio: datos.barrio,
      distrito: datos.distrito,
      relato: datos.relato === null ? null : recortar(datos.relato, 1000),
      patente: datos.patente,
      nota: datos.nota,
      foto_ref: datos.fotoReferencia,
      foto_veredicto: datos.fotoVeredicto,
      foto_categoria: datos.fotoCategoria,
      foto_detalle: datos.fotoDetalle === null ? null : recortar(datos.fotoDetalle, 500),
      avisado_en: datos.avisadoEn.toISOString(),
      // `estado` lo pone el default de la tabla: 'pendiente'.
    })
    .select("id")
    .single();

  if (faltaLaTabla(error)) return ticketEnLugarDelAviso(datos, procedencia);
  if (error || !data) throw new ErrorDeEscritura("avisos_sin_evidencia", error?.message ?? "sin datos");
  return data.id as string;
}

/** La tabla no existe: Postgres, o PostgREST según su caché del esquema. */
function faltaLaTabla(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

async function ticketEnLugarDelAviso(datos: DatosAviso, procedencia: Procedencia): Promise<string> {
  const notas = [
    datos.fotoReferencia === null ? "Aviso sin evidencia clara: sin foto." : "Aviso sin evidencia clara: revisar la foto.",
    datos.nota,
    datos.patente ? `Patente: ${datos.patente}.` : null,
    datos.relato ? `Lo que contó el vecino: «${datos.relato}»` : null,
  ];
  const { data, error } = await obtenerCliente()
    .from("tickets")
    .insert({
      ticket_type: TIPO_DE_ARROJO[datos.quien],
      status: ESTADO_INICIAL,
      address: recortar(datos.direccion ?? "", 500),
      photo_ref: datos.fotoReferencia,
      photo_verdict: datos.fotoVeredicto,
      notes: recortar(notas.filter(Boolean).join(" "), 2000),
      channel: procedencia.canal,
      chat_id: procedencia.canalUsuarioId,
      user_name: procedencia.nombreUsuario,
      conversation_id: procedencia.conversacionId,
    })
    .select("id")
    .single();
  if (error || !data) throw new ErrorDeEscritura("tickets", error?.message ?? "sin datos");
  return data.id as string;
}

// ---------------------------------------------------------------------------
// Preguntas sin responder
// ---------------------------------------------------------------------------

export type MotivoSinRespuesta =
  | "sin_coincidencia"
  | "confianza_baja"
  | "fuera_de_alcance"
  | "error_modelo";

/**
 * Registra una pregunta que el bot no pudo responder.
 *
 * Antes de insertar busca una pregunta parecida ya registrada y, si la
 * encuentra, incrementa su contador en lugar de crear otra fila. Eso es lo que
 * hace útil la vista del panel: sin agrupar, cincuenta vecinos preguntando lo
 * mismo se ven como cincuenta problemas distintos y no como el único que es.
 *
 * La similitud la calcula Postgres con trigram, no la aplicación: es la misma
 * función que usa el índice, así que agrupa igual que buscaría un operador.
 */
export async function registrarSinRespuesta(opciones: {
  readonly pregunta: string;
  readonly motivo: MotivoSinRespuesta;
  readonly conversacionId: string | null;
  readonly mensajeId: string | null;
  readonly confianza?: number | null;
  readonly umbralSimilitud?: number;
}): Promise<{ id: string; agrupada: boolean }> {
  // La agrupación por similitud se resuelve con una función en la base
  // (migración 013) y no acá: PostgREST no expresa bien el operador trigram, y
  // hacerlo en dos viajes —buscar y después insertar— abre una carrera donde
  // dos mensajes simultáneos crean dos filas para la misma pregunta.
  const { data, error } = await obtenerCliente()
    .rpc("agrupar_sin_respuesta", {
      p_pregunta: recortar(opciones.pregunta, 500),
      p_motivo: opciones.motivo,
      p_conversacion_id: opciones.conversacionId,
      p_mensaje_id: opciones.mensajeId,
      p_confianza: opciones.confianza ?? null,
      p_umbral: opciones.umbralSimilitud ?? 0.6,
    })
    .single();

  if (error || !data) {
    throw new ErrorDeEscritura("sin_respuesta", error?.message ?? "sin datos");
  }

  const fila = data as { id: string; agrupada: boolean };
  return { id: fila.id, agrupada: fila.agrupada };
}
