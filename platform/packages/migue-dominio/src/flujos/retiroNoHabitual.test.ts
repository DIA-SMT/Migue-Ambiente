import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoRetiroNoHabitual as flujo } from "./retiroNoHabitual.ts";
import {
  AHORA,
  catalogoPrueba,
  contextoPrueba,
  dijo,
  efectoDe,
  entrante,
  LIMITES_CON_RETIRO_PARCIAL,
  LIMITES_PRUEBA,
  PUNTO_FUERA,
  PUNTO_SIN_ZONA,
  PUNTO_NORTE,
  PUNTO_SUR,
  simular,
  type Turno,
} from "./_fixtures.ts";
import { esDiaHabil, formatearFechaLocal } from "../reglas/sla.ts";
import { configSla, leerTexto } from "../datos/catalogo.ts";

const leerTextoPrueba = (clave: string) => leerTexto(catalogoPrueba(), clave);

/** Los tres turnos que dejan el pedido a la espera de la dirección. */
const HASTA_DIRECCION = [{ imagen: "foto1" }, { texto: "3 bolsas de escombros" }];

describe("apertura del flujo", () => {
  it("abre con los requisitos y la pregunta del tipo, en ese orden", () => {
    const s = simular(flujo, []);
    assert.equal(s.dichos.length, 2);
    assert.match(s.dichos[0]!, /Regla de Oro/);
    assert.match(s.dichos[0]!, /NO saques los residuos/);
    assert.equal(s.dichos[1], leerTextoPrueba("retiro_pedir_tipo"));
    assert.equal(s.estado?.paso, "residuo");
  });
});

describe("el orden que propuso el área: tipo, embolsado, cantidad, foto, dirección", () => {
  it("con los botones pide un dato por vez, en ese orden", () => {
    const turnos = [
      { seleccion: "escombros" },
      { seleccion: "embolsado" },
      { texto: "4" },
      { imagen: "foto1" },
      { texto: "Lamadrid 50" },
    ];
    const pasos = turnos.map((_, i) => simular(flujo, turnos.slice(0, i + 1)).estado?.paso ?? "fin");
    assert.deepEqual(pasos, ["presentacion", "cantidad", "foto", "direccion", "fin"]);
    const t = efectoDe(simular(flujo, turnos).efectos, "crear_ticket")!.datos;
    assert.equal(t.cantidadValor, 4);
    assert.equal(t.cantidadUnidad, "bolsas");
  });

  it("embolsado o suelto se pregunta sólo en escombros y poda", () => {
    assert.equal(simular(flujo, [{ seleccion: "poda" }]).estado?.paso, "presentacion");
    assert.equal(simular(flujo, [{ seleccion: "voluminosos" }]).estado?.paso, "cantidad");
    assert.equal(simular(flujo, [{ seleccion: "otro" }]).estado?.paso, "cantidad");
  });

  it("los botones de embolsado o suelto entran en WhatsApp, que corta en 20", () => {
    for (const categoria of ["escombros", "poda"]) {
      const [p] = flujo.pasos["presentacion"]!.abrir!(contextoPrueba(), { categoria });
      assert.equal(p!.opciones?.length, 2);
      for (const o of p!.opciones!) assert.ok([...o.etiqueta].length <= 20, o.etiqueta);
    }
  });

  it("si no contesta si está en bolsas, repregunta en el mismo paso y no se cuelga", () => {
    const s = simular(flujo, [{ seleccion: "escombros" }, { texto: "no sé" }]);
    assert.equal(s.estado?.paso, "presentacion");
    assert.equal(s.estado?.intentos, 1, "cuenta el intento");
    const agotado = simular(flujo, [
      { seleccion: "escombros" },
      { texto: "no sé" },
      { texto: "ni idea" },
      { texto: "qué sé yo" },
    ]);
    assert.equal(agotado.estado, null, "tiene salida");
  });

  it("un número suelto contesta «qué cantidad», pero en el primer mensaje puede ser otra cosa", () => {
    assert.equal(simular(flujo, [{ seleccion: "poda" }, { texto: "embolsada, 4" }]).estado?.paso, "foto");
    const s = simular(flujo, [], contextoPrueba(), { texto: "somos 4 vecinos con escombros embolsados" });
    assert.equal(s.estado?.paso, "cantidad");
  });
});

describe("el menú de tipos de residuo", () => {
  // Correcciones del área del 21/12/2026: cada tipo con ejemplos, para que el
  // vecino sepa cuál elegir. La etiqueta va corta (WhatsApp corta en 24).
  it("cada opción trae sus ejemplos, y «otro» se ofrece sin ellos", () => {
    const [pregunta] = flujo.pasos["residuo"]!.abrir!(contextoPrueba(), {});
    const opciones = pregunta!.opciones ?? [];
    assert.deepEqual(
      opciones.map((o) => [o.etiqueta, o.descripcion ?? null]),
      [
        ["Escombros", "Restos de obra, ladrillos, cerámicos, tierra"],
        ["Poda o residuos verdes", "Ramas, hojas, pasto"],
        ["Muebles y artefactos", "Muebles, electrodomésticos o colchones"],
        ["Otro tipo de residuo", null],
      ],
    );
    for (const o of opciones) assert.ok([...o.etiqueta].length <= 24, o.etiqueta);
  });
});

describe("la foto es bloqueante", () => {
  it("no avanza si el vecino escribe en lugar de mandar la foto", () => {
    const s = simular(flujo, [{ texto: "son 3 bolsas de escombros" }, { texto: "no la tengo a mano" }]);
    assert.equal(s.estado?.paso, "foto", "sigue en el mismo paso");
    assert.ok(dijo(s.dichos, "Necesito una imagen"));
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "no puede haber ticket");
  });

  it("cuenta los intentos", () => {
    const s = simular(flujo, [{ texto: "3 bolsas de escombros" }, { texto: "no tengo camara" }, { texto: "no puedo" }]);
    assert.equal(s.estado?.intentos, 2);
  });

  it("agotados los intentos ofrece una salida en vez de repreguntar para siempre", () => {
    // La spec dice «loop hasta recibir imagen». Un bucle sin techo deja
    // atrapado a quien no puede sacar la foto.
    const s = simular(flujo, [
      { texto: "3 bolsas de escombros" },
      { texto: "no puedo" },
      { texto: "no tengo camara" },
      { texto: "no" },
      { texto: "no" },
    ]);
    assert.equal(s.estado, null, "el flujo se cerró");
    assert.match(s.abandonadoPor ?? "", /intentos_agotados/);
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "sin datos no se crea ticket");
  });

  it("con la foto avanza SIN encolar la descarga todavía", () => {
    // La descarga va con el ticket, en el cierre. Encolarla acá creaba la
    // carrera del worker contra el ticket inexistente (photo_url null eterno).
    const s = simular(flujo, [{ imagen: "AgACAgEAAx-foto-123" }]);
    assert.equal(s.estado?.paso, "residuo");
    assert.equal(efectoDe(s.efectos, "guardar_media"), undefined);
  });

  it("el veredicto de la visión viaja hasta el ticket", () => {
    const s = simular(flujo, [
      {
        imagen: "foto-v1",
        veredicto: { veredicto: "valida", categoria: "rnh", detalle: "bolsas frente a una casa" },
      },
      { texto: "3 bolsas de escombros" },
      { texto: "Lavalle 523" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "valida");
    assert.equal(t.fotoCategoria, "rnh");
    assert.equal(t.fotoDetalle, "bolsas frente a una casa");
  });

  // Fuera de escombros, ante la duda se marca y no se frena: el área definió que
  // la foto que no coincide va al asesor sólo ahí (punto 2).
  it("en poda, si la foto muestra más de lo declarado, el ticket sale marcado y la charla no cambia", () => {
    const s = simular(flujo, [
      {
        imagen: "foto-montana",
        veredicto: {
          veredicto: "valida",
          categoria: "rnh",
          detalle: "una pila grande de bolsas con ramas",
          cantidad: { valor: 50, unidad: "bolsas" },
          embolsado: "embolsado",
        },
      },
      { texto: "4 bolsas de poda" },
      { texto: "Lavalle 523" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.deepEqual(t.fotoCantidad, { valor: 50, unidad: "bolsas" });
    assert.equal(t.fotoEmbolsado, "embolsado");
    assert.match(t.fotoNoCoincide ?? "", /unas 50 bolsas, más que el límite de 10 bolsas/);
    assert.ok(!s.dichos.some((d) => /50|no coincide/.test(d)), "al vecino no se le dice nada distinto");
  });

  it("si la foto coincide, el ticket no lleva marca", () => {
    const s = simular(flujo, [
      {
        imagen: "foto-ok",
        veredicto: {
          veredicto: "valida",
          categoria: "rnh",
          detalle: "tres bolsas",
          cantidad: { valor: 3, unidad: "bolsas" },
          embolsado: "embolsado",
        },
      },
      { texto: "3 bolsas de escombros" },
      { texto: "Lavalle 523" },
    ]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")!.datos.fotoNoCoincide, null);
  });

  it("sin veredicto (visión apagada o caída) el ticket queda no_evaluada", () => {
    const s = simular(flujo, [
      { imagen: "foto-v2" },
      { texto: "3 bolsas de escombros" },
      { texto: "Lavalle 523" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "no_evaluada");
    assert.equal(t.fotoCategoria, null);
  });

  it("una foto que no corresponde repregunta UNA vez, con el detalle del modelo", () => {
    const s = simular(flujo, [
      { texto: "3 bolsas de poda" },
      {
        imagen: "selfie-1",
        veredicto: { veredicto: "no_corresponde", categoria: null, detalle: "es una selfie" },
      },
    ]);
    assert.equal(s.estado?.paso, "foto", "no avanzó");
    assert.ok(dijo(s.dichos, "es una selfie"), "el detalle se interpola");
    assert.equal(dijo(s.dichos, "{detalle}"), false, "sin marcadores sueltos");
  });

  it("a la segunda foto objetada se acepta y el ticket queda marcado", () => {
    const rechazo = {
      veredicto: "no_corresponde",
      categoria: null,
      detalle: "es una selfie",
    } as const;
    const s = simular(flujo, [
      { texto: "3 bolsas de poda" },
      { imagen: "selfie-1", veredicto: rechazo },
      { imagen: "selfie-2", veredicto: rechazo },
      { texto: "Lavalle 523" },
    ]);
    assert.equal(s.estado, null, "el flujo terminó igual: nunca bloquea");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "no_corresponde");
    assert.equal(t.fotoReferencia, "selfie-2", "quedó la segunda foto");
  });

  it("una foto que no corresponde y llegó antes de tiempo se ignora: se pide al llegar al paso", () => {
    const s = simular(flujo, [
      {
        imagen: "selfie-1",
        veredicto: { veredicto: "no_corresponde", categoria: null, detalle: "es una selfie" },
      },
      { texto: "3 bolsas de escombros" },
    ]);
    assert.equal(s.estado?.paso, "foto");
    assert.equal(s.estado?.datos["fotoReferencia"], undefined);
  });

  it("tras la objeción, una foto válida pisa el veredicto", () => {
    const s = simular(flujo, [
      { texto: "3 bolsas de escombros" },
      {
        imagen: "selfie-1",
        veredicto: { veredicto: "no_corresponde", categoria: null, detalle: "es una selfie" },
      },
      {
        imagen: "foto-buena",
        veredicto: { veredicto: "valida", categoria: "rnh", detalle: "escombros embolsados" },
      },
      { texto: "Lavalle 523" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "valida");
    assert.equal(t.fotoReferencia, "foto-buena");
  });

  it("una foto dudosa NO repregunta: avanza y marca", () => {
    const s = simular(flujo, [
      { texto: "3 bolsas de escombros" },
      {
        imagen: "foto-lejos",
        veredicto: { veredicto: "dudosa", categoria: "otros", detalle: "se ve borroso" },
      },
    ]);
    assert.equal(s.estado?.paso, "direccion", "avanzó sin objetar");
  });

  it("con retiro_foto_no_corresponde vacío la repregunta se apaga desde el panel", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("retiro_foto_no_corresponde", "");
    const s = simular(
      flujo,
      [
        { texto: "3 bolsas de poda" },
        {
          imagen: "selfie-1",
          veredicto: { veredicto: "no_corresponde", categoria: null, detalle: "es una selfie" },
        },
      ],
      contextoPrueba(catalogoPrueba({ textos })),
    );
    assert.equal(s.estado?.paso, "direccion", "aceptó directo, sin repreguntar");
  });

  it("al cerrar, la descarga sale en el mismo array y DESPUÉS del ticket", () => {
    const s = simular(flujo, [
      { imagen: "AgACAgEAAx-foto-123" },
      { texto: "3 bolsas de escombros" },
      { texto: "Lavalle 523" },
    ]);
    assert.equal(s.estado, null, "el flujo terminó");
    const tipos = s.efectos.map((e) => e.tipo);
    const iTicket = tipos.indexOf("crear_ticket");
    const iMedia = tipos.indexOf("guardar_media");
    assert.notEqual(iMedia, -1, "la descarga se encoló");
    assert.ok(iTicket < iMedia, "el ticket tiene que existir antes que el trabajo de descarga");
    const media = efectoDe(s.efectos, "guardar_media");
    assert.equal(media?.referencia, "AgACAgEAAx-foto-123");
    assert.equal(media?.proposito, "retiro_no_habitual");
  });
});

describe("tipificación y volumen", () => {
  it("acepta tipo y cantidad en un solo mensaje", () => {
    // Es el punto del QA: si el vecino ya dio el dato, no volver a preguntar.
    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "3 bolsas de escombros" }]);
    assert.equal(s.estado?.paso, "direccion", "salteó la pregunta de cantidad");
  });

  it("dentro del límite no menciona ningún exceso", () => {
    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "3 bolsas de escombros" }]);
    assert.equal(dijo(s.dichos, "excede"), false);
  });


  it("acepta la categoría por botón", () => {
    // Con «8 bolsas» ya dijo que está embolsada: no se vuelve a preguntar.
    const s = simular(flujo, [{ imagen: "foto1" }, { seleccion: "poda" }, { texto: "8 bolsas" }]);
    assert.equal(s.estado?.paso, "direccion");
    assert.equal(s.estado?.datos["categoria"], "poda");
  });

  it("si no reconoce el tipo pregunta con opciones cerradas", () => {
    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "unas cosas que junte" }]);
    assert.equal(s.estado?.paso, "residuo");
    assert.ok(dijo(s.dichos, "No me quedó claro"));
  });

  it("REGRESIÓN · al pedir precisión conserva la categoría", () => {
    // Sin esto, el «8 bolsas» del turno siguiente llegaba sin saber de qué era
    // y el flujo volvía a preguntar el tipo.
    const s = simular(flujo, [
      { imagen: "foto1" },
      { texto: "tengo escombros pero no se cuantas bolsas" },
    ]);
    assert.equal(s.estado?.paso, "cantidad", "falta la cantidad, y es lo que pregunta");
    assert.equal(s.estado?.datos["categoria"], "escombros", "pero ya sabe que son escombros");

    // Y con la cantidad en el turno siguiente, resuelve sin volver a preguntar.
    const s2 = simular(flujo, [
      { imagen: "foto1" },
      { texto: "tengo escombros pero no se cuantas bolsas" },
      { texto: "6" },
    ]);
    assert.equal(s2.estado?.paso, "direccion");
    assert.equal(s2.estado?.datos["categoria"], "escombros");
  });

  it("una cantidad vaga pide precisión mencionando el límite", () => {
    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "bolsas de escombros, un monton" }]);
    assert.equal(s.estado?.paso, "cantidad");
    assert.ok(dijo(s.dichos, "7 bolsas"), "el vecino tiene que saber contra qué se mide");
  });
});

describe("la acción al exceder la decide la tabla, no el código", () => {
  it("con parcial_con_ticket avisa y sigue con retiro parcial", () => {
    const ctx = contextoPrueba(catalogoPrueba({ limitesVolumen: LIMITES_CON_RETIRO_PARCIAL }));
    const turnos = [{ imagen: "foto1" }, { texto: "12 bolsas de escombros" }, { texto: "Lamadrid 50" }];
    const s = simular(flujo, turnos, ctx);
    assert.ok(dijo(s.dichos, "excede el límite"));
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.excedeLimite, true);
    assert.equal(t.retiroParcial, true);
    assert.equal(efectoDe(s.efectos, "crear_alerta_asesor"), undefined);
  });

  it("con derivar_sin_ticket corta y ofrece Puntos Verdes", () => {
    // La spec dice retiro parcial con ticket; un borrador dice derivar sin
    // ticket. Es una definición pendiente de Ambiente, así que es configurable.
    const limites = LIMITES_PRUEBA.map((l) =>
      l.categoria === "escombros" ? { ...l, accionAlExceder: "derivar_sin_ticket" as const } : l,
    );
    const ctx = contextoPrueba(catalogoPrueba({ limitesVolumen: limites }));

    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "20 bolsas de escombros" }], ctx);
    assert.equal(s.estado, null, "cerró el flujo");
    assert.equal(s.abandonadoPor, "excede_limite_derivado");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "sin ticket");
    assert.ok(dijo(s.dichos, "Lamadrid 3700"), "le da a dónde llevarlo");
  });

  it("si la categoría quedó desactivada en el panel, cierra con cortesía", () => {
    const limites = LIMITES_PRUEBA.map((l) =>
      l.categoria === "poda" ? { ...l, activo: false } : l,
    );
    const ctx = contextoPrueba(catalogoPrueba({ limitesVolumen: limites }));
    const s = simular(flujo, [{ imagen: "foto1" }, { seleccion: "poda" }, { texto: "3 bolsas" }], ctx);
    assert.equal(s.abandonadoPor, "sin_limite_configurado:poda");
  });
});

describe("dirección", () => {

  it("repregunta si falta la altura, nombrando la calle", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Lavalle" }]);
    assert.equal(s.estado?.paso, "direccion");
    assert.ok(dijo(s.dichos, "altura de Lavalle"));
  });

  it("si el vecino no sabe la dirección, le explica cómo mandar la ubicación", () => {
    // Antes daba un ejemplo de calle y altura («Lavalle al 523»), que a quien
    // vive donde la calle no tiene nombre no le sirve de nada (pedido del área,
    // diciembre de 2026).
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "no se la direccion" }]);
    assert.equal(s.estado?.paso, "direccion");
    assert.ok(dijo(s.dichos, "ubicación"), "ofrece mandar la ubicación");
    assert.ok(dijo(s.dichos, "clip"), "y dice cómo, en Telegram");
    assert.ok(dijo(s.dichos, "cómo llegar"), "o una referencia");
  });

  it("toma la ubicación compartida como dirección", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: "-26.8241,-65.2226" }]);
    assert.equal(s.estado, null, "el flujo terminó");
    const ticket = efectoDe(s.efectos, "crear_ticket");
    assert.equal(ticket?.datos.direccion, "Ubicación compartida: https://www.google.com/maps?q=-26.824100,-65.222600");
    assert.ok(!dijo(s.dichos, "google.com/maps"), "al vecino no se le devuelve el enlace crudo");
  });

  it("acepta calle, altura y entre calles", () => {
    const s = simular(flujo, [
      ...HASTA_DIRECCION,
      { texto: "Av. Sarmiento 1215 entre Muñecas y Laprida" },
    ]);
    assert.equal(s.estado, null, "el flujo terminó");
    const ticket = efectoDe(s.efectos, "crear_ticket");
    assert.equal(ticket?.datos.direccion, "Av. Sarmiento 1215, entre Muñecas y Laprida");
  });
});

describe("el ticket que queda", () => {
  function correrCompleto(cantidad: string) {
    return simular(flujo, [
      { imagen: "AgACfoto999" },
      { texto: cantidad },
      { texto: "Lamadrid 50 entre Salta y Corrientes" },
    ]);
  }

  it("registra todo lo capturado", () => {
    const s = correrCompleto("4 bolsas de escombros");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;

    assert.equal(t.tipo, "Pedido No Habitual");
    assert.equal(t.tipoResiduo, "escombros");
    assert.equal(t.cantidadValor, 4);
    assert.equal(t.cantidadUnidad, "bolsas");
    assert.equal(t.excedeLimite, false);
    assert.equal(t.retiroParcial, false);
    assert.equal(t.fotoReferencia, "AgACfoto999");
    assert.equal(t.diasSinServicio, null);
  });

  it("REGRESIÓN · captura tipo y cantidad, que el bot anterior dejaba vacíos", () => {
    // En las 19 filas heredadas de ManyChat, waste_type y quantity están en
    // null en todas. Por eso aceptó el pedido del árbol caído.
    const s = correrCompleto("9 bolsas de poda");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.notEqual(t.tipoResiduo, null);
    assert.notEqual(t.cantidadValor, null);
  });

  it("REGRESIÓN · el vencimiento NO cae en día inhábil", () => {
    // El bot anterior calculaba 72 horas corridas y prometía domingos.
    const s = correrCompleto("3 bolsas de escombros");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    const sla = configSla(catalogoPrueba());
    assert.equal(esDiaHabil(t.vencimiento, sla), true);
    assert.ok(t.vencimiento > AHORA, "tiene que ser futuro");
  });
});

describe("la confirmación dice la verdad sobre el plazo", () => {
  it("interpola el plazo y la fecha reales, no un texto fijo", () => {
    // El texto sembrado decía literalmente «72 hs hábiles». Con el plazo
    // configurable, un texto fijo puede contradecir el vencimiento del ticket.
    const s = simular(flujo, [
      { imagen: "foto1" },
      { texto: "3 bolsas de escombros" },
      { texto: "Lamadrid 50" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    const confirmacion = s.dichos.at(-1)!;

    assert.ok(dijo([confirmacion], "3 días hábiles"), "menciona el plazo calculado");
    assert.ok(
      confirmacion.includes(formatearFechaLocal(t.vencimiento)),
      "y la MISMA fecha que quedó en el ticket",
    );
    assert.ok(dijo([confirmacion], "Transporte 9 de Julio"), "nombra a la empresa");
    assert.doesNotMatch(confirmacion, /\{\w+\}/, "no queda ningún marcador sin reemplazar");
  });

  it("si cambia el modo de plazo, el mensaje cambia con él", () => {
    const config = new Map(catalogoPrueba().configuracion);
    config.set("sla_modo", "horas_corridas");
    const ctx = contextoPrueba(catalogoPrueba({ configuracion: config }));

    const s = simular(
      flujo,
      [{ imagen: "foto1" }, { texto: "3 bolsas de escombros" }, { texto: "Lamadrid 50" }],
      ctx,
    );
    assert.ok(dijo([s.dichos.at(-1)!], "72 horas"), "sigue al modo configurado");
  });
});

describe("el epígrafe de la foto no se tira", () => {
  it("REGRESIÓN · lo que viene escrito sobre la foto se conserva", () => {
    // En Telegram mandar la foto con el texto encima es el caso NORMAL, y vale
    // aunque la foto llegue antes de que se la pida.
    const s = simular(flujo, [
      { imagen: "foto-ep", texto: "son 4 bolsas de escombros" },
      { texto: "Lamadrid 50" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipoResiduo, "escombros");
    assert.equal(t.cantidadValor, 4);
    assert.equal(t.direccion, "Lamadrid 50");
    assert.equal(t.fotoReferencia, "foto-ep");
  });

  it("el epígrafe sobrevive aunque la foto llegue en otro turno", () => {
    const s = simular(flujo, [
      { texto: "son 4 bolsas de escombros" },
      { imagen: "foto-ep2" },
      { texto: "Lamadrid 50" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipoResiduo, "escombros");
    assert.equal(t.cantidadValor, 4);
  });

  it("REGRESIÓN · al pedir el tipo no se pierde la cantidad", () => {
    // La rama simétrica de la que ya estaba resuelta en el paso de precisión.
    const s = simular(flujo, [{ imagen: "f" }, { texto: "tengo 4 bolsas" }, { texto: "escombros" }]);
    assert.equal(s.estado?.paso, "direccion", "no vuelve a pedir la cantidad");
    assert.equal(s.estado?.datos["cantidadValor"], 4);
  });

  it("una precisión nueva le gana a una frase vaga anterior", () => {
    // Acumular a ciegas hacía que «no sé cuántas» siguiera ganando después de
    // que el vecino dijera «8».
    const s = simular(flujo, [
      { imagen: "f" },
      { texto: "tengo escombros pero no se cuantas bolsas" },
      { texto: "6" },
    ]);
    assert.equal(s.estado?.paso, "direccion");
  });
});

describe("lo que dijo antes de que se le pregunte", () => {
  // Al probarlo (diciembre de 2026), «quiero que retiren 4 bolsas de escombros
  // de Lamadrid 550» recibía, después de la foto, la pregunta del tipo y la
  // cantidad, y después la de la dirección.

  it("REGRESIÓN · con todo en el pedido, después de la foto registra", () => {
    const s = simular(flujo, [{ imagen: "f" }], contextoPrueba(), {
      texto: "quiero que retiren 4 bolsas de escombros de Lamadrid 550",
    });
    assert.ok(dijo(s.dichos, "Anoté el lugar: Lamadrid 550"));
    assert.ok(!dijo(s.dichos, leerTextoPrueba("retiro_pedir_tipo")));
    assert.ok(!dijo(s.dichos, "Indicame la Dirección Exacta"));
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipoResiduo, "escombros");
    assert.equal(t.cantidadValor, 4);
    assert.equal(t.direccion, "Lamadrid 550");
    assert.equal(t.fotoReferencia, "f");
  });

  it("la foto se pide igual: es lo único que no se adelanta por escrito", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "quiero que retiren 4 bolsas de escombros de Lamadrid 550" });
    assert.equal(s.estado?.paso, "foto");
    assert.ok(dijo(s.dichos, "Regla de Oro"), "los requisitos se dicen igual");
  });

  it("el epígrafe con la dirección y la cantidad: registra con la foto", () => {
    const s = simular(flujo, [{ imagen: "f", texto: "Lamadrid 550, son 4 bolsas de escombros" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lamadrid 550", "la cantidad no entra en la dirección");
    assert.equal(t.cantidadValor, 4);
  });

  it("el enlace mientras pide la foto se anota y no se pregunta la dirección", () => {
    const s = simular(flujo, [
      { texto: "3 bolsas de escombros" },
      { texto: `https://www.google.com/maps?q=${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
      { imagen: "f" },
    ]);
    assert.ok(dijo(s.dichos, "Anoté el lugar"));
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
  });

  it("con el tipo y el lugar, pregunta sólo si está embolsado y cuánto es", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "necesito retirar escombros de Lamadrid 550" });
    assert.equal(s.estado?.paso, "presentacion");
    assert.ok(!dijo(s.dichos, leerTextoPrueba("retiro_pedir_tipo")));
    const s2 = simular(flujo, [{ texto: "6 bolsas" }, { imagen: "f" }], contextoPrueba(), {
      texto: "necesito retirar escombros de Lamadrid 550",
    });
    const t = efectoDe(s2.efectos, "crear_ticket")!.datos;
    assert.equal(t.cantidadValor, 6);
    assert.equal(t.direccion, "Lamadrid 550");
  });

  it("REGRESIÓN · una cantidad con forma de calle y altura no se anota como lugar", () => {
    const casos: readonly [Turno, string, number][] = [
      [{ seleccion: "voluminosos" }, "muebles 2", 2],
      [{ seleccion: "voluminosos" }, "1 sillón y 1 cama", 2],
      [{ seleccion: "otro" }, "son 3", 3],
    ];
    for (const [tipo, texto, cuantos] of casos) {
      const s = simular(flujo, [tipo, { texto }]);
      assert.ok(!dijo(s.dichos, "Anoté el lugar"), texto);
      assert.equal(s.estado?.datos["cantidadValor"], cuantos, texto);
      assert.equal(flujo.lugarParaElMapa!("cantidad", {}, entrante({ texto })), null, "y no sale al mapa");
    }
  });

  it("lo que escribe en el paso del mail no sale nunca al buscador de direcciones", () => {
    for (const texto of ["ana.perez 550", "Lamadrid 550", "ana550@ejemplo.com"]) {
      assert.equal(flujo.lugarParaElMapa!("mail", {}, entrante({ texto })), null);
    }
    assert.deepEqual(flujo.lugarParaElMapa!("direccion", {}, entrante({ texto: "Lamadrid 550" })), {
      texto: "Lamadrid 550",
      buscable: true,
    });
  });

  it("«ropero y cama» es lo que hay que retirar, no una esquina", () => {
    const s = simular(flujo, [{ seleccion: "voluminosos" }], contextoPrueba(), {
      texto: "quiero retirar ropero y cama",
    });
    assert.equal(s.estado?.datos["lugar"], undefined);
    assert.equal(s.estado?.datos["cantidadValor"], 2, "y ya dijo cuántos son");
    assert.equal(s.estado?.paso, "foto");
  });
});

describe("la zona del pedido (045)", () => {
  const pin = (p: { lat: number; lon: number }) => `${p.lat},${p.lon}`;

  it("con la ubicación en Zona Norte dice la zona, el día de la orden y desde cuándo corre el plazo", () => {
    // AHORA es jueves 20/08 a las 10: Norte carga lunes, miércoles y viernes,
    // así que entra el viernes 21, y el plazo corre desde ese día a las 16.
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: pin(PUNTO_NORTE) }]);
    const confirmacion = s.dichos.at(-1)!;
    assert.ok(dijo([confirmacion], "Zona Norte"));
    assert.ok(dijo([confirmacion], "viernes 21 de agosto"), "el día de la orden");
    assert.ok(dijo([confirmacion], "14:30"), "la hora de sacarlos, de la zona");
    assert.ok(dijo([confirmacion], "martes 25 de agosto a las 16:00"), "el vencimiento desde la carga");
    assert.ok(dijo([confirmacion], "listo"), "y cómo avisar que pasó");
    assert.doesNotMatch(confirmacion, /\{\w+\}/);

    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
    assert.equal(t.diaCarga, "2026-08-21");
    assert.deepEqual(t.punto, PUNTO_NORTE);
    assert.equal(fechaDeTucuman(t.vencimiento), "2026-08-25 16:00", "el ticket vence cuando dice el mensaje");
  });

  it("una dirección escrita que el geocodificador ubicó en Zona Sur entra hoy, antes del corte", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Lamadrid 550", geo: PUNTO_SUR }]);
    assert.ok(dijo([s.dichos.at(-1)!], "Zona Sur"));
    assert.ok(dijo([s.dichos.at(-1)!], "jueves 20 de agosto"));
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Sur");
    assert.equal(t.diaCarga, "2026-08-20");
    assert.equal(t.direccion, "Lamadrid 550", "la dirección sigue siendo la que escribió");
  });

  it("un punto que el geocodificador encontró para OTRA dirección no se usa", () => {
    const s = simular(flujo, [
      ...HASTA_DIRECCION,
      { texto: "Lamadrid 550", geo: { ...PUNTO_SUR, consulta: "Junín 450" } },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona ?? null, null);
    assert.equal(t.punto ?? null, null);
    assert.ok(dijo([s.dichos.at(-1)!], "3 días hábiles"), "confirma como antes de la 045");
  });

  it("fuera de las zonas confirma como siempre, con el plazo desde ahora", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: pin(PUNTO_SIN_ZONA) }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona ?? null, null);
    assert.equal(t.diaCarga ?? null, null);
    assert.ok(!dijo([s.dichos.at(-1)!], "orden del"));
  });

  it("un pin impreciso no decide la zona: puede ser de la cuadra de al lado", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: `${pin(PUNTO_NORTE)},900` }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona ?? null, null);
  });

  it("sin el texto de la 045 cargado, usa el de respaldo y no «[falta texto]»", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.delete("retiro_confirmacion_zona");
    const ctx = contextoPrueba(catalogoPrueba({ textos }));
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: pin(PUNTO_NORTE) }], ctx);
    assert.ok(dijo([s.dichos.at(-1)!], "Zona Norte"));
    assert.ok(!dijo(s.dichos, "falta texto"));
  });
});

describe("el barrio y el distrito del pedido (047)", () => {
  const pin = (p: { lat: number; lon: number }) => `${p.lat},${p.lon}`;

  it("con un pin, el barrio y el distrito salen del punto", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: pin(PUNTO_SUR) }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio, "Sur");
    assert.equal(t.distrito, 10);
    assert.equal(t.zona, "Zona Sur");
  });

  it("sin calle ni altura, el barrio que nombra dice la zona si cae entero en ella", () => {
    // Quien vive donde las calles no tienen nombre: no hay punto, pero el
    // barrio Oeste II está todo adentro de Zona Norte (en las zonas de prueba).
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Barrio Oeste II manzana C casa 14" }]);
    const confirmacion = s.dichos.at(-1)!;
    assert.ok(dijo([confirmacion], "Zona Norte"), confirmacion);
    assert.ok(dijo([confirmacion], "viernes 21 de agosto"), "el día de la orden de su zona");

    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio, "Oeste II");
    assert.equal(t.distrito, 1);
    assert.equal(t.zona, "Zona Norte");
    assert.equal(t.diaCarga, "2026-08-21");
    assert.equal(t.punto ?? null, null, "no se inventa un punto: no se sabe la casa");
  });

  it("un nombre que es de dos barrios en zonas distintas no decide la zona", () => {
    // Hay dos «San José»: uno en cada zona de prueba, y en distritos distintos.
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Barrio San José manzana 4 casa 12" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio, "San Jose", "el barrio sí: es el mismo nombre");
    assert.equal(t.zona ?? null, null);
    assert.equal(t.distrito ?? null, null);
    assert.ok(!dijo([s.dichos.at(-1)!], "orden del"), "confirma como siempre");
  });

  it("con `ubicar_por_barrio` apagado, el barrio va al ticket pero no decide la zona", () => {
    const config = new Map(catalogoPrueba().configuracion);
    config.set("ubicar_por_barrio", false);
    const ctx = contextoPrueba(catalogoPrueba({ configuracion: config }));
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Barrio Oeste II manzana C casa 14" }], ctx);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio, "Oeste II");
    assert.equal(t.zona ?? null, null);
    assert.ok(!dijo([s.dichos.at(-1)!], "orden del"));
  });

  it("un pin impreciso tampoco decide el barrio", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: `${pin(PUNTO_SUR)},900` }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio ?? null, null);
    assert.equal(t.distrito ?? null, null);
  });

  it("una calle que se llama como un barrio no es el barrio", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "San Martín 812" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.barrio ?? null, null);
  });
});

describe("otro tipo de residuo (045)", () => {
  /** Los ids que ofrece la pregunta del tipo de residuo. */
  const ofrecidas = (ctx = contextoPrueba()) =>
    flujo.pasos["residuo"]!.abrir!(ctx, {}).flatMap((m) => (m.opciones ?? []).map((o) => o.id));

  it("se ofrece entre las categorías cuando su límite está cargado", () => {
    assert.deepEqual(ofrecidas(), ["escombros", "poda", "voluminosos", "otro"]);
    const c = simular(flujo, [{ imagen: "foto1" }, { texto: "unas cosas que junte" }, { seleccion: "otro" }]);
    assert.equal(c.estado?.datos["categoria"], "otro");
  });

  it("al elegirlo avisa una vez el límite, con el número de Reglas, y lo que no entra", () => {
    const s = simular(flujo, [{ imagen: "foto1" }, { texto: "unas cosas que junte" }, { seleccion: "otro" }, { texto: "no sé" }]);
    const avisos = s.dichos.filter((d) => d.includes("equipamiento especial"));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0]!, /hasta 5 bolsas/, "5 y no 7 (punto 6)");
  });

  it("sin límite cargado para «otro» no se ofrece", () => {
    const ctx = contextoPrueba(
      catalogoPrueba({ limitesVolumen: LIMITES_PRUEBA.filter((l) => l.categoria !== "otro") }),
    );
    assert.deepEqual(ofrecidas(ctx), ["escombros", "poda", "voluminosos"]);
  });
});

/** «2026-08-25 16:00», en la hora de Tucumán. */
function fechaDeTucuman(d: Date): string {
  const local = new Date(d.getTime() - 3 * 3_600_000);
  return local.toISOString().slice(0, 16).replace("T", " ");
}

describe("la dirección que no sirve (correcciones del área, 21/12/2026)", () => {

  it("una altura redonda se repregunta, y con la altura exacta se registra", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { texto: "Jujuy al 4000" }, { texto: "4035" }]);
    assert.ok(dijo(s.dichos, "número de la casa"), "pide el número exacto");
    assert.equal(efectoDe(s.efectos, "crear_ticket")!.datos.direccion, "Jujuy 4035");
  });

  it("dicha al pedirlo, no se anota: se pide la dirección y ahí se explica", () => {
    const s = simular(flujo, [{ texto: "quiero que retiren escombros de Jujuy al 4000" }, { imagen: "foto1" }, { texto: "3 bolsas" }]);
    assert.ok(!dijo(s.dichos, "Anoté el lugar"));
    assert.equal(s.estado?.paso, "direccion");
  });

  it("la ubicación de otro municipio termina el pedido sin cargarlo", () => {
    const s = simular(flujo, [...HASTA_DIRECCION, { ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon}` }]);
    assert.equal(s.estado, null);
    assert.equal(s.abandonadoPor, "fuera_de_la_ciudad");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
    assert.ok(dijo(s.dichos, "no pertenece a San Miguel de Tucumán"));
  });
});

// ---------------------------------------------------------------------------
// Lo que decide un asesor (puntos 2 a 7 de las correcciones, 21/12/2026)
// ---------------------------------------------------------------------------

describe("qué se carga y qué pasa a un asesor", () => {
  const VALIDA = { veredicto: "valida", categoria: "rnh", detalle: "residuos frente a una casa" } as const;
  /** El final de un pedido: los datos del ticket o los del pedido de asesor, nunca los dos. */
  function final(turnos: readonly Turno[], ctx = contextoPrueba()) {
    const s = simular(flujo, [...turnos, { texto: "Lamadrid 50" }], ctx);
    assert.equal(s.estado, null, `no cerró: quedó en ${s.estado?.paso}`);
    const ticket = efectoDe(s.efectos, "crear_ticket")?.datos;
    const alerta = efectoDe(s.efectos, "crear_alerta_asesor")?.datos;
    assert.ok(!(ticket && alerta), "con asesor no hay ticket");
    return { s, ticket, alerta, retiro: alerta?.retiro };
  }
  const foto = (veredicto: Turno["veredicto"] = VALIDA): Turno => ({ imagen: "f1", veredicto: veredicto! });

  const SE_CARGAN: readonly [string, Turno[]][] = [
    ["7 bolsas de escombros", [{ texto: "7 bolsas de escombros" }, foto()]],
    ["10 bolsas de poda", [{ texto: "10 bolsas de ramas" }, foto()]],
    ["2 muebles", [{ texto: "un sillón y un colchón" }, foto()]],
    ["5 bolsas de otro tipo", [{ seleccion: "otro" }, { texto: "5 bolsas" }, foto()]],
  ];
  for (const [que, turnos] of SE_CARGAN) {
    it(`se carga: ${que}`, () => {
      const { ticket, alerta } = final(turnos);
      assert.ok(ticket, "hay ticket");
      assert.equal(alerta, undefined);
      assert.equal(ticket.excedeLimite, false);
    });
  }

  const AL_ASESOR: readonly [string, Turno[], RegExp][] = [
    ["8 bolsas de escombros", [{ texto: "8 bolsas de escombros" }, foto()], /Se pasa del límite: 8 bolsas, y se cargan hasta 7 bolsas/],
    ["escombro suelto", [{ seleccion: "escombros" }, { seleccion: "suelto" }, { texto: "una carretilla" }, foto()], /El escombro está suelto/],
    ["11 bolsas de poda", [{ texto: "11 bolsas de ramas" }, foto()], /11 bolsas, y se cargan hasta 10 bolsas/],
    ["poda suelta", [{ texto: "ramas sueltas" }, { texto: "media camioneta" }, foto()], /La poda está suelta/],
    ["poda con troncos", [{ texto: "4 bolsas de ramas y un tronco" }, foto()], /tiene troncos/],
    ["3 muebles", [{ texto: "un sillón y dos sillas" }, foto()], /3 unidades, y se cargan hasta 2 unidades/],
    ["6 bolsas de otro tipo", [{ seleccion: "otro" }, { texto: "6 bolsas" }, foto()], /6 bolsas, y se cargan hasta 5 bolsas/],
    ["otro tipo, suelto", [{ seleccion: "otro" }, { texto: "está todo suelto" }, { texto: "media camioneta" }, foto()], /No está en bolsas/],
  ];
  for (const [que, turnos, razon] of AL_ASESOR) {
    it(`al asesor: ${que}`, () => {
      const { ticket, retiro, s } = final(turnos);
      assert.equal(ticket, undefined, "no se carga ningún pedido");
      assert.match(retiro!.razon, razon);
      assert.equal(s.dichos.at(-1), leerTextoPrueba("retiro_asesor_confirmacion"));
      assert.equal(s.dichos.filter((d) => d.includes("lo tiene que ver un asesor")).length, 1, "avisa una sola vez");
    });
  }

  it("al asesor le llega todo lo que el vecino ya contó", () => {
    const s = simular(flujo, [
      { seleccion: "escombros" },
      { seleccion: "suelto" },
      { texto: "media camioneta" },
      foto(),
      { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
    ]);
    const alerta = efectoDe(s.efectos, "crear_alerta_asesor")!.datos;
    assert.equal(alerta.motivo, "media camioneta", "sus palabras, sin los ids de los botones");
    const r = alerta.retiro!;
    assert.equal(r.tipoResiduo, "escombros");
    assert.equal(r.presentacion, "suelto");
    assert.equal(r.cantidadDicha, "media camioneta");
    assert.equal(r.cantidadValor, null);
    assert.equal(r.fotoReferencia, "f1");
    assert.equal(r.fotoDetalle, VALIDA.detalle);
    assert.match(r.direccion!, /Ubicación compartida/);
    assert.deepEqual(r.punto, PUNTO_NORTE);
    assert.equal(r.zona, "Zona Norte");
    assert.equal(r.email, null);
    const tipos = s.efectos.map((e) => e.tipo);
    assert.ok(tipos.indexOf("crear_alerta_asesor") < tipos.indexOf("guardar_media"), "la foto se baja después");
  });

  it("no promete día ni plazo, y le dice que un asesor se va a comunicar", () => {
    const { s } = final([{ texto: "8 bolsas de escombros" }, foto()]);
    assert.ok(dijo(s.dichos, "Un asesor se va a comunicar con vos"));
    assert.ok(!dijo(s.dichos, "Plazo máximo") && !dijo(s.dichos, "3 días hábiles"));
  });

  describe("la foto", () => {
    const vista = (valor: number, embolsado: "embolsado" | "suelto" = "embolsado") => ({
      ...VALIDA,
      cantidad: { valor, unidad: "bolsas" as const },
      embolsado,
    });

    it("escombros: si se ven muchas más bolsas de las que dijo, al asesor, y no se le dice", () => {
      const { retiro, s } = final([{ texto: "4 bolsitas de escombros" }, foto(vista(50))]);
      assert.match(retiro!.razon, /La foto no coincide con lo que dijo: en la foto se ven unas 50 bolsas/);
      assert.ok(!s.dichos.some((d) => /50|no coincide/.test(d)));
    });

    it("escombros: si dijo embolsado y se ve suelto, al asesor", () => {
      const { retiro } = final([{ texto: "4 bolsas de escombros" }, foto(vista(4, "suelto"))]);
      assert.match(retiro!.razon, /se ve suelto/);
    });

    it("escombros: la segunda foto que no muestra residuos va al asesor", () => {
      const selfie = { veredicto: "no_corresponde", categoria: null, detalle: "es una selfie" } as const;
      const { retiro } = final([{ texto: "4 bolsas de escombros" }, foto(selfie), foto(selfie)]);
      assert.match(retiro!.razon, /no se ven residuos \(es una selfie\)/);
    });

    it("escombros: si no se pudo analizar, se carga igual", () => {
      assert.ok(final([{ texto: "4 bolsas de escombros" }, { imagen: "f1" }]).ticket);
    });

    it("muebles: si no se pudo analizar o es dudosa, al asesor", () => {
      assert.match(final([{ texto: "un sillón" }, { imagen: "f1" }]).retiro!.razon, /no se pudo analizar/);
      const dudosa = { veredicto: "dudosa", categoria: null, detalle: "está muy oscura" } as const;
      assert.match(final([{ texto: "un sillón" }, foto(dudosa)]).retiro!.razon, /no se pudo analizar \(está muy oscura\)/);
    });

    it("poda: una foto que no coincide marca el ticket, no lo frena", () => {
      const { ticket } = final([{ texto: "4 bolsas de ramas" }, foto(vista(30))]);
      assert.match(ticket!.fotoNoCoincide ?? "", /unas 30 bolsas/);
    });
  });

  it("puede corregirse: lo que dice al mandar la foto vale", () => {
    const mas = final([{ texto: "4 bolsas de escombros" }, { imagen: "f1", texto: "en realidad son 12 bolsas" }]);
    assert.match(mas.retiro!.razon, /12 bolsas/);
    const menos = final([{ texto: "12 bolsas de escombros" }, { texto: "perdón, son 6 bolsas" }, foto()]);
    assert.equal(menos.ticket!.cantidadValor, 6);
    const suelto = final([{ texto: "4 bolsas de escombros" }, { imagen: "f1", texto: "el resto está suelto" }]);
    assert.match(suelto.retiro!.razon, /suelto/);
  });

  it("nombrar uno de los muebles en el epígrafe no cambia cuántos son", () => {
    const { ticket } = final([{ texto: "una heladera y un colchón" }, { ...foto(), texto: "acá se ve la heladera" }]);
    assert.equal(ticket!.cantidadValor, 2);
  });

  it("si no pudo decir dónde es, el asesor lo sabe y sale un solo aviso", () => {
    const s = simular(flujo, [
      { texto: "8 bolsas de escombros" },
      foto(),
      ...Array.from({ length: 6 }, () => ({ texto: "no sé cómo se llama la calle" })),
    ]);
    const alertas = s.efectos.filter((e) => e.tipo === "crear_alerta_asesor");
    assert.equal(alertas.length, 1);
    const r = efectoDe(s.efectos, "crear_alerta_asesor")!.datos.retiro!;
    assert.equal(r.direccion, null);
    assert.match(r.razon, /No pudo indicar dónde es/);
  });

  it("sin los textos de la 051 usa los de respaldo, que son los mismos", () => {
    const textos = new Map(catalogoPrueba().textos);
    const claves = [...textos.keys()].filter((k) => /^retiro_(pedir_presentacion|pedir_cantidad_suelto|pasa_al_asesor|asesor_|pedir_mail|mail_)/.test(k));
    assert.equal(claves.length, 7);
    const turnos: Turno[] = [
      { seleccion: "escombros", canal: "web" },
      { seleccion: "suelto", canal: "web" },
      { texto: "una carretilla", canal: "web" },
      { imagen: "f1", canal: "web" },
      { texto: "Lamadrid 50", canal: "web" },
      { texto: "cualquier cosa", canal: "web" },
      { seleccion: "sin_mail", canal: "web" },
    ];
    const con = simular(flujo, turnos).dichos;
    for (const k of claves) textos.delete(k);
    assert.deepEqual(simular(flujo, turnos, contextoPrueba(catalogoPrueba({ textos }))).dichos, con);
  });
});

describe("el mail, en el chat web", () => {
  const web = (t: Turno): Turno => ({ ...t, canal: "web" });
  const HASTA_MAIL = [{ texto: "8 bolsas de escombros" }, { imagen: "f1" }, { texto: "Lamadrid 50" }].map(web);
  const mailDe = (...respuestas: Turno[]) => {
    const s = simular(flujo, [...HASTA_MAIL, ...respuestas.map(web)]);
    return { s, email: efectoDe(s.efectos, "crear_alerta_asesor")?.datos.retiro?.email };
  };

  it("se pide sólo si lo va a ver un asesor, y sólo ahí", () => {
    assert.equal(simular(flujo, HASTA_MAIL).estado?.paso, "mail");
    assert.equal(simular(flujo, HASTA_MAIL.map((t) => ({ ...t, canal: "telegram" }))).estado, null);
    const seCarga = simular(flujo, [{ texto: "3 bolsas de escombros" }, ...HASTA_MAIL.slice(1)].map(web));
    assert.equal(seCarga.estado, null);
    assert.ok(efectoDe(seCarga.efectos, "crear_ticket"));
  });

  it("lo guarda y le dice que puede volver al chat", () => {
    const { s, email } = mailDe({ texto: "es ana.perez@ejemplo.com" });
    assert.equal(email, "ana.perez@ejemplo.com");
    assert.ok(dijo(s.dichos, "cuando vuelvas a entrar a este chat"));
    assert.equal(efectoDe(s.efectos, "crear_alerta_asesor")!.datos.motivo, "8 bolsas de escombros", "el mail no va en sus palabras");
  });

  it("es opcional: con el botón, con un «no» o con algo que no se entiende, el pedido sale igual", () => {
    assert.equal(mailDe({ seleccion: "sin_mail" }).email, null);
    assert.equal(mailDe({ texto: "no tengo mail" }).email, null);
    const malo = mailDe({ texto: "ana arroba ejemplo" });
    assert.equal(malo.s.estado?.paso, "mail", "pregunta una vez más");
    assert.equal(mailDe({ texto: "ana arroba ejemplo" }, { texto: "ana arroba ejemplo" }).email, null);
    assert.equal(mailDe({ texto: "ana arroba ejemplo" }, { texto: "ana@ejemplo.com" }).email, "ana@ejemplo.com");
  });

  it("vaciar el texto desde el panel apaga la pregunta", () => {
    const textos = new Map(catalogoPrueba().textos).set("retiro_pedir_mail", "");
    const s = simular(flujo, HASTA_MAIL, contextoPrueba(catalogoPrueba({ textos })));
    assert.equal(s.estado, null);
    assert.ok(efectoDe(s.efectos, "crear_alerta_asesor"));
  });
});

describe("el mapa no encuentra la dirección (correcciones del área, punto 12)", () => {
  const noEsta = { geo: { noEsta: true, consulta: "Lamadrid 550" } } as const;

  it("dicha en el primer mensaje, se pregunta recién en el paso de la dirección", () => {
    const s = simular(
      flujo,
      [{ texto: "en bolsas" }, { texto: "4 bolsas" }, { imagen: "foto-x" }],
      contextoPrueba(),
      { texto: "quiero que retiren escombros en Lamadrid 550", ...noEsta },
    );
    assert.ok(dijo([s.dichos.find((d) => d.startsWith("Anoté"))!], "Lamadrid 550"), "se le confirma que se entendió");
    assert.equal(s.estado?.paso, "direccion");
    assert.ok(dijo([s.dichos.at(-1)!], "No encontré esa dirección en el mapa: Lamadrid 550"));
    assert.equal(s.dichos.filter((d) => d.includes("No encontré")).length, 1, "una sola vez, y no antes");
  });

  it("con la ubicación, el pedido entra en la orden de su zona y lleva las dos", () => {
    const s = simular(flujo, [
      { seleccion: "escombros" },
      { texto: "en bolsas" },
      { texto: "4 bolsas" },
      { imagen: "foto-x" },
      { texto: "Lamadrid 550", ...noEsta },
      { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.match(t.direccion, /^Lamadrid 550 · Ubicación compartida: https/);
    assert.equal(t.zona, "Zona Norte");
    assert.equal(t.sinVerificar, false);
  });

  it("si el retiro va a un asesor, también le llega la marca", () => {
    const s = simular(flujo, [
      { seleccion: "escombros" },
      { texto: "suelto" },
      { texto: "media camioneta" },
      { imagen: "foto-x" },
      { texto: "Lamadrid 550", ...noEsta },
      { seleccion: "sin_ubicacion" },
    ]);
    const alerta = efectoDe(s.efectos, "crear_alerta_asesor")!;
    assert.equal(alerta.datos.retiro?.direccion, "Lamadrid 550");
    assert.equal(alerta.datos.retiro?.sinVerificar, true);
  });
});
