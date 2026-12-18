/**
 * Alguien tirando basura: el reclamo que hacía el bot de WhatsApp del área y
 * que Migue derivaba como «infracción» (045).
 *
 * Lo que importa probar es lo que el área va a usar para actuar: el tipo del
 * ticket, la foto con la patente, el lugar y lo que contó el vecino. Y que sin
 * foto el reclamo se tome igual.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoReclamoArrojo as flujo, quienDe } from "./reclamoArrojo.ts";
import { catalogoPrueba, contextoPrueba, dijo, efectoDe, PUNTO_NORTE, simular } from "./_fixtures.ts";

describe("quienDe", () => {
  it("un vehículo se reconoce por cualquier vehículo, o por la patente", () => {
    assert.equal(quienDe("una camioneta blanca tiró escombros"), "vehiculo");
    assert.equal(quienDe("tengo la patente"), "vehiculo");
  });

  it("una persona, si no hay ningún vehículo", () => {
    assert.equal(quienDe("mi vecino tira la basura en la vereda"), "persona");
  });

  it("el vehículo gana: con la patente se identifica a la persona", () => {
    assert.equal(quienDe("un vecino con su camioneta"), "vehiculo");
  });

  it("sin pistas, pregunta", () => {
    assert.equal(quienDe("están tirando basura en la esquina"), null);
  });
});

describe("un vehículo", () => {
  const hastaFoto = [{ seleccion: "vehiculo" }];

  it("pregunta quién fue y, si es un vehículo, pide la patente", () => {
    const s = simular(flujo, hastaFoto);
    assert.ok(dijo(s.dichos, "quién estaba tirando"));
    assert.ok(dijo(s.dichos, "patente"));
    assert.equal(s.estado?.paso, "foto_vehiculo");
  });

  it("si la foto no deja leer la patente, pide otra UNA vez", () => {
    const dudosa = { veredicto: "dudosa", categoria: "otros", detalle: "un auto de lejos" } as const;
    const s = simular(flujo, [...hastaFoto, { imagen: "f1", veredicto: dudosa }]);
    assert.equal(s.estado?.paso, "foto_vehiculo");
    assert.ok(dijo(s.dichos, "un auto de lejos"));

    const s2 = simular(flujo, [...hastaFoto, { imagen: "f1", veredicto: dudosa }, { imagen: "f2", veredicto: dudosa }]);
    assert.equal(s2.estado?.paso, "ubicacion", "a la segunda se acepta y queda marcada");
  });

  it("completo: el ticket tiene el tipo, la foto, el lugar y lo que contó", () => {
    const s = simular(flujo, [
      ...hastaFoto,
      { imagen: "f1", veredicto: { veredicto: "valida", categoria: "otros", detalle: "patente legible" } },
      { texto: "Lamadrid 550" },
      { texto: "ayer a las 20, una camioneta blanca" },
    ]);
    assert.equal(s.estado, null, "terminó");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipo, "Vehículo arrojando basura");
    assert.equal(t.direccion, "Lamadrid 550");
    assert.equal(t.fotoReferencia, "f1");
    assert.equal(t.fotoVeredicto, "valida");
    assert.match(t.notas ?? "", /ayer a las 20/);
    assert.equal(efectoDe(s.efectos, "guardar_media")?.proposito, "reclamo_arrojo");
    assert.ok(dijo([s.dichos.at(-1)!], "Lamadrid 550"), "la confirmación nombra el lugar");
    assert.doesNotMatch(s.dichos.at(-1)!, /\{\w+\}/);
  });

  it("no promete fecha: una denuncia no tiene el plazo de un retiro", () => {
    const s = simular(flujo, [...hastaFoto, { texto: "sin foto" }, { texto: "Lamadrid 550" }, { texto: "hoy a la mañana" }]);
    assert.ok(!dijo([s.dichos.at(-1)!], "plazo"));
    assert.ok(!dijo([s.dichos.at(-1)!], "vence"));
  });
});

describe("una persona", () => {
  it("una foto dudosa alcanza: lo que se busca es de dónde salió", () => {
    const s = simular(flujo, [
      { seleccion: "persona" },
      { imagen: "f1", veredicto: { veredicto: "dudosa", categoria: "otros", detalle: "una vereda" } },
    ]);
    assert.equal(s.estado?.paso, "ubicacion");
  });

  it("sin foto se registra igual, y el ticket lo dice", () => {
    const s = simular(flujo, [
      { seleccion: "persona" },
      { texto: "no tengo foto" },
      { texto: "Lamadrid 550" },
      { texto: "el domingo a la noche" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipo, "Persona arrojando basura");
    assert.equal(t.fotoReferencia, null);
    assert.match(t.notas ?? "", /Sin foto/);
    assert.equal(efectoDe(s.efectos, "guardar_media"), undefined);
  });

  it("si no manda foto ni dice nada, se le recuerda una vez y después sigue", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: "era el de la casa de al lado" }]);
    assert.equal(s.estado?.paso, "foto_persona");
    const s2 = simular(flujo, [{ seleccion: "persona" }, { texto: "era el de la casa de al lado" }, { texto: "la casa verde" }]);
    assert.equal(s2.estado?.paso, "ubicacion");
  });
});

describe("lo que ya dijo no se vuelve a preguntar", () => {
  it("«una camioneta tira escombros en 9 de Julio y Matheu» arranca en la foto, con el lugar", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "una camioneta tira escombros en 9 de Julio y Matheu" });
    assert.equal(s.estado?.paso, "foto_vehiculo");
    const s2 = simular(
      flujo,
      [{ texto: "sin foto" }],
      contextoPrueba(),
      { texto: "una camioneta tira escombros en 9 de Julio y Matheu" },
    );
    assert.equal(s2.estado?.paso, "cuando", "el lugar ya estaba");
  });

  it("con la ubicación de Google Maps, el ticket lleva la zona", () => {
    const s = simular(flujo, [
      { seleccion: "persona" },
      { texto: "sin foto" },
      { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
      { texto: "anoche" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
  });
});

describe("textos", () => {
  it("sin los textos de la 045, usa los de respaldo y no «[falta texto]»", () => {
    const textos = new Map(
      [...catalogoPrueba().textos].filter(([clave]) => !clave.startsWith("arrojo_")),
    );
    const ctx = contextoPrueba(catalogoPrueba({ textos }));
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "sin foto" }, { texto: "Lamadrid 550" }, { texto: "ayer" }], ctx);
    assert.ok(!dijo(s.dichos, "falta texto"));
    assert.ok(dijo([s.dichos.at(-1)!], "Lamadrid 550"));
  });
});
