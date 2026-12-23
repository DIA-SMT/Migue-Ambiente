/**
 * El menú de quien ya tiene un pedido en curso, y el aviso que se lo recuerda.
 *
 * POR QUÉ EXISTE. El bot de WhatsApp del área, cuando un vecino con un pedido
 * sin cerrar volvía a escribir, no le mostraba el menú de siempre: le decía que
 * su pedido estaba en proceso y le ofrecía tres cosas —hacer otro, ver el suyo
 * o hablar con un asesor—. Migue lo trataba como a alguien nuevo, y el vecino
 * que sólo quería saber cuándo pasaban tenía que preguntarlo y esperar que el
 * buscador lo entendiera.
 *
 * DÓNDE SE ABRE EL MENÚ, y es una diferencia a propósito con aquel bot: sólo
 * cuando el vecino saluda, que es cuando Migue mostraría el menú. Aquel bot lo
 * mostraba ante CUALQUIER mensaje, así que con un pedido abierto ya no se le
 * podía preguntar nada. Acá una pregunta escrita sigue yendo al buscador.
 *
 * EL AVISO va con todo lo demás (punto 9 de las correcciones del área,
 * 21/12/2026): después de cada respuesta que no es parte de un trámite, una
 * línea dice qué pedido tiene y para cuándo, con el botón «Corregir la
 * dirección» si es un retiro. No reemplaza la respuesta: la acompaña. Dónde va y
 * dónde no lo decide el orquestador (`avisoDelPedido`).
 *
 * Es un flujo y no un mensaje suelto para que un «2» escrito se entienda contra
 * ESTAS opciones y no contra las del menú principal. Y es `soloOpciones`: si en
 * vez de elegir escribe otra cosa, el orquestador lo suelta y contesta eso.
 */
import { leerTexto, textoOpcional, tieneTexto, type Catalogo } from "../datos/catalogo.ts";
import { enLocal } from "../reglas/sla.ts";
import { direccionParaElVecino } from "../reglas/ubicacion.ts";
import { diaConFecha, diaLegible, fechaYHoraLegible } from "../reglas/zonas.ts";
import { interpolar } from "../texto.ts";
import { decir, preguntar, type MensajeSaliente } from "../mensajeria.ts";
import { mensajeDeAsesor } from "./asesor.ts";
import { OPCIONES_MENU, opcionCorregirDireccion } from "./opciones.ts";
import type { DatosFlujo, DefinicionFlujo, Transicion } from "./tipos.ts";

/** Lo que hace falta de un pedido para contárselo al vecino. */
export interface ResumenPedido {
  readonly id: string;
  readonly tipo: string;
  /** La categoría del residuo de un retiro. Opcional: hay menús viejos en Redis. */
  readonly residuo?: string | null;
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

/** Sólo el retiro: es el trámite con zona y orden del día. */
export const TIPO_CON_DIRECCION_CORREGIBLE = "Pedido No Habitual";

const esCorregible = (p: ResumenPedido) => p.tipo === TIPO_CON_DIRECCION_CORREGIBLE;

/** Va última, para que «1», «2» y «3» sigan siendo las de siempre. */
function opcionesDe(p: ResumenPedido) {
  return esCorregible(p)
    ? [...OPCIONES_PEDIDO_ACTIVO, { id: "pedido_corregir", etiqueta: "Corregir la dirección" }]
    : OPCIONES_PEDIDO_ACTIVO;
}

const MENU = "Tenés un pedido en curso: {tipo} en {direccion}. ¿Qué necesitás?";
const DETALLE =
  "📋 {tipo}\n📍 {direccion}\n{orden}⏱️ Plazo máximo: {vencimiento}\n\nCuando pase el servicio, escribime «listo» ✅";

/**
 * Con qué intención se guarda el aviso en `mensajes`. No es una intención del
 * vecino: es la marca para que quien mira «el último mensaje de Migue» —el menú
 * que ya se mostró, los temas del panel— sepa que éste sólo acompaña a otro.
 */
export const INTENCION_DEL_AVISO = "pedido_activo_aviso";

/** Respaldo de `pedido_activo_aviso` (052). */
const AVISO = "📌 Tenés un pedido en curso: {pedido} en {direccion}{cuando}.";

function texto(catalogo: Catalogo, clave: string, respaldo: string): string {
  return tieneTexto(catalogo, clave) ? leerTexto(catalogo, clave) : respaldo;
}

const RESIDUO_LEGIBLE: Readonly<Record<string, string>> = {
  escombros: "escombros",
  poda: "poda",
  voluminosos: "muebles",
};

/** «retiro de escombros»: el tipo del ticket es para el panel, no para el vecino. */
function pedidoLegible(p: ResumenPedido): string {
  return esCorregible(p)
    ? `retiro de ${RESIDUO_LEGIBLE[p.residuo ?? ""] ?? "residuos"}`
    : "reclamo por falta de recolección";
}

/**
 * «Tenés un pedido en curso: retiro de escombros en Lavalle 523, para el jueves
 * 24/12». null si el área lo apagó vaciando el texto.
 *
 * El día se dice sólo si todavía no pasó: «para el jueves 24/12» leído el lunes
 * siguiente es una promesa incumplida repetida en cada mensaje.
 */
export function avisoDePedido(catalogo: Catalogo, pedido: ResumenPedido, ahora: Date): MensajeSaliente | null {
  const plantilla = textoOpcional(catalogo, "pedido_activo_aviso", AVISO);
  if (plantilla === null) return null;
  const dia = pedido.diaCarga !== null && pedido.diaCarga >= enLocal(ahora).iso ? pedido.diaCarga : null;
  const aviso = interpolar(plantilla, {
    pedido: pedidoLegible(pedido),
    direccion: direccionParaElVecino(pedido.direccion),
    cuando: dia === null ? "" : `, para el ${diaConFecha(dia)}`,
  });
  return esCorregible(pedido) ? preguntar(aviso, [opcionCorregirDireccion(pedido.id)]) : decir(aviso, "nada");
}

function valores(p: ResumenPedido): Record<string, string> {
  return {
    tipo: p.tipo,
    direccion: direccionParaElVecino(p.direccion),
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
          preguntar(interpolar(texto(ctx.catalogo, "pedido_activo_menu", MENU), valores(pedido)), opcionesDe(pedido)),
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
          case "pedido_ver": {
            // Con el botón de corregir: es acá, leyendo su pedido, donde se da
            // cuenta de que la dirección está mal.
            const detalle = interpolar(texto(ctx.catalogo, "pedido_activo_detalle", DETALLE), valores(pedido));
            return {
              tipo: "terminar",
              mensajes: [
                esCorregible(pedido)
                  ? preguntar(detalle, [opcionCorregirDireccion(pedido.id)])
                  : decir(detalle, "nada"),
              ],
            };
          }
          case "pedido_corregir":
            return { tipo: "cambiar_flujo", a: "corregir_direccion", datos: { pedido } };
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
                    motivo: `Tiene un pedido en curso: ${pedido.tipo} en ${direccionParaElVecino(pedido.direccion)}.`,
                  },
                },
              ],
            };
          default:
            // No eligió nada: el orquestador ya lo soltó antes de llegar acá
            // (`soloOpciones`). Esto queda por si se llama directo.
            return {
              tipo: "repetir",
              mensaje: preguntar("Elegí una de estas opciones:", opcionesDe(pedido)),
            };
        }
      },
    },
  },
};
