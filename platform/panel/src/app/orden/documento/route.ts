/**
 * La orden de servicio en Word, con el formato del área. Cómo se dibuja está en
 * `lib/ordenWord.ts`; quién la puede bajar y qué pasa si algo falla, en
 * `descarga.ts`.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ordenEnWord } from "@/lib/ordenWord";
import { bajarOrden } from "../descarga";

export const dynamic = "force-dynamic";

export function GET(pedido: Request) {
  return bajarOrden(pedido, "docx", async (grupos, filtro) => {
    // El mismo archivo que muestra la hoja impresa. `next start` corre parado en
    // la carpeta del panel, así que `public/` está siempre en el mismo lugar.
    const logo = await readFile(path.join(process.cwd(), "public", "marca", "secretaria.png"));
    return ordenEnWord(grupos, filtro, { logo: new Uint8Array(logo), armada: new Date() });
  });
}
