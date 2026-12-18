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
 * referencia que el vecino haya agregado después de una coma: Nominatim no las
 * necesita y no tiene por qué recibirlas. El User-Agent nombra la aplicación,
 * como pide la política de uso del servicio, y nada más.
 *
 * POR QUÉ SÓLO RESULTADOS A NIVEL CASA. Si Nominatim no encuentra la altura,
 * devuelve el centro de la calle, y una avenida larga cruza las dos zonas: el
 * vecino recibiría un día de carga que no es el suyo, con toda la seguridad de
 * un mensaje del bot. Por eso se acepta un resultado sólo si es de una
 * dirección puntual (`place_rank` 30). Sin eso, null, y el pedido se confirma
 * como antes de la 045: con el plazo desde ahora y sin zona. Una esquina
 * tampoco se busca: en la prueba del 17/12/2026 Nominatim no resolvió ninguna.
 *
 * LÍMITES DEL SERVICIO PÚBLICO. Una consulta por segundo como máximo, y
 * resultados guardados en memoria. Si toca esperar más que un instante, se
 * devuelve null en vez de demorar al vecino: el punto mejora la confirmación,
 * pero no la habilita. Con `NOMINATIM_URL` se puede apuntar a un servidor
 * propio sin tocar el código, y desde el panel se apaga con
 * `geocodificar_direcciones`.
 *
 * Regla de los puertos que salen a internet: NUNCA lanza. Cualquier fallo es
 * null y el trámite sigue.
 */
import { createLogger } from "@bots/core";
import type { Puertos } from "@migue/dominio";

const log = createLogger("geocodificador");

const URL_POR_DEFECTO = "https://nominatim.openstreetmap.org";

/** Identifica la aplicación, como pide la política de Nominatim. Sin datos de nadie. */
const AGENTE = "MigueAmbiente/1.0 (asistente de la Municipalidad de San Miguel de Tucuman)";

/**
 * El rectángulo de la ciudad, con margen: oeste, norte, este, sur. Con
 * `bounded=1`, una calle que se llama igual en otra provincia no puede ganar.
 */
const CAJA_SMT = "-65.34,-26.74,-65.12,-26.92";

/** Lo que se espera una respuesta antes de seguir sin punto. */
const TIEMPO_LIMITE_MS = 2500;

/** La política del servicio público: una consulta por segundo. */
const ESPACIO_ENTRE_CONSULTAS_MS = 1000;

/** Más que esto en la fila, y se sigue sin punto en vez de demorar al vecino. */
const ESPERA_MAXIMA_MS = 1500;

/** Direcciones recordadas, con lo que se encontró o null. Las más viejas salen primero. */
const CAPACIDAD_MEMORIA = 1000;
const VIGENCIA_MEMORIA_MS = 7 * 86_400_000;

/** Lo que interesa de cada resultado de Nominatim (formato jsonv2). */
interface ResultadoNominatim {
  readonly lat?: string;
  readonly lon?: string;
  readonly place_rank?: number;
}

type Punto = { lat: number; lon: number };

/**
 * Lo que se le pregunta a Nominatim: la calle y la altura, sin lo que venga
 * después de la primera coma («entre…», la referencia). Así lo escribe
 * `formatearDireccion` del dominio.
 */
export function consultaPara(direccion: string): string | null {
  const calleYAltura = (direccion.split(",")[0] ?? "").replace(/\s+/g, " ").trim();
  if (!/\d/.test(calleYAltura) || calleYAltura.length < 4) return null;
  return `${calleYAltura}, San Miguel de Tucumán, Tucumán`;
}

/** El punto del primer resultado, si es de una dirección puntual. */
export function puntoDe(resultados: unknown): Punto | null {
  if (!Array.isArray(resultados) || resultados.length === 0) return null;
  const r = resultados[0] as ResultadoNominatim;
  if ((r.place_rank ?? 0) < 30) return null;
  const lat = Number(r.lat);
  const lon = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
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

  return async function ubicarDireccion(direccion: string): Promise<Punto | null> {
    const consulta = consultaPara(direccion);
    if (consulta === null) return null;

    const clave = consulta.toLowerCase();
    const recordada = memoria.get(clave);
    if (recordada && recordada.vence > ahora()) return recordada.punto;

    // El turno se reserva antes de esperar: dos vecinos al mismo tiempo no
    // pueden salir los dos en el mismo segundo.
    const espera = Math.max(0, proximoTurno - ahora());
    if (espera > ESPERA_MAXIMA_MS) return null;
    proximoTurno = Math.max(proximoTurno, ahora()) + ESPACIO_ENTRE_CONSULTAS_MS;
    if (espera > 0) await new Promise((r) => setTimeout(r, espera));

    const url =
      `${base}/search?format=jsonv2&limit=1&countrycodes=ar&bounded=1` +
      `&viewbox=${CAJA_SMT}&q=${encodeURIComponent(consulta)}`;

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
      const punto = puntoDe(await respuesta.json());
      // Se recuerda también el «no encontrada», para no volver a preguntar lo
      // mismo cada vez que el vecino lo repite.
      recordar(clave, punto);
      return punto;
    } catch (error) {
      log.warn(
        { motivo: error instanceof Error ? error.name : "desconocido" },
        "no pude consultar el geocodificador",
      );
      return null;
    }
  };
}
