/**
 * Los nombres de las calles como hay que buscarlos, no como los escribe la gente.
 *
 * POR QUÉ EXISTE. Para saber la zona de «Lamadrid 550» el bot le pregunta a
 * OpenStreetMap (`geocodificador.ts`, en el bot), y lo que se pregunta importa
 * tanto como a quién. CIMBA, el sistema de bacheo de la Municipalidad, lo
 * aprendió con miles de direcciones reales de la misma ciudad y lo dejó escrito
 * en su `packages/domain/src/direcciones.ts` y su
 * `packages/integrations/src/geocoder/direccion.ts`. Esto lo trae:
 *
 *   · LAS ABREVIATURAS. «Av.», «Pje.», «Gral.»: el buscador entiende la palabra
 *     entera mejor que la abreviada.
 *   · LOS NOMBRES QUE NINGÚN BUSCADOR RECONOCE. «Cris Alvarez» es Crisóstomo
 *     Álvarez; «Santiago» a secas, Santiago del Estero. Salieron de los reportes
 *     de calidad de geocodificación de CIMBA, no de una lista inventada.
 *   · LA ALTURA, SIN LO QUE VIENE DESPUÉS. «Aconquija 1500 dpto 3» se busca
 *     como Aconquija 1500. El parser de direcciones del trámite toma el último
 *     número como altura, y para el ticket no importa —se guarda el texto que
 *     escribió el vecino—, pero el buscador recibiría «altura 3».
 *
 * Nada de esto cambia la dirección del ticket: es sólo lo que se pregunta.
 */
import { normalizar } from "../texto.ts";

/** Abreviaturas que se expanden. De CIMBA, más «Dr.» y «Sgto.». */
const ABREVIATURAS: readonly (readonly [RegExp, string])[] = [
  [/\bAvda\b\.?/giu, "Avenida"],
  [/\bAvd\b\.?/giu, "Avenida"],
  [/\bAv\b\.?/giu, "Avenida"],
  [/\bPsje\b\.?/giu, "Pasaje"],
  [/\bPje\b\.?/giu, "Pasaje"],
  [/\bGral\b\.?/giu, "General"],
  [/\bCnel\b\.?/giu, "Coronel"],
  [/\bTte\b\.?/giu, "Teniente"],
  [/\bSgto\b\.?/giu, "Sargento"],
  [/\bDr\b\.?/giu, "Doctor"],
  [/\bSta\b\.?/giu, "Santa"],
  [/\bSto\b\.?/giu, "Santo"],
];

/**
 * Nombres que los buscadores no reconocen, con el que sí. Detectados por CIMBA
 * en datos reales de la ciudad.
 */
const ALIAS: readonly (readonly [RegExp, string])[] = [
  [/\bCris[oó]?s?t?\.?\s+[AÁ]lvarez\b/giu, "Crisóstomo Álvarez"],
  [/\bavlem\b/giu, "Alem"],
  [/\bF\.?\s+Ameg?u?h?ino\b/giu, "Florentino Ameghino"],
  [/\bfrancis?co?\s+de\s+aguirre\b/giu, "Francisco de Aguirre"],
  [/\bMarcos?\s+Avellaneda\b/giu, "Marco Avellaneda"],
  [/\bJ\.?\s?J\.?\s+Pass?o\b/giu, "Juan José Paso"],
];

/**
 * «Santiago» SOLO, como nombre entero de la calle, es Santiago del Estero.
 * CIMBA lo reemplazaba en cualquier lugar del texto; acá sólo si es toda la
 * calle, para no tocar un «Santiago Gallo» que exista o aparezca.
 */
const CALLES_ENTERAS: Readonly<Record<string, string>> = {
  santiago: "Santiago del Estero",
};

/** La calle como conviene buscarla: sin «calle», sin abreviaturas, con su nombre reconocible. */
export function calleParaBuscar(calle: string): string {
  let c = calle.replace(/\s+/g, " ").trim().replace(/^calle\s+/iu, "");
  for (const [patron, reemplazo] of ABREVIATURAS) c = c.replace(patron, reemplazo);
  for (const [patron, reemplazo] of ALIAS) c = c.replace(patron, reemplazo);
  c = c.replace(/\s+/g, " ").trim();
  return CALLES_ENTERAS[normalizar(c)] ?? c;
}

/** Lo que puede ir entre la calle y la altura sin ser ninguna de las dos. */
const ANTES_DE_LA_ALTURA = new Set(["al", "nro", "n", "no", "numero", "num", "altura"]);

/** Meses: «9 de Julio», «25 de Mayo» son calles, no la altura 9 ni la 25. */
const MESES = new Set([
  "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "setiembre", "octubre", "noviembre", "diciembre",
]);

/**
 * La calle y la altura de una dirección escrita, o null si no tiene altura.
 *
 * La altura es el PRIMER número que viene después de alguna palabra y no es el
 * comienzo de una fecha: en «Pasaje 2 de Abril 300» es 300, y en «Aconquija
 * 1500 dpto 3» es 1500. Lo que sigue (departamento, piso, «entre…») se
 * descarta; lo que va después de una coma, también.
 */
export function calleYAltura(direccion: string): { readonly calle: string; readonly altura: number } | null {
  const antesDeLaComa = (direccion.split(",")[0] ?? "").replace(/[°º]/g, " ");
  const palabras = antesDeLaComa.split(/\s+/).filter((p) => p !== "");
  for (let i = 1; i < palabras.length; i++) {
    if (!/^\d{1,5}$/.test(palabras[i]!)) continue;
    const siguiente = normalizar(palabras[i + 1] ?? "");
    const despues = normalizar(palabras[i + 2] ?? "");
    if (siguiente === "de" && MESES.has(despues)) continue;
    const calle = palabras.slice(0, i);
    while (calle.length > 0 && ANTES_DE_LA_ALTURA.has(normalizar(calle[calle.length - 1]!))) calle.pop();
    const altura = Number(palabras[i]);
    if (calle.length === 0 || altura <= 0) return null;
    return { calle: calle.join(" "), altura };
  }
  return null;
}
