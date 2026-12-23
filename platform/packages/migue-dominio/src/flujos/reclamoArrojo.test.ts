/**
 * Alguien tirando basura: el reclamo que hacía el bot de WhatsApp del área y
 * que Migue derivaba como «infracción» (045).
 *
 * Lo que importa probar es lo que el área va a usar para actuar: el tipo del
 * ticket, la foto con la patente, el lugar y lo que contó el vecino. Y desde la
 * 053, la frontera entre las dos cosas que puede salir de acá: con una foto que
 * sirve, un reclamo; sin ella, un aviso que sólo ve el área, sin que al vecino
 * se le diga que le falta evidencia.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoReclamoArrojo as flujo, quienDe } from "./reclamoArrojo.ts";
import { AHORA, catalogoPrueba, contextoPrueba, dijo, efectoDe, PUNTO_NORTE, simular } from "./_fixtures.ts";

/** Fotos según lo que dijo la visión. */
const foto = (veredicto: "valida" | "dudosa" | "no_corresponde", detalle = "un auto") =>
  ({ imagen: `foto-${veredicto}`, veredicto: { veredicto, categoria: "otros", detalle } }) as const;
const SIRVE = foto("valida", "una camioneta con la patente AB 123 CD");
/** Sin veredicto: la visión está apagada, o falló. */
const SIN_ANALIZAR = { imagen: "foto-x" };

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
    assert.equal(s2.estado?.paso, "ubicacion", "a la segunda sigue: sin una patente legible no se le pide escrita");
  });

  it("completo: el ticket tiene el tipo, la foto, el lugar y lo que contó", () => {
    const s = simular(flujo, [
      ...hastaFoto,
      { imagen: "f1", veredicto: { veredicto: "valida", categoria: "otros", detalle: "patente legible" } },
      patente,
      { texto: "Lamadrid 550, ayer a las 20, una camioneta blanca" },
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
    const s = simular(flujo, [...hastaFoto, SIRVE, patente, { texto: "Lamadrid 550" }]);
    assert.ok(efectoDe(s.efectos, "crear_ticket"));
    assert.ok(!dijo([s.dichos.at(-1)!], "plazo"));
    assert.ok(!dijo([s.dichos.at(-1)!], "vence"));
  });
});

describe("la patente (correcciones del área, 21/12/2026)", () => {
  it("después de la foto la pide escrita, explicando que tiene que leerse", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, SIRVE]);
    assert.equal(s.estado?.paso, "patente");
    assert.ok(dijo(s.dichos, "labrar la multa"));
    assert.ok(dijo(s.dichos, "AB 123 CD o ABC 123"));
  });

  // El caso de la prueba del área: once dígitos no son una patente.
  it("sin formato argentino la pide de nuevo", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, SIRVE, { texto: "21312321423" }]);
    assert.equal(s.estado?.paso, "patente");
    assert.equal(s.dichos.filter((d) => d.includes("Escribinos también la patente")).length, 2);
  });

  it("a la tercera que no sale bien se carga igual, con la que se lee en la foto", () => {
    const mal = [{ texto: "21312321423" }, { texto: "no sé" }, { texto: "ABB 12" }];
    const s = simular(flujo, [{ seleccion: "vehiculo" }, SIRVE, ...mal, { texto: "Lamadrid 550" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.match(t.notas ?? "", /Patente leída de la foto: AB 123 CD\. .*confirmala en la foto\./);
    assert.match(t.notas ?? "", /21312321423/, "lo que escribió también queda");
    assert.ok(dijo([s.dichos.at(-1)!], "Registré tu reclamo en Lamadrid 550"));
  });

  it("si el modelo no la transcribió, las notas mandan a mirar la foto", () => {
    const mal = [{ texto: "1" }, { texto: "2" }, { texto: "3" }];
    const s = simular(flujo, [{ seleccion: "vehiculo" }, foto("valida", "una camioneta"), ...mal, { texto: "Lamadrid 550" }]);
    assert.match(efectoDe(s.efectos, "crear_ticket")!.datos.notas ?? "", /no pudo escribir la patente: mirala en la foto/);
  });

  it("acepta los cuatro formatos, y va a las notas como se lee en la chapa", () => {
    const casos: [string, string][] = [
      ["ab123cd", "AB 123 CD"],
      ["ABC 123", "ABC 123"],
      ["A 123 BCD", "A 123 BCD"],
      ["123-abc", "123 ABC"],
    ];
    for (const [escrita, leida] of casos) {
      const s = simular(flujo, [{ seleccion: "vehiculo" }, SIRVE, { texto: escrita }, { texto: "Lamadrid 552" }]);
      assert.match(efectoDe(s.efectos, "crear_ticket")!.datos.notas ?? "", new RegExp(`Patente: ${leida}\\.`), escrita);
    }
  });

  it("si ya la escribió como patente, no la vuelve a pedir", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { ...SIRVE, texto: "la patente es AA 456 BB" }, { texto: "Lamadrid 550" }]);
    assert.match(efectoDe(s.efectos, "crear_ticket")!.datos.notas ?? "", /Patente: AA 456 BB\./);
  });

  it("sin una foto que sirva no se la pide: no la tiene, y no hay multa que labrar", () => {
    for (const turno of [{ texto: "no tengo foto" }, SIN_ANALIZAR]) {
      const s = simular(flujo, [{ seleccion: "vehiculo" }, turno]);
      assert.equal(s.estado?.paso, "ubicacion");
    }
  });

  it("las demás fotos de un álbum no gastan los intentos ni reemplazan la que sirve", () => {
    const s = simular(flujo, [
      { seleccion: "vehiculo" }, SIRVE, foto("dudosa"), SIN_ANALIZAR, foto("dudosa"),
      { texto: "AB 123 CD" }, { texto: "Lamadrid 550" },
    ]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.fotoReferencia, "foto-valida");
  });

  it("a una persona no se le pide patente", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, SIRVE]);
    assert.equal(s.estado?.paso, "ubicacion");
  });
});

describe("una persona", () => {
  it("con una foto donde se la ve, es un reclamo", () => {
    const s = simular(flujo, [
      { seleccion: "persona" }, foto("valida", "un hombre dejando bolsas"), { texto: "Lamadrid 550" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipo, "Persona arrojando basura");
    assert.equal(efectoDe(s.efectos, "crear_aviso"), undefined);
  });

  it("la foto de un basural donde no hay nadie se pide de nuevo UNA vez", () => {
    // La prueba del área: el bot la aceptó como si se viera a alguien.
    const basural = foto("dudosa", "un montón de bolsas en un terreno");
    const s = simular(flujo, [{ seleccion: "persona" }, basural]);
    assert.equal(s.estado?.paso, "foto_persona");
    assert.ok(dijo([s.dichos.at(-1)!], "En la foto veo un montón de bolsas en un terreno. ¿Tenés otra"));

    const s2 = simular(flujo, [{ seleccion: "persona" }, basural, basural, { texto: "Lamadrid 550" }]);
    assert.ok(efectoDe(s2.efectos, "crear_aviso"));
    assert.equal(efectoDe(s2.efectos, "crear_ticket"), undefined);
  });

  it("si a la segunda manda una que sirve, es un reclamo", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, foto("no_corresponde"), foto("valida"), { texto: "Lamadrid 550" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.fotoReferencia, "foto-valida");
  });

  it("si no manda foto ni dice nada, se le recuerda una vez y después sigue", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: "era el de la casa de al lado" }]);
    assert.equal(s.estado?.paso, "foto_persona");
    assert.ok(dijo([s.dichos.at(-1)!], "Me falta la foto"));
    const s2 = simular(flujo, [{ seleccion: "persona" }, { texto: "era el de la casa de al lado" }, { texto: "la casa verde" }]);
    assert.equal(s2.estado?.paso, "ubicacion");
  });

  it("el recordatorio no le saca la segunda oportunidad a una foto que no sirve", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: "ahí va" }, foto("dudosa")]);
    assert.equal(s.estado?.paso, "foto_persona");
  });
});

describe("el aviso sin evidencia clara (correcciones del área, puntos 18 y 19)", () => {
  it("sin foto: pide el lugar igual, agradece, y no crea un reclamo ni un pedido de asesor", () => {
    const s = simular(flujo, [
      { seleccion: "vehiculo" },
      { texto: "no tengo foto, era una camioneta blanca, patente AB 123 CD" },
      { texto: "Lamadrid 550" },
    ]);
    assert.equal(s.estado, null);
    assert.deepEqual(s.efectos.map((e) => e.tipo), ["crear_aviso"]);
    const a = efectoDe(s.efectos, "crear_aviso")!.datos;
    assert.equal(a.quien, "vehiculo");
    assert.equal(a.direccion, "Lamadrid 550");
    assert.equal(a.patente, "AB 123 CD");
    assert.match(a.relato ?? "", /camioneta blanca/);
    assert.equal(a.fotoReferencia, null);
    assert.equal(s.dichos.at(-1), "✅ Registramos tu aviso. Gracias por avisarnos.");
  });

  it("«no tengo», solo, no va como algo que contó", () => {
    const s = simular(flujo, [{ texto: "no tengo foto" }, { texto: "Lamadrid 550" }], contextoPrueba(), {
      texto: "un vecino tira la basura en la vereda",
    });
    assert.equal(efectoDe(s.efectos, "crear_aviso")!.datos.relato, "un vecino tira la basura en la vereda");
  });

  it("en ningún momento le dice que le falta evidencia, ni le ofrece seguir «sin foto»", () => {
    for (const quien of ["vehiculo", "persona"]) {
      const s = simular(flujo, [
        { seleccion: quien }, { texto: "¿qué?" }, foto("dudosa"), { texto: "no tengo otra" }, { texto: "Lamadrid 550" },
      ]);
      assert.ok(efectoDe(s.efectos, "crear_aviso"), quien);
      assert.ok(!s.dichos.some((d) => /sin foto|evidencia|no se puede|no podemos|aviso sin/i.test(d)), s.dichos.join("\n"));
    }
  });

  it("con una foto que no sirve, la foto y lo que se vio van con el aviso", () => {
    const s = simular(flujo, [
      { seleccion: "persona" }, foto("no_corresponde", "una vereda"), { texto: "no" }, { texto: "Lamadrid 550" },
    ]);
    const a = efectoDe(s.efectos, "crear_aviso")!.datos;
    assert.equal(a.fotoReferencia, "foto-no_corresponde");
    assert.equal(a.fotoVeredicto, "no_corresponde");
    assert.equal(a.fotoDetalle, "una vereda");
    assert.equal(efectoDe(s.efectos, "guardar_media")?.referencia, "foto-no_corresponde");
  });

  it("una foto que no se pudo analizar no se pide de nuevo: el problema es nuestro", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, SIN_ANALIZAR, { texto: "Lamadrid 550" }]);
    assert.equal(efectoDe(s.efectos, "crear_aviso")?.datos.fotoVeredicto, "no_evaluada");
  });

  it("la foto que aparece recién cuando se le pregunta dónde también cuenta", () => {
    const s = simular(flujo, [
      { seleccion: "vehiculo" }, { texto: "no tengo foto" }, SIRVE, { texto: "Lamadrid 550" }, { texto: "AB 123 CD" },
    ]);
    assert.ok(dijo(s.dichos, "Recibí la foto, gracias"));
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.fotoReferencia, "foto-valida");
  });

  it("si no puede decir dónde, el aviso queda igual, sin molestar a un asesor", () => {
    const no = { texto: "no sé la dirección, la calle no tiene nombre" };
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: "no tengo foto" }, no, no, no, no]);
    assert.deepEqual(s.efectos.map((e) => e.tipo), ["crear_aviso"]);
    assert.equal(efectoDe(s.efectos, "crear_aviso")!.datos.direccion, null);
  });

  it("de otro municipio no se carga, ni como aviso", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: "no tengo foto" }, { texto: "Lamadrid 550, Yerba Buena" }]);
    assert.equal(efectoDe(s.efectos, "crear_aviso"), undefined);
  });
});

describe("la fecha y la hora se guardan solas (punto 18)", () => {
  it("no se pregunta cuándo pasó", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, SIRVE, { texto: "Lamadrid 550" }]);
    assert.equal(s.estado, null, "con el lugar, termina");
    assert.ok(!s.dichos.some((d) => /qué día|a qué hora|cuándo/i.test(d)));
  });

  it("queda la hora en que mandó la foto o, sin foto, la de su primer mensaje", () => {
    const conFoto = simular(flujo, [{ seleccion: "persona" }, SIRVE, { texto: "Lamadrid 550" }]);
    assert.deepEqual(efectoDe(conFoto.efectos, "crear_ticket")!.datos.avisadoEn, AHORA);
    const sinFoto = simular(flujo, [{ seleccion: "persona" }, { texto: "no tengo foto" }, { texto: "Lamadrid 550" }]);
    assert.deepEqual(efectoDe(sinFoto.efectos, "crear_aviso")!.datos.avisadoEn, AHORA);
  });

  it("si cuenta cuándo pasó al lado del lugar, va al relato y no a la dirección", () => {
    for (const texto of ["Lamadrid 550, anoche", "Lamadrid 550 ayer a la noche", "fue ayer en Lamadrid 550"]) {
      const s = simular(flujo, [{ seleccion: "persona" }, { texto: "no tengo foto" }, { texto }]);
      const a = efectoDe(s.efectos, "crear_aviso")!.datos;
      assert.equal(a.direccion, "Lamadrid 550", texto);
      assert.match(a.relato ?? "", /anoche|ayer/, texto);
    }
  });
});

describe("lo que ya dijo no se vuelve a preguntar", () => {
  const patente = { texto: "AB 123 CD" };
  const ENLACE = `https://www.google.com/maps?q=${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}`;

  it("REGRESIÓN · el enlace mandado mientras pide la foto se anota, y no se pregunta dónde", () => {
    // Lo que pasó al probarlo (diciembre de 2026): el vecino pegó el enlace de
    // Google Maps cuando se le pedía la foto, el bot le volvió a pedir la foto,
    // y después del «sin foto» le preguntó «¿Dónde pasó?».
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }]);
    assert.equal(s.estado?.paso, "foto_vehiculo", "la foto se le recuerda una vez");
    assert.ok(dijo([s.dichos.at(-1)!], "Anoté el lugar"));

    const s2 = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, SIRVE, patente]);
    assert.equal(s2.estado, null, "con la patente ya está todo");
    assert.ok(!dijo(s2.dichos, "¿Dónde pasó?"));
    assert.equal(s2.dichos.filter((m) => m.includes("Anoté el lugar")).length, 1, "el eco va una sola vez");
  });

  it("el recordatorio de la foto cuenta: a la próxima sigue aunque no diga que no tiene", () => {
    const s = simular(flujo, [{ seleccion: "persona" }, { texto: ENLACE }, { texto: "era el de la casa de al lado" }]);
    assert.ok(efectoDe(s.efectos, "crear_aviso"));
  });

  it("el pin mientras pregunta quién fue también se anota", () => {
    const s = simular(flujo, [{ ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }, { seleccion: "persona" }, { texto: "sin foto" }]);
    assert.equal(efectoDe(s.efectos, "crear_aviso")?.datos.zona, "Zona Norte");
  });

  it("con el lugar por enlace, el reclamo lleva la zona y el enlace no ensucia las notas", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: ENLACE }, SIRVE, patente]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
    assert.doesNotMatch(t.notas ?? "", /google\.com/);
  });

  for (const descripcion of ["una Hilux patente AE 456 KL", "un Fiat 147 rojo", "un Fiat y una moto"]) {
    it(`«${descripcion}» describe el vehículo: no se toma como lugar`, () => {
      // El lector de direcciones lo lee como calle y altura o como esquina.
      // Antes del paso que pregunta dónde, sólo vale un pin o un enlace.
      const alPedirlo = simular(flujo, [], contextoPrueba(), { texto: `${descripcion} tiró escombros` });
      assert.equal(alPedirlo.estado?.datos["ubicacion"], undefined, "al pedirlo");

      const enLaFoto = simular(flujo, [{ seleccion: "vehiculo" }, { texto: descripcion }, { texto: "sin foto" }]);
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

    const s2 = simular(flujo, [SIRVE, patente], contextoPrueba(), primero);
    assert.equal(efectoDe(s2.efectos, "crear_ticket")?.datos.direccion, "Esquina 9 de Julio y Matheu");
    assert.equal(s2.dichos.filter((m) => m.includes("Anoté el lugar")).length, 1, "y una sola vez");
  });

  it("«sin foto, fue en Lamadrid 550» mientras pide la foto: anota el lugar y lo que contó", () => {
    const s = simular(flujo, [
      { seleccion: "vehiculo" },
      { texto: "sin foto, una camioneta blanca, fue en Lamadrid 550" },
    ]);
    const a = efectoDe(s.efectos, "crear_aviso")!.datos;
    assert.equal(a.direccion, "Lamadrid 550");
    assert.match(a.relato ?? "", /camioneta blanca/);
  });

  it("«un Corsa 2008» mientras pide la foto describe el vehículo: no es el lugar", () => {
    const s = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "sin foto, un Corsa 2008" }]);
    assert.equal(s.estado?.paso, "ubicacion");
    const s2 = simular(flujo, [{ seleccion: "vehiculo" }, { texto: "Corsa 2008" }, { texto: "sin foto" }]);
    assert.equal(s2.estado?.paso, "ubicacion");
  });
});

describe("textos", () => {
  it("sin los textos de la 045 y la 053, usa los de respaldo y no «[falta texto]»", () => {
    const textos = new Map(
      [...catalogoPrueba().textos].filter(([clave]) => !clave.startsWith("arrojo_")),
    );
    const ctx = contextoPrueba(catalogoPrueba({ textos }));
    const reclamo = simular(
      flujo,
      [{ seleccion: "vehiculo" }, foto("dudosa"), SIRVE, { texto: "AB 123 CD" }, { texto: "Lamadrid 550" }],
      ctx,
    );
    assert.ok(dijo([reclamo.dichos.at(-1)!], "Lamadrid 550"));
    const aviso = simular(
      flujo,
      [{ seleccion: "persona" }, { texto: "era el vecino" }, foto("dudosa"), { texto: "no" }, { texto: "Lamadrid 550" }],
      ctx,
    );
    assert.ok(dijo([aviso.dichos.at(-1)!], "Registramos tu aviso"));
    for (const d of [...reclamo.dichos, ...aviso.dichos]) assert.doesNotMatch(d, /falta texto|\{\w+\}/);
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
    ]);
    const a = efectoDe(s.efectos, "crear_aviso")!.datos;
    assert.equal(a.direccion, "Lamadrid 550");
    assert.equal(a.sinVerificar, true);
    assert.doesNotMatch(a.relato ?? "", /no puedo/);
  });
});
