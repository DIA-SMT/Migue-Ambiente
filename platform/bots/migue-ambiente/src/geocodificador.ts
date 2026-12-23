/**
 * El implementador real del puerto `ubicarDireccion`: dirección escrita → punto
 * en el mapa, con OpenStreetMap (Nominatim).
 *
 * POR QUÉ EXISTE. La zona de recolección —y con ella el día de carga y el
 * plazo— sale de un polígono, y un polígono necesita un punto. El vecino que
 * manda la ubicación de Google Maps ya trae uno; el que escribe «Lamadrid 550»
 * no. El área eligió geocodificar con OSM antes que preguntarle al vecino de
 * qué zona es, porque casi nadie lo sabe.
 *
 * QUÉ SALE DEL SERVIDOR, Y QUÉ NO. Sólo la calle y la altura, más «San Miguel
 * de Tucumán». Ni el nombre, ni el teléfono, ni las entrecalles, ni la
 * referencia que el vecino haya agregado después de una coma, ni el
 * departamento o el piso: Nominatim no los necesita y no tiene por qué
 * recibirlos. El User-Agent nombra la aplicación, como pide la política de uso
 * del servicio, y nada más.
 *
 * CÓMO SE PREGUNTA, aprendido por CIMBA (el sistema de bacheo de la
 * Municipalidad) con miles de direcciones de esta misma ciudad:
 *
 *   · Con la consulta ESTRUCTURADA (calle y altura por separado), que es la
 *     que mejor encuentra la puerta. Si no devuelve nada, una vez más con el
 *     texto libre, como se preguntaba antes.
 *   · Con los nombres que el buscador reconoce: «Av.» como Avenida, «Cris
 *     Alvarez» como Crisóstomo Álvarez (`calleParaBuscar`, en el dominio).
 *   · Pidiendo varios candidatos y quedándose con el que tiene LA ALTURA
 *     PEDIDA. Con uno solo, si el primero era la calle y la casa venía
 *     segunda, se perdía.
 *
 * POR QUÉ SÓLO LA PUERTA. Si Nominatim no encuentra la altura, devuelve tramos
 * de la calle, y una avenida larga cruza las dos zonas: el vecino recibiría un
 * día de carga que no es el suyo, con toda la seguridad de un mensaje del bot.
 * Por eso se acepta un resultado sólo si es una dirección puntual (`place_rank`
 * 30) con el número que se pidió. Sin eso, «no_encontrada». Una esquina no llega
 * hasta acá: en la prueba del 17/12/2026 Nominatim no resolvió ninguna.
 *
 * «NO ESTÁ» Y «NO PUDE» SON RESPUESTAS DISTINTAS desde el 23/12/2026. Con
 * «no_encontrada», el trámite le pide al vecino su ubicación; con null —el
 * servicio caído, lento, o demasiadas consultas a la vez— no le pide nada, porque
 * el problema es nuestro, y el pedido sigue sin punto. Y no es raro que no esté:
 * en una muestra de 40 alturas sobre calles conocidas, ese día encontró 28. De
 * las otras conoce la calle y no el número, y son avenidas grandes: 9 de Julio,
 * Belgrano, Colón, Independencia.
 *
 * LÍMITES DEL SERVICIO PÚBLICO. Una consulta por segundo como máximo, y
 * resultados guardados en memoria. Si toca esperar más que un instante, se
 * devuelve null en vez de demorar al vecino. Con `NOMINATIM_URL` se puede apuntar a un servidor
 * propio sin tocar el código, y desde el panel se apaga con
 * `geocodificar_direcciones`.
 *
 * Regla de los puertos que salen a internet: NUNCA lanza. Cualquier fallo es
 * null y el trámite sigue.
 */
import { createLogger } from "@bots/core";
import { calleParaBuscar, calleYAltura, type Puertos } from "@migue/dominio";

const log = createLogger("geocodificador");

const URL_POR_DEFECTO = "https://nominatim.openstreetmap.org";

/** Identifica la aplicación, como pide la política de Nominatim. Sin datos de nadie. */
const AGENTE = "MigueAmbiente/1.0 (asistente de la Municipalidad de San Miguel de Tucuman)";

/**
 * El rectángulo de la ciudad, con margen: oeste, norte, este, sur. Con
 * `bounded=1`, una calle que se llama igual en otra provincia no puede ganar.
 */
const CAJA_SMT = "-65.34,-26.74,-65.12,-26.92";
const CAJA = { oeste: -65.34, norte: -26.74, este: -65.12, sur: -26.92 } as const;

/** Cuántos candidatos se piden: la puerta puede no ser el primero. CIMBA pide ocho. */
const CANDIDATOS = 8;

/** Lo que se espera una respuesta antes de seguir sin punto. */
const TIEMPO_LIMITE_MS = 2500;

/** La política del servicio público: una consulta por segundo. */
const ESPACIO_ENTRE_CONSULTAS_MS = 1000;

/** Más que esto en la fila, y se sigue sin punto en vez de demorar al vecino. */
const ESPERA_MAXIMA_MS = 1500;

/** Direcciones recordadas, con lo que se encontró o null. Las más viejas salen primero. */
const CAPACIDAD_MEMORIA = 1000;
const VIGENCIA_MEMORIA_MS = 7 * 86_400_000;

/** Lo que interesa de cada resultado de Nominatim (formato jsonv2, con `addressdetails`). */
interface ResultadoNominatim {
  readonly lat?: string;
  readonly lon?: string;
  readonly place_rank?: number;
  readonly address?: { readonly house_number?: string };
}

type Punto = { lat: number; lon: number };

/** Lo que se busca: la calle con el nombre que el buscador reconoce, y la altura. */
export interface Consulta {
  readonly calle: string;
  readonly altura: number;
}

/**
 * Lo que se le pregunta a Nominatim: la calle y la altura, sin lo que venga
 * después de la primera coma («entre…», la referencia) ni después de la altura
 * («dpto 3»). null si no hay altura: una calle sola no dice la cuadra.
 */
export function consultaPara(direccion: string): Consulta | null {
  const partes = calleYAltura(direccion);
  if (partes === null) return null;
  const calle = calleParaBuscar(partes.calle);
  if (calle.length < 3) return null;
  return { calle, altura: partes.altura };
}

/**
 * El punto del primer resultado que es la puerta pedida: una dirección puntual
 * con ESE número, dentro de la ciudad. Un tramo de calle, un barrio o la casa
 * de al lado no sirven.
 */
export function puntoDe(resultados: unknown, altura: number): Punto | null {
  if (!Array.isArray(resultados)) return null;
  for (const crudo of resultados) {
    const r = (crudo ?? {}) as ResultadoNominatim;
    if ((r.place_rank ?? 0) < 30) continue;
    // «550», «550 A» o «550-552»: cuenta el número con que empieza.
    if (Number.parseInt(r.address?.house_number ?? "", 10) !== altura) continue;
    const lat = Number(r.lat);
    const lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lon < CAJA.oeste || lon > CAJA.este || lat < CAJA.sur || lat > CAJA.norte) continue;
    return { lat, lon };
  }
  return null;
}

export function crearGeocodificador(
  opciones: {
    /** Vacío = el servicio público de OpenStreetMap. */
    readonly url?: string | undefined;
    /** Inyectables para las pruebas. */
    readonly fetch?: typeof fetch;
    readonly ahora?: () => number;
  } = {},
): NonNullable<Puertos["ubicarDireccion"]> {
  const base = (opciones.url?.trim() || URL_POR_DEFECTO).replace(/\/+$/, "");
  const pedir = opciones.fetch ?? fetch;
  const ahora = opciones.ahora ?? Date.now;

  const memoria = new Map<string, { punto: Punto | null; vence: number }>();
  let proximoTurno = 0;

  function recordar(clave: string, punto: Punto | null): void {
    memoria.delete(clave);
    memoria.set(clave, { punto, vence: ahora() + VIGENCIA_MEMORIA_MS });
    if (memoria.size > CAPACIDAD_MEMORIA) {
      const masVieja = memoria.keys().next().value;
      if (masVieja !== undefined) memoria.delete(masVieja);
    }
  }

  /**
   * Una consulta, respetando el turno. Devuelve los resultados, o null si no
   * hubo turno a tiempo o el servicio falló: eso no se recuerda, porque la
   * próxima vez puede andar.
   */
  async function consultar(parametros: Record<string, string>): Promise<unknown[] | null> {
    // El turno se reserva antes de esperar: dos vecinos al mismo tiempo no
    // pueden salir los dos en el mismo segundo.
    const espera = Math.max(0, proximoTurno - ahora());
    if (espera > ESPERA_MAXIMA_MS) return null;
    proximoTurno = Math.max(proximoTurno, ahora()) + ESPACIO_ENTRE_CONSULTAS_MS;
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));

    const url = new URL(`${base}/search`);
    const todos: Record<string, string> = {
      format: "jsonv2",
      addressdetails: "1",
      limit: String(CANDIDATOS),
      countrycodes: "ar",
      bounded: "1",
      viewbox: CAJA_SMT,
      ...parametros,
    };
    for (const [clave, valor] of Object.entries(todos)) url.searchParams.set(clave, valor);

    try {
      const respuesta = await pedir(url, {
        headers: { "User-Agent": AGENTE, "Accept-Language": "es" },
        signal: AbortSignal.timeout(TIEMPO_LIMITE_MS),
      });
      if (!respuesta.ok) {
        // Sin la dirección en el log: es un dato del vecino.
        log.warn({ estado: respuesta.status }, "el geocodificador no respondió bien");
        return null;
      }
      const cuerpo: unknown = await respuesta.json();
      return Array.isArray(cuerpo) ? cuerpo : [];
    } catch (error) {
      log.warn(
        { motivo: error instanceof Error ? error.name : "desconocido" },
        "no pude consultar el geocodificador",
      );
      return null;
    }
  }

  return async function ubicarDireccion(direccion: string): Promise<Punto | "no_encontrada" | null> {
    const consulta = consultaPara(direccion);
    if (consulta === null) return "no_encontrada";

    const clave = `${consulta.calle} ${consulta.altura}`.toLowerCase();
    const recordada = memoria.get(clave);
    if (recordada && recordada.vence > ahora()) return recordada.punto ?? "no_encontrada";

    // Primero, la estructurada: es la que mejor encuentra la puerta.
    let resultados = await consultar({
      street: `${consulta.altura} ${consulta.calle}`,
      city: "San Miguel de Tucumán",
      state: "Tucumán",
      country: "Argentina",
    });
    // Si no trajo NADA, el texto libre, que entiende algunas formas de escribir
    // la calle que la estructurada no. Si trajo algo sin la altura, no: la
    // calle está, lo que falta es el número, y el texto libre no lo inventa.
    if (resultados !== null && resultados.length === 0) {
      resultados = await consultar({
        q: `${consulta.calle} ${consulta.altura}, San Miguel de Tucumán, Tucumán`,
      });
    }
    if (resultados === null) return null;

    const punto = puntoDe(resultados, consulta.altura);
    // Se recuerda también el «no encontrada», para no volver a preguntar lo
    // mismo cada vez que el vecino lo repite.
    recordar(clave, punto);
    return punto ?? "no_encontrada";
  };
}
