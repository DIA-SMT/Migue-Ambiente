/**
 * La pregunta que se le hace al vecino cuando vence el plazo de su pedido.
 *
 * POR QUÉ EXISTE. El bot de WhatsApp del área revisaba cada cinco minutos los
 * pedidos vencidos y le preguntaba al vecino si el servicio se había hecho:
 * «sí» lo cerraba, «no» le avisaba al equipo como incumplimiento. Migue
 * prometía una fecha y no volvía a mirarla: un pedido que nadie hacía seguía
 * «En Proceso» y el área se enteraba, si se enteraba, por un reclamo nuevo.
 *
 * Acá vive QUÉ se pregunta; CUÁNDO y por dónde se manda lo decide el barrido
 * del bot (`bots/migue-ambiente/src/seguimientoPlazo.ts`), igual que la
 * encuesta de cierre. La respuesta la toma el orquestador: los botones llevan
 * el id del ticket (`opcionesDeCumplimiento`), y un «sí» o «no» escrito se
 * entiende porque el pedido queda marcado como esperando respuesta.
 */
import { leerTexto, tieneTexto, type Catalogo } from "./datos/catalogo.ts";
import { registrarSaliente } from "./datos/conversaciones.ts";
import { opcionesDeCumplimiento } from "./flujos/opciones.ts";
import type { ResumenPedido } from "./flujos/pedidoActivo.ts";
import { direccionParaElVecino } from "./reglas/ubicacion.ts";
import { fechaYHoraLegible } from "./reglas/zonas.ts";
import { interpolar } from "./texto.ts";
import { preguntar, type MensajeSaliente } from "./mensajeria.ts";

const CLAVE = "seguimiento_plazo_pregunta";

/** Respaldo de `seguimiento_plazo_pregunta`, por si el deploy llega antes que la 045. */
const PREGUNTA =
  "Hola 👋 El plazo de tu pedido ({tipo} en {direccion}) venció el {vencimiento}. ¿El servicio ya se realizó?";

/**
 * ¿Está encendido? Vaciar el texto desde el panel lo apaga, como las otras
 * preguntas de Migue. Si la clave no existe todavía, vale el respaldo.
 */
export function seguimientoEncendido(catalogo: Catalogo): boolean {
  return !catalogo.textos.has(CLAVE) || tieneTexto(catalogo, CLAVE);
}

/** El texto de la pregunta para este pedido. Puro: lo prueban sin base. */
export function textoDeSeguimiento(pedido: ResumenPedido, catalogo: Catalogo): string {
  const plantilla = tieneTexto(catalogo, CLAVE) ? leerTexto(catalogo, CLAVE) : PREGUNTA;
  return interpolar(plantilla, {
    tipo: pedido.tipo,
    direccion: direccionParaElVecino(pedido.direccion),
    vencimiento: pedido.vencimiento ? fechaYHoraLegible(new Date(pedido.vencimiento)) : "hace poco",
  });
}

/**
 * Arma la pregunta y la deja en la transcripción de la conversación del
 * pedido, si se sabe cuál es: así el panel muestra la charla completa, con la
 * pregunta que el vecino está contestando.
 */
export async function prepararSeguimiento(
  pedido: ResumenPedido & { readonly conversacionId: string | null },
  catalogo: Catalogo,
): Promise<MensajeSaliente | null> {
  if (!seguimientoEncendido(catalogo)) return null;
  const texto = textoDeSeguimiento(pedido, catalogo);
  if (pedido.conversacionId !== null) {
    await registrarSaliente(pedido.conversacionId, preguntar(texto, []), {
      intencion: CLAVE,
      origenRespuesta: null,
    });
  }
  return preguntar(texto, opcionesDeCumplimiento(pedido.id));
}
