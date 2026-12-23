/**
 * El geocodificador sale a internet con la dirección del vecino. Lo que se
 * prueba acá es lo que lo hace aceptable: que mande sólo la calle y la altura,
 * que no adivine una cuadra cuando sólo encontró la calle, que respete el
 * límite de una consulta por segundo del servicio público y que nunca rompa
 * un trámite. Y lo que trajo de CIMBA: la consulta estructurada, los nombres
 * que el buscador reconoce y la elección de la puerta entre varios candidatos.
 *
 * Todo con un `fetch` falso: ninguna prueba sale a la red. Las direcciones son
 * inventadas.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { consultaPara, crearGeocodificador, puntoDe } from "./geocodificador.ts";

const UNA_CASA = [{ lat: "-26.8300", lon: "-65.2100", place_rank: 30, address: { house_number: "550" } }];
const LA_CALLE = { lat: "-26.8200", lon: "-65.2000", place_rank: 26, address: {} };

/** Un fetch que contesta lo que se le dé y anota qué le pidieron. */
function fetchFalso(respuesta: () => Response | Promise<Response>) {
  const pedidos: Array<{ url: string; headers: Record<string, string> }> = [];
  const falso = (async (url: string | URL, init?: RequestInit) => {
    pedidos.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    return await respuesta();
  }) as typeof fetch;
  return { falso, pedidos };
}

function json(cuerpo: unknown, estado = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json" } });
}

describe("consultaPara", () => {
  it("manda la calle y la altura, sin «entre…», referencias ni departamento", () => {
    assert.deepEqual(consultaPara("Lamadrid 550, entre Salta y Corrientes"), { calle: "Lamadrid", altura: 550 });
    assert.deepEqual(consultaPara("Avenida Aconquija 1500 dpto 3"), { calle: "Avenida Aconquija", altura: 1500 });
  });

  it("con el nombre que el buscador reconoce", () => {
    assert.deepEqual(consultaPara("Av. Mate de Luna 2300"), { calle: "Avenida Mate de Luna", altura: 2300 });
    assert.deepEqual(consultaPara("Cris Alvarez 500"), { calle: "Crisóstomo Álvarez", altura: 500 });
  });

  it("sin altura no hay nada que buscar", () => {
    assert.equal(consultaPara("Lamadrid"), null);
    assert.equal(consultaPara("9"), null);
  });
});

describe("puntoDe", () => {
  it("toma la dirección puntual con la altura pedida", () => {
    assert.deepEqual(puntoDe(UNA_CASA, 550), { lat: -26.83, lon: -65.21 });
  });

  it("la busca entre los candidatos: la puerta puede no venir primera", () => {
    assert.deepEqual(puntoDe([LA_CALLE, ...UNA_CASA], 550), { lat: -26.83, lon: -65.21 });
  });

  it("rechaza una calle entera o un barrio: la zona saldría de otra cuadra", () => {
    assert.equal(puntoDe([LA_CALLE], 550), null);
  });

  it("rechaza la casa de otra altura, y la que cae fuera de la ciudad", () => {
    assert.equal(puntoDe(UNA_CASA, 552), null);
    assert.equal(puntoDe([{ ...UNA_CASA[0], lat: "-34.6", lon: "-58.4" }], 550), null);
  });

  it("nada o basura es null", () => {
    assert.equal(puntoDe([], 550), null);
    assert.equal(puntoDe({ error: "x" }, 550), null);
    assert.equal(puntoDe([{ ...UNA_CASA[0], lat: "no" }], 550), null);
  });
});

describe("crearGeocodificador", () => {
  it("pregunta con la consulta estructurada, la caja de la ciudad y un agente genérico", async () => {
    const { falso, pedidos } = fetchFalso(() => json(UNA_CASA));
    const ubicar = crearGeocodificador({ fetch: falso, url: "https://nominatim.prueba/" });
    assert.deepEqual(await ubicar("Lamadrid 550, entre Salta y Corrientes"), { lat: -26.83, lon: -65.21 });

    assert.equal(pedidos.length, 1);
    const url = new URL(pedidos[0]!.url);
    assert.equal(url.origin + url.pathname, "https://nominatim.prueba/search");
    assert.equal(url.searchParams.get("street"), "550 Lamadrid");
    assert.equal(url.searchParams.get("city"), "San Miguel de Tucumán");
    assert.equal(url.searchParams.get("q"), null);
    assert.equal(url.searchParams.get("addressdetails"), "1");
    assert.equal(url.searchParams.get("bounded"), "1");
    assert.equal(url.searchParams.get("countrycodes"), "ar");
    assert.match(pedidos[0]!.headers["User-Agent"] ?? "", /^MigueAmbiente\//);
    assert.ok(!pedidos[0]!.url.includes("Salta"), "las entrecalles no salen");
  });

  it("si la estructurada no trae nada, pregunta una vez con el texto libre", async () => {
    let n = 0;
    const { falso, pedidos } = fetchFalso(() => json(n++ === 0 ? [] : UNA_CASA));
    const ubicar = crearGeocodificador({ fetch: falso });
    assert.deepEqual(await ubicar("Lamadrid 550"), { lat: -26.83, lon: -65.21 });
    assert.equal(pedidos.length, 2);
    assert.equal(new URL(pedidos[1]!.url).searchParams.get("q"), "Lamadrid 550, San Miguel de Tucumán, Tucumán");
  });

  it("si la estructurada trajo la calle sin la altura, no insiste: el número no aparece", async () => {
    const { falso, pedidos } = fetchFalso(() => json([LA_CALLE]));
    const ubicar = crearGeocodificador({ fetch: falso });
    assert.equal(await ubicar("Lamadrid 550"), "no_encontrada");
    assert.equal(pedidos.length, 1);
  });

  it("recuerda lo que ya buscó, también lo que no encontró", async () => {
    let hora = 0;
    const { falso, pedidos } = fetchFalso(() => json([]));
    const ubicar = crearGeocodificador({ fetch: falso, ahora: () => hora });
    assert.equal(await ubicar("Junín 450"), "no_encontrada");
    assert.equal(pedidos.length, 2, "la estructurada y el texto libre");
    hora += 5_000;
    assert.equal(await ubicar("junín 450"), "no_encontrada");
    assert.equal(pedidos.length, 2, "la segunda vez no salió");
  });

  it("con otra consulta en el mismo segundo y mucha fila, sigue sin punto en vez de demorar", async () => {
    const hora = 0;
    const { falso, pedidos } = fetchFalso(() => json(UNA_CASA));
    const ubicar = crearGeocodificador({ fetch: falso, ahora: () => hora });
    await ubicar("Lamadrid 550");
    // El reloj no avanza: la próxima tendría que esperar un segundo, la que
    // sigue dos. Ésa ya pasa la espera máxima.
    const segunda = ubicar("Junín 450");
    assert.equal(await ubicar("Salta 300"), null, "la tercera no espera");
    await segunda;
    assert.equal(pedidos.length, 2);
  });

  // La diferencia que decide si se le pide la ubicación al vecino.
  it("nunca lanza: un error de red o un 429 es null —no «no_encontrada»—, y no se recuerda", async () => {
    let hora = 0;
    let modo: "red" | "429" | "ok" = "red";
    const { falso, pedidos } = fetchFalso(() => {
      if (modo === "red") throw new TypeError("fetch failed");
      return modo === "429" ? json({}, 429) : json(UNA_CASA);
    });
    const ubicar = crearGeocodificador({ fetch: falso, ahora: () => hora });
    assert.equal(await ubicar("Lamadrid 550"), null);
    hora += 2_000;
    modo = "429";
    assert.equal(await ubicar("Lamadrid 550"), null);
    hora += 2_000;
    modo = "ok";
    assert.deepEqual(await ubicar("Lamadrid 550"), { lat: -26.83, lon: -65.21 }, "se vuelve a intentar");
    assert.equal(pedidos.length, 3);
  });

  it("un texto sin altura no sale a la red", async () => {
    const { falso, pedidos } = fetchFalso(() => json(UNA_CASA));
    const ubicar = crearGeocodificador({ fetch: falso });
    assert.equal(await ubicar("cerca de la plaza"), "no_encontrada");
    assert.equal(pedidos.length, 0);
  });
});
