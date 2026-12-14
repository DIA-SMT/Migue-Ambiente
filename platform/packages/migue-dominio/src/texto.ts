/**
 * Normalización de texto del vecino.
 *
 * Tiene que coincidir con lo que hace la configuración de búsqueda
 * `es_sin_acentos` en Postgres (unaccent + minúsculas). Si las dos puntas
 * normalizan distinto, una regla que coincide en el motor no coincide en la
 * búsqueda y el bot se comporta de forma inconsistente sin razón visible.
 */

/**
 * Pasa a minúsculas, quita diacríticos y colapsa todo lo que no sea letra o
 * número a un espacio simple.
 *
 * La ñ se convierte en n, igual que hace `unaccent` en Postgres. Se pierde la
 * distinción, pero la ganancia es mayor: el vecino escribe "muñecas" y
 * "munecas" indistintamente.
 */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    // \p{M} = toda marca combinante. Preferido a un rango literal de
    // caracteres, que es invisible en el diff y fácil de romper al editar.
    .replace(/\p{M}+/gu, "")
    // Los superíndices son categoría Number en Unicode, así que sobreviven al
    // filtro de abajo y "m³" quedaría distinto de "m3". Para el parseo de
    // volumen tienen que ser el mismo texto.
    .replace(/³/g, "3")
    .replace(/²/g, "2")
    .toLowerCase()
    // Barre la puntuación a espacios, PERO conserva un punto o coma que esté
    // entre dígitos. Sin esta excepción, "0,2 m3" se parte en los tokens "0" y
    // "2" y el parser de cantidades lo lee como el rango 0 a 2.
    .replace(/[^\p{L}\p{N}]+/gu, (coincidencia, posicion: number, completo: string) => {
      const esSeparadorDecimal =
        coincidencia.length === 1 &&
        (coincidencia === "." || coincidencia === ",") &&
        /\d/.test(completo[posicion - 1] ?? "") &&
        /\d/.test(completo[posicion + 1] ?? "");
      return esSeparadorDecimal ? "." : " ";
    })
    .trim();
}

/**
 * Escapa un texto para usarlo dentro de una expresión regular.
 * Necesario porque las palabras de las reglas las carga un operador desde el
 * panel: un paréntesis suelto en "SAT (agua)" rompería la regex.
 */
export function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * ¿Aparece `termino` en `texto` como palabra completa?
 *
 * Esto es lo que evita el error más peligroso del motor de exclusiones. La
 * regla de gas tiene la palabra "gas", y con coincidencia por substring
 * "cuánto gasto en bolsas" derivaría al vecino a Naturgy. Con límite de
 * palabra, "gas" no coincide con "gasto", "gaseosa" ni "pagas".
 *
 * Acepta el plural español agregando `s` o `es`, para que la regla "pila"
 * también agarre "pilas" sin tener que cargar cada forma a mano.
 *
 * Funciona igual con frases de varias palabras ("olor a gas"): se pluraliza
 * sólo el final, que es lo que corresponde.
 */
export function contienePalabra(texto: string, termino: string): boolean {
  const textoNorm = normalizar(texto);
  const terminoNorm = normalizar(termino);
  if (terminoNorm === "") return false;

  // Lookarounds en vez de \b: \b es ASCII y no queremos depender de que la
  // normalización haya dejado solamente ASCII.
  const patron = new RegExp(
    `(?<![\\p{L}\\p{N}])${escaparRegex(terminoNorm)}(es|s)?(?![\\p{L}\\p{N}])`,
    "u",
  );
  return patron.test(textoNorm);
}

/**
 * Devuelve el primer término de la lista que aparece en el texto, o null.
 * Respeta el orden recibido, así el llamador decide la precedencia.
 */
export function primerTerminoPresente(
  texto: string,
  terminos: readonly string[],
): string | null {
  const textoNorm = normalizar(texto);
  for (const termino of terminos) {
    if (contienePalabra(textoNorm, termino)) return termino;
  }
  return null;
}

/** Corta un texto para loguearlo sin llenar la base de ruido. */
export function recortar(texto: string, maximo = 280): string {
  const limpio = texto.trim();
  return limpio.length <= maximo ? limpio : `${limpio.slice(0, maximo - 1)}…`;
}

/**
 * Reemplaza marcadores `{clave}` por valores.
 *
 * Existe para que los textos editables no tengan que repetir datos que el
 * sistema ya calcula. El texto sembrado de confirmación decía literalmente
 * «72 hs hábiles», pero el plazo es configurable: si un operador cambiaba el
 * modo, el mensaje al vecino quedaba contradiciendo el vencimiento real del
 * ticket. Con marcadores, el texto se escribe una vez y siempre dice la verdad.
 *
 * Un marcador sin valor se deja tal cual, a propósito: así se ve en la primera
 * prueba que falta pasarlo, en lugar de aparecer un hueco en blanco frente al
 * vecino.
 */
export function interpolar(
  texto: string,
  valores: Readonly<Record<string, string | number>>,
): string {
  return texto.replace(/\{(\w+)\}/g, (completo, clave: string) => {
    const valor = valores[clave];
    return valor === undefined ? completo : String(valor);
  });
}

/**
 * Saca el punto final de un fragmento que va a entrar en una plantilla.
 *
 * La plantilla pone su propia puntuación. `retiro_foto_no_corresponde` dice
 * «no llego a ver residuos: {detalle}.», y el modelo de visión devuelve una
 * oración ya terminada en punto, así que el vecino leía «…sin residuos
 * visibles..». Lo vio Daniel el 14 de diciembre de 2026.
 *
 * El criterio es que el texto del área manda la puntuación y lo interpolado es
 * un fragmento: al revés, un área que quite el punto de la plantilla se queda
 * sin ninguno. Devuelve null si no queda nada, para que el llamador pueda caer
 * en su texto por defecto en lugar de interpolar un vacío.
 */
export function sinPuntoFinal(texto: string | null | undefined): string | null {
  if (texto === null || texto === undefined) return null;
  let limpio = texto.trim();
  while (limpio.endsWith(".") || limpio.endsWith("…")) {
    limpio = limpio.slice(0, -1).trim();
  }
  return limpio === "" ? null : limpio;
}

/**
 * Une una lista en castellano: «la foto y desde cuándo no pasa el camión».
 *
 * Vivía privada en `datos/catalogo.ts` y ahora también la necesita el aviso de
 * lo que quedó sin cargar. Es la única función que sabe decir «A, B y C»: dos
 * copias se desincronizan y el vecino recibe dos castellanos distintos en la
 * misma conversación.
 */
export function enumerar(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`;
}
