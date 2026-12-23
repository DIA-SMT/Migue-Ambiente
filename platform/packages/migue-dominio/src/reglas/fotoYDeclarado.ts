/**
 * ¿La foto del retiro coincide con lo que dijo el vecino?
 *
 * POR QUÉ EXISTE. El área vio pasar pedidos de «unas bolsitas» que en la foto
 * eran cincuenta, y escombro suelto declarado como embolsado (diciembre de
 * 2026). La visión ya miraba cada foto, pero sólo para saber si mostraba
 * residuos. Ahora también estima cuánto se ve y si está embolsado o suelto
 * (`ia/vision.ts`), y esta función lo compara con lo declarado.
 *
 * QUÉ SE HACE CON ESO lo decide quien llama, no esta función. Con escombros, el
 * área definió el 21/12/2026 que una foto que no coincide la ve un asesor y no
 * se carga el pedido (`retiroNoHabitual.ts`). En el resto marca y no rechaza:
 * el pedido se carga igual y la frase sale en la ficha y en la orden del día.
 * La estimación es de un modelo mirando una foto —una bolsa tapada por otra, un
 * montón de lejos, y la cuenta sale distinta—, así que en ningún caso el bot le
 * dice al vecino que su foto no coincide.
 *
 * Tres motivos, y alcanza con uno:
 *
 *   1. Dijo que estaba embolsado y se ve suelto. Escombros y poda, que son los
 *      que se preguntan (`presentacion.ts`): lo suelto no lo carga el bot solo.
 *      Si el vecino ya dijo que está suelto, no hay nada que contradecir.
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
import { llevaPresentacion, type Presentacion } from "./presentacion.ts";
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
  /** Lo que dijo el vecino. null en un pedido de antes de que se preguntara. */
  readonly presentacion?: Presentacion | null;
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

  // Con lo suelto declarado, la cantidad tampoco se compara: el vecino dijo
  // «media camioneta» y el límite está en bolsas.
  const dijoSuelto = c.presentacion === "suelto";

  if (!dijoSuelto && c.categoria !== null && llevaPresentacion(c.categoria)) {
    const [todo, parte] =
      c.categoria === "poda"
        ? ["la poda se ve suelta", "parte de la poda se ve suelta"]
        : ["el escombro se ve suelto", "parte del escombro se ve suelto"];
    if (c.embolsado === "suelto") motivos.push(`en la foto ${todo}, sin bolsas`);
    else if (c.embolsado === "mixto") motivos.push(`en la foto ${parte}, sin bolsas`);
  }

  const vistaEnLimite =
    !dijoSuelto && c.vista !== null && c.limite !== null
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
