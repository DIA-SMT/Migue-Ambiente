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
import { catalogoPrueba, contextoPrueba, dijo, efectoDe, PUNTO_NORTE, PUNTO_SUR, simular } from "./_fixtures.ts";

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
  const patente = { texto: "AB 123 CD" };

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
    assert.equal(s2.estado?.paso, "patente", "a la segunda se acepta, queda marcada y se pide la patente");
  });

  it("completo: el ticket tiene el tipo, la foto, el lugar y lo que contó", () => {
    const s = simular(flujo, [
      ...hastaFoto,
      { imagen: "f1", veredicto: { veredicto: "valida", categoria: "otros", detalle: "patente legible" } },
      patente,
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
    assert.match(t.notas ?? "", /Patente: AB 123 CD/);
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

describe("la patente (correcciones del área, 21/12/2026)", () => {
  const foto = { imagen: "f1", veredicto: { veredicto: "valida", categoria: "otros", detalle: "un auto" } } as const;

  it("después de la foto la pide escrita, explicando que tiene que leerse", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, foto]);
    assert.equal(s.estado?.paso, "patente");
    assert.ok(dijo(s.dichos, "labrar la multa"));
    assert.ok(dijo(s.dichos, "AB 123 CD o ABC 123"));
  });

  // El caso de la prueba del área: once dígitos no son una patente.
  it("sin formato argentino la pide de nuevo", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, foto, { texto: "21312321423" }]);
    assert.equal(s.estado?.paso, "patente");
    assert.equal(s.estado?.intentos, 1);
  });

  it("acepta los cuatro formatos, y va a las notas como se lee en la chapa", () => {
    const casos: [string, string][] = [
      ["ab123cd", "AB 123 CD"],
      ["ABC 123", "ABC 123"],
      ["A 123 BCD", "A 123 BCD"],
      ["123-abc", "123 ABC"],
    ];
    for (const [escrita, leida] of casos) {
      const s = simular(flujo, [{ seleccion: "vehiculo" }, foto, { texto: escrita }, { texto: "Lamadrid 552" }, { texto: "ayer" }]);
      assert.match(efectoDe(s.efectos, "crear_ticket")!.datos.notas ?? "", new RegExp(`Patente: ${leida}\\.`), escrita);
    }
  });

  it("si ya la escribió como patente, no la vuelve a pedir", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "sin foto, la patente es AA 456 BB" }]);
    assert.equal(s.estado?.paso, "ubicacion");
  });

  it("a una persona no se le pide patente", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, foto]);
    assert.equal(s.estado?.paso, "ubicacion");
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
  // Desde el 21/12/2026 un vehículo pasa por el paso de la patente después de
  // la foto (punto 10 de las correcciones del área).
  const patente = { texto: "AB 123 CD" };
  const ENLACE = `https://www.google.com/maps?q=${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}`;

  it("REGRESIÓN · el enlace mandado mientras pide la foto se anota, y no se pregunta dónde", () => {
    // Lo que pasó al probarlo (diciembre de 2026): el vecino pegó el enlace de
    // Google Maps cuando se le pedía la foto, el bot le volvió a pedir la foto,
    // y después del «sin foto» le preguntó «¿Dónde pasó?».
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }]);
    assert.equal(s.estado?.paso, "foto_vehiculo", "la foto se le recuerda una vez");
    assert.ok(dijo([s.dichos.at(-1)!], "Anoté el lugar"));

    const s2 = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, { texto: "sin foto" }, patente]);
    assert.equal(s2.estado?.paso, "cuando", "salta la pregunta del lugar");
    assert.ok(!dijo(s2.dichos, "¿Dónde pasó?"));
    assert.equal(s2.dichos.filter((m) => m.includes("Anoté el lugar")).length, 1, "el eco va una sola vez");
  });

  it("el recordatorio de la foto cuenta: a la próxima sigue aunque no diga «sin foto»", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: ENLACE }, { texto: "era el de la casa de al lado" }]);
    assert.equal(s.estado?.paso, "cuando");
  });

  it("el pin mientras pregunta quién fue también se anota", () => {
    const s = simular(flujo, [{ ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }, { seleccion: "vehiculo" }, { texto: "sin foto" }, patente]);
    assert.equal(s.estado?.paso, "cuando");
  });

  it("con el lugar por enlace, el ticket lleva la zona y el enlace no ensucia las notas", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, { texto: "sin foto" }, patente, { texto: "anoche" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
    assert.doesNotMatch(t.notas ?? "", /google\.com/);
  });

  it("un pin en el paso de cuándo corrige el lugar y vuelve a preguntar cuándo", () => {
    const sur = `https://www.google.com/maps?q=${PUNTO_SUR.lat},${PUNTO_SUR.lon}`;
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, { texto: "sin foto" }, patente, { texto: sur }]);
    assert.equal(s.estado?.paso, "cuando");
    const s2 = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, { texto: "sin foto" }, patente, { texto: sur }, { texto: "anoche" }]);
    assert.equal(efectoDe(s2.efectos, "crear_ticket")!.datos.zona, "Zona Sur");
  });

  for (const descripcion of ["una Hilux patente AE 456 KL", "un Fiat 147 rojo", "un Fiat y una moto"]) {
    it(`«${descripcion}» describe el vehículo: no se toma como lugar`, () => {
      // El lector de direcciones lo lee como calle y altura o como esquina.
      // Antes del paso que pregunta dónde, sólo vale un pin o un enlace.
      const alPedirlo = simular(flujo, [], contextoPrueba(), { texto: `${descripcion} tiró escombros` });
      assert.equal(alPedirlo.estado?.datos["ubicacion"], undefined, "al pedirlo");

      const enLaFoto = simular(flujo, [{ seleccion: "vehiculo" }, { texto: descripcion }, { texto: "sin foto" }, patente]);
      assert.equal(enLaFoto.estado?.paso, "ubicacion", "mientras pide la foto");
    });
  }

  it("REGRESIÓN · «una camioneta tira escombros en 9 de Julio y Matheu» anota el lugar y no lo pregunta", () => {
    // Lo que se vio al probarlo (diciembre de 2026): el lugar del primer
    // mensaje se perdía y después de la foto se preguntaba «¿Dónde pasó?».
    const primero = { texto: "una camioneta tira escombros en 9 de Julio y Matheu" };
    const s = simular(flujo, [], contextoPrueba(), primero);
    assert.equal(s.estado?.paso, "foto_vehiculo");
    assert.ok(dijo(s.dichos, "Anoté el lugar: 9 de Julio y Matheu"), "se lo confirma enseguida");

    const s2 = simular(flujo, [{ texto: "sin foto" }, patente], contextoPrueba(), primero);
    assert.equal(s2.estado?.paso, "cuando");
    assert.equal(s2.dichos.filter((m) => m.includes("Anoté el lugar")).length, 1, "y una sola vez");
  });

  it("«sin foto, fue en Lamadrid 550» mientras pide la foto: anota el lugar y lo que contó", () => {
    const s = simular(flujo, [
      { seleccion: "vehiculo" },
      { texto: "sin foto, una camioneta blanca, fue en Lamadrid 550" },
      patente,
      { texto: "anoche" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lamadrid 550");
    assert.match(t.notas ?? "", /camioneta blanca/);
  });

  it("«un Corsa 2008» mientras pide la foto describe el vehículo: no es el lugar", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "sin foto, un Corsa 2008" }, patente]);
    assert.equal(s.estado?.paso, "ubicacion");
    const s2 = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "Corsa 2008" }, { texto: "sin foto" }, patente]);
    assert.equal(s2.estado?.paso, "ubicacion");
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
    const s = simular(
      flujo,
      [{ seleccion: "vehiculo" }, { texto: "sin foto" }, { texto: "AB 123 CD" }, { texto: "Lamadrid 550" }, { texto: "ayer" }],
      ctx,
    );
    assert.ok(!dijo(s.dichos, "falta texto"));
    assert.ok(dijo([s.dichos.at(-1)!], "Lamadrid 550"));
  });
});

describe("el mapa no encuentra el lugar (correcciones del área, punto 12)", () => {
  const noEsta = (consulta: string) => ({ geo: { noEsta: true, consulta } }) as const;

  it("dicho mientras pide la foto, se pregunta recién al llegar al lugar", () => {
    const s = simular(flujo, [
      { seleccion: "persona" },
      { texto: "sin foto, fue en Lamadrid 550", ...noEsta("Lamadrid 550") },
    ]);
    assert.equal(s.estado?.paso, "ubicacion");
    assert.ok(dijo([s.dichos.at(-1)!], "No encontré esa dirección en el mapa: Lamadrid 550"));
  });

  it("en el paso del lugar, «No puedo» lo carga con la marca y sin ensuciar el relato", () => {
    const s = simular(flujo, [
      { seleccion: "persona" },
      { texto: "sin foto" },
      { texto: "Lamadrid 550", ...noEsta("Lamadrid 550") },
      { texto: "no puedo" },
      { texto: "anoche" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lamadrid 550");
    assert.equal(t.sinVerificar, true);
    assert.doesNotMatch(t.notas ?? "", /no puedo/);
  });
});
