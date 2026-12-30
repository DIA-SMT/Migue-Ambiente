/**
 * Contrato de mensajes canónico.
 *
 * Es la frontera que hace que el núcleo no sepa qué canal lo invocó. Un
 * adaptador traduce del formato de su canal a estos tipos, y de estos tipos al
 * formato de su canal. Nada más abajo de esta capa menciona Telegram.
 *
 * Es lo que permitió sumar WhatsApp y el chat web escribiendo un adaptador por
 * canal, y no una versión aparte de las reglas y los flujos.
 */

export type Canal = "telegram" | "whatsapp" | "web";

export type TipoMedia = "imagen" | "audio" | "video" | "documento" | "ubicacion";

// ---------------------------------------------------------------------------
// Veredicto de foto
// ---------------------------------------------------------------------------

export type EstadoVeredicto = "valida" | "dudosa" | "no_corresponde" | "no_evaluada";

/** Taxonomía del área, heredada del relevamiento del bot propio de Ambiente. */
export type CategoriaFoto =
  | "basural"
  | "volcadero"
  | "rnh"
  | "barrido"
  | "limpieza_cestos"
  | "otros";

/**
 * Lo que el modelo de visión dijo de la foto.
 *
 * Vive acá y no en `ia/` porque viaja pegado a la media del mensaje entrante, y
 * `mensajeria.ts` es la hoja que importan todos: un tipo de mensajería que
 * importara de `ia/` invertiría la dependencia.
 */
export interface VeredictoFoto {
  readonly veredicto: EstadoVeredicto;
  /** null cuando el veredicto es no_corresponde (no hay residuos que clasificar). */
  readonly categoria: CategoriaFoto | null;
  /** Una frase corta del modelo: qué se ve. La lee el área, y el vecino si se repregunta. */
  readonly detalle: string | null;
  /**
   * Sólo en el retiro (diciembre de 2026): cuánto se ve y cómo está. Es una
   * estimación del modelo, no una medida, y por eso no decide nada en la
   * conversación: sirve para marcar en el panel el pedido cuya foto no
   * coincide con lo que dijo el vecino. Opcionales: los otros trámites no los
   * piden, y un veredicto guardado en Redis antes del deploy no los trae.
   */
  readonly cantidad?: CantidadVista | null;
  readonly embolsado?: Embolsado | null;
}

/** Lo que la visión estima que hay en la foto, en una de las unidades del límite. */
export interface CantidadVista {
  readonly valor: number;
  readonly unidad: "bolsas" | "m3" | "unidades";
}

/** Cómo están los residuos: en bolsas, sueltos o parte y parte. */
export type Embolsado = "embolsado" | "suelto" | "mixto";

export interface MediaEntrante {
  readonly tipo: TipoMedia;
  /**
   * Referencia del archivo EN EL CANAL de origen (`file_id` en Telegram, id de
   * media en WhatsApp). No es una URL ni un archivo: el adaptador sabe cómo
   * resolverla y el worker la descarga después.
   *
   * Se guarda la referencia y no los bytes a propósito: el flujo tiene que
   * poder avanzar sin esperar la descarga de una foto de 5 MB.
   */
  readonly referencia: string;
  readonly mime?: string | null;
  readonly bytes?: number | null;
  /**
   * Veredicto de la verificación por visión, si el orquestador la corrió.
   *
   * Es DATO para el reductor puro: el flujo lo lee, jamás lo produce. Ausente
   * significa que no se corrió — foto suelta sin flujo, un paso que no espera
   * foto, o la visión apagada desde el panel.
   */
  readonly veredicto?: VeredictoFoto | null;
}

export interface MensajeEntrante {
  readonly canal: Canal;
  /**
   * Identificador del usuario en ese canal: chat id, o teléfono en WhatsApp. Si
   * el vecino oculta su número, el identificador que le da Meta: el teléfono se
   * lee siempre de `telefono`, nunca de acá.
   */
  readonly canalUsuarioId: string;
  readonly nombreUsuario?: string | null;
  readonly telefono?: string | null;
  readonly texto: string | null;
  readonly media?: MediaEntrante | null;
  /**
   * Si el vecino tocó un botón, el `id` de la opción elegida.
   *
   * Se separa del texto porque una elección es un dato estructurado y no hay
   * que volver a interpretarla con lenguaje natural. En WhatsApp, donde un
   * usuario puede escribir "1" en vez de tocar el botón, el adaptador es el
   * que decide si eso cuenta como selección.
   */
  readonly seleccion?: string | null;
  /**
   * Id del mensaje EN EL CANAL de origen (el «wamid» en WhatsApp). Es la llave
   * del dedupe de la migración 035: los webhooks de Meta se reintentan, y dos
   * entregas del mismo wamid tienen que producir UN solo turno. Telegram manda
   * null a propósito — el long polling entrega una sola vez.
   */
  readonly canalMensajeId?: string | null;
  readonly recibidoEn: Date;
  /**
   * Qué dijo el mapa del lugar que el vecino escribió en este turno (ver
   * `geocodificador.ts` en el bot): el punto, o null si no lo tiene.
   *
   * Es DATO para el reductor puro, igual que el veredicto de la foto: el flujo
   * lo lee, jamás lo produce. `consulta` es el texto exacto que se buscó; el
   * flujo sólo usa la respuesta si su dirección es ésa, así una ubicación de
   * otro turno no se lleva la de éste.
   *
   * `punto: null` y ausente NO son lo mismo, y la diferencia la ve el vecino:
   * con null el mapa contestó que ese lugar no está, y se le pide la ubicación.
   * Ausente, no se preguntó o el buscador falló: el problema es nuestro y al
   * vecino no se le pide nada.
   */
  readonly geo?: {
    readonly consulta: string;
    readonly punto: { readonly lat: number; readonly lon: number } | null;
  } | null;
}

export interface OpcionRespuesta {
  /** Vuelve como `seleccion` en el próximo mensaje entrante. */
  readonly id: string;
  readonly etiqueta: string;
  /**
   * Ejemplos de qué entra en la opción: «Restos de obra, ladrillos, cerámicos,
   * tierra». La etiqueta queda corta porque WhatsApp corta el título de una
   * fila en 24 caracteres; los ejemplos los muestra cada canal como puede —en
   * WhatsApp debajo del título, en el chat web debajo del botón, en Telegram
   * en el texto de la pregunta—. Lo pidió el área el 21/12/2026 para el menú
   * de residuos: con «Escombros / material de construcción» el vecino no
   * sabía si la tierra entraba.
   */
  readonly descripcion?: string;
}

/** Qué está esperando el bot. El adaptador lo usa para ajustar la interfaz. */
export type Espera = "texto" | "imagen" | "opcion" | "nada";

export interface MensajeSaliente {
  readonly texto: string;
  readonly opciones?: readonly OpcionRespuesta[];
  readonly espera?: Espera;
  /**
   * El texto ya viene listo para mostrar, en texto plano.
   *
   * El formato NO lo decide el núcleo ni el modelo: cada canal escapa distinto
   * (Telegram con MarkdownV2 o HTML, WhatsApp con su propio subconjunto) y un
   * asterisco suelto rompe el envío. El adaptador es el único que formatea.
   */
  readonly enfasis?: readonly string[];
}

/** Construye un saliente simple, que es el caso más común. */
export function decir(texto: string, espera: Espera = "texto"): MensajeSaliente {
  return { texto, espera };
}

/** Construye un saliente con opciones cerradas. */
export function preguntar(
  texto: string,
  opciones: readonly OpcionRespuesta[],
): MensajeSaliente {
  return { texto, opciones, espera: "opcion" };
}

/** ¿El mensaje trae una imagen? Lo consultan los pasos con foto bloqueante. */
export function tieneImagen(entrante: MensajeEntrante): boolean {
  return entrante.media?.tipo === "imagen";
}

/**
 * Texto útil del mensaje: la selección si tocó un botón, el texto si escribió.
 *
 * Unifica los dos casos para que un paso no tenga que preguntarse cada vez de
 * dónde viene la respuesta.
 */
export function textoEfectivo(entrante: MensajeEntrante): string {
  return (entrante.seleccion ?? entrante.texto ?? "").trim();
}
