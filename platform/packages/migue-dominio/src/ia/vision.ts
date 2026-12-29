/**
 * Verificación de fotos con un modelo de visión.
 *
 * Mira la foto que mandó el vecino y dice si muestra residuos que el área
 * pueda gestionar, de qué categoría son, y una frase de qué se ve. El flujo
 * usa eso para repreguntar una vez si la foto claramente no corresponde, y el
 * ticket lo guarda para que el panel lo muestre junto a la foto.
 *
 * Dos reglas que no se negocian:
 *
 *   1. NUNCA bloquea. Cualquier fallo —timeout, JSON roto, modelo apagado,
 *      imagen gigante— devuelve `no_evaluada` y el trámite sigue como si la
 *      visión no existiera.
 *   2. NUNCA miente «valida». El bot que tenía el área aprobaba cualquier foto
 *      cuando su modelo se caía; acá el fallo se registra como lo que es.
 *
 * La taxonomía y los criterios de desambiguación vienen del relevamiento del
 * bot propio de Ambiente: los escribió gente que clasifica esto todos los días.
 *
 * EN EL RETIRO, ADEMÁS, CUÁNTO Y CÓMO (diciembre de 2026). El área vio pasar
 * «bolsitas» que en la foto eran cincuenta, y escombro suelto declarado como
 * embolsado. A la MISMA llamada se le piden dos datos más —la cantidad que se
 * ve y si está embolsado o suelto—: son unos tokens de salida más, no otra
 * llamada. Son una estimación, así que no cambian la conversación: el
 * retiro los compara con lo declarado y, si no coinciden, el pedido sale
 * marcado en el panel (`reglas/fotoYDeclarado.ts`). Un dato que llega mal se
 * descarta solo; nunca tira el veredicto.
 */
import { chat, parsearJson, type MensajeChat } from "./cliente.ts";
import { leerConfig, type Catalogo } from "../datos/catalogo.ts";
import { recortar } from "../texto.ts";
import type {
  CantidadVista,
  CategoriaFoto,
  EstadoVeredicto,
  Embolsado,
  VeredictoFoto,
} from "../mensajeria.ts";

export const VEREDICTO_NO_EVALUADO: VeredictoFoto = {
  veredicto: "no_evaluada",
  categoria: null,
  detalle: null,
};

export interface ImagenParaEvaluar {
  readonly datos: Uint8Array;
  readonly mime: string;
}

/** Los trámites que miran la foto. */
export type FlujoConVision = "retiro_no_habitual" | "reclamo_recoleccion" | "reclamo_basural" | "reclamo_arrojo";

export interface ContextoVision {
  readonly flujo: FlujoConVision;
  /**
   * El paso en que llegó la foto. Sólo lo mira el reclamo por arrojo, que pide
   * cosas distintas según sea `foto_vehiculo` (la patente) o `foto_persona`.
   */
  readonly paso?: string;
}

/**
 * Techo de tamaño. Una foto comprimida de Telegram pesa 100-500 KB; algo por
 * encima de esto es un documento sin comprimir, y el base64 lo infla un 33%
 * más. Antes que armar un cuerpo de 12 MB, se deja sin evaluar.
 */
const MAX_BYTES = 8 * 1024 * 1024;

const CATEGORIAS: readonly CategoriaFoto[] = [
  "basural",
  "volcadero",
  "rnh",
  "barrido",
  "limpieza_cestos",
  "otros",
];

/**
 * El criterio del reclamo por arrojo, que es otro: no se juzga si hay residuos
 * sino si la foto sirve para identificar a quién los tiró. Es el criterio
 * estricto del bot de WhatsApp del área: un vehículo sin patente legible no
 * alcanza. El veredicto lo lee `reclamoArrojo.ts`, que pide otra foto UNA vez, y
 * desde la 053 decide si es un reclamo o un «aviso sin evidencia clara»: sólo
 * «valida» es un reclamo. Por eso la foto de un basural sin nadie, que el área
 * vio pasar en su prueba, tiene que salir «dudosa» aunque se vea muy bien.
 */
function instruccionesDeArrojo(paso: string | undefined): string {
  const vehiculo = paso === "foto_vehiculo";
  return [
    "Sos el verificador de fotos del bot de la Secretaría de Ambiente de la",
    "Municipalidad de San Miguel de Tucumán. Un vecino denuncia a",
    vehiculo ? "un VEHÍCULO que tiró basura" : "una PERSONA que tiró basura",
    "en la vía pública y manda UNA foto como prueba. Decís si la foto sirve para",
    "identificarlo. Devolvés SOLO JSON:",
    '{"veredicto": "valida"|"dudosa"|"no_corresponde", "categoria": "basural"|"volcadero"|"rnh"|"barrido"|"limpieza_cestos"|"otros"|null, "detalle": "..."}',
    "",
    "Veredicto:",
    ...(vehiculo
      ? [
          '- "valida": se ve un vehículo y su patente se puede leer.',
          '- "dudosa": se ve un vehículo pero la patente no se lee (lejos, borrosa,',
          "  tapada, de costado).",
          '- "no_corresponde": no hay ningún vehículo en la foto.',
        ]
      : [
          '- "valida": se ve a una persona tirando o dejando residuos, o se distingue',
          "  de qué casa, negocio u obra salieron.",
          '- "dudosa": se ve basura, un basural o una calle, pero no a quién la tiró ni',
          "  de dónde salió. Que haya casas de fondo no alcanza: se tiene que notar de",
          "  cuál salió.",
          '- "no_corresponde": no tiene que ver (pies, el piso, una selfie, una',
          "  captura de pantalla, algo borroso donde no se distingue nada).",
        ]),
    "",
    "Reglas:",
    "- categoria: la de los residuos si se ven, con las categorías de siempre",
    "  (basural, volcadero, rnh, barrido, limpieza_cestos, otros); null si no se ven.",
    "- detalle: UNA frase corta en español rioplatense que diga qué se ve,",
    "  empezando en minúscula (va dentro de otra oración). La lee el equipo del",
    "  área y, si la foto no sirve, el vecino. Si se lee la patente, escribila.",
    "  No describas la cara ni el cuerpo de nadie.",
    '- Ante la duda, "dudosa". No inventes lo que no se distingue.',
  ].join("\n");
}

/** Exportada para poder probar el contenido del prompt sin red. */
export function instruccionesDeVision(contexto: ContextoVision): string {
  if (contexto.flujo === "reclamo_arrojo") return instruccionesDeArrojo(contexto.paso);
  const tramite =
    contexto.flujo === "retiro_no_habitual"
      ? "una solicitud de retiro de residuos no habituales"
      : contexto.flujo === "reclamo_basural"
        ? "un aviso de basural o volcadero en la vía pública"
        : "un reclamo por falta de recolección";

  const esRetiro = contexto.flujo === "retiro_no_habitual";

  return [
    "Sos el verificador de fotos del bot de la Secretaría de Ambiente de la",
    "Municipalidad de San Miguel de Tucumán. Un vecino mandó UNA foto dentro de",
    `${tramite}. Decís si la foto muestra residuos que el área pueda gestionar`,
    "y de qué categoría son. Devolvés SOLO JSON:",
    esRetiro
      ? '{"veredicto": "valida"|"dudosa"|"no_corresponde", "categoria": "basural"|"volcadero"|"rnh"|"barrido"|"limpieza_cestos"|"otros"|null, "detalle": "...", "cantidad": {"valor": número, "unidad": "bolsas"|"m3"|"unidades"}|null, "embolsado": "embolsado"|"suelto"|"mixto"|null}'
      : '{"veredicto": "valida"|"dudosa"|"no_corresponde", "categoria": "basural"|"volcadero"|"rnh"|"barrido"|"limpieza_cestos"|"otros"|null, "detalle": "..."}',
    "",
    "Categorías (elegí la que MEJOR describe lo que se ve):",
    "",
    "basural         bolsas de residuos domiciliarios ACUMULADAS, claramente de",
    "                varias casas, en la vía pública o un terreno.",
    "volcadero       escombros o materiales masivos (tierra, cascotes, restos de",
    "                obra, chatarra grande) tirados en un espacio abierto, SIN",
    "                bolsas domiciliarias.",
    "rnh             retiro no habitual: POCOS ítems de UNA sola casa, frente a",
    "                una vivienda. Escombros embolsados, ramas de poda, un",
    "                mueble, un colchón, un electrodoméstico.",
    "barrido         suciedad DISPERSA sobre calle o vereda: hojas, tierra,",
    "                papeles sueltos. No hay volumen para retirar; hay que barrer.",
    "limpieza_cestos cesto público o contenedor DESBORDADO, con residuos alrededor.",
    "otros           se ven residuos pero no encajan en ninguna de las anteriores.",
    "",
    "Cómo desambiguar:",
    "- La ESCALA separa rnh de basural/volcadero: pocos ítems frente a una",
    "  vivienda es rnh; una acumulación de varias fuentes es basural (si domina",
    "  la bolsa domiciliaria) o volcadero (si es material masivo sin bolsas).",
    "- Suciedad sin volumen es barrido, no basural.",
    "",
    "Veredicto:",
    '- "valida": se ven residuos con claridad.',
    '- "dudosa": parece haber residuos pero la foto no alcanza para asegurarlo',
    "  (oscura, lejana, borrosa, encuadre parcial).",
    '- "no_corresponde": la foto NO muestra residuos: una persona, un documento,',
    "  una captura de pantalla, un paisaje, un interior sin residuos.",
    "",
    "Reglas:",
    "- detalle: UNA frase corta en español rioplatense que describa qué se ve.",
    "  La lee el equipo del área, y si el veredicto es no_corresponde también se",
    "  le muestra al vecino para pedirle otra foto — escribila para eso,",
    "  empezando en minúscula (va dentro de otra oración). Obligatoria siempre.",
    "- categoria va en null sólo si el veredicto es no_corresponde.",
    '- Ante la duda, "dudosa". No inventes lo que no se distingue.',
    ...(esRetiro
      ? [
          "",
          "Como es un retiro, estimá además lo que SE VE en la foto (no lo que",
          "diga el vecino):",
          '- cantidad: en "bolsas" si los residuos están embolsados (cuántas bolsas',
          "  se ven; si están apiladas, estimá); en \"m3\" si están sueltos, a granel",
          "  (el volumen aproximado del montón, en metros cúbicos); en \"unidades\"",
          "  para muebles, colchones o electrodomésticos. null si la foto no alcanza",
          "  para estimar.",
          '- embolsado: "embolsado" si está todo en bolsas, "suelto" si está a',
          '  granel, sin bolsas, "mixto" si hay de las dos; null si no aplica (un',
          "  mueble) o no se distingue.",
        ]
      : []),
  ].join("\n");
}

/**
 * Interpreta la salida del modelo. Exportada para probar sin red. NUNCA lanza:
 * cualquier cosa que no cumpla el contrato degrada a `no_evaluada` — un modelo
 * que contesta mal es indistinguible de uno que no contesta.
 */
export function parsearVeredicto(texto: string): VeredictoFoto {
  const crudo = parsearJson<{
    veredicto?: string;
    categoria?: string | null;
    detalle?: string | null;
    cantidad?: unknown;
    embolsado?: unknown;
  }>(texto);
  if (crudo === null) return VEREDICTO_NO_EVALUADO;

  const veredicto = crudo.veredicto?.trim();
  // `no_evaluada` no se acepta del modelo: es NUESTRO estado de fallo, no una
  // opinión que el modelo pueda emitir.
  if (veredicto !== "valida" && veredicto !== "dudosa" && veredicto !== "no_corresponde") {
    return VEREDICTO_NO_EVALUADO;
  }

  const categoria = CATEGORIAS.includes(crudo.categoria as CategoriaFoto)
    ? (crudo.categoria as CategoriaFoto)
    : null;
  const detalle =
    typeof crudo.detalle === "string" && crudo.detalle.trim() !== ""
      ? recortar(crudo.detalle.trim(), 300)
      : null;

  const base: VeredictoFoto = { veredicto: veredicto as EstadoVeredicto, categoria, detalle };
  // Los dos datos del retiro van sólo si el modelo los mandó: un veredicto de
  // otro trámite queda como siempre.
  if (!("cantidad" in crudo) && !("embolsado" in crudo)) return base;
  return {
    ...base,
    cantidad: veredicto === "no_corresponde" ? null : leerCantidadVista(crudo.cantidad),
    embolsado: veredicto === "no_corresponde" ? null : leerEmbolsado(crudo.embolsado),
  };
}

const UNIDADES_VISTAS: readonly CantidadVista["unidad"][] = ["bolsas", "m3", "unidades"];
const EMBOLSADOS: readonly Embolsado[] = ["embolsado", "suelto", "mixto"];

/**
 * La cantidad que estimó el modelo, o null si no cumple el contrato. Un techo
 * generoso: por encima de mil bolsas o mil metros cúbicos no es un retiro, es
 * un error de lectura, y un número absurdo marcaría el pedido sin motivo.
 */
function leerCantidadVista(valor: unknown): CantidadVista | null {
  if (typeof valor !== "object" || valor === null) return null;
  const { valor: n, unidad } = valor as { valor?: unknown; unidad?: unknown };
  const numero = typeof n === "string" ? Number(n.replace(",", ".")) : n;
  if (typeof numero !== "number" || !Number.isFinite(numero) || numero <= 0 || numero > 1000) return null;
  if (!UNIDADES_VISTAS.includes(unidad as CantidadVista["unidad"])) return null;
  return { valor: Math.round(numero * 100) / 100, unidad: unidad as CantidadVista["unidad"] };
}

function leerEmbolsado(valor: unknown): Embolsado | null {
  return EMBOLSADOS.includes(valor as Embolsado) ? (valor as Embolsado) : null;
}

/**
 * Evalúa la foto con el modelo configurado en `modelo_vision`.
 *
 * `llamar` se inyecta para las pruebas; en producción es `chat`. Con la clave
 * vacía en el panel devuelve `no_evaluada` sin llamar a nada: es el
 * interruptor para apagar la visión sin deploy.
 */
export async function evaluarFoto(
  imagen: ImagenParaEvaluar,
  contexto: ContextoVision,
  catalogo: Catalogo,
  llamar: typeof chat = chat,
): Promise<VeredictoFoto> {
  const modelo = String(
    leerConfig(catalogo, "modelo_vision", "anthropic/claude-haiku-5.5"),
  ).trim();
  if (modelo === "") return VEREDICTO_NO_EVALUADO;
  if (imagen.datos.length === 0 || imagen.datos.length > MAX_BYTES) {
    return VEREDICTO_NO_EVALUADO;
  }

  const mensajes: MensajeChat[] = [
    { role: "system", content: instruccionesDeVision(contexto) },
    {
      role: "user",
      content: [
        {
          type: "image_url",
          image_url: {
            url: `data:${imagen.mime};base64,${Buffer.from(imagen.datos).toString("base64")}`,
          },
        },
        { type: "text", text: "Evaluá esta foto según las instrucciones." },
      ],
    },
  ];

  try {
    const r = await llamar({
      modelo,
      mensajes,
      // Con margen: una respuesta cortada es un JSON roto y el veredicto entero
      // queda `no_evaluada`. La más larga de la medición usó 135.
      maxTokens: 500,
      // Sin razonar, y no por ahorrar: en la medición del 29/12/2026, con fotos
      // inventadas, claude-haiku-5.5 acertó 42 de 42 así y 37 de 42 razonando
      // poco, tardando el doble.
      razonamiento: "ninguno",
      temperatura: 0,
      json: true,
      // Hay un vecino esperando en el chat y el fallback es inocuo: un timeout
      // corto sin reintentos le gana a una respuesta perfecta que llega tarde.
      timeoutMs: 12_000,
      reintentos: 0,
    });
    return parsearVeredicto(r.texto);
  } catch {
    return VEREDICTO_NO_EVALUADO;
  }
}
