/**
 * ¿El vecino está pidiendo corregir la dirección de su pedido?
 *
 * POR QUÉ EXISTE. El aviso del pedido en curso trae un botón, pero el área pidió
 * que también se pueda escribir (punto 17 de las correcciones del 21/12/2026):
 * quien se da cuenta del error no siempre tiene el botón a la vista, y en un
 * teléfono es más corto escribir «puse mal la dirección».
 *
 * Es sólo una señal. El orquestador la mira cuando no hay un trámite a medias y
 * además exige que el vecino tenga un retiro en curso: sin las dos cosas, el
 * mensaje sigue su camino. Por eso puede ser amplia sin robarle la consulta a
 * nadie. Lo único que se descarta de entrada es la dirección de OTRA cosa —el
 * DNI, la licencia—, que es un trámite de otra oficina.
 */
import { normalizar } from "../texto.ts";
import { ubicacionEnUnRelato, type Ubicacion } from "./ubicacion.ts";

const LUGAR = String.raw`(?:direccion|domicilio)`;
const CAMBIAR =
  String.raw`(?:corregir|corrijo|corregi\w*|cambiar|cambio|cambien|cambie|modificar|modifiquen|arreglar|rectificar|actualizar|editar)`;
const ERROR = String.raw`(?:mal|equivocad\w*|equivoque|equivocamos|erronea|erroneo|incorrecta|incorrecto|erre|error)`;

const PIDE = [
  // «quiero corregir la dirección», «cambiar mi domicilio».
  new RegExp(String.raw`\b${CAMBIAR}\b(?:\s+\S+){0,4}\s+${LUGAR}\b`),
  // «me equivoqué de dirección», «puse mal la dirección».
  new RegExp(String.raw`\b${ERROR}\b(?:\s+\S+){0,5}\s+${LUGAR}\b`),
  // «la dirección está mal», «la dirección que puse es incorrecta».
  new RegExp(String.raw`\b${LUGAR}\b(?:\s+\S+){0,5}\s+${ERROR}\b`),
  // «la dirección no es ésa».
  new RegExp(String.raw`\b${LUGAR}\b\s+no\s+es\b`),
];

const DE_OTRA_COSA = /\b(?:dni|documento|licencia|carnet|registro|padron|factura|boleta|tasa|cisi|patente)\b/;

/** Más largo que esto es un relato, y lo lee el router. */
const MAX_PALABRAS = 25;

export function pideCorregirLaDireccion(texto: string | null | undefined): boolean {
  const norm = normalizar(texto ?? "").replace(/[.,;:!¡¿?]+/g, " ").replace(/\s+/g, " ").trim();
  if (norm === "" || norm.split(" ").length > MAX_PALABRAS) return false;
  return !DE_OTRA_COSA.test(norm) && PIDE.some((p) => p.test(norm));
}

/**
 * Lo que va delante de la dirección buena cuando el mensaje nombra las dos: «no
 * es Lavalle 523, es Lavalle 532», «de Lavalle 523 a Lavalle 532». El «a» cuenta
 * sólo detrás de «dirección» o de una altura, y no si sigue una seña: en «es
 * Lavalle 532 a la vuelta de la plaza» no hay dos direcciones.
 */
const DELANTE_DE_LA_BUENA =
  /\b(?:es|era|sino|por)\s+|(?<=(?:direcci[oó]n|domicilio|\d)\s+)a\s+(?!la\s+vuelta|un|dos|tres|media|\d)/gi;

/**
 * La dirección nueva, si la dijo en el mismo mensaje en que pide corregirla.
 * Con dos nombradas vale la última: la primera es la que está mal.
 */
export function direccionNuevaEn(texto: string): Ubicacion | null {
  const colas = [...texto.matchAll(DELANTE_DE_LA_BUENA)].map((m) => texto.slice(m.index + m[0].length));
  for (const cola of [...colas.reverse(), texto]) {
    const leida = ubicacionEnUnRelato({ texto: cola, media: null });
    if (leida !== null) return leida;
  }
  return null;
}
