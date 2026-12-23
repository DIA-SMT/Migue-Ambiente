/**
 * Validación de los límites del servicio gratuito.
 *
 * El principio que guía todo el módulo: ante la duda, preguntar. Un
 * "dentro del límite" equivocado le promete al vecino un retiro que no va a
 * pasar y manda un camión al lugar equivocado; un "excede" equivocado le
 * niega un servicio al que tiene derecho. Una pregunta más cuesta mucho menos
 * que cualquiera de las dos.
 *
 * Los límites viven en `limites_volumen` y los edita el panel: cuánto, en qué
 * unidad y qué pasa con lo que se pasa. Ya cambiaron más de una vez —los de hoy
 * los definió el área el 21/12/2026 (migración 051)—, así que nada de esto está
 * en el código.
 */
import { interpretarCantidad, type CantidadDeclarada, type Unidad } from "./cantidad.ts";
import { interpretarMuebles } from "./muebles.ts";
import { contienePalabra } from "../texto.ts";

/**
 * «otro» llegó con la 045, del bot de WhatsApp del área: lo que no es escombro,
 * poda ni mueble. No tiene palabras propias —«otro» no se detecta
 * en un texto—, así que sólo entra por el botón.
 */
export type Categoria = "escombros" | "poda" | "voluminosos" | "otro";

/**
 * Qué hacer con lo que se pasa. `derivar_a_asesor` es lo que definió el área:
 * no se carga ningún pedido y lo decide una persona. Las otras dos siguen
 * porque el área puede volver a elegirlas desde Reglas.
 */
export type AccionExceso = "parcial_con_ticket" | "derivar_sin_ticket" | "derivar_a_asesor";

export interface LimiteVolumen {
  readonly categoria: Categoria;
  readonly etiqueta: string;
  readonly limiteValor: number;
  readonly limiteUnidad: Unidad;
  readonly pesoMaxBolsaKg: number | null;
  readonly accionAlExceder: AccionExceso;
  readonly textoExceso: string | null;
  /**
   * Palabras que identifican la categoría en el texto del vecino.
   * Editables desde el panel: el vocabulario real es local y cambia.
   */
  readonly palabras: readonly string[];
  readonly activo: boolean;
}

/** Por qué no se pudo decidir y hay que preguntar. */
export type MotivoPrecision =
  | "sin_cantidad"
  | "cantidad_vaga"
  | "rango_ambiguo"
  | "unidad_no_convertible"
  | "demasiado_cerca_del_limite";

export type ResultadoVolumen =
  | {
      readonly tipo: "dentro";
      readonly limite: LimiteVolumen;
      readonly valorEvaluado: number;
      readonly unidadEvaluada: Unidad;
      readonly convertido: boolean;
    }
  | {
      readonly tipo: "excede";
      readonly limite: LimiteVolumen;
      readonly valorEvaluado: number;
      readonly unidadEvaluada: Unidad;
      readonly convertido: boolean;
      readonly accion: AccionExceso;
      readonly texto: string;
    }
  | {
      readonly tipo: "precisar";
      readonly limite: LimiteVolumen;
      readonly motivo: MotivoPrecision;
    };

/**
 * Equivalencia de una bolsa en metros cúbicos.
 *
 * Es una aproximación operativa, no una medida: una bolsa de consorcio ronda
 * los 40 litros. Se usa sólo para comparar contra un límite expresado en otra
 * unidad, y cuando el resultado queda cerca del límite el módulo prefiere
 * preguntar antes que confiar en el factor.
 */
const M3_POR_BOLSA = 0.04;

/**
 * Margen de duda alrededor del límite, en proporción.
 *
 * Si tras convertir unidades el valor cae dentro de ±25% del límite, la
 * conversión no es lo bastante precisa para decidir y se pregunta. Sin este
 * margen, el factor aproximado de arriba decidiría casos límite con una
 * seguridad que no tiene.
 */
const MARGEN_DUDA = 0.25;

interface Convertido {
  readonly valor: number;
  readonly convertido: boolean;
}

/** Convierte `valor` de `desde` a `hacia`, o null si no hay conversión confiable. */
function convertir(
  valor: number,
  desde: Unidad,
  hacia: Unidad,
  limite: LimiteVolumen,
): Convertido | null {
  if (desde === hacia) return { valor, convertido: false };

  if (desde === "bolsas" && hacia === "m3") {
    return { valor: valor * M3_POR_BOLSA, convertido: true };
  }
  if (desde === "m3" && hacia === "bolsas") {
    return { valor: valor / M3_POR_BOLSA, convertido: true };
  }
  // Kilos a bolsas sólo si la categoría declara cuánto pesa una bolsa. Para
  // escombros la spec dice 15 kg; para poda no hay dato y no se inventa.
  if (desde === "kg" && hacia === "bolsas" && limite.pesoMaxBolsaKg) {
    return { valor: valor / limite.pesoMaxBolsaKg, convertido: true };
  }

  // "unidades" (muebles, sillones, tarimas) no se convierte. No hay factor
  // honesto entre "tres sillas" y un metro cúbico: depende de las sillas.
  return null;
}

/**
 * Lleva una cantidad a la unidad del límite con las mismas equivalencias que
 * usa `validarVolumen`, o null si no hay una conversión honesta. La usa la
 * comparación con la foto (`fotoYDeclarado.ts`): si cada una convirtiera a su
 * manera, la foto y lo declarado podrían «no coincidir» sólo por la cuenta.
 */
export function enUnidadDelLimite(valor: number, unidad: Unidad, limite: LimiteVolumen): number | null {
  return convertir(valor, unidad, limite.limiteUnidad, limite)?.valor ?? null;
}

/**
 * Lee la cantidad que dijo el vecino como la mide el límite: contando muebles
 * si es en unidades, y una sola cantidad con su unidad en el resto. La usan el
 * retiro y el simulador de Reglas, para que el panel muestre lo que el bot hace.
 */
export function interpretarPara(limite: LimiteVolumen, texto: string): CantidadDeclarada {
  return limite.limiteUnidad === "unidades"
    ? interpretarMuebles(texto, limite.palabras)
    : interpretarCantidad(texto);
}

/**
 * Decide si el pedido entra en el servicio gratuito.
 */
export function validarVolumen(
  cantidad: CantidadDeclarada,
  limite: LimiteVolumen,
): ResultadoVolumen {
  if (cantidad.vaga !== null) {
    return { tipo: "precisar", limite, motivo: "cantidad_vaga" };
  }
  if (cantidad.valor === null) {
    return { tipo: "precisar", limite, motivo: "sin_cantidad" };
  }

  // LA SEGUNDA CONDICIÓN DEL LÍMITE. La spec dice «> 5 bolsas O > 15 kg c/u», y
  // la segunda mitad no se validaba: «5 bolsas de 30 kilos» son 150 kg y
  // entraban como si estuvieran dentro del servicio gratuito. Se mira antes de
  // convertir, porque acá la cuenta de bolsas no es lo que decide.
  // Con `derivar_a_asesor` no se controla: el área definió el 21/12/2026 que el
  // peso lo ve ella en la foto.
  if (
    limite.accionAlExceder !== "derivar_a_asesor" &&
    cantidad.pesoPorUnidadKg !== null &&
    limite.pesoMaxBolsaKg !== null &&
    cantidad.pesoPorUnidadKg > limite.pesoMaxBolsaKg
  ) {
    return {
      tipo: "excede",
      limite,
      valorEvaluado: cantidad.valor ?? 1,
      unidadEvaluada: "bolsas",
      convertido: false,
      accion: limite.accionAlExceder,
      texto: limite.textoExceso ?? textoExcesoPorDefecto(limite),
    };
  }

  const unidadOrigen = cantidad.unidad ?? limite.limiteUnidad;

  const base = convertir(cantidad.valor, unidadOrigen, limite.limiteUnidad, limite);
  if (base === null) {
    return { tipo: "precisar", limite, motivo: "unidad_no_convertible" };
  }

  // Un rango que cruza el límite no se puede resolver sin preguntar: "entre 3
  // y 8 bolsas" contra un límite de 5 podría entrar o no.
  if (cantidad.esRango && cantidad.valorMaximo !== null) {
    const techo = convertir(cantidad.valorMaximo, unidadOrigen, limite.limiteUnidad, limite);
    if (techo === null) {
      return { tipo: "precisar", limite, motivo: "unidad_no_convertible" };
    }
    const pisoEntra = base.valor <= limite.limiteValor;
    const techoEntra = techo.valor <= limite.limiteValor;
    if (pisoEntra !== techoEntra) {
      return { tipo: "precisar", limite, motivo: "rango_ambiguo" };
    }
    // Ambos extremos del mismo lado: se evalúa por el techo, que es el
    // compromiso real que asumiría el servicio.
    return decidir(techo, limite);
  }

  return decidir(base, limite);
}

function decidir(medido: Convertido, limite: LimiteVolumen): ResultadoVolumen {
  const { valor, convertido } = medido;

  // La conversión sólo es de fiar lejos del límite. Cerca, se pregunta.
  if (convertido) {
    const distancia = Math.abs(valor - limite.limiteValor) / limite.limiteValor;
    if (distancia <= MARGEN_DUDA) {
      return { tipo: "precisar", limite, motivo: "demasiado_cerca_del_limite" };
    }
  }

  if (valor <= limite.limiteValor) {
    return {
      tipo: "dentro",
      limite,
      valorEvaluado: redondear(valor),
      unidadEvaluada: limite.limiteUnidad,
      convertido,
    };
  }

  return {
    tipo: "excede",
    limite,
    valorEvaluado: redondear(valor),
    unidadEvaluada: limite.limiteUnidad,
    convertido,
    accion: limite.accionAlExceder,
    texto: limite.textoExceso ?? textoExcesoPorDefecto(limite),
  };
}

function redondear(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function textoExcesoPorDefecto(limite: LimiteVolumen): string {
  const unidad = limite.limiteUnidad === "m3" ? "m³" : limite.limiteUnidad;
  return (
    `Tu pedido excede el límite del servicio gratuito ` +
    `(${limite.limiteValor} ${unidad} para ${limite.etiqueta.toLowerCase()}). ` +
    `Podés acercar el excedente a un Punto Verde o contratar un contenedor privado.`
  );
}

/**
 * Pregunta concreta para resolver una falta de precisión.
 *
 * Devuelve UNA pregunta con opciones cerradas, no un cuestionario. La crítica
 * central del QA al bot anterior era que preguntaba de más antes de dar
 * información; acá cada pregunta tiene que ganarse el lugar, y esta se lo gana
 * porque de la respuesta depende si el servicio aplica.
 */
export function preguntaParaPrecisar(resultado: {
  limite: LimiteVolumen;
  motivo: MotivoPrecision;
}): string {
  const { limite, motivo } = resultado;
  const unidad = limite.limiteUnidad === "m3" ? "m³" : limite.limiteUnidad;
  const tope = `${limite.limiteValor} ${unidad}`;

  // Con el límite en unidades, la pregunta es siempre la misma: contarlos.
  // Nada de metros cúbicos, que el vecino no sabe cuánto son (punto 7).
  if (limite.limiteUnidad === "unidades") {
    const cuantos = "¿Cuántos son en total? Nombrámelos, por ejemplo: «una heladera y un colchón».";
    return limite.accionAlExceder === "derivar_a_asesor"
      ? `${cuantos} Si son más de ${limite.limiteValor}, te contacta un asesor.`
      : `${cuantos} El límite del servicio gratuito es de ${limite.limiteValor}.`;
  }
  if (limite.accionAlExceder === "derivar_a_asesor") {
    const cuanto =
      limite.limiteUnidad === "bolsas"
        ? "¿Cuántas bolsas son?"
        : limite.limiteUnidad === "m3"
          ? "¿Cuánto es, en metros cúbicos?"
          : "¿Cuántos kilos son?";
    const duda =
      motivo === "sin_cantidad" ? cuanto : `Necesito el número, aunque sea aproximado: ${cuanto.toLowerCase()}`;
    return `${duda} Si pasa de ${tope}, te contacta un asesor.`;
  }

  if (motivo === "unidad_no_convertible") {
    return (
      `Para saber si entra en el servicio gratuito necesito una referencia de volumen. ` +
      `¿El total ocupa menos de ${tope}, más o menos eso, o bastante más?`
    );
  }
  if (motivo === "rango_ambiguo" || motivo === "demasiado_cerca_del_limite") {
    return (
      `Me quedó la duda de si entra en el límite del servicio gratuito (${tope}). ` +
      `¿Me confirmás la cantidad exacta?`
    );
  }
  return `¿Qué cantidad aproximada es? Contame en ${limite.limiteUnidad === "m3" ? "metros cúbicos" : limite.limiteUnidad}, el límite del servicio gratuito es ${tope}.`;
}

/** Busca el límite de una categoría dentro de los cargados en la base. */
export function limiteDe(
  categoria: Categoria,
  limites: readonly LimiteVolumen[],
): LimiteVolumen | null {
  return limites.find((l) => l.categoria === categoria && l.activo) ?? null;
}

/**
 * Deduce la categoría de residuo a partir del texto del vecino.
 *
 * Cuenta coincidencias por categoría y devuelve la que más tenga, en vez de
 * quedarse con la primera. Importa para mensajes mixtos: «saqué los muebles y
 * quedaron unos ladrillos y cascotes de la obra» tiene una palabra de
 * voluminosos y tres de escombros — gana escombros, que es lo correcto para
 * elegir el límite.
 *
 * Devuelve null si hay empate o si no reconoce nada: en ese caso el flujo
 * pregunta, que es mejor que elegir un límite al azar.
 */
export function detectarCategoria(
  texto: string,
  limites: readonly LimiteVolumen[],
): Categoria | null {
  const conteos = limites
    .filter((l) => l.activo)
    .map((l) => {
      const encontradas = l.palabras.filter((p) => contienePalabra(texto, p));
      return {
        categoria: l.categoria,
        coincidencias: encontradas.length,
        // La coincidencia más específica, para desempatar.
        masLarga: encontradas.reduce((a, b) => (b.length > a.length ? b : a), ""),
      };
    })
    .filter((c) => c.coincidencias > 0)
    .sort((a, b) => b.coincidencias - a.coincidencias);

  if (conteos.length === 0) return null;

  if (conteos.length > 1 && conteos[0]!.coincidencias === conteos[1]!.coincidencias) {
    // UN EMPATE ENTRE UNA FRASE Y UNA PALABRA SUELTA NO ES UN EMPATE REAL.
    // «ramas enfardadas» le da dos coincidencias a poda —«rama» y «ramas»— y dos
    // a voluminosos —«ramas enfardadas» y «enfardadas»—, pero la spec las pone
    // en voluminosos y la frase larga es evidencia mucho más fuerte que la
    // palabra corta que está adentro de ella.
    // Por LARGO, no alfabéticamente: comparar las frases con `>` a secas ordena
    // por letra y «fardo de ramas» pierde contra «ramas» por empezar con f.
    const [especifico, otro] =
      conteos[0]!.masLarga.length >= conteos[1]!.masLarga.length
        ? [conteos[0]!, conteos[1]!]
        : [conteos[1]!, conteos[0]!];
    const ganaPorFrase =
      especifico.masLarga.length > otro.masLarga.length && especifico.masLarga.includes(" ");
    // Si las dos son palabras sueltas, sigue valiendo la regla vieja: no
    // adivinar, preguntar. Elegir un límite al azar es peor que una pregunta.
    return ganaPorFrase ? especifico.categoria : null;
  }

  return conteos[0]!.categoria;
}
