const HORA = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
const FECHA = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric" });

export const hora = (ms: number) => HORA.format(ms);

const dia = (ms: number) => new Date(ms).toDateString();

export const mismoDia = (a: number, b: number) => dia(a) === dia(b);

export function nombreDelDia(ms: number): string {
  const ahora = Date.now();
  if (mismoDia(ms, ahora)) return "Hoy";
  const ayer = new Date(ahora);
  ayer.setDate(ayer.getDate() - 1);
  return mismoDia(ms, ayer.getTime()) ? "Ayer" : FECHA.format(ms);
}

export interface Tramo {
  readonly texto: string;
  readonly enlace: string | null;
}

/**
 * Separa los enlaces del resto del texto.
 *
 * Sólo `http(s)`, y la puntuación que cierra la frase queda afuera: en
 * «entrá a https://smt.gob.ar.» el último punto es de la oración.
 */
export function partirEnlaces(texto: string): Tramo[] {
  const tramos: Tramo[] = [];
  let desde = 0;
  for (const hallado of texto.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const enlace = hallado[0].replace(/[.,;:!?)»”]+$/, "");
    if (hallado.index > desde) {
      tramos.push({ texto: texto.slice(desde, hallado.index), enlace: null });
    }
    tramos.push({ texto: enlace, enlace });
    desde = hallado.index + enlace.length;
  }
  if (desde < texto.length) tramos.push({ texto: texto.slice(desde), enlace: null });
  return tramos;
}
