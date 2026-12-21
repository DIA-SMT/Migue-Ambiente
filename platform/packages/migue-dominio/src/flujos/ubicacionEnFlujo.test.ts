/**
 * Qué lugar no se acepta en el paso «¿dónde es?» (correcciones del área del
 * 21/12/2026): una altura redonda, que es una cuadra y no una casa (punto 11),
 * y un lugar fuera de San Miguel de Tucumán (punto 13).
 *
 * Lo que más importa es el otro lado: que la regla no frene a un vecino de la
 * ciudad. Por eso hay tantas pruebas de lo que SÍ pasa como de lo que no.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { problemaDelLugar, resolverUbicacion } from "./ubicacionEnFlujo.ts";
import { contextoPrueba, entrante, PUNTO_FUERA, PUNTO_NORTE, type Turno } from "./_fixtures.ts";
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
