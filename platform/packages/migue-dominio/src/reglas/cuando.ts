/**
 * Cuándo pasó, cuando el vecino lo cuenta sin que se le pregunte.
 *
 * El trámite de «alguien tira basura» ya no pregunta qué día y a qué hora fue:
 * se guarda solo el momento en que el vecino avisa (punto 18 de las correcciones
 * del área, 21/12/2026). Pero el dato aparece igual, casi siempre pegado al
 * lugar: «Lamadrid 550, ayer a la noche». Eso pide dos cosas opuestas, y por eso
 * la frase se reconoce en un solo lado:
 *
 *   · la dirección la tiene que SACAR (`direccion.ts`): en el ticket quedaba
 *     «Lamadrid 550, ayer a la noche» como domicilio;
 *   · el reclamo la tiene que GUARDAR (`reclamoArrojo.ts`), porque es lo que
 *     contó, aunque el mensaje sea casi sólo el lugar.
 *
 * No se convierte en una fecha: «anoche» queda con las palabras del vecino.
 */

/**
 * Dónde empieza el cuándo. «a la» sólo con una parte del día y «a las» sólo con
 * un número: «a la vuelta de la plaza» y «a las vías» son señas del lugar.
 */
const CUANDO =
  /(?:^|[\s,;.(]+)(?:(?:fue|pas[oó])\s+)?(?:ayer|anoche|anteayer|antes\s+de\s+ayer|hoy|reci[eé]n|a\s+eso\s+de\s+las?\s+\d|a\s+las?\s+\d|(?:a|de|por|en)\s+la\s+(?:ma[ñn]ana|tarde|noche|tardecita|madrugada|siesta)|al\s+mediod[ií]a|(?:fue\s+)?el\s+(?:d[ií]a\s+)?\d{1,2}(?:\/|\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)))(?![\p{L}])/iu;

/** En qué posición del texto empieza a decir cuándo, o -1. */
export function dondeDiceCuando(texto: string): number {
  return CUANDO.exec(texto)?.index ?? -1;
}

/** ¿El mensaje dice cuándo pasó? */
export function diceCuando(texto: string): boolean {
  return dondeDiceCuando(texto) !== -1;
}
