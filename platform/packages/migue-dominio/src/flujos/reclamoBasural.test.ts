/**
 * El aviso de basural o volcadero (043).
 *
 * Lo pidió el área: «No estaría la opción de volcadero o basural». Hasta acá un
 * vecino que avisaba de un basural terminaba como «no pasó el camión», y uno
 * que pedía «que limpien un volcadero» recibía «no tengo esa información».
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoReclamoBasural as flujo } from "./reclamoBasural.ts";
import { catalogoPrueba, contextoPrueba, dijo, efectoDe, PUNTO_NORTE, PUNTO_SUR, simular } from "./_fixtures.ts";

const VOLCADERO = {
  veredicto: "valida",
  categoria: "volcadero",
  detalle: "escombros y ramas sobre la vereda",
} as const;

describe("desde el menú", () => {
  it("pide el lugar, después la foto, y registra", () => {
    const s = simular(flujo, [
      { texto: "Lavalle y Salta" },
      { imagen: "foto-1", veredicto: VOLCADERO },
    ]);
    assert.ok(dijo(s.dichos, "9 de Julio y Matheu"), "el ejemplo de esquina, en la primera pregunta");
    assert.ok(dijo(s.dichos, "Anoté el lugar: Lavalle y Salta."), "repite lo que entendió");
    assert.equal(s.estado, null, "terminó");

    const ticket = efectoDe(s.efectos, "crear_ticket")!;
    assert.equal(ticket.datos.tipo, "Basural o Volcadero");
    assert.equal(ticket.datos.direccion, "Esquina Lavalle y Salta");
    assert.equal(ticket.datos.tipoResiduo, "volcadero");
    assert.equal(ticket.datos.fotoReferencia, "foto-1");
    assert.equal(efectoDe(s.efectos, "guardar_media")?.proposito, "reclamo_basural");
    assert.ok(dijo(s.dichos, "registré el aviso del basural en Lavalle y Salta"));
  });

  it("sin foto también se registra, y a la segunda no insiste", () => {
    const sinFoto = simular(flujo, [{ texto: "Lavalle 523" }, { texto: "no tengo foto" }]);
    assert.equal(sinFoto.estado, null);
    assert.equal(efectoDe(sinFoto.efectos, "crear_ticket")?.datos.fotoReferencia, null);

    const otraCosa = simular(flujo, [
      { texto: "Lavalle 523" },
      { texto: "hace meses que tiran cosas" },
      { texto: "es un desastre" },
    ]);
    assert.equal(otraCosa.estado, null, "a la segunda registra sin foto");
    const notas = efectoDe(otraCosa.efectos, "crear_ticket")?.datos.notas ?? "";
    assert.match(notas, /hace meses que tiran cosas/, "lo que contó va a las notas");
  });

  it("con la foto vacía desde el panel, no la pide", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("basural_pedir_foto", "");
    const s = simular(flujo, [{ texto: "Lavalle 523" }], contextoPrueba(catalogoPrueba({ textos })));
    assert.equal(s.estado, null);
    assert.ok(!dijo(s.dichos, "¿Tenés una foto"));
  });

  it("una ubicación mandada mientras pide la foto corrige el lugar", () => {
    const s = simular(flujo, [
      { texto: "Lavalle y Salta" },
      { ubicacion: "-26.8241,-65.2226" },
      { texto: "sin foto" },
    ]);
    assert.ok(dijo(s.dichos, "cambié el lugar por la ubicación que me mandaste"));
    assert.equal(
      efectoDe(s.efectos, "crear_ticket")?.datos.direccion,
      "Ubicación compartida: https://www.google.com/maps?q=-26.824100,-65.222600",
    );
  });

  it("REGRESIÓN · un lugar mal tipeado se corrige escribiéndolo de nuevo", () => {
    // Lo que pasó al probarlo: «ivo en 9 de Julio y Matheu» quedó como la calle
    // «ivo en 9 de Julio», y la corrección del vecino se tomó como comentario.
    const s = simular(flujo, [
      { texto: "Lavalle y Salta" },
      { texto: "perdón, es en 9 de Julio y Matheu" },
      { imagen: "foto-c" },
    ]);
    assert.ok(dijo(s.dichos, "cambié el lugar por 9 de Julio y Matheu"));
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Esquina 9 de Julio y Matheu");

    const conTypo = simular(flujo, [{ texto: "ivo en 9 de Julio y Matheu" }, { texto: "sin foto" }]);
    assert.equal(efectoDe(conTypo.efectos, "crear_ticket")?.datos.direccion, "Esquina 9 de Julio y Matheu");
  });

  it("lo que cuenta junto con el lugar queda en el caso", () => {
    const s = simular(flujo, [
      { texto: "vivo en 9 de Julio y Matheu. Desde hace 5 meses tiran basura en la esquina" },
      { texto: "sin foto" },
    ]);
    assert.match(efectoDe(s.efectos, "crear_ticket")?.datos.notas ?? "", /hace 5 meses/);
  });

  it("acepta la ubicación compartida", () => {
    const s = simular(flujo, [{ ubicacion: "-26.8241,-65.2226,12" }, { texto: "sin foto" }]);
    const ticket = efectoDe(s.efectos, "crear_ticket")!;
    assert.equal(ticket.datos.direccion, "Ubicación compartida: https://www.google.com/maps?q=-26.824100,-65.222600");
    assert.ok(dijo(s.dichos, "registré el aviso del basural en la ubicación que me mandaste"));
  });
});

describe("desde el primer mensaje", () => {
  it("«Vivo en 9 de Julio y Matheu…» ya trae el lugar: no se vuelve a preguntar", () => {
    const s = simular(flujo, [{ texto: "sin foto" }], contextoPrueba(), {
      texto:
        "Buen dia. Vivo en 9 de Julio y Matheu. Desde hace 5 meses estan usando la esquina, para dejar residuos en la vereda.",
    });
    assert.ok(!dijo(s.dichos, "necesito saber dónde"), "no pregunta lo que ya dijo");
    assert.ok(dijo(s.dichos, "Anoté el lugar: 9 de Julio y Matheu."));
    const ticket = efectoDe(s.efectos, "crear_ticket")!;
    assert.equal(ticket.datos.direccion, "Esquina 9 de Julio y Matheu");
    assert.match(ticket.datos.notas ?? "", /hace 5 meses/, "el relato queda en el caso");
  });

  it("con lugar y foto en el mismo mensaje, se registra de una", () => {
    const s = simular(flujo, [], contextoPrueba(), {
      texto: "hay un volcadero en Viamonte e Italia",
      imagen: "foto-2",
      veredicto: VOLCADERO,
    });
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Esquina Viamonte e Italia");
  });

  it("«necesito que limpien un volcadero» pregunta dónde", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "necesito que limpien un volcadero" });
    assert.equal(s.estado?.paso, "ubicacion");
    assert.ok(dijo(s.dichos, "necesito saber dónde"));
  });
});

describe("cuando no se puede saber dónde", () => {
  it("después de explicar cómo mandar la ubicación, registra igual y avisa a una persona", () => {
    const s = simular(flujo, [
      { texto: "la calle no tiene nombre" },
      { texto: "no se" },
      { texto: "no se como" },
      { texto: "no se" },
      { texto: "no se" },
    ]);
    assert.ok(dijo(s.dichos, "ubicación"), "primero explica cómo mandarla");
    assert.equal(s.estado, null, "no abandona: registra");
    assert.equal(s.abandonadoPor, undefined);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "");
    const alerta = efectoDe(s.efectos, "crear_alerta_asesor");
    assert.ok(alerta, "hay una alerta para que lo contacten");
    assert.match(alerta.datos.motivo ?? "", /la calle no tiene nombre/, "con lo que el vecino fue diciendo");
    assert.ok(dijo(s.dichos, "le avisé a una persona del equipo"));
  });
});

describe("la zona del aviso (045)", () => {
  it("con el pin, el ticket lleva la zona y el punto para el mapa del panel", () => {
    const s = simular(flujo, [{ ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }, { texto: "sin foto" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
    assert.deepEqual(t.punto, PUNTO_NORTE);
  });

  it("el lugar escrito al pedirlo, si el geocodificador lo ubicó, también", () => {
    const s = simular(flujo, [{ texto: "sin foto" }], contextoPrueba(), {
      texto: "hay un basural en Lavalle 523",
      geo: { ...PUNTO_SUR, consulta: "Lavalle 523" },
    });
    assert.equal(efectoDe(s.efectos, "crear_ticket")!.datos.zona, "Zona Sur");
  });

  it("al corregir el lugar, la zona sigue al lugar nuevo", () => {
    const s = simular(flujo, [
      { texto: "Lavalle y Salta" },
      { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
      { texto: "sin foto" },
    ]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")!.datos.zona, "Zona Norte");
  });

  it("el ticket lleva también el barrio y el distrito del punto (047)", () => {
    const s = simular(flujo, [{ ubicacion: `${PUNTO_SUR.lat},${PUNTO_SUR.lon}` }, { texto: "sin foto" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio, "Sur");
    assert.equal(t.distrito, 10);
  });
});

describe("el mapa no encuentra el lugar (correcciones del área, punto 12)", () => {
  const noEsta = (consulta: string) => ({ geo: { noEsta: true, consulta } }) as const;

  it("pide la ubicación, y «No puedo» no termina en el relato", () => {
    const s = simular(flujo, [
      { texto: "Lavalle 523", ...noEsta("Lavalle 523") },
      { texto: "no puedo" },
      { texto: "sin foto" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lavalle 523");
    assert.equal(t.sinVerificar, true);
    assert.doesNotMatch(t.notas ?? "", /no puedo|Lavalle/);
  });

  it("dicho en el primer mensaje, abre pidiendo la ubicación y no el lugar de nuevo", () => {
    const s = simular(flujo, [], contextoPrueba(), {
      texto: "hay un basural en Viamonte e Italia",
      ...noEsta("Esquina Viamonte e Italia"),
    });
    assert.equal(s.estado?.paso, "ubicacion");
    assert.ok(dijo(s.dichos, "No encontré esa dirección en el mapa: Viamonte e Italia"));
    assert.ok(!dijo(s.dichos, "necesito saber dónde"));
  });

  it("al corregir el lugar mientras pide la foto, también, y después vuelve a la foto", () => {
    const s = simular(flujo, [
      { texto: "Lavalle y Salta" },
      { texto: "perdón, es en Jujuy 419", ...noEsta("Jujuy 419") },
      { seleccion: "sin_ubicacion" },
      { texto: "sin foto" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Jujuy 419");
    assert.equal(t.sinVerificar, true);
  });
});
