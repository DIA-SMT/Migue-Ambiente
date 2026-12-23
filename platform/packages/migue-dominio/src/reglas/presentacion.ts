/**
 * ¿Los residuos están en bolsas o sueltos? Lo que el vecino ya dijo.
 *
 * POR QUÉ EXISTE. Desde las correcciones del área del 21/12/2026 el bot carga
 * solo los escombros y la poda EMBOLSADOS; lo suelto lo ve un asesor. Hay que
 * preguntarlo, pero no a quien lo acaba de escribir: «tengo 4 bolsas de
 * escombros» ya lo dice.
 *
 * Lo suelto gana. «Cuatro bolsas y el resto suelto» tiene de las dos, y es
 * justo lo que el bot no puede cargar solo. Lo mismo la poda con troncos: el
 * área la trata como suelta, porque puede hacer falta una máquina y eso lo
 * decide el asesor.
 */
import { normalizar } from "../texto.ts";
import type { Categoria } from "./volumen.ts";

export type Presentacion = "embolsado" | "suelto";

/** Las categorías en que se pregunta. «Otro» no: su límite ya es en bolsas. */
const SE_PREGUNTA: ReadonlySet<Categoria> = new Set(["escombros", "poda"]);

export function llevaPresentacion(categoria: Categoria): boolean {
  return SE_PREGUNTA.has(categoria);
}

const SIN_TRONCOS = /(?<![\p{L}\p{N}])(?:sin|no (?:hay|tiene|tienen|tengo|son))(?: \p{L}+)? troncos?(?![\p{L}\p{N}])/gu;
/** «no está suelto», «nada suelto»: dice lo contrario de lo que nombra. */
const NO_SUELTO = /(?<![\p{L}\p{N}])(?:no (?:esta|estan|hay|tengo|son|es)|nada)(?: nada)? suelt[oa]s?(?![\p{L}\p{N}])/gu;
const TRONCO = /(?<![\p{L}\p{N}])troncos?(?![\p{L}\p{N}])/u;

/** «sueltos», «a granel», «sin bolsas», «no está embolsado», «no tengo bolsas». */
const SUELTO = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:" +
    [
      "suelt[oa]s?",
      "a granel",
      "sin (?:bolsas?|embolsar)",
      "no (?:l[oa]s? )?(?:esta|estan|tengo|tiene|hay|puse|entra|entran)(?: (?:en|las?|los?))? (?:bolsas?|embolsad[oa]s?)",
    ].join("|") +
    ")(?![\\p{L}\\p{N}])",
  "u",
);

/** Contestar «las dos» a «¿en bolsas o suelto?»: hay una parte suelta. Sólo si es toda la respuesta. */
const DE_LAS_DOS =
  /^(?:es |son |esta |estan |hay |tengo )?(?:de )?(?:un poco (?:y un poco|de cada (?:una|uno))|parte y parte|mitad y mitad|(?:las|los) dos(?: cosas)?|ambas|ambos)$/;

const EMBOLSADO = /(?<![\p{L}\p{N}])(?:bolsas?|bolsitas?|bolsones|bolson|embolsad[oa]s?|embolse|ensacad[oa]s?)(?![\p{L}\p{N}])/u;

export function presentacionDicha(texto: string, categoria: Categoria): Presentacion | null {
  const dicho = normalizar(texto).replace(NO_SUELTO, " ").trim();
  if (dicho === "") return null;
  if (SUELTO.test(dicho) || DE_LAS_DOS.test(dicho)) return "suelto";
  if (categoria === "poda" && TRONCO.test(dicho.replace(SIN_TRONCOS, " "))) return "suelto";
  return EMBOLSADO.test(dicho) ? "embolsado" : null;
}
