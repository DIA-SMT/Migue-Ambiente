/**
 * El menú de quien ya tiene un pedido en curso.
 *
 * POR QUÉ EXISTE. El bot de WhatsApp del área, cuando un vecino con un pedido
 * sin cerrar volvía a escribir, no le mostraba el menú de siempre: le decía que
 * su pedido estaba en proceso y le ofrecía tres cosas —hacer otro, ver el suyo
 * o hablar con un asesor—. Migue lo trataba como a alguien nuevo, y el vecino
 * que sólo quería saber cuándo pasaban tenía que preguntarlo y esperar que el
 * buscador lo entendiera.
 *
 * DÓNDE SE ABRE, y es una diferencia a propósito con aquel bot: sólo cuando el
 * vecino saluda, que es cuando Migue mostraría el menú. Aquel bot lo mostraba
 * ante CUALQUIER mensaje, así que con un pedido abierto ya no se le podía
 * preguntar nada. Acá una pregunta escrita sigue yendo al buscador.
 *
 * Es un flujo y no un mensaje suelto para que un «2» escrito se entienda contra
 * ESTAS opciones y no contra las del menú principal. Y es `soloOpciones`: si en
 * vez de elegir escribe otra cosa, el orquestador lo suelta y contesta eso.
 */
import { leerTexto, tieneTexto } from "../datos/catalogo.ts";
import { diaLegible, fechaYHoraLegible } from "../reglas/zonas.ts";
import { interpolar } from "../texto.ts";
import { decir, preguntar } from "../mensajeria.ts";
import { mensajeDeAsesor } from "./asesor.ts";
import { OPCIONES_MENU } from "./opciones.ts";
import type { DatosFlujo, DefinicionFlujo, Transicion } from "./tipos.ts";

/** Lo que hace falta de un pedido para contárselo al vecino. */
export interface ResumenPedido {
  readonly id: string;
  readonly tipo: string;
  readonly direccion: string;
  readonly zona: string | null;
  /** YYYY-MM-DD, o null si no se supo la zona o no es un retiro. */
  readonly diaCarga: string | null;
  /** ISO. */
  readonly vencimiento: string | null;
  /** ISO. */
  readonly creadoEn: string;
  /** Ya se le preguntó si el servicio se hizo, y todavía no contestó. */
  readonly esperaRespuesta: boolean;
}

export const OPCIONES_PEDIDO_ACTIVO = [
  { id: "pedido_nuevo", etiqueta: "Hacer otro pedido" },
  { id: "pedido_ver", etiqueta: "Ver mi pedido" },
  { id: "pedido_asesor", etiqueta: "Hablar con un asesor" },
] as const;

const MENU = "Tenés un pedido en curso: {tipo} en {direccion}. ¿Qué necesitás?";
const DETALLE =
  "📋 {tipo}\n📍 {direccion}\n{orden}⏱️ Plazo máximo: {vencimiento}\n\nCuando pase el servicio, escribime «listo» ✅";

function texto(catalogo: Parameters<typeof tieneTexto>[0], clave: string, respaldo: string): string {
  return tieneTexto(catalogo, clave) ? leerTexto(catalogo, clave) : respaldo;
}

function direccionLegible(p: ResumenPedido): string {
  return p.direccion.trim() === "" ? "la ubicación que mandaste" : p.direccion.replace(/^Ubicación compartida: \S+.*$/, "la ubicación que mandaste");
}

function valores(p: ResumenPedido): Record<string, string> {
  return {
    tipo: p.tipo,
    direccion: direccionLegible(p),
    zona: p.zona ?? "",
    // La línea de la orden sólo si se sabe: un renglón vacío es mejor que
    // «Orden del: —».
    orden: p.diaCarga ? `📅 Entra en la orden del ${diaLegible(p.diaCarga)}${p.zona ? ` (${p.zona})` : ""}\n` : "",
    dia_carga: p.diaCarga ? diaLegible(p.diaCarga) : "",
    vencimiento: p.vencimiento ? fechaYHoraLegible(new Date(p.vencimiento)) : "sin fecha cargada",
  };
}

export const flujoPedidoActivo: DefinicionFlujo = {
  nombre: "pedido_activo",
  pasoInicial: "eleccion",
  soloOpciones: true,

  pasos: {
    eleccion: {
      abrir: (ctx, datos) => {
        const pedido = (datos as { pedido: ResumenPedido }).pedido;
        return [
          preguntar(interpolar(texto(ctx.catalogo, "pedido_activo_menu", MENU), valores(pedido)), OPCIONES_PEDIDO_ACTIVO),
        ];
      },
      maxIntentos: 2,
      procesar: (ctx, datos: DatosFlujo, entrante): Transicion => {
        const pedido = (datos as { pedido: ResumenPedido }).pedido;

        switch (entrante.seleccion) {
          case "pedido_nuevo":
            return {
              tipo: "terminar",
              mensajes: [preguntar(leerTexto(ctx.catalogo, "menu_principal"), OPCIONES_MENU)],
            };
          case "pedido_ver":
            return {
              tipo: "terminar",
              mensajes: [
                decir(interpolar(texto(ctx.catalogo, "pedido_activo_detalle", DETALLE), valores(pedido)), "nada"),
              ],
            };
          case "pedido_asesor":
            return {
              tipo: "terminar",
              mensajes: [mensajeDeAsesor(ctx.catalogo, ctx.ahora)],
              efectos: [
                {
                  tipo: "crear_alerta_asesor",
                  datos: {
                    telefono: entrante.telefono ?? null,
                    // El aviso lleva el pedido: quien atiende empieza por ahí.
                    motivo: `Tiene un pedido en curso: ${pedido.tipo} en ${direccionLegible(pedido)}.`,
                  },
                },
              ],
            };
          default:
            // No eligió nada: el orquestador ya lo soltó antes de llegar acá
            // (`soloOpciones`). Esto queda por si se llama directo.
            return {
              tipo: "repetir",
              mensaje: preguntar("Elegí una de estas opciones:", OPCIONES_PEDIDO_ACTIVO),
            };
        }
      },
    },
  },
};
