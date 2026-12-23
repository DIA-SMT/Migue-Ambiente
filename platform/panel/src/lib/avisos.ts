/**
 * Los avisos sin evidencia clara, dichos como se leen.
 *
 * POR QUÉ EXISTE. Desde la 053, alguien que tira basura sin una foto que sirva de
 * prueba no es un reclamo: queda acá hasta que una persona del área lo mira. Lo
 * primero que esa persona quiere saber es por qué no alcanzó, porque de eso
 * depende qué hacer: una foto que el modelo no pudo analizar puede ser muy buena,
 * y un aviso sin foto no va a tenerla nunca. Vive sin base ni React para poder
 * probarlo.
 */
import { comparable, type AvisoSinEvidencia } from "./tipos.ts";

export const QUIEN_LEGIBLE: Readonly<Record<AvisoSinEvidencia["quien"], string>> = {
  vehiculo: "Un vehículo",
  persona: "Una persona",
};

/** Por qué no se cargó como reclamo. */
export function porQueNoAlcanza(
  a: Pick<AvisoSinEvidencia, "foto_ref" | "foto_veredicto" | "quien">,
): { readonly texto: string; readonly tono: "pend" | "curso" } {
  if (!a.foto_ref) return { texto: "sin foto", tono: "pend" };
  // La que más conviene mirar: nadie dijo que no sirva, sólo no se la vio.
  if (!a.foto_veredicto || a.foto_veredicto === "no_evaluada") {
    return { texto: "la foto no se pudo analizar", tono: "curso" };
  }
  return a.quien === "vehiculo"
    ? { texto: "no se lee la patente", tono: "pend" }
    : { texto: "no se ve quién fue", tono: "pend" };
}

/** Lo que tiene sentido buscar: el lugar primero, para ver dónde se repite. */
export function textoDelAviso(a: AvisoSinEvidencia): string {
  return comparable(
    [a.direccion, a.barrio, a.zona, a.relato, a.patente, a.nombre_usuario].filter(Boolean).join(" "),
  );
}
