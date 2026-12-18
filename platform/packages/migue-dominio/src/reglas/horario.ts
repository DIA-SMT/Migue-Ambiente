/**
 * ¿Hay alguien del área para atender ahora?
 *
 * POR QUÉ EXISTE. Migue confirmaba «un asesor te va a contactar» a cualquier
 * hora, también un sábado a la noche, y el vecino esperaba una respuesta que no
 * iba a llegar hasta el lunes. El bot de WhatsApp del área separaba los dos
 * casos: dentro del horario (lunes a viernes de 8 a 13 h) avisaba que un asesor
 * lo atendía; fuera, que el mensaje quedaba registrado y le respondían al
 * volver. El pedido se registra igual en los dos casos —es lo que enciende
 * «Pedidos de asesor» en el panel—; lo que cambia es lo que se le promete.
 *
 * Los días y las horas son configuración (`asesor_dias`, `asesor_desde`,
 * `asesor_hasta`) y los feriados son los mismos del plazo: un feriado no hay
 * nadie, aunque caiga un martes.
 */
import { normalizar, enumerar } from "../texto.ts";
import { enLocal } from "./sla.ts";

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"] as const;
const DIA_LEGIBLE: Record<string, string> = { miercoles: "miércoles", sabado: "sábado" };

export interface HorarioDeAtencion {
  /** Días con atención, como los guarda la base: «lunes», «miercoles». */
  readonly dias: readonly string[];
  /** Hora local en que empieza la atención. */
  readonly desde: number;
  /** Hora local en que termina: a las 13 ya no hay nadie. */
  readonly hasta: number;
  readonly feriados: readonly string[];
}

/** El horario que traía el bot del área: lunes a viernes de 8 a 13 h. */
export const HORARIO_POR_DEFECTO: Omit<HorarioDeAtencion, "feriados"> = {
  dias: ["lunes", "martes", "miercoles", "jueves", "viernes"],
  desde: 8,
  hasta: 13,
};

export function estaEnHorario(ahora: Date, horario: HorarioDeAtencion): boolean {
  const { dia, hora, iso } = enLocal(ahora);
  const dias = new Set(horario.dias.map((d) => normalizar(d)));
  if (!dias.has(DIAS[dia]!)) return false;
  if (horario.feriados.includes(iso)) return false;
  return hora >= horario.desde && hora < horario.hasta;
}

/**
 * «lunes a viernes de 8 a 13 h», o la lista de días si no son corridos.
 *
 * Se arma desde la configuración y no se escribe en el texto: si el área cambia
 * el horario, el mensaje que lo nombra cambia con él.
 */
export function describirHorario(horario: Omit<HorarioDeAtencion, "feriados">): string {
  const indices = [...new Set(horario.dias.map((d) => DIAS.indexOf(normalizar(d) as (typeof DIAS)[number])))]
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  if (indices.length === 0) return "sin días de atención cargados";

  const nombre = (i: number) => DIA_LEGIBLE[DIAS[i]!] ?? DIAS[i]!;
  const corridos = indices.every((d, k) => k === 0 || d === indices[k - 1]! + 1);
  const dias =
    indices.length >= 3 && corridos
      ? `${nombre(indices[0]!)} a ${nombre(indices[indices.length - 1]!)}`
      : enumerar(indices.map(nombre));
  return `${dias} de ${horario.desde} a ${horario.hasta} h`;
}
