/**
 * FLUJO A · Solicitud de retiro de residuos no habituales
 *
 * Sigue los pasos A1 a A5 de la Especificación Funcional MVP:
 * requisitos → foto (bloqueante) → tipificación y volumen → dirección → ticket.
 *
 * Dos cosas que la spec no dice y este flujo hace igual:
 *
 * 1. Pregunta tipo y cantidad JUNTOS, y acepta que vengan en el mismo mensaje.
 *    La spec ya lo plantea así en A3, y el QA del bot anterior era explícito:
 *    «da muchas vueltas y me vuelve a preguntar». Si el vecino escribió
 *    «8 bolsas de escombros», eso alcanza y no se le pregunta de nuevo.
 *
 * 2. La foto tiene techo de intentos. La spec dice «loop hasta recibir imagen»,
 *    pero un bucle sin salida deja atrapado a quien no puede sacar la foto.
 *
 * Y dos cosas que vienen del bot de WhatsApp que tenía el área (documento
 * «Reglas de respuesta del bot de Ambiente», diciembre de 2026):
 *
 * 3. Una cuarta opción, «Otro tipo de residuo»: hasta 1 m³ y nada que necesite
 *    equipamiento especial. Sin ella, quien tenía algo que no era escombro,
 *    poda ni mueble quedaba repreguntado entre tres opciones que no eran la
 *    suya. Sólo se ofrece si la fila `otro` está cargada en los límites.
 *
 * 4. Si se sabe dónde queda el lugar en el mapa, se dice la zona, el día en
 *    que el pedido entra en la orden y el plazo contado desde ese día (ver
 *    `reglas/zonas.ts`). La zona sale del punto o, sin punto, del barrio que
 *    nombró el vecino si cae entero en una zona (`territorioDelLugar`). Si no
 *    se sabe —una esquina, un pin impreciso, una dirección que el mapa no
 *    encontró en un barrio que cruza el borde— se confirma como antes, con los
 *    días de todas las zonas: mejor eso que adivinar la zona de alguien.
 *
 * 5. La foto se compara con lo declarado (diciembre de 2026). La visión estima
 *    cuánto se ve y si está embolsado o suelto; al cerrar, si no coincide con
 *    lo que dijo el vecino, el ticket sale marcado para el área
 *    (`reglas/fotoYDeclarado.ts`). Marca, no rechaza: la conversación no
 *    cambia, porque la estimación es de un modelo y qué hacer con un pedido
 *    que no coincide lo tiene que decidir el área.
 *
 * LO QUE YA DIJO NO SE VUELVE A PREGUNTAR. Al probarlo (diciembre de 2026),
 * «quiero que retiren 4 bolsas de escombros de Lamadrid 550» recibía, después
 * de la foto, la pregunta del tipo y la cantidad y después la de la dirección.
 * Ahora el mensaje con que lo pide cuenta para el tipo y la cantidad, y el
 * lugar se anota en cuanto aparece —al pedirlo, en el epígrafe de la foto,
 * junto con la cantidad—. La foto se pide igual: es el único requisito que no
 * se puede adelantar por escrito. Antes de la pregunta de la dirección, el
 * lugar se lee con `ubicacionEnUnRelato`: en un pedido de retiro se enumeran
 * cosas, y «ropero y cama» tiene la forma de una esquina.
 */
import { interpretarCantidad } from "../reglas/cantidad.ts";
import { diferenciaConLaFoto } from "../reglas/fotoYDeclarado.ts";
import { ubicacionEnUnRelato, type MemoriaUbicacion } from "../reglas/ubicacion.ts";
import {
  alertaSinUbicacion,
  cargaEnZona,
  conPuntoSiSirve,
  INTENTOS_DE_UBICACION,
  lugarParaElMapa,
  mensajeSinSalida,
  notaDeUbicacion,
  resolverUbicacion,
  territorioDelLugar,
  territorioParaElTicket,
} from "./ubicacionEnFlujo.ts";
import {
  detectarCategoria,
  limiteDe,
  preguntaParaPrecisar,
  validarVolumen,
  type Categoria,
} from "../reglas/volumen.ts";
import { calcularVencimiento, describirPlazo, formatearFechaLocal } from "../reglas/sla.ts";
import { diaLegible, fechaYHoraLegible } from "../reglas/zonas.ts";
import type { Ubicacion } from "../reglas/ubicacion.ts";
import { configSla, describirPuntosVerdes, leerConfig, leerTexto, tieneTexto } from "../datos/catalogo.ts";
import { interpolar, sinPuntoFinal } from "../texto.ts";
import { decir, preguntar, textoEfectivo, tieneImagen } from "../mensajeria.ts";
import type {
  CantidadVista,
  CategoriaFoto,
  EstadoVeredicto,
  MensajeEntrante,
  MensajeSaliente,
  Embolsado,
} from "../mensajeria.ts";
import type { Arranque, ContextoFlujo, DatosFlujo, DefinicionFlujo, Transicion } from "./tipos.ts";

/** Lo que el flujo va acumulando. Guardado en Redis entre mensajes. */
interface DatosRetiro extends DatosFlujo {
  readonly fotoReferencia?: string;
  /** Todo lo que el vecino escribió, turno a turno. */
  readonly texto?: string;
  readonly categoria?: Categoria;
  readonly cantidadValor?: number;
  readonly cantidadUnidad?: string;
  readonly excedeLimite?: boolean;
  readonly retiroParcial?: boolean;
  /** Lo que la visión dijo de la foto aceptada. Va al ticket. */
  readonly fotoVeredicto?: EstadoVeredicto;
  readonly fotoCategoria?: CategoriaFoto | null;
  readonly fotoDetalle?: string | null;
  /** Cuánto se ve en la foto y cómo está, según la visión. Para comparar al cerrar. */
  readonly fotoCantidad?: CantidadVista | null;
  readonly fotoEmbolsado?: Embolsado | null;
  /** Ya se le pidió otra foto una vez: la próxima se acepta y se marca. */
  readonly fotoObjetada?: boolean;
  /** La mitad de una dirección, o que ya se le explicó cómo mandar el pin. */
  readonly memoriaUbicacion?: MemoriaUbicacion;
  /** El lugar, si lo dijo antes de que se le pregunte. Con él no se pregunta. */
  readonly lugar?: Lugar;
}

function leer(datos: DatosFlujo): DatosRetiro {
  return datos as DatosRetiro;
}

/**
 * Opciones de tipificación. Se repiten en dos lugares, así que van una vez.
 *
 * Los nombres y los ejemplos son los del área (correcciones del 21/12/2026):
 * con «Escombros / material de construcción» el vecino no sabía qué entraba
 * en cada una. La etiqueta va corta —WhatsApp corta el título de una fila en
 * 24 caracteres— y los ejemplos van en `descripcion`.
 */
const OPCIONES_BASE = [
  { id: "escombros", etiqueta: "Escombros", descripcion: "Restos de obra, ladrillos, cerámicos, tierra" },
  { id: "poda", etiqueta: "Poda o residuos verdes", descripcion: "Ramas, hojas, pasto" },
  {
    id: "voluminosos",
    etiqueta: "Muebles y artefactos",
    descripcion: "Muebles, electrodomésticos o colchones",
  },
] as const;

const OPCION_OTRO = { id: "otro", etiqueta: "Otro tipo de residuo" } as const;

const CATEGORIAS: readonly Categoria[] = ["escombros", "poda", "voluminosos", "otro"];

/**
 * «Otro» se ofrece sólo si su límite está cargado y activo. Ofrecerlo sin
 * límite llevaría al vecino a «ese tipo de residuo no se gestiona por este
 * canal» después de haberlo elegido de una lista nuestra.
 */
function opcionesCategoria(ctx: ContextoFlujo) {
  return limiteDe("otro", ctx.catalogo.limitesVolumen) === null
    ? OPCIONES_BASE
    : [...OPCIONES_BASE, OPCION_OTRO];
}

/** Respaldo de `retiro_otro_aviso`, por si el deploy llega antes que la 045. */
const AVISO_OTRO =
  "Para «otro tipo de residuo» el retiro gratuito es de hasta 1 m³, y no incluye lo que necesite equipamiento especial para cargarlo.";

/** Respaldo de `retiro_confirmacion_zona`. */
const CONFIRMACION_CON_ZONA =
  "✅ Solicitud registrada.\n\n📍 {direccion} está en {zona}.\n📋 Tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.\n\nCuando pase el servicio, escribime «listo» ✅";

// ---------------------------------------------------------------------------
// Definición
// ---------------------------------------------------------------------------

/** Dónde es, con lo que hace falta para la confirmación y el ticket. */
type Lugar = Pick<Ubicacion, "texto" | "legible" | "aproximada" | "punto">;

/**
 * El lugar que trae este turno, dicho antes de la pregunta de la dirección, si
 * es nuevo: el primero, o uno distinto, que corrige al anterior.
 */
function lugarAdelantado(d: DatosRetiro, entrante: MensajeEntrante): Lugar | null {
  const leida = ubicacionEnUnRelato({ texto: textoEfectivo(entrante), media: entrante.media ?? null });
  if (leida === null || leida.texto === d.lugar?.texto) return null;
  // Una altura redonda o un lugar de otro municipio no se anotan: el paso de
  // la dirección lo va a pedir y, si lo repite, le explica por qué.
  return conPuntoSiSirve(leida, entrante);
}

/** «Anoté el lugar: …», para que sepa que no se lo van a volver a pedir. */
function ecoDelLugar(lugar: Lugar | null): MensajeSaliente[] {
  return lugar === null ? [] : [decir(`Anoté el lugar: ${lugar.legible}.`, "nada")];
}

/**
 * Después de la foto: si lo que ya contó alcanza para el tipo y la cantidad, no
 * se le pregunta. Se pasa lo acumulado por el mismo procesador del paso
 * `residuo`, con un turno vacío, así que no hay una lectura nueva que pueda
 * equivocarse distinto. Si sabe el tipo pero falta la cantidad, se le pregunta
 * sólo eso, en el paso `cantidad`; si no sabe ni el tipo, se abre `residuo`.
 */
function despuesDeLaFoto(
  ctx: ContextoFlujo,
  d: DatosRetiro,
  nuevos: DatosRetiro,
  entrante: MensajeEntrante,
  eco: MensajeSaliente[],
): Transicion {
  const aResiduo: Transicion = { tipo: "avanzar", a: "residuo", datos: nuevos, mensajes: eco };
  if (!d.texto) return aResiduo;
  const t = flujoRetiroNoHabitual.pasos["residuo"]!.procesar(ctx, d, {
    ...entrante,
    texto: null,
    media: null,
    seleccion: null,
  });
  switch (t.tipo) {
    case "repetir":
      return leer(t.datos ?? {}).categoria
        ? { tipo: "avanzar", a: "cantidad", datos: { ...nuevos, ...t.datos }, mensajes: [...eco, t.mensaje] }
        : aResiduo;
    case "avanzar":
      return { ...t, datos: { ...nuevos, ...t.datos }, mensajes: [...eco, ...(t.mensajes ?? [])] };
    case "terminar":
    case "abandonar":
      return { ...t, mensajes: [...eco, ...t.mensajes] };
    default:
      return aResiduo;
  }
}

/** El ticket del pedido, con todo lo que se juntó. */
function cerrarRetiro(
  ctx: ContextoFlujo,
  d: DatosRetiro,
  lugar: Lugar | null,
  nota: string | null = null,
): Transicion {
  const sla = configSla(ctx.catalogo);
  const direccion = lugar?.texto ?? "";
  const legible = lugar?.legible ?? "";
  const empresa = leerConfig(ctx.catalogo, "empresa_recoleccion", "la empresa");

  // Con zona y día de carga, la confirmación dice qué día y hasta cuándo. Sin
  // eso, la de siempre: el plazo desde ahora y los días de todas las zonas.
  const territorio = territorioDelLugar(ctx, lugar);
  const zona = territorio.zona;
  const carga = zona === null ? null : cargaEnZona(ctx, zona);
  const vencimiento = carga?.vencimiento ?? calcularVencimiento(ctx.ahora, sla);

  // Lo que se ve en la foto contra lo declarado. Con el límite de hoy, como
  // el resto del pedido: si mañana cambia el límite, la marca de este pedido
  // sigue diciendo lo que valía cuando se registró.
  const noCoincide = diferenciaConLaFoto({
    categoria: d.categoria ?? null,
    declaradoValor: d.cantidadValor ?? null,
    declaradoUnidad: d.cantidadUnidad ?? null,
    excedeLimite: d.excedeLimite ?? false,
    vista: d.fotoCantidad ?? null,
    embolsado: d.fotoEmbolsado ?? null,
    limite: d.categoria ? limiteDe(d.categoria, ctx.catalogo.limitesVolumen) : null,
  });

  const confirmacion =
    zona !== null && carga !== null
      ? interpolar(
          tieneTexto(ctx.catalogo, "retiro_confirmacion_zona")
            ? leerTexto(ctx.catalogo, "retiro_confirmacion_zona")
            : CONFIRMACION_CON_ZONA,
          {
            direccion: legible,
            zona: zona.nombre,
            dia_carga: diaLegible(carga.dia),
            hora_sacar: zona.horaSacar ?? "la hora de siempre",
            vencimiento: fechaYHoraLegible(carga.vencimiento),
            plazo: describirPlazo(sla),
            empresa,
          },
        )
      : interpolar(leerTexto(ctx.catalogo, "retiro_confirmacion"), {
          plazo: describirPlazo(sla),
          vencimiento: formatearFechaLocal(vencimiento),
          empresa,
          direccion: legible,
        });

  return {
    tipo: "terminar",
    mensajes: [decir(confirmacion, "nada")],
    efectos: [
      {
        tipo: "crear_ticket",
        datos: {
          tipo: "Pedido No Habitual",
          direccion,
          tipoResiduo: d.categoria ?? null,
          cantidadValor: d.cantidadValor ?? null,
          cantidadUnidad: d.cantidadUnidad ?? null,
          excedeLimite: d.excedeLimite ?? false,
          retiroParcial: d.retiroParcial ?? false,
          fotoReferencia: d.fotoReferencia ?? null,
          diasSinServicio: null,
          vencimiento,
          derivadoA: null,
          // Si hubo foto pero el veredicto se perdió (estado viejo en Redis de
          // antes del deploy), «no_evaluada» es la verdad: nadie la miró.
          fotoVeredicto: d.fotoVeredicto ?? (d.fotoReferencia ? "no_evaluada" : null),
          fotoCategoria: d.fotoCategoria ?? null,
          fotoDetalle: d.fotoDetalle ?? null,
          fotoCantidad: d.fotoCantidad ?? null,
          fotoEmbolsado: d.fotoEmbolsado ?? null,
          fotoNoCoincide: noCoincide,
          notas: nota,
          ...territorioParaElTicket(territorio),
          punto: lugar?.punto ?? null,
          diaCarga: carga?.dia ?? null,
        },
      },
      // La descarga se encola DESPUÉS del ticket y en el mismo array a
      // propósito: `aplicarEfectos` corre en serie, así el trabajo nace con la
      // fila ya insertada y `registrarMediaGuardada` la encuentra. Es el mismo
      // patrón del reclamo. El file_id aguanta sin problema los minutos que
      // separan la foto del cierre.
      ...(d.fotoReferencia
        ? [
            {
              tipo: "guardar_media",
              referencia: d.fotoReferencia,
              proposito: "retiro_no_habitual",
            } as const,
          ]
        : []),
    ],
  };
}

export const flujoRetiroNoHabitual: DefinicionFlujo = {
  nombre: "retiro_no_habitual",
  pasoInicial: "foto",
  lugarParaElMapa,

  /**
   * Lo que escribió al pedirlo cuenta: para el tipo y la cantidad, que se leen
   * de todo lo acumulado, y para el lugar. La foto se pide igual.
   */
  iniciar: (_ctx, datos, entrante): Arranque => {
    if (entrante === null || entrante.seleccion != null) return { tipo: "en", paso: "foto" };
    const texto = textoEfectivo(entrante);
    const lugar = lugarAdelantado(leer(datos), entrante);
    return { tipo: "en", paso: "foto", datos: { ...(texto ? { texto } : {}), ...(lugar ? { lugar } : {}) } };
  },

  pasos: {
    // -----------------------------------------------------------------------
    foto: {
      abrir: (ctx, datos) => [
        decir(leerTexto(ctx.catalogo, "retiro_requisitos"), "nada"),
        // Si ya dijo dónde, se le confirma entre los requisitos —que piden la
        // dirección— y el pedido de la foto.
        ...ecoDelLugar(leer(datos).lugar ?? null),
        decir(leerTexto(ctx.catalogo, "retiro_pedir_foto"), "imagen"),
      ],
      maxIntentos: 4,
      procesar: (ctx, datos, entrante): Transicion => {
        // EL EPÍGRAFE NO SE TIRA. Este paso recibía `_datos` y descartaba todo
        // lo que el vecino escribiera. En Telegram mandar la foto con el texto
        // encima es el caso NORMAL, no el raro: «Lamadrid 50, son 4 bolsas» iba
        // en el epígrafe, se perdía entero, y el bot volvía a preguntar las dos
        // cosas que el vecino acababa de escribir.
        const acumulado = [leer(datos).texto, textoEfectivo(entrante)]
          .filter(Boolean)
          .join(" · ");
        // Lo mismo con el lugar: el epígrafe, o el enlace que manda mientras se
        // le pide la foto, ya dicen dónde.
        const lugar = lugarAdelantado(leer(datos), entrante);
        const conLugar = lugar ? { lugar } : {};

        if (!tieneImagen(entrante)) {
          const faltante = leerTexto(ctx.catalogo, "retiro_foto_faltante");
          return {
            tipo: "repetir",
            datos: { texto: acumulado, ...conLugar },
            mensaje: decir(lugar ? `Anoté el lugar: ${lugar.legible}. ${faltante}` : faltante, "imagen"),
          };
        }

        const referencia = entrante.media!.referencia;
        const v = entrante.media!.veredicto ?? null;

        // UX decidida con el área: si la visión dice que la foto NO muestra
        // residuos, se pide otra UNA vez; a la segunda se acepta y el ticket
        // queda marcado. «dudosa» y «no_evaluada» avanzan siempre — el costo de
        // equivocarse no es simétrico: repreguntar de más echa a un vecino con
        // un pedido legítimo, marcar de más le suma un chip al panel.
        // Vaciar `retiro_foto_no_corresponde` desde el panel apaga la repregunta.
        if (
          v?.veredicto === "no_corresponde" &&
          leer(datos).fotoObjetada !== true &&
          tieneTexto(ctx.catalogo, "retiro_foto_no_corresponde")
        ) {
          return {
            tipo: "repetir",
            datos: { texto: acumulado, fotoObjetada: true, ...conLugar },
            mensaje: decir(
              interpolar(leerTexto(ctx.catalogo, "retiro_foto_no_corresponde"), {
                detalle: sinPuntoFinal(v.detalle) ?? "no llego a distinguir residuos en la imagen",
              }),
              "imagen",
            ),
          };
        }

        // La descarga NO se encola acá: va junto al ticket, en el cierre.
        // Encolarla en este turno creaba una carrera — el worker guardaba la
        // foto antes de que el ticket existiera, `registrarMediaGuardada`
        // actualizaba cero filas y `photo_url` quedaba null para siempre.
        const nuevos: DatosRetiro = {
          fotoReferencia: referencia,
          texto: acumulado,
          fotoVeredicto: v?.veredicto ?? "no_evaluada",
          fotoCategoria: v?.categoria ?? null,
          fotoDetalle: v?.detalle ?? null,
          fotoCantidad: v?.cantidad ?? null,
          fotoEmbolsado: v?.embolsado ?? null,
          ...conLugar,
        };
        return despuesDeLaFoto(ctx, { ...leer(datos), ...nuevos }, nuevos, entrante, ecoDelLugar(lugar));
      },
    },

    // -----------------------------------------------------------------------
    residuo: {
      abrir: (ctx) => [
        preguntar(leerTexto(ctx.catalogo, "retiro_pedir_tipo"), opcionesCategoria(ctx)),
      ],

      procesar: (ctx, datos, entrante): Transicion => {
        const previo = leer(datos);
        const textoTurno = textoEfectivo(entrante);
        // Se mira TODO lo dicho, no sólo este turno: el epígrafe de la foto
        // cuenta igual que un mensaje suelto.
        const texto = [previo.texto, textoTurno].filter(Boolean).join(" · ");
        const limites = ctx.catalogo.limitesVolumen;

        // La categoría puede venir de un botón, del texto, o de un turno previo.
        const elegida = CATEGORIAS.includes(entrante.seleccion as Categoria)
          ? (entrante.seleccion as Categoria)
          : null;
        const categoria = previo.categoria ?? elegida ?? detectarCategoria(texto, limites);
        // ¿Este turno dice dónde? Pasa cuando el vecino manda la foto con todo
        // escrito en el epígrafe: el paso anterior consume el epígrafe y este
        // turno es el domicilio. O cuando escribe «4 bolsas, en Lamadrid 550».
        // Se guarda aunque todavía haya que repreguntar el tipo o la cantidad.
        const lugarDelTurno = lugarAdelantado(previo, entrante);
        const lugar: Lugar | null = lugarDelTurno ?? previo.lugar ?? null;
        const conLugar = lugarDelTurno ? { lugar: lugarDelTurno } : {};
        // El aviso de «otro» va UNA vez, en el turno en que lo eligió: dice el
        // límite y lo que no entra, antes de preguntarle cuánto tiene.
        const avisos =
          elegida === "otro" && previo.categoria !== "otro"
            ? [
                decir(
                  tieneTexto(ctx.catalogo, "retiro_otro_aviso")
                    ? leerTexto(ctx.catalogo, "retiro_otro_aviso")
                    : AVISO_OTRO,
                  "nada",
                ),
              ]
            : [];

        if (categoria === null) {
          return {
            tipo: "repetir",
            // Se conserva lo acumulado. Es la rama simétrica de la de
            // `precisar`, que ya guardaba la categoría: sin esto, «8 bolsas» se
            // perdía mientras se aclaraba de qué eran.
            datos: { texto, ...conLugar },
            mensaje: preguntar(
              "No me quedó claro de qué tipo de residuo se trata. ¿Cuál de estos es?",
              opcionesCategoria(ctx),
            ),
          };
        }

        const limite = limiteDe(categoria, limites);
        if (limite === null) {
          // La categoría existe pero su límite está desactivado en el panel.
          return {
            tipo: "abandonar",
            motivo: `sin_limite_configurado:${categoria}`,
            mensajes: [
              decir(
                "Ese tipo de residuo no se está gestionando por este canal en este momento. " +
                  "Un agente de Ambiente puede orientarte mejor.",
                "nada",
              ),
            ],
          };
        }

        // QUÉ CANTIDAD GANA, en tres escalones. Acumular texto y quedarse con
        // cualquier número es peligroso en las dos direcciones:
        //
        //   · A ciegas con lo acumulado, «no sé cuántas bolsas» seguía ganando
        //     después de que el vecino dijera «8».
        //   · A ciegas con el turno, «Lamadrid 50» —que es la ALTURA— pisaba las
        //     «4 bolsas» del epígrafe y el pedido pasaba a ser de 50 bolsas.
        //
        // Una cantidad CON unidad es un dato; un número suelto es un candidato.
        // Así el vecino puede corregirse («en realidad son 8 bolsas») sin que
        // una dirección se disfrace de cantidad.
        const delTurno = interpretarCantidad(textoTurno);
        const deTodo = interpretarCantidad(texto);
        const cantidad =
          delTurno.valor !== null && delTurno.unidad !== null
            ? delTurno
            : deTodo.valor !== null && deTodo.unidad !== null
              ? deTodo
              : delTurno;
        const resultado = validarVolumen(cantidad, limite);

        if (resultado.tipo === "precisar") {
          return {
            tipo: "repetir",
            // Se guarda la categoría aunque no podamos avanzar: sin esto, el
            // «8 bolsas» del turno siguiente llegaría sin saber de qué son.
            datos: { categoria, texto, ...conLugar },
            // `repetir` lleva un solo mensaje: el aviso de «otro» va adelante,
            // en el mismo globo.
            mensaje: decir(
              [...avisos.map((a) => a.texto), preguntaParaPrecisar(resultado)].join("\n\n"),
              "texto",
            ),
          };
        }

        const comunes = {
          categoria,
          cantidadValor: resultado.valorEvaluado,
          cantidadUnidad: resultado.unidadEvaluada,
        };

        // Si ya se sabe dónde, se registra sin preguntar la dirección: el bot no
        // le pide lo que acaba de escribir.
        const conAvisos = (t: Transicion): Transicion =>
          avisos.length > 0 && (t.tipo === "terminar" || t.tipo === "abandonar")
            ? { ...t, mensajes: [...avisos, ...t.mensajes] }
            : avisos.length > 0 && t.tipo === "avanzar"
              ? { ...t, mensajes: [...avisos, ...(t.mensajes ?? [])] }
              : t;

        if (resultado.tipo === "dentro") {
          const conDatos = { ...previo, ...comunes, excedeLimite: false, retiroParcial: false };
          return conAvisos(
            lugar !== null
              ? cerrarRetiro(ctx, conDatos, lugar, notaDeUbicacion(lugar))
              : {
                  tipo: "avanzar",
                  a: "direccion",
                  datos: { ...comunes, excedeLimite: false, retiroParcial: false },
                },
          );
        }

        // Excede. Qué hacer lo decide la tabla, no el código: la spec dice
        // retiro parcial con ticket, un borrador dice derivar sin ticket.
        if (resultado.accion === "derivar_sin_ticket") {
          return conAvisos({
            tipo: "abandonar",
            motivo: "excede_limite_derivado",
            mensajes: [
              decir(resultado.texto, "nada"),
              decir(
                `Podés acercarlo a un Punto Verde:\n${describirPuntosVerdes(ctx.catalogo)}`,
                "nada",
              ),
            ],
          });
        }

        const conExceso = { ...previo, ...comunes, excedeLimite: true, retiroParcial: true };
        if (lugar !== null) {
          const cierre = cerrarRetiro(ctx, conExceso, lugar, notaDeUbicacion(lugar));
          return conAvisos(
            cierre.tipo === "terminar"
              ? { ...cierre, mensajes: [decir(resultado.texto, "nada"), ...cierre.mensajes] }
              : cierre,
          );
        }

        return conAvisos({
          tipo: "avanzar",
          a: "direccion",
          datos: { ...comunes, excedeLimite: true, retiroParcial: true },
          mensajes: [decir(resultado.texto, "nada")],
        });
      },
    },

    // El mismo procesador que `residuo`, sin apertura: se llega acá desde la
    // foto cuando ya se sabe el tipo y falta la cantidad, con la pregunta por la
    // cantidad ya hecha.
    cantidad: {
      procesar: (ctx, datos, entrante) => flujoRetiroNoHabitual.pasos["residuo"]!.procesar(ctx, datos, entrante),
    },

    // -----------------------------------------------------------------------
    direccion: {
      abrir: (ctx) => [decir(leerTexto(ctx.catalogo, "retiro_pedir_direccion"), "texto")],

      maxIntentos: INTENTOS_DE_UBICACION,

      procesar: (ctx, datos, entrante): Transicion => {
        const d = leer(datos);
        const paso = resolverUbicacion(ctx, d.memoriaUbicacion, entrante);

        if (paso.tipo === "falta") {
          return { tipo: "repetir", datos: { memoriaUbicacion: paso.memoria }, mensaje: paso.mensaje };
        }

        // Otro municipio: no se carga (punto 13 de las correcciones del área).
        if (paso.tipo === "fuera_de_la_ciudad") {
          return { tipo: "abandonar", motivo: "fuera_de_la_ciudad", mensajes: [paso.mensaje] };
        }
        if (paso.tipo === "sin_salida") {
          // Se registra igual —la foto y la cantidad ya están— y una persona lo
          // contacta para saber dónde. Sin la confirmación: no hay a dónde
          // prometerle que vaya el camión.
          const cierre = cerrarRetiro(ctx, d, null, notaDeUbicacion(null));
          return cierre.tipo === "terminar"
            ? {
                ...cierre,
                mensajes: [mensajeSinSalida(ctx)],
                efectos: [...(cierre.efectos ?? []), alertaSinUbicacion(entrante, paso.memoria, "retiro no habitual")],
              }
            : cierre;
        }

        return cerrarRetiro(ctx, d, paso.ubicacion, notaDeUbicacion(paso.ubicacion));
      },
    },
  },
};
