/**
 * Cuántos muebles o artefactos dijo el vecino que son.
 *
 * POR QUÉ EXISTE. El límite de muebles pasó de metros cúbicos a unidades
 * (punto 7 de las correcciones del área, 21/12/2026): hasta 2 se cargan y desde
 * 3 los ve un asesor. `interpretarCantidad` lee UNA cantidad con su unidad, que
 * alcanza para «7 bolsas», pero los muebles se dicen en una lista: «un sillón y
 * dos sillas» daba 1, y tres muebles entraban como si fueran uno.
 *
 * Acá se suma la lista. Tres reglas, y las tres prefieren preguntar antes que
 * inventar un número:
 *
 *   · un mueble en singular vale 1, y con un número delante vale ese número;
 *   · uno en plural sin número («unas sillas») deja la cuenta sin saber: se
 *     pregunta cuántos son en total;
 *   · «3 muebles: un ropero, una cama y una mesa» son 3 y no 6. La palabra
 *     general con número es un total si la lista que sigue lo completa.
 *
 * Lo que no se cuenta: un nombre que describe a otro —«mueble de cocina»,
 * «ropero de tres puertas»— y uno que dice dónde está —«un colchón en la
 * puerta»—. Un número no cruza una coma: en «Lamadrid 550, muebles» el 550 es
 * la altura.
 *
 * Si no reconoce ningún mueble, cae en `interpretarCantidad`, que lee el número
 * suelto con que se contesta «¿cuántos son?».
 */
import { normalizar } from "../texto.ts";
import { interpretarCantidad, palabraANumero, type CantidadDeclarada } from "./cantidad.ts";

/** Nombres generales: con un número delante son el total de una lista. */
const GENERICOS = new Set([
  "muebles", "artefactos", "electrodomesticos", "aparatos", "cosas", "objetos",
  "unidades", "electronicos", "elementos", "bultos",
]);

/** El mismo nombre en singular sí es una cosa: «un mueble y una silla» son 2. */
const ITEMS = new Set([
  "mueble", "artefacto", "electrodomestico", "aparato", "electronico", "unidad", "bulto",
  "sillon", "sofa", "silla", "banqueta", "banco", "reposera", "puf",
  "colchon", "cama", "cucheta", "cuna", "sommier", "somier",
  "ropero", "placard", "placar", "armario", "comoda", "cajonera", "modular",
  "biblioteca", "estanteria", "estante", "repisa", "vitrina", "aparador", "alacena",
  "bajomesada", "mesada", "mesa", "escritorio", "rack", "perchero", "tarima",
  "heladera", "freezer", "cocina", "horno", "microondas", "lavarropas", "secarropas",
  "lavavajillas", "termotanque", "calefon", "calefactor", "estufa", "ventilador", "aire",
  "televisor", "televisores", "tele", "tv", "computadora", "monitor", "monitores",
  "impresora", "notebook", "cpu", "parlante", "equipo",
  "puerta", "ventana", "alfombra", "bicicleta", "parrilla", "inodoro", "bidet", "fardo",
]);

/** Terminan en «s» y son uno solo: su plural se escribe igual. */
const INVARIABLES = new Set(["microondas", "lavarropas", "secarropas", "lavavajillas"]);

/** Los que también nombran un lugar: «en la puerta», «frente al banco», «al aire libre». */
const TAMBIEN_LUGAR = new Set(["puerta", "ventana", "cocina", "banco", "aire", "mesada", "parrilla"]);
const PREPOSICIONES = new Set(["en", "a", "al", "de", "del", "desde", "por", "sobre", "contra", "junto"]);

/** Más que esto no es una cuenta de muebles: es la altura de una calle. */
const TOPE_DE_UNA_CUENTA = 99;
/** «Lamadrid 50 heladera»: un singular con un número grande delante no lo cuenta. */
const TOPE_DE_UN_SINGULAR = 20;

type Nombre = { readonly plural: boolean } | null;

function comoItem(token: string, propios: ReadonlySet<string>): Nombre {
  if (INVARIABLES.has(token)) return { plural: false };
  const esItem = (t: string) => ITEMS.has(t) || propios.has(t);
  if (token.endsWith("s")) {
    if (esItem(token.slice(0, -1)) || (token.endsWith("es") && esItem(token.slice(0, -2)))) {
      return { plural: true };
    }
  }
  return esItem(token) ? { plural: false } : null;
}

/** ¿Nombra algún mueble o artefacto, contado o no? */
export function nombraUnMueble(texto: string): boolean {
  return normalizar(texto)
    .split(" ")
    .some((t) => GENERICOS.has(t) || comoItem(t, new Set()) !== null);
}

/** El número pegado delante del nombre, o null. «un par de sillas» son 2. */
function numeroDelante(tokens: readonly string[], i: number): number | null {
  const previo = tokens[i - 1];
  if (previo === undefined) return null;
  if (previo === "de" && tokens[i - 2] === "par") return 2;
  // «medio» y «media» tienen valor en la tabla, y medio mueble no es una cuenta.
  const n = palabraANumero(previo);
  return n !== null && Number.isInteger(n) && n > 0 && n <= TOPE_DE_UNA_CUENTA ? n : null;
}

/** «sillas 4», con el número al final: vale para un plural, si ahí termina la frase. */
function numeroAlFinal(tokens: readonly string[], i: number): number | null {
  return i === tokens.length - 2 ? numeroDelante(tokens, tokens.length) : null;
}

/** ¿El nombre describe a otro? «mueble DE cocina», «ropero DE tres puertas». */
function describeAOtro(tokens: readonly string[], i: number, propios: ReadonlySet<string>): boolean {
  const conNumero = numeroDelante(tokens, i) !== null && tokens[i - 1] !== "de";
  const j = conNumero ? i - 1 : i;
  const nexo = tokens[j - 1];
  const antes = tokens[j - 2];
  if ((nexo !== "de" && nexo !== "del" && nexo !== "para") || antes === undefined) return false;
  // «juego de sillas» no dice cuántas; «juego de 4 sillas», sí.
  if (antes === "juego") return !conNumero;
  return GENERICOS.has(antes) || comoItem(antes, propios) !== null;
}

/** ¿Dice dónde está, en vez de qué es? «un colchón EN LA puerta». */
function diceDonde(tokens: readonly string[], i: number): boolean {
  if (!TAMBIEN_LUGAR.has(tokens[i]!)) return false;
  const anterior = tokens[i - 1] ?? "";
  if (anterior === "al" || anterior === "del") return true;
  return (anterior === "la" || anterior === "el" || anterior === "mi") && PREPOSICIONES.has(tokens[i - 2] ?? "");
}

export function interpretarMuebles(texto: string, palabras: readonly string[] = []): CantidadDeclarada {
  // Las palabras que cargó el área en Reglas también nombran muebles, salvo las
  // generales y las que no se cuentan de a una.
  const propios = new Set(
    palabras
      .map(normalizar)
      .filter((p) => p !== "" && !p.includes(" ") && !p.endsWith("s") && p !== "chatarra"),
  );

  let suma = 0;
  let total: number | null = null;
  let hayItems = false;
  let sinSaber = false;

  const contar = (tokens: readonly string[]) => tokens.forEach((token, i) => {
    if (describeAOtro(tokens, i, propios) || diceDonde(tokens, i)) return;
    const n = numeroDelante(tokens, i);
    if (GENERICOS.has(token)) {
      const cuantos = n ?? numeroAlFinal(tokens, i);
      if (cuantos !== null) total = (total ?? 0) + cuantos;
      return;
    }
    const item = comoItem(token, propios);
    if (item === null) return;
    hayItems = true;
    if (item.plural) {
      const cuantos = n ?? numeroAlFinal(tokens, i);
      if (cuantos === null) sinSaber = true;
      else suma += cuantos;
    } else {
      suma += n !== null && n <= TOPE_DE_UN_SINGULAR ? n : 1;
    }
  });

  for (const parte of texto.split(/[,.;:·()\n]+/)) {
    contar(normalizar(parte).split(" ").filter(Boolean));
  }

  if (!hayItems && total === null) {
    const suelta = interpretarCantidad(texto);
    return (suelta.valor ?? 0) > TOPE_DE_UNA_CUENTA ? { ...suelta, valor: null, valorMaximo: null } : suelta;
  }

  // Con un total que la lista completa, el total ES la lista. Si la lista no
  // llega, son cosas aparte: «2 muebles y una heladera» son 3.
  const conTotal: number = total ?? 0;
  const valor = suma >= conTotal ? suma : conTotal + suma;
  // «3 muebles y unas sillas»: no se sabe cuántas, y el total no lo aclara.
  const cuenta = sinSaber && !(total !== null && suma === 0) ? null : valor;

  return {
    valor: cuenta !== null && cuenta > 0 ? cuenta : null,
    valorMaximo: null,
    unidad: "unidades",
    vaga: null,
    esRango: false,
    pesoPorUnidadKg: null,
    textoOriginal: texto,
  };
}
