/**
 * ¿El vecino está avisando que el servicio ya se hizo?
 *
 * POR QUÉ EXISTE. El bot de WhatsApp del área cerraba el pedido cuando el
 * vecino escribía «listo», «ya pasaron», «se lo llevaron», «ya pasó el camión».
 * Y al vencer el plazo le preguntaba «¿el servicio fue realizado?», con «sí» o
 * «no». Migue no tenía ninguna de las dos cosas: un pedido quedaba «En
 * Proceso» hasta que alguien del área lo cambiaba a mano, y nadie se enteraba
 * de los que vencían sin hacerse.
 *
 * DOS COSAS QUE ESE BOT HACÍA Y ACÁ NO, a propósito. Las marcó el mismo
 * documento como puntos a revisar:
 *
 *   · «ok» cerraba el pedido. Un vecino que escribía «ok» para acusar recibo de
 *     la confirmación lo dejaba como cumplido. Acá «ok» no cuenta.
 *   · Una frase con negación también podía contar: «todavía no pasaron» tiene
 *     «pasaron». Acá cualquier negación, o una pregunta, descarta la frase.
 *
 * Y una que decide el orquestador, no este archivo: un «listo» recién hecho el
 * pedido es un «listo, gracias», no un aviso de que pasó el camión. Ver
 * `orquestador.ts`, paso 2c.
 */
import { normalizar } from "../texto.ts";

/**
 * Frases que dicen que el servicio se hizo. Normalizadas (sin tildes, en
 * minúscula). Se buscan como frase completa dentro del mensaje.
 */
const FRASES_DE_CUMPLIMIENTO = [
  // Confirmación directa. «listo» sólo vale si es casi todo el mensaje: ver abajo.
  "ya esta hecho", "ya estaria", "servicio realizado", "fue realizado", "se realizo",
  // «Ya» + lo que hicieron.
  "ya pasaron", "ya paso", "ya vinieron", "ya vino", "ya levantaron", "ya limpiaron",
  "ya retiraron", "ya lo retiraron", "ya los retiraron", "ya lo hicieron", "ya solucionaron",
  "ya se lo llevaron", "ya se los llevaron", "ya se llevaron", "ya sacaron", "ya lo sacaron",
  "ya le dieron", "ya cumplieron",
  // Lo que quedó.
  "se lo llevaron", "se los llevaron", "se la llevaron", "se las llevaron",
  "lo retiraron", "los retiraron", "la retiraron", "las retiraron",
  "los sacaron", "lo sacaron", "quedo limpio", "quedo limpia", "quedo impecable",
  "todo resuelto", "cumplieron", "vinieron y lo retiraron", "pasaron y lo retiraron",
  "el retiro se hizo", "se hizo el retiro",
];

/** «listo» suelto, o con un agradecimiento: «listo gracias», «listo, pasaron». */
const LISTO = /^(listo|lista|listoo+)\b(\s+(gracias|muchas gracias|ya|ya esta|ya pasaron|pasaron))*$/;

/** Una negación o una duda y la frase deja de ser un aviso. */
const NIEGA = /\b(no|nunca|todavia|aun|tampoco|ni|falta|faltan|sigue|siguen)\b/;

/** Más largo que esto ya no es un aviso: es un relato, y lo lee el router. */
const MAX_PALABRAS = 14;

export function diceQueSeCumplio(texto: string | null | undefined): boolean {
  if (!texto) return false;
  if (texto.includes("?") || texto.includes("¿")) return false;
  const norm = normalizar(texto);
  if (norm === "" || norm.split(/\s+/).length > MAX_PALABRAS) return false;
  if (NIEGA.test(norm)) return false;
  if (LISTO.test(norm)) return true;
  return FRASES_DE_CUMPLIMIENTO.some((f) => new RegExp(`(^|\\s)${f}(\\s|$)`).test(norm));
}

/**
 * La respuesta a «¿el servicio fue realizado?». null si no es ni sí ni no: el
 * orquestador sigue con el mensaje como si no hubiera pregunta pendiente, en
 * vez de quedarse callado como el bot anterior.
 */
export function respuestaSiNo(texto: string | null | undefined): "si" | "no" | null {
  if (!texto) return null;
  const norm = normalizar(texto).replace(/[!.¡,]+/g, " ").trim();
  if (norm === "" || norm.split(/\s+/).length > 8) return null;
  if (/^(no|nop|nope|n|todavia no|aun no|nunca|no todavia|no pasaron|no vinieron|no paso nadie|nadie)\b/.test(norm)) {
    return "no";
  }
  if (/^(si|s|sii+|sip|claro|correcto|afirmativo)\b/.test(norm) || diceQueSeCumplio(texto)) return "si";
  return null;
}
