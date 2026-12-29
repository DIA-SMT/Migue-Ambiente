/**
 * La planilla de la orden del día, en CSV: un dato por columna, con todo lo que
 * en el papel sobra, para filtrar y ordenar en Excel. Quién la puede bajar y
 * qué pasa si algo falla está en `descarga.ts`.
 */
import { planillaCsv } from "@/lib/orden";
import { bajarOrden } from "../descarga";

export const dynamic = "force-dynamic";

export function GET(pedido: Request) {
  return bajarOrden(pedido, "csv", planillaCsv);
}
