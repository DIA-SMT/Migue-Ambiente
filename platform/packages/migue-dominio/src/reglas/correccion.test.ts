/**
 * «Quiero corregir la dirección», dicho de todas las formas. Lo que NO es también
 * importa, pero menos: el orquestador exige además un retiro en curso.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { direccionNuevaEn, pideCorregirLaDireccion } from "./correccion.ts";

describe("pideCorregirLaDireccion", () => {
  it("lo reconoce", () => {
    for (const texto of [
      "corregir la dirección",
      "Quiero corregir la dirección de mi pedido",
      "necesito cambiar la direccion",
      "¿puedo cambiar el domicilio?",
      "me equivoqué de dirección",
      "me equivoqué en la dirección",
      "puse mal la dirección",
      "Hola! escribí mal la dirección, es Lavalle 532",
      "la dirección está mal",
      "la dirección que puse es incorrecta",
      "la dirección no es Lavalle 523, es Lavalle 532",
      "hay un error en la dirección",
    ]) {
      assert.ok(pideCorregirLaDireccion(texto), texto);
    }
  });

  it("no se confunde", () => {
    for (const texto of [
      "",
      "¿cuál es la dirección del punto verde?",
      "mi dirección es Lavalle 523",
      "quiero cambiar la dirección del DNI",
      "¿dónde cambio el domicilio de la licencia?",
      "necesito que retiren escombros en Lavalle 523",
      "cambio de aceite, ¿dónde lo tiro?",
      "¿qué días pasa el camión?",
    ]) {
      assert.ok(!pideCorregirLaDireccion(texto), texto);
    }
  });
});

describe("direccionNuevaEn", () => {
  it("con las dos nombradas, toma la buena", () => {
    for (const texto of [
      "la dirección no es Lavalle 523, es Lavalle 532",
      "no es Lavalle 523 sino Lavalle 532",
      "quiero cambiar la dirección de Lavalle 523 a Lavalle 532",
      "cambiar la dirección a Lavalle 532",
      "corregir la dirección por Lavalle 532",
      "me equivoqué de dirección es Lavalle 532",
      "la dirección correcta es Lavalle 532",
    ]) {
      assert.equal(direccionNuevaEn(texto)?.texto, "Lavalle 532", texto);
    }
    assert.equal(
      direccionNuevaEn("quiero cambiar la dirección, es en la esquina de Salta y Jujuy")?.texto,
      "Esquina Salta y Jujuy",
    );
  });

  it("una seña detrás de la dirección no la reemplaza", () => {
    assert.match(direccionNuevaEn("puse mal la dirección, es Lavalle 532 a la vuelta de la plaza")!.texto, /^Lavalle 532/);
  });

  it("sin dirección nueva, null", () => {
    for (const texto of ["quiero corregir la dirección", "puse mal la dirección", "la dirección está mal"]) {
      assert.equal(direccionNuevaEn(texto), null, texto);
    }
  });
});
