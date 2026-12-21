/**
 * En qué barrio y en qué distrito cae un lugar, y qué barrio nombra el vecino.
 *
 * POR QUÉ EXISTE. Migue sabía la zona de recolección de un punto y nada más. El
 * área ve los pedidos por barrio —es como los vecinos nombran dónde viven— y la
 * Municipalidad se organiza en distritos. CIMBA, el sistema de bacheo, ya tenía
 * las dos capas del GIS municipal y las reglas para usarlas, probadas con miles
 * de baches: este módulo las trae, en TypeScript puro y sin PostGIS, igual que
 * `zonas.ts`. Los datos están en `territorio/capas.ts`.
 *
 * TRES PREGUNTAS, y las tres sin red:
 *
 *   1. ¿En qué barrio y distrito cae este punto? Primero por contención; si el
 *      punto cae sobre el borde o a pocos metros de él, el más cercano dentro
 *      de 50 m. Es la regla de CIMBA (su migración 0031): con contención pura,
 *      el bache de la avenida que separa dos distritos quedaba sin ninguno.
 *      Cincuenta metros es media cuadra: alcanza para el borde y no alcanza para
 *      meter en la ciudad algo que está en Yerba Buena.
 *
 *   2. ¿Qué barrio nombró el vecino? «Barrio Oeste II manzana C casa 14», «B°
 *      Sur», «vivo en Villa Alem». Se busca el nombre exacto —sin tildes, sin
 *      mayúsculas, «II» igual a «2»— y sólo después de «barrio», «B°» o de un
 *      nombre que ya dice que es un barrio («Villa…», «Asentamiento…»).
 *      «San Martín» suelto es una calle; «barrio San Martín», un barrio.
 *
 *   3. ¿En qué zona (o distrito) cae ENTERO un barrio? Para quien no tiene calle
 *      ni altura: si el barrio que nombró está todo adentro de una zona, la zona
 *      se sabe aunque no se sepa la casa. Si el barrio cruza el borde entre dos
 *      zonas, no se decide: mejor sin zona que con la de la vereda de enfrente.
 *
 * Todo en grados como si fueran un plano, con el coseno de la latitud para que
 * un metro al este valga lo mismo que uno al norte. A la escala de la ciudad
 * (diez kilómetros) el error es de centímetros.
 */
import { normalizar } from "../texto.ts";
import { contienePunto, type Anillo, type Poligonos, type Punto } from "./zonas.ts";

/** Un barrio, un distrito: algo con nombre y forma. */
export interface LugarConForma {
  readonly nombre: string;
  readonly poligonos: Poligonos;
}

/**
 * Hasta cuántos metros fuera del borde un punto todavía cuenta como del lugar.
 * La regla de CIMBA (0031), medida sobre sus pedidos: a menos de un metro del
 * límite había 26 casos, y a más de 300 m sólo los que estaban de verdad afuera.
 */
export const TOLERANCIA_BORDE_M = 50;

/**
 * Cuánto puede asomar un barrio fuera de una zona y seguir siendo de ella. Las
 * dos capas vienen de mapas distintos (el GIS municipal y el mapa de
 * recolección del área), y donde el límite es una calle una la dibuja por el
 * medio y la otra por el cordón. Treinta metros cubre eso; un barrio que cruza
 * de verdad, con casas del otro lado, asoma una manzana entera.
 */
export const TOLERANCIA_FORMA_M = 30;

// ---------------------------------------------------------------------------
// Distancias
// ---------------------------------------------------------------------------

const METROS_POR_GRADO = 111_320;

/** Un punto en metros, relativo a una latitud de referencia. */
function aMetros(lon: number, lat: number, cosLat: number): readonly [number, number] {
  return [lon * METROS_POR_GRADO * cosLat, lat * METROS_POR_GRADO];
}

function distanciaASegmento(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const largo2 = dx * dx + dy * dy;
  const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / largo2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Los metros entre dos puntos. */
export function distanciaM(a: Punto, b: Punto): number {
  const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  const pa = aMetros(a.lon, a.lat, cosLat);
  const pb = aMetros(b.lon, b.lat, cosLat);
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
}

/** Los metros desde el punto hasta el borde más cercano de la forma (huecos incluidos). */
export function distanciaAlBordeM(punto: Punto, poligonos: Poligonos): number {
  const cosLat = Math.cos((punto.lat * Math.PI) / 180);
  const p = aMetros(punto.lon, punto.lat, cosLat);
  let minima = Infinity;
  for (const anillos of poligonos) {
    for (const anillo of anillos) {
      for (let i = 1; i < anillo.length; i++) {
        const [x0, y0] = anillo[i - 1]!;
        const [x1, y1] = anillo[i]!;
        const d = distanciaASegmento(p, aMetros(x0, y0, cosLat), aMetros(x1, y1, cosLat));
        if (d < minima) minima = d;
      }
    }
  }
  return minima;
}

// ---------------------------------------------------------------------------
// El lugar de un punto
// ---------------------------------------------------------------------------

interface Caja {
  readonly oeste: number;
  readonly este: number;
  readonly sur: number;
  readonly norte: number;
}

/** El rectángulo de cada forma se calcula una vez: descarta casi todo sin mirar un borde. */
const cajas = new WeakMap<Poligonos, Caja>();

function cajaDe(poligonos: Poligonos): Caja {
  const guardada = cajas.get(poligonos);
  if (guardada) return guardada;
  let oeste = Infinity;
  let este = -Infinity;
  let sur = Infinity;
  let norte = -Infinity;
  for (const anillos of poligonos) {
    for (const [lon, lat] of anillos[0] ?? []) {
      if (lon < oeste) oeste = lon;
      if (lon > este) este = lon;
      if (lat < sur) sur = lat;
      if (lat > norte) norte = lat;
    }
  }
  const caja = { oeste, este, sur, norte };
  cajas.set(poligonos, caja);
  return caja;
}

/** ¿Puede la forma estar a menos de `metros` del punto? Barato y sin falsos negativos. */
function cercaDeLaCaja(punto: Punto, poligonos: Poligonos, metros: number): boolean {
  const c = cajaDe(poligonos);
  const margenLat = metros / METROS_POR_GRADO;
  const margenLon = margenLat / Math.cos((punto.lat * Math.PI) / 180);
  return (
    punto.lon >= c.oeste - margenLon &&
    punto.lon <= c.este + margenLon &&
    punto.lat >= c.sur - margenLat &&
    punto.lat <= c.norte + margenLat
  );
}

/**
 * El lugar que contiene el punto. Si no lo contiene ninguno, el más cercano
 * cuyo borde quede a `toleranciaM` o menos; si tampoco, null.
 *
 * Si dos lugares se pisan, gana el primero de la lista, como en `zonaDelPunto`.
 */
export function lugarDelPunto<L extends LugarConForma>(
  punto: Punto,
  lugares: readonly L[],
  toleranciaM: number = TOLERANCIA_BORDE_M,
): L | null {
  let cercano: L | null = null;
  let distancia = Infinity;
  for (const lugar of lugares) {
    if (!cercaDeLaCaja(punto, lugar.poligonos, toleranciaM)) continue;
    if (contienePunto(lugar.poligonos, punto)) return lugar;
    if (toleranciaM <= 0) continue;
    const d = distanciaAlBordeM(punto, lugar.poligonos);
    if (d <= toleranciaM && d < distancia) {
      cercano = lugar;
      distancia = d;
    }
  }
  return cercano;
}

// ---------------------------------------------------------------------------
// El lugar que contiene una forma entera
// ---------------------------------------------------------------------------

/** Cada cuántos metros se mira el borde de una forma. */
const PASO_BORDE_M = 20;
/** Cuántas filas y columnas tiene la grilla que mira el interior. */
const GRILLA = 10;

const muestras = new WeakMap<Poligonos, readonly Punto[]>();

/**
 * Puntos que representan la forma: sus vértices, el borde cada veinte metros y
 * una grilla del interior. Si todos caen en una zona, la forma cae en esa zona:
 * para que otra zona se meta, su borde tendría que cruzar el de la forma entre
 * dos muestras, en menos de veinte metros, o quedar entera entre los puntos de
 * la grilla. Ninguna de las dos cosas pasa con zonas de kilómetros.
 */
function muestrasDe(poligonos: Poligonos): readonly Punto[] {
  const guardadas = muestras.get(poligonos);
  if (guardadas) return guardadas;
  const puntos: Punto[] = [];
  for (const anillos of poligonos) {
    const borde: Anillo = anillos[0] ?? [];
    for (let i = 1; i < borde.length; i++) {
      const [x0, y0] = borde[i - 1]!;
      const [x1, y1] = borde[i]!;
      const largo = distanciaM({ lon: x0, lat: y0 }, { lon: x1, lat: y1 });
      const pasos = Math.max(1, Math.ceil(largo / PASO_BORDE_M));
      for (let k = 0; k < pasos; k++) {
        const t = k / pasos;
        puntos.push({ lon: x0 + (x1 - x0) * t, lat: y0 + (y1 - y0) * t });
      }
    }
  }
  const c = cajaDe(poligonos);
  for (let i = 0; i < GRILLA; i++) {
    for (let j = 0; j < GRILLA; j++) {
      const p = {
        lon: c.oeste + ((c.este - c.oeste) * (i + 0.5)) / GRILLA,
        lat: c.sur + ((c.norte - c.sur) * (j + 0.5)) / GRILLA,
      };
      if (contienePunto(poligonos, p)) puntos.push(p);
    }
  }
  muestras.set(poligonos, puntos);
  return puntos;
}

/**
 * El lugar que contiene ENTERA la forma —con `toleranciaM` de gracia en el
 * borde—, o null si la forma cruza de un lugar a otro o cae afuera de todos.
 *
 * Acepta lugares sin forma (una zona que todavía no tiene polígono): se los
 * saltea, como hace `zonaDelPunto`.
 */
export function lugarQueContieneLaForma<L extends { readonly poligonos: Poligonos | null }>(
  forma: Poligonos,
  lugares: readonly L[],
  toleranciaM: number = TOLERANCIA_FORMA_M,
): L | null {
  const puntos = muestrasDe(forma);
  if (puntos.length === 0) return null;
  for (const lugar of lugares) {
    const poligonos = lugar.poligonos;
    if (poligonos === null) continue;
    const todos = puntos.every(
      (p) =>
        cercaDeLaCaja(p, poligonos, toleranciaM) &&
        (contienePunto(poligonos, p) || distanciaAlBordeM(p, poligonos) <= toleranciaM),
    );
    if (todos) return lugar;
  }
  return null;
}

// ---------------------------------------------------------------------------
// El barrio que nombra el vecino
// ---------------------------------------------------------------------------

/** Números romanos que aparecen en nombres de barrio: «Oeste II» es «Oeste 2». */
const ROMANOS: Readonly<Record<string, string>> = {
  i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6",
};

/** Formas de escribir lo mismo que no son el nombre. */
const SINONIMOS: Readonly<Record<string, string>> = {
  septiembre: "setiembre",
};

/**
 * Un nombre de lugar como lista de palabras comparables: sin tildes ni
 * mayúsculas, con las siglas juntas («A.T.E.» es «ate»), el «°» de «B°» y de
 * «1° de Julio» afuera, y los romanos como números.
 */
export function palabrasDeLugar(texto: string): readonly string[] {
  const limpio = texto
    .replace(/[°ºª]/g, " ")
    // Las siglas con puntos se juntan: «S.M.A.T.A.» → «SMATA».
    .replace(/(?<=\p{L})\.(?=\p{L})/gu, "");
  return normalizar(limpio)
    .split(" ")
    .filter((p) => p !== "")
    .map((p) => ROMANOS[p] ?? SINONIMOS[p] ?? p);
}

/**
 * Las maneras de nombrar un barrio: el nombre entero, sin lo que está entre
 * paréntesis («1° de Mayo (Vicente Haro)» → «1 de mayo»), y cada mitad de un
 * nombre doble («8 de Marzo-Juan Pablo VI»). La primera es siempre el nombre
 * entero.
 */
export function clavesDeNombre(nombre: string): readonly string[] {
  const sinParentesis = nombre.replace(/\([^)]*\)/g, " ");
  const mitades = sinParentesis.split(/\s*-\s*/).filter((m) => /\p{L}/u.test(m));
  const claves = [nombre, sinParentesis, ...(mitades.length > 1 ? mitades : [])]
    .map((n) => palabrasDeLugar(n).join(" "))
    .filter((c) => c !== "");
  return [...new Set(claves)];
}

/** Lo que dice que lo que sigue es un barrio. «B°», «Bº» y «Bo.» quedan en «b» y «bo». */
const MARCAS_DE_BARRIO = new Set(["barrio", "bario", "varrio", "b", "bo", "bro"]);

/** Nombres que ya dicen que son un barrio: no necesitan «barrio» adelante. */
const NOMBRES_QUE_SE_MARCAN_SOLOS = new Set([
  "villa", "asentamiento", "ampliacion", "loteo", "cooperativa", "coop",
]);

interface Entrada<L> {
  readonly palabras: readonly string[];
  readonly lugar: L;
  /** Es el nombre entero, no una forma corta de él. */
  readonly entero: boolean;
}

/** Por la primera palabra de cada clave: las claves, como palabras, y sus lugares. */
type Indice<L> = ReadonlyMap<string, readonly Entrada<L>[]>;

const indices = new WeakMap<readonly LugarConForma[], Indice<LugarConForma>>();

function indiceDe<L extends LugarConForma>(lugares: readonly L[]): Indice<L> {
  const guardado = indices.get(lugares);
  if (guardado) return guardado as Indice<L>;
  const indice = new Map<string, Entrada<L>[]>();
  for (const lugar of lugares) {
    for (const [n, clave] of clavesDeNombre(lugar.nombre).entries()) {
      const palabras = clave.split(" ");
      const lista = indice.get(palabras[0]!) ?? [];
      lista.push({ palabras, lugar, entero: n === 0 });
      indice.set(palabras[0]!, lista);
    }
  }
  indices.set(lugares, indice as Indice<LugarConForma>);
  return indice;
}

/**
 * Los barrios que el texto nombra, en el orden en que aparecen. Varios con el
 * mismo nombre («San José» hay dos) vienen todos: decidir cuál es, si se puede,
 * es de quien llama.
 *
 * En cada posición gana la clave más larga: «barrio Ampliación Villa Alem» es
 * Ampliación Villa Alem y no Villa Alem. A igual largo, el barrio que se llama
 * exactamente así le gana al que lo tiene como forma corta: «El Manantial I» es
 * El Manantial I, no «El Manantial I (Ampliación)».
 */
export function barriosMencionados<L extends LugarConForma>(texto: string, lugares: readonly L[]): L[] {
  const palabras = palabrasDeLugar(texto);
  const indice = indiceDe(lugares);
  const encontrados: L[] = [];
  for (let i = 0; i < palabras.length; ) {
    const marcado = i > 0 && MARCAS_DE_BARRIO.has(palabras[i - 1]!);
    const coinciden = (indice.get(palabras[i]!) ?? []).filter(
      ({ palabras: clave }) =>
        (marcado || NOMBRES_QUE_SE_MARCAN_SOLOS.has(clave[0]!)) &&
        clave.every((p, k) => palabras[i + k] === p),
    );
    const largo = Math.max(0, ...coinciden.map((e) => e.palabras.length));
    const delLargo = coinciden.filter((e) => e.palabras.length === largo);
    const enteros = delLargo.filter((e) => e.entero);
    for (const { lugar } of enteros.length > 0 ? enteros : delLargo) {
      if (!encontrados.includes(lugar)) encontrados.push(lugar);
    }
    i += Math.max(1, largo);
  }
  return encontrados;
}

/**
 * El lugar que contiene enteros a todos los de la lista, o null. Es la zona (o
 * el distrito) de un barrio nombrado: si hay dos «San José», los dos tienen que
 * caer en la misma, porque no se sabe cuál de los dos es.
 */
export function lugarQueContieneATodos<L extends { readonly poligonos: Poligonos | null }>(
  formas: readonly LugarConForma[],
  lugares: readonly L[],
  toleranciaM: number = TOLERANCIA_FORMA_M,
): L | null {
  if (formas.length === 0) return null;
  const elegidos = formas.map((f) => lugarQueContieneLaForma(f.poligonos, lugares, toleranciaM));
  const primero = elegidos[0] ?? null;
  return primero !== null && elegidos.every((e) => e === primero) ? primero : null;
}

/**
 * Los municipios vecinos que el área nombró el 21/12/2026: una dirección de
 * ahí no es de la Municipalidad de San Miguel de Tucumán, y el pedido no se
 * carga. Ninguno coincide con un barrio de la capa de CIMBA (se verificó al
 * escribir esto); «El Manantial», en cambio, es también un barrio de la
 * ciudad, y por eso no está.
 */
const MUNICIPIOS_VECINOS = ["yerba buena", "las talitas", "tafi viejo", "banda del rio sali", "alderetes"] as const;

/**
 * El municipio vecino que el vecino nombra como el lugar, o null.
 *
 * Sólo cuando lo dice como la localidad de la dirección: después de la
 * altura, de una coma o de un guion («Aconquija 1500, Yerba Buena», «Perón
 * 1800 Yerba Buena»), como mensaje entero o al principio y con una coma («Las
 * Talitas», «Banda del Río Salí, calle Belgrano 50»), o cerrando el mensaje
 * después de «en» («vivo en Alderetes»). Nombrado en otra parte no
 * alcanza: en «vengo de Yerba Buena a tirar basura en Lamadrid 550» el lugar
 * es Lamadrid 550, que es de la ciudad. Se prefiere dejar pasar alguno antes
 * que rechazar a un vecino de la ciudad.
 *
 * No usa `normalizar`: esa barre la puntuación, y la coma es justamente lo que
 * dice que lo que sigue es la localidad. Acá sólo se sacan tildes y mayúsculas.
 */
export function otroMunicipioNombrado(texto: string): string | null {
  const plano = texto.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().trim();
  for (const municipio of MUNICIPIOS_VECINOS) {
    const nombre = municipio.replace(/ /g, "\\s+");
    const comoLocalidad = new RegExp(`[,\\-\\d]\\s*${nombre}\\b`);
    // Entero, o al principio y separado del resto por una coma:
    // «Banda del Río Salí, calle Belgrano 50».
    const solo = new RegExp(`^${nombre}\\s*(?:,|[.!]*$)`);
    const alFinal = new RegExp(`\\ben\\s+${nombre}[\\s.!]*$`);
    if (comoLocalidad.test(plano) || solo.test(plano) || alFinal.test(plano)) return municipio;
  }
  return null;
}
