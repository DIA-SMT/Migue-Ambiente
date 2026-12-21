/**
 * Las patentes de los vehículos, con el formato argentino.
 *
 * POR QUÉ EXISTE. En la prueba del área del 21/12/2026 el reclamo por un
 * vehículo que tiraba basura aceptó «sin foto, patente 21312321423»: once
 * dígitos no son una patente, y sin patente no hay multa. El área pidió validar
 * el formato y, si no sirve, pedirla de nuevo (punto 10 de sus correcciones).
 *
 * Los cuatro formatos que nombró el área:
 *
 *   AAA 123      autos, formato anterior
 *   AA 123 BB    autos, Mercosur
 *   A 123 BCD    motos, Mercosur
 *   123 ABC      motos, formato anterior
 *
 * Se aceptan con o sin espacios y guiones («AB123CD», «ab-123-cd»), y se
 * devuelven siempre con espacios y en mayúsculas, como se leen en la chapa.
 */

/**
 * Palabras de dos o tres letras que, delante de un número, son castellano y no
 * una patente: «en la 523 de», «la cuadra del 500». Sin esto, una frase común
 * se leía como patente.
 */
const NO_SON_PATENTE = new Set([
  "LA", "EL", "DE", "EN", "AL", "UN", "LO", "SE", "NO", "SI", "YA", "MI", "TU", "ES", "UNA",
  "DEL", "LAS", "LOS", "UNO", "POR", "QUE", "CON", "SIN", "MAS", "HAY", "SON", "ERA", "FUE",
  "VAN", "VEZ", "NRO",
]);

/** El texto en mayúsculas, sin tildes, con la puntuación como espacio. */
function plano(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, " ");
}

const FORMATOS: readonly { readonly patron: RegExp; readonly armar: (m: RegExpExecArray) => string; readonly letras: number }[] = [
  // Mercosur autos: AA 123 BB
  { patron: /\b([A-Z]{2})[\s-]*(\d{3})[\s-]*([A-Z]{2})\b/g, armar: (m) => `${m[1]} ${m[2]} ${m[3]}`, letras: 1 },
  // Mercosur motos: A 123 BCD
  { patron: /\b([A-Z])[\s-]*(\d{3})[\s-]*([A-Z]{3})\b/g, armar: (m) => `${m[1]} ${m[2]} ${m[3]}`, letras: 1 },
  // Autos, formato anterior: AAA 123
  { patron: /\b([A-Z]{3})[\s-]*(\d{3})\b/g, armar: (m) => `${m[1]} ${m[2]}`, letras: 1 },
  // Motos, formato anterior: 123 ABC
  { patron: /\b(\d{3})[\s-]*([A-Z]{3})\b/g, armar: (m) => `${m[1]} ${m[2]}`, letras: 2 },
];

/**
 * La primera patente con formato argentino que aparece en el texto, o null.
 *
 * Para el paso que la pide: lo que conteste el vecino es la patente. Para
 * buscarla en un relato, donde aparecen direcciones y horas, usar
 * `patenteNombrada`.
 */
export function patenteEn(texto: string): string | null {
  const t = plano(texto);
  for (const { patron, armar, letras } of FORMATOS) {
    for (const m of t.matchAll(patron)) {
      const grupo = m[letras]!;
      if (NO_SON_PATENTE.has(grupo)) continue;
      // Más de tres dígitos pegados no es una patente: «21312321423».
      const fin = (m.index ?? 0) + m[0].length;
      if (/^\d/.test(t.slice(fin)) || /\d$/.test(t.slice(0, m.index))) continue;
      return armar(m as RegExpExecArray);
    }
  }
  return null;
}

/**
 * La patente que el vecino presenta como tal —«patente AB 123 CD», «la
 * patente es ABC 123»—, o null. En un relato libre sólo cuenta si viene
 * después de la palabra «patente»: si no, «Lamadrid 523 de noche» podría
 * leerse como una.
 */
export function patenteNombrada(texto: string): string | null {
  const t = plano(texto);
  const i = t.search(/\bPATENTE\b/);
  return i === -1 ? null : patenteEn(t.slice(i + "PATENTE".length));
}
