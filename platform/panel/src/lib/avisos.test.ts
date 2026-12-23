import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { porQueNoAlcanza, textoDelAviso } from "./avisos.ts";
import { comparable, type AvisoSinEvidencia } from "./tipos.ts";

const aviso = (parcial: Partial<AvisoSinEvidencia> = {}): AvisoSinEvidencia => ({
  id: "a1", conversacion_id: null, canal: "web", nombre_usuario: "Vecina de Prueba", quien: "persona",
  relato: null, patente: null, direccion: "Calle Inventada 100", direccion_sin_verificar: false, nota: null,
  zona: null, barrio: null, distrito: null, foto_ref: null, foto_url: null, foto_veredicto: null,
  foto_detalle: null, avisado_en: "2026-12-23T13:40:00Z", estado: "pendiente", ticket_id: null,
  resuelto_por: null, resuelto_en: null, ...parcial,
});

describe("porQueNoAlcanza", () => {
  it("distingue no tener foto, no servir y no haberse podido mirar", () => {
    assert.equal(porQueNoAlcanza(aviso()).texto, "sin foto");
    assert.equal(porQueNoAlcanza(aviso({ foto_ref: "f", foto_veredicto: "dudosa" })).texto, "no se ve quién fue");
    assert.equal(
      porQueNoAlcanza(aviso({ foto_ref: "f", foto_veredicto: "dudosa", quien: "vehiculo" })).texto,
      "no se lee la patente",
    );
  });

  it("la que no se pudo analizar se destaca: puede ser una foto muy buena", () => {
    for (const foto_veredicto of ["no_evaluada", null] as const) {
      const r = porQueNoAlcanza(aviso({ foto_ref: "f", foto_veredicto }));
      assert.equal(r.texto, "la foto no se pudo analizar");
      assert.equal(r.tono, "curso");
    }
  });
});

describe("textoDelAviso", () => {
  it("se encuentra por el lugar, la patente y lo que contó", () => {
    const t = textoDelAviso(aviso({ patente: "AB 123 CD", relato: "una camioneta, anoche", barrio: "Villa Inventada" }));
    for (const q of ["inventada 100", "ab 123", "camioneta", "villa"]) assert.ok(t.includes(comparable(q)), q);
  });
});
