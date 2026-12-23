/**
 * En qué zona de recolección cae un lugar, y qué día entra su pedido en la orden.
 *
 * POR QUÉ EXISTE. El bot de WhatsApp que tenía el área (diciembre de 2026, el
 * documento «Reglas de respuesta del bot de Ambiente») le decía al vecino QUÉ
 * DÍA entraba su retiro: detectaba si la dirección era de Zona Norte o Zona Sur
 * y calculaba la fecha con los días de carga de esa zona. Migue, en cambio,
 * le mandaba los días de las dos zonas y un plazo contado desde el momento del
 * pedido, y el vecino tenía que adivinar cuál era la suya.
 *
 * El área nos pasó el mapa de las zonas (la capa municipal reproyectada a
 * WGS84, publicada en zonas-de-recoleccion.netlify.app). Los polígonos viven en
 * `zonas_recoleccion.poligono`, al lado de los días, para que el mapa del panel
 * y el bot lean lo mismo.
 *
 * Las reglas, tal como las describe ese documento:
 *
 *   · El pedido entra en la orden de HOY si hoy es día de carga de su zona y
 *     todavía no pasó la hora de corte (12:50, cuando se arma la orden). Si no,
 *     entra en el próximo día de carga.
 *   · Los feriados no son días de carga.
 *   · El plazo máximo se cuenta desde las 16 h del día de carga, con el mismo
 *     cálculo de días hábiles que el resto de los plazos (`sla.ts`).
 *
 * La hora de corte y la de inicio del plazo son configuración, no constantes:
 * las decide el área y se cambian desde Reglas.
 *
 * Todo es puro y sin red: un punto entra, una zona sale. Ubicar una dirección
 * escrita (pasar de «Junín 450» a un punto) es otra cosa, con salida a
 * internet, y vive en el bot (`geocodificador.ts`).
 */
import { normalizar } from "../texto.ts";
import { calcularVencimiento, enLocal, instanteLocal, type ConfigSla } from "./sla.ts";

/** Un punto del mapa, en grados WGS84. */
export interface Punto {
  readonly lat: number;
  readonly lon: number;
}

/** Un anillo de un polígono: pares [longitud, latitud], como en GeoJSON. */
export type Anillo = readonly (readonly [number, number])[];

/**
 * Los polígonos de una zona. Cada polígono es una lista de anillos: el primero
 * es el borde y los demás, huecos. Es la forma de un MultiPolygon de GeoJSON.
 */
export type Poligonos = readonly (readonly Anillo[])[];

/** Lo mínimo que hace falta de una zona para ubicar un punto en ella. */
export interface ZonaConForma {
  readonly nombre: string;
  readonly poligonos: Poligonos | null;
}

// ---------------------------------------------------------------------------
// Leer la geometría
// ---------------------------------------------------------------------------

function esPar(x: unknown): x is [number, number] {
  return (
    Array.isArray(x) &&
    x.length >= 2 &&
    typeof x[0] === "number" &&
    typeof x[1] === "number" &&
    Number.isFinite(x[0]) &&
    Number.isFinite(x[1])
  );
}

function leerAnillo(x: unknown): Anillo | null {
  if (!Array.isArray(x) || x.length < 4) return null;
  const pares = x.filter(esPar).map((p) => [p[0], p[1]] as const);
  // Un anillo con un par roto no se arregla salteándolo: cambia la forma. Mejor
  // no tener zona que tener una zona torcida.
  return pares.length === x.length ? pares : null;
}

function leerPoligono(x: unknown): (readonly Anillo[]) | null {
  if (!Array.isArray(x) || x.length === 0) return null;
  const anillos = x.map(leerAnillo);
  return anillos.every((a) => a !== null) ? (anillos as Anillo[]) : null;
}

/**
 * La geometría tal como viene de la base: un Polygon o MultiPolygon de GeoJSON,
 * o un Feature que lo envuelve. Cualquier otra cosa es null, y la zona queda
 * sin forma: el bot no la usa para ubicar, y sigue mostrando los días de todas.
 */
export function leerGeometria(valor: unknown): Poligonos | null {
  if (valor === null || typeof valor !== "object") return null;
  const v = valor as { type?: unknown; coordinates?: unknown; geometry?: unknown };
  if (v.type === "Feature") return leerGeometria(v.geometry);
  if (v.type === "Polygon") {
    const p = leerPoligono(v.coordinates);
    return p === null ? null : [p];
  }
  if (v.type === "MultiPolygon" && Array.isArray(v.coordinates) && v.coordinates.length > 0) {
    const ps = v.coordinates.map(leerPoligono);
    return ps.every((p) => p !== null) ? (ps as (readonly Anillo[])[]) : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Punto en polígono
// ---------------------------------------------------------------------------

/**
 * Rayo horizontal: cuántas veces cruza el borde una semirrecta que sale del
 * punto. Impar es adentro. Alcanza con grados como si fueran un plano: la zona
 * más grande mide diez kilómetros, y a esa escala la curvatura no mueve a nadie
 * de una cuadra a otra.
 */
function dentroDelAnillo(anillo: Anillo, punto: Punto): boolean {
  let adentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i]!;
    const [xj, yj] = anillo[j]!;
    const cruza =
      yi > punto.lat !== yj > punto.lat &&
      punto.lon < ((xj - xi) * (punto.lat - yi)) / (yj - yi) + xi;
    if (cruza) adentro = !adentro;
  }
  return adentro;
}

export function contienePunto(poligonos: Poligonos, punto: Punto): boolean {
  return poligonos.some((anillos) => {
    const [borde, ...huecos] = anillos;
    if (!borde || !dentroDelAnillo(borde, punto)) return false;
    return !huecos.some((h) => dentroDelAnillo(h, punto));
  });
}

/**
 * La zona que contiene el punto, o null si cae fuera de todas.
 *
 * Si dos zonas se pisan en el borde gana la primera, que es la que viene
 * primero en el catálogo (por nombre). No se intenta desempatar mejor: en el
 * borde el vecino está, literalmente, entre las dos.
 */
export function zonaDelPunto<Z extends ZonaConForma>(punto: Punto, zonas: readonly Z[]): Z | null {
  return zonas.find((z) => z.poligonos !== null && contienePunto(z.poligonos, punto)) ?? null;
}

// ---------------------------------------------------------------------------
// Día de carga y plazo
// ---------------------------------------------------------------------------

/** Los nombres de los días como los guarda la base: sin acento, en minúscula. */
const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"] as const;

/** «12:50», «12.50» o «12» → { hora, minuto }. null si no es una hora. */
export function leerHora(valor: unknown): { hora: number; minuto: number } | null {
  if (typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor <= 23) {
    return { hora: valor, minuto: 0 };
  }
  if (typeof valor !== "string") return null;
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:h|hs)?\s*$/i.exec(valor);
  if (!m) return null;
  const hora = Number(m[1]);
  const minuto = m[2] === undefined ? 0 : Number(m[2]);
  return hora <= 23 && minuto <= 59 ? { hora, minuto } : null;
}

export interface ReglasDeCarga {
  /** Hasta qué hora un pedido entra en la orden del mismo día. */
  readonly corte: { readonly hora: number; readonly minuto: number };
  /** Desde qué hora del día de carga se empieza a contar el plazo. */
  readonly plazoDesdeHora: number;
}

/**
 * El día (YYYY-MM-DD, hora de Tucumán) en que el pedido entra en la orden, o
 * null si la zona no tiene ningún día de carga que se entienda.
 *
 * Se mira hasta dos semanas adelante: con tres días por semana y los feriados
 * más largos del calendario, siempre aparece uno antes.
 */
export function diaDeCarga(
  ahora: Date,
  diasDeLaZona: readonly string[],
  feriados: readonly string[],
  reglas: ReglasDeCarga,
): string | null {
  const dias = new Set(diasDeLaZona.map((d) => normalizar(d)));
  if (![...dias].some((d) => (DIAS as readonly string[]).includes(d))) return null;

  const hoy = enLocal(ahora);
  const minutosAhora = hoy.hora * 60 + hoy.minuto;
  const minutosCorte = reglas.corte.hora * 60 + reglas.corte.minuto;

  for (let adelante = 0; adelante < 15; adelante++) {
    const fecha = new Date(ahora.getTime() + adelante * 86_400_000);
    const { dia, iso } = enLocal(fecha);
    if (!dias.has(DIAS[dia]!)) continue;
    if (feriados.includes(iso)) continue;
    // Hoy sólo si todavía no se armó la orden.
    if (adelante === 0 && minutosAhora >= minutosCorte) continue;
    return iso;
  }
  return null;
}

/** El vencimiento: el plazo de siempre, contado desde la hora fijada del día de carga. */
export function vencimientoDesdeCarga(dia: string, reglas: ReglasDeCarga, sla: ConfigSla): Date {
  return calcularVencimiento(instanteLocal(dia, reglas.plazoDesdeHora), sla);
}

const DIA_LEGIBLE = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;
const MES_LEGIBLE = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
] as const;

/** «jueves 18 de diciembre», para un día YYYY-MM-DD. */
export function diaLegible(iso: string): string {
  const fecha = instanteLocal(iso, 12);
  const { dia } = enLocal(fecha);
  const [, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${DIA_LEGIBLE[dia]} ${d} de ${MES_LEGIBLE[m - 1]}`;
}

/** «jueves 24/12», para nombrar el día en una línea corta. */
export function diaConFecha(iso: string): string {
  const { dia } = enLocal(instanteLocal(iso, 12));
  const [, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${DIA_LEGIBLE[dia]} ${d}/${m}`;
}

/** «lunes 22 de diciembre a las 16:00», en hora de Tucumán. */
export function fechaYHoraLegible(fecha: Date): string {
  const { iso, hora, minuto } = enLocal(fecha);
  return `${diaLegible(iso)} a las ${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}
