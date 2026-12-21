/**
 * ¿La foto del retiro coincide con lo que dijo el vecino?
 *
 * POR QUÉ EXISTE. El área vio pasar pedidos de «unas bolsitas» que en la foto
 * eran cincuenta, y escombro suelto declarado como embolsado (diciembre de
 * 2026). La visión ya miraba cada foto, pero sólo para saber si mostraba
 * residuos. Ahora también estima cuánto se ve y si está embolsado o suelto
 * (`ia/vision.ts`), y esta función lo compara con lo declarado.
 *
 * MARCA, NO RECHAZA. El resultado es una frase para el panel, que sale en la
 * ficha y en la orden del día; la conversación con el vecino no cambia. La
 * estimación es de un modelo mirando una foto: una bolsa tapada por otra, un
 * montón de lejos, y la cuenta sale distinta. Equivocarse marcando le suma a
 * alguien del área una mirada a la foto; equivocarse rechazando le niega el
 * retiro a un vecino que lo pidió bien. Qué hacer con un pedido marcado —si el
 * bot le avisa al vecino, si se deriva— lo tiene que decidir el área.
 *
 * Tres motivos, y alcanza con uno:
 *
 *   1. El escombro se ve suelto. El límite de escombros está en bolsas, y el
 *      área ya dijo que el escombro suelto es otra cosa (lo quiere derivar a un
 *      asesor, pendiente de su texto). Sólo escombros: de la poda suelta y de
 *      los voluminosos el área no dijo nada, y no se inventa.
 *   2. La foto pasa el límite y lo declarado no. Es lo que le cambia el día a
 *      la cuadrilla: va a buscar lo que entra en el camión y encuentra más.
 *   3. La foto muestra `VECES_DE_MAS` veces lo declarado o más, aunque ya se
 *      supiera que excedía: «8 bolsas» que son cincuenta siguen siendo un
 *      pedido que alguien tiene que mirar.
 *
 * Las cantidades se comparan en la unidad del límite y con las equivalencias
 * de `volumen.ts`. Lo que no se puede convertir —muebles contra metros
 * cúbicos— no se compara.
 */
import type { CantidadVista, Embolsado } from "../mensajeria.ts";
import type { Unidad } from "./cantidad.ts";
import { enUnidadDelLimite, type Categoria, type LimiteVolumen } from "./volumen.ts";

/**
 * Cuántas veces lo declarado tiene que mostrar la foto para marcarlo aunque
 * no cambie si pasa el límite. Tres y no dos: contar bolsas apiladas en una
 * foto es impreciso, y con dos se marcarían «4 bolsas» que se ven como 8.
 */
export const VECES_DE_MAS = 3;

export interface ComparacionFoto {
  readonly categoria: Categoria | null;
  /** Lo declarado, ya en la unidad del límite (como lo guarda el retiro). */
  readonly declaradoValor: number | null;
  readonly declaradoUnidad: string | null;
  /** Lo declarado ya excedía el límite: el pedido es un retiro parcial. */
  readonly excedeLimite: boolean;
  readonly vista: CantidadVista | null;
  readonly embolsado: Embolsado | null;
  readonly limite: LimiteVolumen | null;
}

/** «1,5 m³», «1 bolsa», «12 unidades». */
export function cantidadLegible(valor: number, unidad: string): string {
  const numero = String(Math.round(valor * 10) / 10).replace(".", ",");
  if (unidad === "m3") return `${numero} m³`;
  if (unidad === "bolsas") return `${numero} ${valor === 1 ? "bolsa" : "bolsas"}`;
  if (unidad === "unidades") return `${numero} ${valor === 1 ? "unidad" : "unidades"}`;
  return `${numero} ${unidad}`.trim();
}

/**
 * Por qué la foto no coincide con lo declarado, en una frase para el panel, o
 * null si coincide o no hay con qué comparar.
 */
export function diferenciaConLaFoto(c: ComparacionFoto): string | null {
  const motivos: string[] = [];

  if (c.categoria === "escombros" && c.embolsado === "suelto") {
    motivos.push("en la foto el escombro se ve suelto, sin bolsas");
  } else if (c.categoria === "escombros" && c.embolsado === "mixto") {
    motivos.push("en la foto parte del escombro se ve suelto, sin bolsas");
  }

  const vistaEnLimite =
    c.vista !== null && c.limite !== null
      ? enUnidadDelLimite(c.vista.valor, c.vista.unidad as Unidad, c.limite)
      : null;

  if (vistaEnLimite !== null && c.vista !== null && c.limite !== null) {
    const vista = `en la foto se ven unas ${cantidadLegible(c.vista.valor, c.vista.unidad)}`;
    const declarado =
      c.declaradoValor !== null && c.declaradoUnidad !== null
        ? cantidadLegible(c.declaradoValor, c.declaradoUnidad)
        : null;

    if (!c.excedeLimite && vistaEnLimite > c.limite.limiteValor) {
      motivos.push(
        `${vista}, más que el límite de ${cantidadLegible(c.limite.limiteValor, c.limite.limiteUnidad)}` +
          (declarado ? ` (el vecino declaró ${declarado})` : ""),
      );
    } else if (
      declarado !== null &&
      c.declaradoValor !== null &&
      c.declaradoValor > 0 &&
      vistaEnLimite >= VECES_DE_MAS * c.declaradoValor
    ) {
      motivos.push(`${vista}, bastante más de lo que declaró el vecino (${declarado})`);
    }
  }

  return motivos.length > 0 ? motivos.join("; ") : null;
}
