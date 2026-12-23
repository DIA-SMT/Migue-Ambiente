/**
 * Los pedidos de asesor, dichos como se leen.
 *
 * POR QUÉ EXISTE. Desde la 051 hay dos clases de pedido en la misma lista: el
 * vecino que quiere hablar con una persona, y el retiro que Migue no carga solo
 * —está suelto, se pasa del límite, la foto no coincide— y que decide un asesor.
 * El segundo llega con todo lo que Migue juntó, y además se puede contestar
 * desde acá. Cómo se cuenta cada cosa vive en este archivo, sin base ni React,
 * para poder probarlo.
 */
import { RESIDUO_LEGIBLE } from "./orden.ts";
import type { AlertaAsesor, RespuestaAsesor } from "./tipos.ts";

/** Lo mismo que rechaza `responder_alerta()` (051). */
export const LARGO_MAXIMO_RESPUESTA = 2000;

/**
 * Cuánto puede tardar en salir una respuesta sin que llame la atención. El bot
 * mira cada veinte segundos: pasados cinco minutos, lo más probable es que no
 * esté andando, y quien contestó tiene que saberlo.
 */
const TARDANZA_NORMAL_MS = 5 * 60_000;

const UNIDADES: Readonly<Record<string, readonly [string, string]>> = {
  bolsas: ["bolsa", "bolsas"],
  unidades: ["unidad", "unidades"],
  m3: ["m³", "m³"],
  kg: ["kg", "kg"],
};

/** «12 bolsas», o las palabras del vecino si era algo suelto. null: no se sabe. */
export function cantidadDelPedido(
  a: Pick<AlertaAsesor, "cantidad_valor" | "cantidad_unidad" | "cantidad_dicha">,
): string | null {
  if (a.cantidad_valor != null && a.cantidad_unidad) {
    const n = Number(a.cantidad_valor);
    const [una, varias] = UNIDADES[a.cantidad_unidad] ?? [a.cantidad_unidad, a.cantidad_unidad];
    return `${String(n).replace(".", ",")} ${n === 1 ? una : varias}`;
  }
  return a.cantidad_dicha ? `«${a.cantidad_dicha}»` : null;
}

/** «Escombros · suelto · «media camioneta»». null si no es un retiro. */
export function queQuiereRetirar(a: AlertaAsesor): string | null {
  if (a.origen !== "retiro") return null;
  const partes = [
    a.tipo_residuo ? (RESIDUO_LEGIBLE[a.tipo_residuo] ?? a.tipo_residuo) : "Retiro",
    a.presentacion ?? null,
    cantidadDelPedido(a),
  ];
  return partes.filter((p) => p !== null).join(" · ");
}

/**
 * Por qué no se le puede contestar desde el panel, o null si se puede.
 *
 * La base también lo controla; acá se dice antes, para no ofrecer un cuadro de
 * texto que va a fallar después de que alguien escribió la respuesta.
 */
export function porQueNoSePuedeResponder(a: AlertaAsesor, hayRespuestas: boolean): string | null {
  if (!hayRespuestas) {
    return "Para contestar desde acá falta aplicar la migración 051 en Supabase.";
  }
  if (a.canal === "whatsapp") {
    return "Por WhatsApp todavía no se puede contestar desde acá. Escribile o llamalo al teléfono.";
  }
  if (a.conversacion_id === null) {
    return "La conversación de este vecino ya no está, así que Migue no tiene a quién mandársela.";
  }
  return null;
}

/** Cómo le va a llegar al vecino, dicho antes de escribirle. */
export function comoLeLlega(canal: string): string {
  return canal === "web"
    ? "Escribió desde el chat web: la respuesta le queda en el chat y la ve cuando vuelva a entrar " +
        "desde el mismo navegador, dentro de los próximos 30 días."
    : "Migue se la manda por Telegram en menos de un minuto.";
}

export interface EntregaLegible {
  readonly tono: "ok" | "curso" | "alerta";
  readonly etiqueta: string;
  readonly detalle: string | null;
}

/** Cómo le fue a una respuesta. `ahora` null: el servidor, que no compara horas. */
export function entregaLegible(
  r: RespuestaAsesor,
  canal: string,
  ahora: number | null,
): EntregaLegible {
  if (r.entrega === "entregada") {
    return canal === "web"
      ? // Dejarla en el chat no es que la haya leído, y decir «entregada» haría
        // pensar que sí.
        { tono: "ok", etiqueta: "quedó en el chat", detalle: "La ve cuando vuelva a entrar." }
      : { tono: "ok", etiqueta: "entregada", detalle: null };
  }
  if (r.entrega === "fallida") {
    return { tono: "alerta", etiqueta: "no se pudo entregar", detalle: r.error_entrega };
  }
  const demorada = ahora !== null && ahora - new Date(r.creada_en).getTime() > TARDANZA_NORMAL_MS;
  return {
    tono: demorada ? "alerta" : "curso",
    etiqueta: "por salir",
    detalle: demorada ? "Tarda más de lo normal. Puede que el bot no esté andando." : null,
  };
}

/** Lo que se ve en la lista sobre las respuestas: la última es la que cuenta. */
export function resumenDeRespuestas(
  respuestas: readonly RespuestaAsesor[],
  canal: string,
  ahora: number | null,
): EntregaLegible | null {
  const ultima = respuestas.at(-1);
  if (!ultima) return null;
  const entrega = entregaLegible(ultima, canal, ahora);
  return ultima.entrega === "entregada" ? { ...entrega, etiqueta: "respondida" } : entrega;
}
