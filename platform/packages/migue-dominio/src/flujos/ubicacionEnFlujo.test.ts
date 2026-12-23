/**
 * Qué lugar no se acepta en el paso «¿dónde es?» (correcciones del área del
 * 21/12/2026): una altura redonda, que es una cuadra y no una casa (punto 11),
 * y un lugar fuera de San Miguel de Tucumán (punto 13).
 *
 * Lo que más importa es el otro lado: que la regla no frene a un vecino de la
 * ciudad. Por eso hay tantas pruebas de lo que SÍ pasa como de lo que no.
 *
 * Y qué se hace cuando el mapa no encuentra el lugar (punto 12). Ahí lo que más
 * importa es que el pedido no se pierda nunca, conteste lo que conteste.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aceptaUnNoSiFaltaElMapa,
  direccionParaUbicar,
  problemaDelLugar,
  resolverUbicacion,
} from "./ubicacionEnFlujo.ts";
import {
  catalogoPrueba,
  contextoPrueba,
  entrante,
  PUNTO_FUERA,
  PUNTO_NORTE,
  type Turno,
} from "./_fixtures.ts";
import type { MemoriaUbicacion } from "../reglas/ubicacion.ts";

const ctx = contextoPrueba();

/** Una charla en el paso de la dirección: cada turno con la memoria del anterior. */
function charla(turnos: Turno[]) {
  let memoria: MemoriaUbicacion | undefined;
  const pasos = [];
  for (const turno of turnos) {
    const paso = resolverUbicacion(ctx, memoria, entrante(turno));
    pasos.push(paso);
    if ("memoria" in paso) memoria = paso.memoria;
  }
  return pasos;
}

describe("punto 11 · alturas redondas", () => {
  it("«Jujuy al 4000» no se acepta: pide el número exacto o entre qué calles", () => {
    const paso = charla([{ texto: "Jujuy al 4000" }])[0]!;
    assert.equal(paso.tipo, "falta");
    if (paso.tipo !== "falta") return;
    assert.match(paso.mensaje.texto, /número de la casa/);
    assert.match(paso.mensaje.texto, /entre qué calles/);
  });

  it("después alcanza con la altura sola: la calle quedó guardada", () => {
    const paso = charla([{ texto: "Jujuy al 4000" }, { texto: "4035" }])[1]!;
    assert.equal(paso.tipo, "ubicada");
    if (paso.tipo !== "ubicada") return;
    assert.equal(paso.ubicacion.texto, "Jujuy 4035");
    assert.equal(paso.memoria.redonda, undefined, "la dirección rechazada no queda en la memoria");
  });

  // La salida que propone el área para quien no sabe el número. Sin unirla a
  // la dirección rechazada, la calle Jujuy se perdía.
  it("o entre qué calles está, y la calle no se pierde", () => {
    const paso = charla([{ texto: "Jujuy al 4000" }, { texto: "entre Lavaisse y Asunción" }])[1]!;
    assert.equal(paso.tipo, "ubicada");
    if (paso.tipo !== "ubicada") return;
    assert.match(paso.ubicacion.texto, /Jujuy/);
    assert.match(paso.ubicacion.texto, /Lavaisse y Asunción/);
  });

  it("se aceptan las alturas exactas, con «bis» y con «entre»", () => {
    for (const texto of ["Jujuy 4035", "Lamadrid 1200 bis", "Jujuy 4000 entre Lavaisse y Asunción", "9 de Julio 205"]) {
      const paso = charla([{ texto }])[0]!;
      assert.equal(paso.tipo, "ubicada", texto);
    }
  });

  it("una esquina o una ubicación no tienen altura: no se tocan", () => {
    assert.equal(charla([{ texto: "9 de Julio y Matheu" }])[0]!.tipo, "ubicada");
    assert.equal(charla([{ ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }])[0]!.tipo, "ubicada");
  });
});

describe("punto 13 · sólo San Miguel de Tucumán", () => {
  it("la ubicación que manda el vecino, fuera de todos los distritos, no se carga", () => {
    const paso = charla([{ ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon}` }])[0]!;
    assert.equal(paso.tipo, "fuera_de_la_ciudad");
    if (paso.tipo !== "fuera_de_la_ciudad") return;
    assert.match(paso.mensaje.texto, /no pertenece a San Miguel de Tucumán/);
  });

  it("otro municipio nombrado como la localidad tampoco", () => {
    for (const texto of ["Aconquija 1525, Yerba Buena", "Belgrano 152 - Banda del Río Salí", "Las Talitas"]) {
      assert.equal(problemaDelLugar({ tipo: "direccion", texto, aproximada: false }, texto), "fuera_de_la_ciudad", texto);
    }
  });

  it("nombrarlo de pasada no alcanza: el lugar sigue siendo el de la ciudad", () => {
    const texto = "vengo de Yerba Buena y tiran basura en Lamadrid 552";
    assert.equal(problemaDelLugar({ tipo: "direccion", texto: "Lamadrid 552", aproximada: false }, texto), null);
  });

  // El geocodificador busca en un rectángulo que abarca municipios vecinos y
  // puede confundir una calle de acá con una del mismo nombre de allá.
  it("un punto que puso el geocodificador no alcanza para rechazar", () => {
    const paso = charla([{ texto: "Belgrano 152", geo: PUNTO_FUERA }])[0]!;
    assert.equal(paso.tipo, "ubicada");
  });

  it("un pin impreciso tampoco: puede ser de la cuadra de al lado", () => {
    const paso = charla([{ ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon},900` }])[0]!;
    assert.equal(paso.tipo, "ubicada");
  });
});

describe("punto 12 · el mapa no encuentra la dirección", () => {
  /** Un turno con lugar, y el mapa contestando que no lo tiene. */
  const noEsta = (texto: string, consulta = texto): Turno => ({ texto, geo: { noEsta: true, consulta } });

  function ultima(turnos: Turno[]) {
    return charla(turnos).at(-1)!;
  }
  function ubicada(turnos: Turno[]) {
    const paso = ultima(turnos);
    if (paso.tipo !== "ubicada") assert.fail(`no se ubicó: ${JSON.stringify(paso)}`);
    return paso.ubicacion;
  }

  it("pide la ubicación, con cómo mandarla y el botón «No puedo», sin contar el intento", () => {
    const paso = ultima([noEsta("Lavalle 523")]);
    assert.equal(paso.tipo, "falta");
    if (paso.tipo !== "falta") return;
    assert.match(paso.mensaje.texto, /No encontré esa dirección en el mapa: Lavalle 523/);
    assert.match(paso.mensaje.texto, /¿Me mandás tu ubicación\?/);
    assert.deepEqual(paso.mensaje.opciones?.map((o) => o.etiqueta), ["No puedo"]);
    assert.equal(paso.sinContar, true);
    assert.doesNotMatch(paso.mensaje.texto, /\{\w+\}/);
  });

  it("explica cómo mandarla en cada canal", () => {
    const enElChat = resolverUbicacion(ctx, undefined, { ...entrante(noEsta("Lavalle 523")), canal: "web" });
    const enTelegram = resolverUbicacion(ctx, undefined, { ...entrante(noEsta("Lavalle 523")), canal: "telegram" });
    assert.ok(enElChat.tipo === "falta" && enTelegram.tipo === "falta");
    assert.match(enElChat.mensaje.texto, /botón 📍/);
    assert.match(enTelegram.mensaje.texto, /elegí «Ubicación»/);
  });

  it("si el buscador está caído no se le pregunta nada, y no lleva la marca", () => {
    const u = ubicada([{ texto: "Lavalle 523" }]);
    assert.equal(u.texto, "Lavalle 523");
    assert.equal(u.sinVerificar, undefined);
  });

  it("con el punto encontrado tampoco", () => {
    const u = ubicada([{ texto: "Lavalle 523", geo: PUNTO_NORTE }]);
    assert.deepEqual(u.punto, { ...PUNTO_NORTE });
    assert.equal(u.sinVerificar, undefined);
  });

  it("«No puedo», con el botón o escrito, carga la dirección como la escribió", () => {
    const respuestas: Turno[] = [
      { seleccion: "sin_ubicacion" },
      { texto: "no puedo" },
      { texto: "No" },
      { texto: "no sé cómo se hace" },
      { texto: "no quiero" },
      { texto: "nada" },
      { texto: "dejalo así" },
      { texto: "cargalo igual" },
    ];
    for (const r of respuestas) {
      const u = ubicada([noEsta("Lavalle 523"), r]);
      assert.equal(u.texto, "Lavalle 523", JSON.stringify(r));
      assert.equal(u.sinVerificar, true, JSON.stringify(r));
    }
  });

  it("si manda la ubicación, quedan la dirección escrita y el punto", () => {
    const u = ubicada([noEsta("Lavalle 523"), { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }]);
    assert.match(u.texto, /^Lavalle 523 · Ubicación compartida: https:/);
    assert.equal(u.legible, "Lavalle 523");
    assert.deepEqual(u.punto, { ...PUNTO_NORTE });
    assert.equal(u.sinVerificar, undefined);
  });

  it("si la ubicación es de otro municipio, no se carga", () => {
    const paso = ultima([noEsta("Lavalle 523"), { ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon}` }]);
    assert.equal(paso.tipo, "fuera_de_la_ciudad");
  });

  it("si la corrige, se busca la nueva; y «es 532» corrige sólo el número", () => {
    const u = ubicada([noEsta("Lavale 523"), { texto: "Lavalle 523", geo: PUNTO_NORTE }]);
    assert.equal(u.texto, "Lavalle 523");
    assert.deepEqual(u.punto, { ...PUNTO_NORTE });

    const paso = ultima([noEsta("Lavalle 523")]);
    assert.ok(paso.tipo === "falta");
    assert.deepEqual(
      direccionParaUbicar({ memoriaUbicacion: paso.memoria }, entrante({ texto: "perdón, es 532" })),
      { texto: "Lavalle 532", buscable: true },
    );
  });

  it("si repite la misma, se le cree y no se le vuelve a preguntar", () => {
    assert.equal(ubicada([noEsta("Lavalle 523"), noEsta("Lavalle 523")]).sinVerificar, true);
    const u = ubicada([
      noEsta("Lavalle 523"),
      noEsta("Lavalle 523 entre Salta y Jujuy", "Lavalle 523 entre Salta y Jujuy"),
    ]);
    assert.match(u.texto, /entre Salta y Jujuy/);
    assert.equal(u.sinVerificar, true);
  });

  it("a la tercera dirección que no está, se carga: ya no es un error de tipeo", () => {
    const pasos = charla([noEsta("Lavalle 523"), noEsta("Salta 811"), noEsta("Jujuy 419")]);
    assert.deepEqual(pasos.map((p) => p.tipo), ["falta", "falta", "ubicada"]);
    const ultimo = pasos.at(-1)!;
    assert.ok(ultimo.tipo === "ubicada" && ultimo.ubicacion.texto === "Jujuy 419" && ultimo.ubicacion.sinVerificar);
  });

  it("si contesta otra cosa se le explica una vez más, y después se carga igual", () => {
    const pasos = charla([noEsta("Lavalle 523"), { texto: "¿cómo hago?" }, { texto: "uh, qué lío" }]);
    assert.deepEqual(pasos.map((p) => p.tipo), ["falta", "falta", "ubicada"]);
    const ultimo = pasos.at(-1)!;
    assert.ok(ultimo.tipo === "ubicada" && ultimo.ubicacion.texto === "Lavalle 523");
  });

  it("una esquina no sale al buscador, pero se le pide la ubicación", () => {
    const texto = "9 de Julio y Matheu";
    const paraElMapa = direccionParaUbicar({}, entrante({ texto }));
    assert.equal(paraElMapa?.buscable, false);
    const paso = ultima([noEsta(texto, paraElMapa!.texto)]);
    assert.ok(paso.tipo === "falta");
    assert.match(paso.mensaje.texto, /en el mapa: 9 de Julio y Matheu\./);
  });

  it("a quien ya dijo que no tiene dirección no se le vuelve a pedir la ubicación", () => {
    const texto = "en el barrio San Cayetano, frente a la escuela 254";
    const paraElMapa = direccionParaUbicar(
      { memoriaUbicacion: { pidioReferencia: true } },
      entrante({ texto }),
    );
    const pasos = charla([{ texto: "no tengo dirección, la calle no tiene nombre" }, noEsta(texto, paraElMapa?.texto)]);
    assert.equal(pasos[1]!.tipo, "ubicada");
    assert.ok(pasos[1]!.tipo === "ubicada" && pasos[1]!.ubicacion.sinVerificar === true);
  });

  it("vaciar el texto desde el panel apaga la pregunta, y la marca queda", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("ubicacion_no_encontrada", "");
    const apagado = contextoPrueba(catalogoPrueba({ textos }));
    const paso = resolverUbicacion(apagado, undefined, entrante(noEsta("Lavalle 523")));
    assert.ok(paso.tipo === "ubicada" && paso.ubicacion.sinVerificar === true);
  });

  it("«no quiero» sale del trámite en ese paso, salvo que se esté pidiendo la ubicación", () => {
    assert.equal(aceptaUnNoSiFaltaElMapa({}), false);
    const paso = ultima([noEsta("Lavalle 523")]);
    assert.ok(paso.tipo === "falta");
    assert.equal(aceptaUnNoSiFaltaElMapa({ memoriaUbicacion: paso.memoria }), true);
  });
});
