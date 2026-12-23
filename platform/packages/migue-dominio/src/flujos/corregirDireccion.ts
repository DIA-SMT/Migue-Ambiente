/**
 * Corregir la dirección de un retiro que ya está cargado.
 *
 * POR QUÉ EXISTE. El vecino que escribía mal su dirección no tenía cómo
 * arreglarla: hacía otro pedido, y al área le quedaban dos para la misma vereda,
 * uno con el camión yendo a la casa equivocada. Lo pidió el área (punto 17 de
 * las correcciones del 21/12/2026), y definió esto:
 *
 *   · Sólo el retiro no habitual, que es el trámite con zona y orden del día, y
 *     mientras el pedido siga En Proceso: hasta que pasa el camión.
 *   · Si la dirección nueva está en OTRA zona, se recalculan el día de la orden
 *     y el plazo, porque Norte y Sur tienen días y horarios distintos, y se le
 *     dice al vecino el día nuevo. En la misma zona no cambia nada.
 *   · La dirección nueva pasa por los mismos controles que la primera: por eso
 *     el paso es `resolverUbicacion`, y no una lectura propia.
 *
 * Tres casos que la regla no nombra, y qué se hace:
 *
 *   · NO SE SABE la zona de la dirección nueva (no está en el mapa y el vecino
 *     no pudo mandar la ubicación). El pedido queda en la orden que tenía:
 *     sacarlo lo dejaría en ninguna, y nadie lo retiraría. No se le promete el
 *     día, y en el panel se ve «sin verificar en el mapa».
 *   · El pedido NO TENÍA zona y ahora se sabe: entra en la orden de esa zona.
 *   · La dirección es de OTRO MUNICIPIO: el pedido queda con la que tenía.
 *
 * Cambia un pedido que ya existe, así que cancelar o no terminar no lo pierde,
 * y los mensajes lo tienen que decir (`siNoSeCompleta`). Quién puede corregir
 * qué pedido no se decide acá: el orquestador lo busca por el vecino que
 * escribe, y la escritura lo vuelve a exigir.
 */
import { leerTexto, textoConRespaldo } from "../datos/catalogo.ts";
import {
  direccionParaElVecino,
  parteEscrita,
  type MemoriaUbicacion,
  type Ubicacion,
} from "../reglas/ubicacion.ts";
import { direccionNuevaEn } from "../reglas/correccion.ts";
import { enLocal } from "../reglas/sla.ts";
import { diaLegible, fechaYHoraLegible } from "../reglas/zonas.ts";
import { interpolar, normalizar } from "../texto.ts";
import { decir, type MensajeEntrante, type MensajeSaliente } from "../mensajeria.ts";
import type { ResumenPedido } from "./pedidoActivo.ts";
import {
  aceptaUnNoSiFaltaElMapa,
  anotarLugar,
  aperturaPorElMapa,
  cargaEnZona,
  direccionParaUbicar,
  INTENTOS_DE_UBICACION,
  notaDeUbicacion,
  paraElMapa,
  resolverUbicacion,
  territorioDelLugar,
} from "./ubicacionEnFlujo.ts";
import type { Arranque, ContextoFlujo, DatosFlujo, DefinicionFlujo, Transicion } from "./tipos.ts";

interface DatosDeCorreccion extends DatosFlujo {
  readonly pedido: ResumenPedido;
  readonly memoriaUbicacion?: MemoriaUbicacion;
}

// Los respaldos de los textos de la 052, por si el deploy llega antes.
const PEDIR =
  "✏️ Tu pedido tiene esta dirección: {direccion}.\n\n¿Cuál es la correcta? Calle y altura, una esquina, o la ubicación de Google Maps.";
const CONFIRMACION = "✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion}{orden}";
const CONFIRMACION_ZONA =
  "✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion} está en {zona}.\n📋 Ahora tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.";
const SIN_CAMBIOS = "Tu pedido sigue en curso, con la dirección que tenía: {direccion}.";

function sinCambios(ctx: ContextoFlujo, pedido: ResumenPedido): MensajeSaliente {
  return decir(
    interpolar(textoConRespaldo(ctx.catalogo, "correccion_sin_cambios", SIN_CAMBIOS), {
      direccion: direccionParaElVecino(pedido.direccion),
    }),
    "nada",
  );
}

/** La que ya tiene, también si el pedido lleva al lado la ubicación que mandó. */
function esLaMisma(lugar: Pick<Ubicacion, "texto">, pedido: ResumenPedido): boolean {
  const nueva = normalizar(lugar.texto);
  return nueva === normalizar(pedido.direccion) || nueva === normalizar(parteEscrita(pedido.direccion));
}

/**
 * La dirección nueva, si la dijo al pedir la corrección: «puse mal la dirección,
 * es Lavalle 532». Si la que se lee es la que ya tiene —«no es Lavalle 523»—, no
 * se sabe cuál es la buena, y se pregunta.
 */
function dichaAlPedirlo(entrante: MensajeEntrante | null, pedido: ResumenPedido): Ubicacion | null {
  if (entrante === null || entrante.seleccion != null) return null;
  const leida = direccionNuevaEn(entrante.texto ?? "");
  return leida === null || esLaMisma(leida, pedido) ? null : leida;
}

/** Cambia la dirección y, si cambió de zona, el día de la orden y el plazo. */
function corregir(ctx: ContextoFlujo, pedido: ResumenPedido, lugar: Ubicacion): Transicion & { tipo: "terminar" } {
  if (esLaMisma(lugar, pedido)) return { tipo: "terminar", mensajes: [sinCambios(ctx, pedido)] };

  const territorio = territorioDelLugar(ctx, lugar);
  const zona = territorio.zona;
  const cambiaDeZona = zona !== null && zona.nombre !== pedido.zona;
  const carga = cambiaDeZona ? cargaEnZona(ctx, zona) : null;
  const direccion = lugar.legible;

  // El día se confirma sólo si se sabe que la zona es la misma y no pasó.
  const sigueElDia =
    zona !== null && !cambiaDeZona && pedido.diaCarga !== null && pedido.diaCarga >= enLocal(ctx.ahora).iso;

  const confirmacion =
    cambiaDeZona && carga !== null
      ? interpolar(textoConRespaldo(ctx.catalogo, "correccion_confirmacion_zona", CONFIRMACION_ZONA), {
          direccion,
          zona: zona.nombre,
          dia_carga: diaLegible(carga.dia),
          hora_sacar: zona.horaSacar ?? "la hora de siempre",
          vencimiento: fechaYHoraLegible(carga.vencimiento),
        })
      : interpolar(textoConRespaldo(ctx.catalogo, "correccion_confirmacion", CONFIRMACION), {
          direccion,
          orden: sigueElDia ? `\n📅 Sigue en la orden del ${diaLegible(pedido.diaCarga!)}.` : "",
        });

  return {
    tipo: "terminar",
    mensajes: [decir(confirmacion, "nada")],
    efectos: [
      {
        tipo: "corregir_direccion",
        ticketId: pedido.id,
        datos: {
          direccion: lugar.texto,
          anterior: pedido.direccion,
          punto: lugar.punto ?? null,
          sinVerificar: lugar.sinVerificar === true,
          barrio: territorio.barrio,
          distrito: territorio.distrito?.numero ?? null,
          zonaNueva: cambiaDeZona
            ? { zona: zona.nombre, diaCarga: carga?.dia ?? null, vencimiento: carga?.vencimiento ?? null }
            : null,
          nota: notaDeUbicacion(lugar),
        },
      },
    ],
  };
}

export const flujoCorregirDireccion: DefinicionFlujo = {
  nombre: "corregir_direccion",
  pasoInicial: "direccion",

  lugarParaElMapa: (paso, datos, entrante) =>
    paso === null
      ? paraElMapa(dichaAlPedirlo(entrante, (datos as DatosDeCorreccion).pedido))
      : direccionParaUbicar(datos, entrante),

  siNoSeCompleta: (ctx, datos) => sinCambios(ctx, (datos as DatosDeCorreccion).pedido),

  iniciar: (ctx, datos, entrante): Arranque => {
    const { pedido } = datos as DatosDeCorreccion;
    const leida = dichaAlPedirlo(entrante, pedido);
    // Una altura redonda o un lugar de otro municipio no se anotan: el paso la
    // pide y, si la repite, le explica por qué no sirve.
    const anotado = leida === null ? null : anotarLugar(ctx, leida, entrante!, undefined);
    if (anotado?.tipo === "lugar") return corregir(ctx, pedido, anotado.lugar);
    return {
      tipo: "en",
      paso: "direccion",
      ...(anotado === null ? {} : { datos: { memoriaUbicacion: anotado.memoria } }),
    };
  },

  pasos: {
    direccion: {
      abrir: (ctx, datos) => {
        const { pedido, memoriaUbicacion } = datos as DatosDeCorreccion;
        return (
          aperturaPorElMapa(ctx, memoriaUbicacion) ?? [
            decir(
              interpolar(textoConRespaldo(ctx.catalogo, "correccion_pedir_direccion", PEDIR), {
                direccion: direccionParaElVecino(pedido.direccion),
              }),
              "texto",
            ),
          ]
        );
      },
      maxIntentos: INTENTOS_DE_UBICACION,
      aceptaUnNo: aceptaUnNoSiFaltaElMapa,

      procesar: (ctx, datos, entrante): Transicion => {
        const { pedido, memoriaUbicacion } = datos as DatosDeCorreccion;
        const paso = resolverUbicacion(ctx, memoriaUbicacion, entrante);
        switch (paso.tipo) {
          case "ubicada":
            return corregir(ctx, pedido, paso.ubicacion);
          case "falta":
            return {
              tipo: "repetir",
              datos: { memoriaUbicacion: paso.memoria },
              mensaje: paso.mensaje,
              sinContar: paso.sinContar === true,
            };
          // Dice por qué no sirve, y que el pedido sigue en pie.
          case "fuera_de_la_ciudad":
            return { tipo: "terminar", mensajes: [paso.mensaje, sinCambios(ctx, pedido)] };
          // No sabe cuál es la dirección: lo ayuda una persona, y mientras tanto
          // el pedido queda como estaba.
          case "sin_salida":
            return {
              tipo: "terminar",
              mensajes: [sinCambios(ctx, pedido)],
              efectos: [
                {
                  tipo: "crear_alerta_asesor",
                  datos: {
                    telefono: entrante.telefono ?? null,
                    motivo: `Quiere corregir la dirección de su retiro (${pedido.direccion}) y no pudo indicar la nueva.`,
                  },
                },
              ],
            };
        }
      },
    },
  },
};
