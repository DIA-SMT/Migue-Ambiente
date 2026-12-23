import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { procesarMensaje, claveDeEstado } from "./orquestador.ts";
import { dicho, puertosPrueba, type OpcionesPuertos } from "./_puertos.ts";
import { AHORA, catalogoPrueba } from "../flujos/_fixtures.ts";
import type { MensajeEntrante } from "../mensajeria.ts";
import { OPCIONES_MENU } from "../flujos/opciones.ts";
import type { ResumenPedido } from "../flujos/pedidoActivo.ts";

const USUARIO = "555";
const CLAVE = claveDeEstado("telegram", USUARIO);

function msg(parcial: Partial<MensajeEntrante> = {}): MensajeEntrante {
  return {
    canal: "telegram",
    canalUsuarioId: USUARIO,
    nombreUsuario: "Vecino Prueba",
    texto: null,
    media: null,
    seleccion: null,
    recibidoEn: AHORA,
    ...parcial,
  };
}

/** Corre varios turnos contra los mismos puertos. */
async function conversar(
  turnos: readonly Partial<MensajeEntrante>[],
  opciones: OpcionesPuertos = {},
) {
  const puertos = puertosPrueba(opciones);
  const resultados = [];
  for (const turno of turnos) {
    resultados.push(await procesarMensaje(msg(turno), puertos));
  }
  return { puertos, resultados, ultimo: resultados.at(-1)! };
}

describe("saludos y despedidas", () => {
  it("un saludo devuelve la bienvenida y no abre ningún flujo", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "hola" }], { intencion: "saludo" });
    assert.match(dicho(puertos), /Migue Ambiente/);
    assert.equal(ultimo.flujoActivo, null);
    assert.equal(puertos.almacen.tamano(), 0, "no debería guardar estado");
  });

  it("y detrás del saludo va el menú, con las opciones intactas", async () => {
    const { puertos } = await conversar([{ texto: "hola" }], { intencion: "saludo" });

    assert.equal(puertos.registro.salientes.length, 2, "bienvenida y menú");
    assert.match(puertos.registro.salientes[0]!.texto, /Migue Ambiente/);
    // Los ids tienen que llegar tal cual. `conReferente` le pega el id del
    // mensaje a las opciones de los salientes que no son el primero, y si se lo
    // hiciera al menú, `resolverOpcion` dejaría de reconocer lo que el vecino
    // toca. Hoy no lo hace porque sólo reescribe cuando TODAS las opciones son
    // de voto; esta prueba es lo que avisa si eso cambia.
    assert.deepEqual(
      puertos.registro.salientes[1]!.opciones.map((o) => o.id),
      OPCIONES_MENU.map((o) => o.id),
    );
  });

  it("el menú del saludo NO gasta el intento previo a derivar", async () => {
    // `yaVioElMenu` mira el origen del último saliente del turno. Si el menú del
    // saludo quedara con origen «fallback», el próximo mensaje que el
    // clasificador leyera mal se derivaría a Migue sin que el bot haya fallado
    // nunca — justo lo que la migración 026 decidió evitar.
    const { puertos } = await conversar([{ texto: "hola" }], { intencion: "saludo" });
    assert.notEqual(
      puertos.registro.salientes.at(-1)!.traza.origenRespuesta,
      "fallback",
      "saludar no es un fallo nuestro",
    );
  });

  it("una despedida cierra la conversación", async () => {
    const { puertos } = await conversar([{ texto: "gracias" }], { intencion: "despedida" });
    assert.deepEqual(puertos.registro.cierres, ["cerrada"]);
  });
});

describe("arranque de flujo", () => {
  it("un pedido claro arranca el flujo y guarda el estado", async () => {
    const { puertos, ultimo } = await conversar(
      [{ texto: "necesito que retiren escombros" }],
      { intencion: "retiro_no_habitual", confianza: 0.95 },
    );

    assert.equal(ultimo.flujoActivo, "retiro_no_habitual");
    assert.equal(ultimo.origenRespuesta, "flujo");
    assert.ok(await puertos.almacen.leer(CLAVE), "el estado quedó guardado");
    // La apertura del flujo A manda dos mensajes: los requisitos y el primer dato que falta.
    assert.equal(puertos.registro.salientes.length, 2);
    assert.match(dicho(puertos), /Regla de Oro/);
  });

  it("guarda el paso en la conversación, para que el panel lo vea", async () => {
    const { puertos } = await conversar([{ texto: "retiren escombros" }], {
      intencion: "retiro_no_habitual",
      confianza: 0.95,
    });
    assert.deepEqual(puertos.registro.flujosGuardados, [
      // Ya dijo que son escombros: el primer dato que falta es si están en bolsas.
      { flujo: "retiro_no_habitual", paso: "presentacion" },
    ]);
  });

  it("con confianza baja NO arranca el flujo: intenta responder", async () => {
    const { ultimo } = await conversar([{ texto: "algo de escombros?" }], {
      intencion: "retiro_no_habitual",
      confianza: 0.2,
    });
    assert.equal(ultimo.flujoActivo, null);
    assert.equal(ultimo.origenRespuesta, "faq", "fue a la cadena de conocimiento");
  });
});

describe("dedupe por canalMensajeId (la otra mitad de la 035)", () => {
  it("el mismo wamid dos veces: la segunda no produce nada de nada", async () => {
    const puertos = puertosPrueba({ intencion: "retiro_no_habitual", confianza: 0.95 });

    const primera = await procesarMensaje(
      msg({ texto: "retiren escombros", canalMensajeId: "wamid.AAA" }),
      puertos,
    );
    assert.notEqual(primera.duplicado, true);
    const salientesTrasPrimera = puertos.registro.salientes.length;
    const efectosTrasPrimera = puertos.registro.efectos.length;
    const pasoTrasPrimera = await puertos.almacen.leer(CLAVE);

    // Meta reintenta: llega EXACTAMENTE el mismo mensaje otra vez.
    const segunda = await procesarMensaje(
      msg({ texto: "retiren escombros", canalMensajeId: "wamid.AAA" }),
      puertos,
    );

    assert.equal(segunda.duplicado, true);
    assert.equal(segunda.salientes.length, 0, "sin respuesta: la primera ya contestó");
    assert.equal(puertos.registro.salientes.length, salientesTrasPrimera, "no se registró saliente");
    assert.equal(puertos.registro.efectos.length, efectosTrasPrimera, "cero efectos nuevos");
    assert.deepEqual(await puertos.almacen.leer(CLAVE), pasoTrasPrimera, "el flujo no se movió");
    assert.deepEqual(puertos.registro.entrantesDuplicados, ["wamid.AAA"]);
  });

  it("el duplicado no consume clasificador ni conocimiento", async () => {
    let clasificaciones = 0;
    const puertos = puertosPrueba({ intencion: "consulta_libre" });
    const original = puertos.clasificar;
    const espiado = {
      ...puertos,
      clasificar: async (t: string, c: Parameters<typeof original>[1]) => {
        clasificaciones++;
        return original(t, c);
      },
    };

    await procesarMensaje(msg({ texto: "donde reciclo?", canalMensajeId: "wamid.BBB" }), espiado);
    await procesarMensaje(msg({ texto: "donde reciclo?", canalMensajeId: "wamid.BBB" }), espiado);
    assert.equal(clasificaciones, 1, "el reintento no paga una llamada al modelo");
  });

  it("sin canalMensajeId nunca hay duplicado: dos textos iguales son dos mensajes", async () => {
    // Telegram entrega una sola vez; un vecino que repite «hola» merece dos
    // respuestas, no un silencio por parecerse a sí mismo.
    const { resultados } = await conversar(
      [{ texto: "hola" }, { texto: "hola" }],
      { intencion: "saludo" },
    );
    assert.notEqual(resultados[0]!.duplicado, true);
    assert.notEqual(resultados[1]!.duplicado, true);
  });
});

describe("pedido de asesor", () => {
  it("registra la alerta y confirma EN EL MISMO TURNO, sin pedir nada", async () => {
    // Decisión con el área: en Telegram no se pide teléfono —la respuesta le
    // llega por el chat— así que no hay flujo: alerta y confirmación, y listo.
    const { puertos, ultimo } = await conversar(
      [{ texto: "quiero hablar con una persona por las ramas" }],
      { intencion: "pedir_asesor", confianza: 0.95 },
    );
    assert.equal(ultimo.flujoActivo, null, "no queda ningún flujo abierto");
    assert.equal(puertos.almacen.tamano(), 0, "sin estado guardado");
    const alerta = puertos.registro.efectos.find((e) => e.tipo === "crear_alerta_asesor");
    if (alerta?.tipo !== "crear_alerta_asesor") throw new Error("no hubo alerta");
    assert.equal(alerta.datos.telefono, null, "en Telegram el entrante no trae teléfono");
    assert.equal(alerta.datos.motivo, "quiero hablar con una persona por las ramas");
    assert.match(dicho(puertos), /avis/i, "le confirma que el equipo está avisado");
  });

  it("cuando el canal trae el teléfono (WhatsApp), la alerta lo lleva", async () => {
    const { puertos } = await conversar(
      [{ canal: "whatsapp", telefono: "5493815123456", texto: "quiero un asesor" }],
      { intencion: "pedir_asesor", confianza: 0.95 },
    );
    const alerta = puertos.registro.efectos.find((e) => e.tipo === "crear_alerta_asesor");
    if (alerta?.tipo !== "crear_alerta_asesor") throw new Error("no hubo alerta");
    assert.equal(alerta.datos.telefono, "5493815123456");
  });

  it("con confianza baja NO alerta: muestra el menú por si se leyó mal", async () => {
    const { puertos } = await conversar([{ texto: "persona basural?" }], {
      intencion: "pedir_asesor",
      confianza: 0.3,
    });
    assert.equal(
      puertos.registro.efectos.some((e) => e.tipo === "crear_alerta_asesor"),
      false,
    );
  });

  it("no dispara la encuesta de trámite", async () => {
    const { puertos } = await conversar([{ texto: "quiero un asesor" }], {
      intencion: "pedir_asesor",
      confianza: 0.95,
    });
    assert.equal(
      dicho(puertos).includes("¿Te resultó fácil"),
      false,
      "la encuesta es para trámites, no para pedir una persona",
    );
  });
});

describe("continuidad del flujo", () => {
  const arranque = { intencion: "retiro_no_habitual" as const, confianza: 0.95 };

  it("una conversación completa genera el ticket", async () => {
    const { puertos, ultimo } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { media: { tipo: "imagen", referencia: "foto-abc" } },
        { texto: "4 bolsas de escombros" },
        { texto: "Lamadrid 50 entre Salta y Corrientes" },
      ],
      arranque,
    );

    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    assert.ok(ticket, `no se creó el ticket. Dicho: ${dicho(puertos)}`);
    if (ticket?.tipo !== "crear_ticket") return;

    assert.equal(ticket.datos.tipoResiduo, "escombros");
    assert.equal(ticket.datos.cantidadValor, 4);
    assert.equal(ticket.datos.fotoReferencia, "foto-abc");
    assert.equal(ticket.datos.direccion, "Lamadrid 50, entre Salta y Corrientes");

    assert.equal(ultimo.flujoActivo, null, "el flujo terminó");
    assert.equal(puertos.almacen.tamano(), 0, "el estado se limpió");
    assert.match(dicho(puertos), /Solicitud registrada/);
  });

  it("la foto del paso foto pasa por la visión y el veredicto llega al ticket", async () => {
    const { puertos } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { texto: "4 bolsas de escombros" },
        { media: { tipo: "imagen", referencia: "foto-abc" } },
        { texto: "Lamadrid 50" },
      ],
      {
        ...arranque,
        veredictoFoto: { veredicto: "valida", categoria: "rnh", detalle: "escombros embolsados" },
      },
    );

    assert.deepEqual(puertos.registro.fotosAnalizadas, [
      // El paso viaja para que la visión sepa qué mirar: en el reclamo por
      // alguien que tira basura la misma foto se juzga distinto según el paso.
      { referencia: "foto-abc", flujo: "retiro_no_habitual", canal: "telegram", paso: "foto" },
    ]);
    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    if (ticket?.tipo !== "crear_ticket") throw new Error("no hubo ticket");
    assert.equal(ticket.datos.fotoVeredicto, "valida");
    assert.equal(ticket.datos.fotoCategoria, "rnh");
  });

  it("si la visión devuelve null el flujo avanza igual y el ticket queda no_evaluada", async () => {
    // veredictoFoto no seteado = el puerto falso devuelve null («no se pudo»).
    const { puertos, ultimo } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { media: { tipo: "imagen", referencia: "foto-x" } },
        { texto: "4 bolsas de escombros" },
        { texto: "Lamadrid 50" },
      ],
      arranque,
    );
    assert.equal(ultimo.flujoActivo, null, "el trámite cerró igual");
    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    if (ticket?.tipo !== "crear_ticket") throw new Error("no hubo ticket");
    assert.equal(ticket.datos.fotoVeredicto, "no_evaluada");
  });

  it("una foto suelta sin flujo NO paga visión", async () => {
    const { puertos } = await conversar([{ media: { tipo: "imagen", referencia: "suelta" } }]);
    assert.equal(puertos.registro.fotosAnalizadas.length, 0);
    assert.match(dicho(puertos), /Recibí la foto/, "sigue el camino de media sin contexto");
  });

  it("una foto en un paso que no la espera NO paga visión", async () => {
    const { puertos } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { media: { tipo: "imagen", referencia: "foto-1" } },
        { texto: "3 bolsas" },
        // La foto ya está y el paso de la dirección no espera otra.
        { media: { tipo: "imagen", referencia: "foto-2" } },
      ],
      arranque,
    );
    assert.deepEqual(
      puertos.registro.fotosAnalizadas.map((f) => f.referencia),
      ["foto-1"],
      "la que mandó antes de que se la pidan se mira; la que sobra, no",
    );
  });

  it("el clasificador NO se llama mientras hay un flujo activo", async () => {
    // Si se llamara, un «4 bolsas» en medio del flujo se clasificaría como
    // consulta y rompería la conversación. Y sería pagar por una llamada que
    // no cambia nada.
    let llamadas = 0;
    const puertos = puertosPrueba(arranque);
    const original = puertos.clasificar;
    const espiado = {
      ...puertos,
      clasificar: async (t: string, c: Parameters<typeof original>[1]) => {
        llamadas++;
        return original(t, c);
      },
    };

    await procesarMensaje(msg({ texto: "retiren escombros" }), espiado);
    assert.equal(llamadas, 1, "el primer mensaje sí se clasifica");

    await procesarMensaje(msg({ media: { tipo: "imagen", referencia: "f" } }), espiado);
    await procesarMensaje(msg({ texto: "3 bolsas de escombros" }), espiado);
    assert.equal(llamadas, 1, "los mensajes del flujo no se clasifican");
  });

  it("«cancelar» corta el flujo en cualquier paso", async () => {
    const { puertos, ultimo } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { media: { tipo: "imagen", referencia: "f" } },
        { texto: "cancelar" },
      ],
      arranque,
    );
    assert.equal(ultimo.flujoActivo, null);
    assert.equal(puertos.almacen.tamano(), 0);
    assert.match(dicho(puertos), /cancelé/i);
    assert.equal(
      puertos.registro.efectos.some((e) => e.tipo === "crear_ticket"),
      false,
      "no debe crear ticket a medias",
    );
  });

  it("un flujo guardado que ya no existe en el código no atasca al vecino", async () => {
    // Pasa si se renombra un flujo entre deploys y quedan estados viejos en
    // Redis. Sin este rescate, esos vecinos quedan sin poder hacer nada.
    const puertos = puertosPrueba({ intencion: "consulta_libre" });
    await puertos.almacen.guardar(CLAVE, {
      flujo: "flujo_que_ya_no_existe" as never,
      paso: "algo",
      datos: {},
      intentos: 0,
      iniciadoEn: AHORA.toISOString(),
    });

    const r = await procesarMensaje(msg({ texto: "donde hay un punto verde" }), puertos);
    assert.equal(puertos.almacen.tamano(), 0, "el estado inválido se descartó");
    assert.equal(r.origenRespuesta, "faq", "y el mensaje se atendió normalmente");
  });
});

describe("exclusiones", () => {
  it("un olor a gas se deriva sin más preguntas", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "hay olor a gas en mi cuadra" }]);
    assert.equal(ultimo.origenRespuesta, "exclusion");
    assert.match(dicho(puertos), /alejate del lugar/i);
    assert.deepEqual(puertos.registro.cierres, ["derivada"]);
  });

  it("REGRESIÓN · el gas interrumpe incluso un flujo en curso", async () => {
    // Si un vecino escribe «hay olor a gas» mientras carga un pedido de
    // escombros, corresponde derivarlo ya. Terminar de preguntarle cuántas
    // bolsas tiene sería absurdo, y por eso la regla de gas tiene la prioridad
    // más alta de la tabla.
    const { puertos, ultimo } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { texto: "esperá, hay olor a gas acá" },
      ],
      { intencion: "retiro_no_habitual", confianza: 0.95 },
    );

    assert.equal(ultimo.origenRespuesta, "exclusion");
    assert.equal(puertos.almacen.tamano(), 0, "el flujo se abandonó");
    assert.match(dicho(puertos), /Naturgy|Gasnor|alejate/i);
  });

  it("se puede apagar la interrupción de flujos desde el panel", async () => {
    // Una palabra genérica cargada por error podría interrumpir flujos
    // legítimos. La salida no es un deploy, es una fila de configuración.
    const config = new Map(catalogoPrueba().configuracion);
    config.set("exclusiones_durante_flujo", false);

    const { puertos, ultimo } = await conversar(
      [
        { texto: "necesito que retiren escombros" },
        { texto: "esperá, hay olor a gas acá" },
      ],
      {
        intencion: "retiro_no_habitual",
        confianza: 0.95,
        catalogo: catalogoPrueba({ configuracion: config }),
      },
    );

    assert.notEqual(ultimo.origenRespuesta, "exclusion");
    assert.ok(puertos.almacen.tamano() > 0, "el flujo sigue vivo");
  });

  it("una consulta legítima NO se deriva", async () => {
    const { ultimo } = await conversar([{ texto: "cuanto gasto si contrato un contenedor" }]);
    assert.notEqual(ultimo.origenRespuesta, "exclusion");
  });
});

describe("cadena de conocimiento", () => {
  it("una consulta libre se responde y se cita la fuente", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "donde llevo los reciclables" }]);
    assert.equal(ultimo.origenRespuesta, "faq");
    assert.match(dicho(puertos), /Puntos Verdes/);
    assert.deepEqual(puertos.registro.salientes[0]?.traza.fragmentosCitados, ["faq-1"]);
  });

  it("lo que no se pudo responder queda registrado", async () => {
    // Es la tabla que alimenta el circuito de mejora del panel.
    const { puertos } = await conversar([{ texto: "cuanto sale el registro de conducir" }], {
      respuesta: {
        tipo: "sin_respuesta",
        texto: "No tengo esa información.",
        motivo: "sin_coincidencia",
        traza: {
          modelo: null,
          tokensEntrada: 0,
          tokensSalida: 0,
          costoUsd: null,
          latenciaMs: 0,
          consultaExpandida: null,
          confianza: 0.2,
        },
      },
    });

    assert.equal(puertos.registro.sinRespuesta.length, 1);
    assert.equal(puertos.registro.sinRespuesta[0]?.motivo, "sin_coincidencia");
    assert.match(puertos.registro.sinRespuesta[0]!.pregunta, /registro de conducir/);
  });

  it("suma el costo del router al de la síntesis", async () => {
    // El router corre en CADA mensaje. Si su costo no se suma, las métricas
    // del panel subestiman lo que sale operar el bot.
    const { puertos } = await conversar([{ texto: "donde hay puntos verdes" }]);
    const traza = puertos.registro.salientes[0]!.traza;
    assert.equal(traza.tokensEntrada, 200, "100 del router + 100 de la síntesis");
    assert.equal(traza.costoUsd, 0.0002);
  });
});

describe("casos borde", () => {
  it("una foto sin contexto pregunta qué necesita", async () => {
    // Pasa seguido: la gente saca la foto primero. Mandarle «no entendí» a un
    // intento válido es peor que preguntarle.
    const { puertos, ultimo } = await conversar([
      { media: { tipo: "imagen", referencia: "foto-sola" } },
    ]);
    assert.equal(ultimo.origenRespuesta, "fallback");
    assert.match(dicho(puertos), /Recibí la foto/);
  });

  it("lo no entendido muestra el menú, y sólo eso", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "asdkjh" }], {
      intencion: "no_entendido",
    });
    assert.equal(ultimo.origenRespuesta, "fallback");

    // Se afirma sobre las OPCIONES y no sobre el texto del menú, y el cambio
    // vale explicarlo: esta prueba buscaba «Retiro de residuos especiales» en el
    // texto, y pasaba sólo porque el fixture tenía la lista numerada vieja. En
    // producción la 020 le quitó los números —el menú ahora va con botones— así
    // que la prueba estaba verde afirmando algo que ningún vecino recibe.
    //
    // Lo que de verdad tiene que cumplirse es que el menú llegue con las seis
    // opciones elegibles: eso es lo que hace que se vean como botones y que
    // contestar con el número funcione.
    const menu = puertos.registro.salientes.at(-1);
    assert.equal(menu?.opciones.length, OPCIONES_MENU.length);
    assert.deepEqual(
      menu?.opciones.map((o) => o.id),
      OPCIONES_MENU.map((o) => o.id),
    );
  });

  it("la traza va sólo en el primer mensaje del turno", async () => {
    // La apertura del flujo A manda dos mensajes. Repetir tokens y costo en
    // cada uno multiplicaría las métricas por la cantidad de mensajes.
    const { puertos } = await conversar([{ texto: "retiren escombros" }], {
      intencion: "retiro_no_habitual",
      confianza: 0.95,
    });
    assert.equal(puertos.registro.salientes.length, 2);
    assert.equal(puertos.registro.salientes[0]?.traza.tokensEntrada, 100);
    assert.equal(puertos.registro.salientes[1]?.traza.tokensEntrada, undefined);
  });

  it("todo mensaje entrante se registra, incluso los derivados", async () => {
    const { puertos } = await conversar([
      { texto: "hola" },
      { texto: "hay olor a gas" },
      { texto: "donde hay puntos verdes" },
    ]);
    assert.equal(puertos.registro.entrantes, 3);
  });

  it("dos canales del mismo usuario no comparten estado", async () => {
    // La clave incluye el canal. Sin eso, un flujo abierto en Telegram
    // respondería a mensajes de WhatsApp.
    const puertos = puertosPrueba({ intencion: "retiro_no_habitual", confianza: 0.95 });
    await procesarMensaje(msg({ texto: "retiren escombros" }), puertos);
    assert.ok(await puertos.almacen.leer(claveDeEstado("telegram", USUARIO)));
    assert.equal(await puertos.almacen.leer(claveDeEstado("whatsapp", USUARIO)), null);
  });
});

describe("elegir del menú escribiendo el número", () => {
  // Sin intención forzada: estos casos se resuelven sin clasificador, o con el
  // clasificador de prueba por defecto.
  const sinForzar: OpcionesPuertos = {};
  // El caso reportado al probar el bot: Migue muestra el menú numerado, el
  // vecino contesta «1», y no pasaba nada. El clasificador veía «1», no
  // entendía, y el bot volvía a mostrar el menú. El vecino repetía el número
  // creyendo que no llegaba.

  it("el menú se manda CON opciones, no como texto suelto", async () => {
    // Sin opciones no hay botones en Telegram y no hay nada que resolver cuando
    // el vecino escribe el número.
    const { puertos } = await conversar([{ texto: "asdkjhasd" }], {
      intencion: "no_entendido",
      confianza: 0.9,
    });
    const conOpciones = puertos.registro.salientes.find((s) => s.opciones.length > 0);
    assert.ok(conOpciones, `el menú salió sin opciones. Dicho: ${dicho(puertos)}`);
    assert.equal(conOpciones.opciones.length, OPCIONES_MENU.length);
    // Se comparan contra OPCIONES_MENU y no contra una lista escrita acá: una
    // lista a mano confirmaría mi suposición en vez de lo que el bot manda.
    assert.deepEqual(
      conOpciones.opciones.map((o) => o.id),
      OPCIONES_MENU.map((o) => o.id),
    );
  });

  it("contestar «1» arranca el flujo de retiro", async () => {
    const { ultimo, puertos } = await conversar([{ texto: "1" }], sinForzar);
    assert.equal(
      ultimo.flujoActivo,
      "retiro_no_habitual",
      `el «1» no arrancó nada. Dicho: ${dicho(puertos)}`,
    );
  });

  it("contestar «2» arranca el flujo de reclamo", async () => {
    const { ultimo } = await conversar([{ texto: "2" }], sinForzar);
    assert.equal(ultimo.flujoActivo, "reclamo_recoleccion");
  });

  it("elegir del menú NO llama al clasificador", async () => {
    // El vecino ya dijo qué quiere: adivinarlo con el modelo es gastar plata en
    // algo que está dicho.
    let llamadas = 0;
    const base = puertosPrueba(sinForzar);
    const espiado = {
      ...base,
      clasificar: async (t: string, c: Parameters<typeof base.clasificar>[1]) => {
        llamadas++;
        return base.clasificar(t, c);
      },
    };

    await procesarMensaje(msg({ texto: "3" }), espiado);
    assert.equal(llamadas, 0, "se llamó al clasificador para un número del menú");
  });

  it("tocar el botón funciona igual que escribir el número", async () => {
    const { ultimo } = await conversar([{ seleccion: "reclamo_recoleccion" }], sinForzar);
    assert.equal(ultimo.flujoActivo, "reclamo_recoleccion");
  });

  it("una PREGUNTA sobre el camión no arranca el flujo de reclamo", async () => {
    // La contracara, y es lo que hay que no romper: «camión» aparece en la
    // etiqueta de la opción 2, pero quien pregunta cuándo pasa quiere una
    // respuesta, no abrir un reclamo. Eso lo decide el clasificador.
    let llamadas = 0;
    const base = puertosPrueba(sinForzar);
    const espiado = {
      ...base,
      clasificar: async (t: string, c: Parameters<typeof base.clasificar>[1]) => {
        llamadas++;
        return base.clasificar(t, c);
      },
    };

    await procesarMensaje(msg({ texto: "cuando pasa el camion por mi casa?" }), espiado);
    assert.equal(llamadas, 1, "una pregunta tiene que pasar por el clasificador");
  });

  it("«Otra consulta» invita a escribir, no contesta una disculpa", async () => {
    // EL BUG DE LA 038, y era visible en la primera conversación de cualquier
    // vecino: tocar «Otra consulta» devolvía «no tengo esa información con la
    // certeza suficiente» sin que hubiera preguntado nada. El toque del botón
    // deja el id interno como texto del mensaje, así que el bot buscaba en el
    // corpus la frase «consulta_libre».
    const { puertos, ultimo } = await conversar([{ seleccion: "consulta_libre" }], sinForzar);

    assert.match(dicho(puertos), /escribime tu consulta/i);
    assert.doesNotMatch(dicho(puertos), /no tengo esa informaci/i);
    assert.equal(ultimo.flujoActivo, null, "no abre ningún flujo: espera un mensaje");
    // Que el adaptador sepa que lo que viene es texto libre, no una opción.
    assert.equal(ultimo.salientes.at(-1)?.espera, "texto");
  });

  it("y no gasta la cadena de conocimiento ni ensucia `sin_respuesta`", async () => {
    // Los dos daños de costado del bug. El de `sin_respuesta` es el peor: es la
    // tabla del circuito de mejora del panel, y el área veía como hueco de
    // conocimiento la palabra «consulta_libre», que ningún vecino preguntó.
    let consultas = 0;
    const base = puertosPrueba(sinForzar);
    const espiado = {
      ...base,
      responder: async (t: string, c: Parameters<typeof base.responder>[1]) => {
        consultas++;
        return base.responder(t, c);
      },
    };

    await procesarMensaje(msg({ seleccion: "consulta_libre" }), espiado);
    assert.equal(consultas, 0, "buscó en el corpus el id de un botón");
    assert.deepEqual(base.registro.sinRespuesta, []);
  });

  it("escribir «8» hace lo mismo que tocar el botón", async () => {
    const { puertos } = await conversar([{ texto: "8" }], sinForzar);
    assert.match(dicho(puertos), /escribime tu consulta/i);
  });

  it("y la consulta que escribe DESPUÉS sí se responde", async () => {
    // El turno de la invitación no guarda estado a propósito: el mensaje
    // siguiente entra por el camino normal —clasificador y conocimiento—, que
    // es exactamente lo que corresponde con una pregunta escrita a mano.
    const { puertos, ultimo } = await conversar(
      [{ seleccion: "consulta_libre" }, { texto: "donde llevo los reciclables" }],
      sinForzar,
    );
    assert.equal(ultimo.origenRespuesta, "faq");
    assert.match(dicho(puertos), /Puntos Verdes/);
  });

  it("elegir «Otra consulta» NO gasta el intento previo a derivar", async () => {
    // Mismo cuidado que con el menú del saludo: `yaVioElMenu` mira el origen del
    // último saliente, y si la invitación quedara con origen «fallback», la
    // pregunta que el vecino escriba a continuación se derivaría a Migue en
    // cuanto el clasificador la leyera mal. Usar el menú no es un fallo nuestro.
    const { puertos } = await conversar([{ seleccion: "consulta_libre" }], sinForzar);
    assert.notEqual(puertos.registro.salientes.at(-1)!.traza.origenRespuesta, "fallback");
  });

  it("REGRESIÓN · una consulta ESCRITA sigue yendo a la cadena de conocimiento", async () => {
    // La contracara del atajo, y es lo que no hay que romper: el corte vale sólo
    // cuando el mensaje ES la elección. Quien escribe su pregunta tiene que
    // recibir la respuesta en el mismo turno, no una invitación a repetirla.
    const { puertos, ultimo } = await conversar(
      [{ texto: "donde llevo los reciclables" }],
      sinForzar,
    );
    assert.equal(ultimo.origenRespuesta, "faq");
    assert.doesNotMatch(dicho(puertos), /escribime tu consulta/i);
  });

  it("dentro de un flujo, el número elige la opción de ESE paso", async () => {
    // El menú ya no está: las opciones vigentes son las del paso. Un «2» acá es
    // «Poda o residuos verdes», no la opción 2 del menú.
    const { puertos } = await conversar(
      [
        { texto: "necesito un retiro" },
        { media: { tipo: "imagen", referencia: "foto-1" } },
        { texto: "2" },
        { texto: "3 bolsas" },
        { texto: "Lamadrid 50" },
      ],
      { intencion: "retiro_no_habitual", confianza: 0.95 },
    );

    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    assert.ok(ticket, `no se creó el ticket. Dicho: ${dicho(puertos)}`);
    if (ticket?.tipo !== "crear_ticket") return;
    assert.equal(ticket.datos.tipoResiduo, "poda", "el «2» no eligió la segunda categoría");
  });
});

// ---------------------------------------------------------------------------
// Basurales y la ubicación de Google Maps (pedido del área, diciembre de 2026)
// ---------------------------------------------------------------------------

describe("el aviso de basural o volcadero", () => {
  it("«necesito que limpien un volcadero» arranca el trámite y pregunta dónde", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "necesito que limpien un volcadero" }], {
      intencion: "reclamo_basural",
      confianza: 0.95,
    });
    assert.equal(ultimo.flujoActivo, "reclamo_basural");
    assert.match(dicho(puertos), /necesito saber dónde está/);
  });

  it("lo que el vecino ya escribió al pedirlo no se vuelve a preguntar", async () => {
    const { puertos, ultimo } = await conversar(
      [
        {
          texto:
            "Vivo en 9 de Julio y Matheu. Desde hace 5 meses estan usando la esquina, para dejar residuos en la vereda.",
        },
      ],
      { intencion: "reclamo_basural", confianza: 0.95 },
    );
    assert.equal(ultimo.flujoActivo, "reclamo_basural");
    const todo = puertos.registro.salientes.map((s) => s.texto).join("\n");
    assert.match(todo, /Anoté el lugar: 9 de Julio y Matheu/);
    assert.doesNotMatch(todo, /necesito saber dónde/);
  });

  it("del reclamo al basural: la foto del volcadero cambia de trámite sin repreguntar nada", async () => {
    const { puertos, ultimo } = await conversar(
      [
        { texto: "no pasó el camión" },
        {
          texto: "9 de Julio y Matheu",
          media: { tipo: "imagen", referencia: "foto-v", mime: "image/jpeg" },
        },
        { seleccion: "es_basural" },
      ],
      {
        intencion: "reclamo_recoleccion",
        confianza: 0.95,
        veredictoFoto: { veredicto: "valida", categoria: "volcadero", detalle: "escombros en la vereda" },
      },
    );
    const textos = puertos.registro.salientes.map((s) => s.texto);
    assert.ok(textos.some((t) => /En la foto veo escombros en la vereda/.test(t)));
    assert.equal(ultimo.flujoActivo, null, "con lugar y foto, el aviso se registra de una");

    const tickets = puertos.registro.efectos.filter((e) => e.tipo === "crear_ticket");
    assert.equal(tickets.length, 1, "un solo caso: el de basural, no el de recolección");
    const ticket = tickets[0] as Extract<(typeof tickets)[number], { tipo: "crear_ticket" }>;
    assert.equal(ticket.datos.tipo, "Basural o Volcadero");
    assert.equal(ticket.datos.direccion, "Esquina 9 de Julio y Matheu");
    assert.equal(ticket.datos.fotoReferencia, "foto-v");
    assert.ok(textos.some((t) => /registré el aviso del basural/.test(t)));
  });
});

describe("una ubicación que llega sola", () => {
  it("sin trámite en curso, se acusa recibo y se pregunta qué necesita", async () => {
    const { puertos } = await conversar([
      { media: { tipo: "ubicacion", referencia: "-26.8241,-65.2226", mime: null } },
    ]);
    assert.match(dicho(puertos), /Recibí la ubicación/);
    assert.match(dicho(puertos), /basural o volcadero/);
  });
});

// ---------------------------------------------------------------------------
// Lo que vino del bot de WhatsApp del área (045)
// ---------------------------------------------------------------------------

/** Un retiro pedido el miércoles, que entra en la orden del viernes. */
const PEDIDO: ResumenPedido = {
  id: "t-1",
  tipo: "Pedido No Habitual",
  direccion: "Lamadrid 550",
  zona: "Zona Norte",
  diaCarga: "2026-08-21",
  vencimiento: "2026-08-25T19:00:00.000Z",
  creadoEn: "2026-08-19T13:00:00.000Z",
  esperaRespuesta: false,
};

function efectosDe<T extends string>(puertos: ReturnType<typeof puertosPrueba>, tipo: T) {
  return puertos.registro.efectos.filter((e) => e.tipo === tipo);
}

describe("quien vuelve con un pedido en curso", () => {
  it("al saludar ve su pedido y tres salidas, en vez del menú", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "hola" }], { intencion: "saludo", pedidoAbierto: PEDIDO });
    assert.equal(ultimo.flujoActivo, "pedido_activo");
    assert.match(dicho(puertos), /Pedido No Habitual en Lamadrid 550/);
    assert.deepEqual(
      puertos.registro.salientes.at(-1)!.opciones.map((o) => o.id),
      ["pedido_nuevo", "pedido_ver", "pedido_asesor"],
    );
  });

  it("un «2» escrito se entiende contra ESAS opciones", async () => {
    const { puertos, ultimo } = await conversar([{ texto: "hola" }, { texto: "2" }], {
      intencion: "saludo",
      pedidoAbierto: PEDIDO,
    });
    assert.equal(ultimo.flujoActivo, null);
    assert.match(puertos.registro.salientes.at(-1)!.texto, /viernes 21 de agosto/);
  });

  it("si escribe otra cosa, el menú lo suelta y el mensaje sigue su curso", async () => {
    // Sin esto, «¿qué días pasa el camión?» recibía «elegí una opción».
    const puertos = puertosPrueba({ intencion: "saludo", pedidoAbierto: PEDIDO });
    await procesarMensaje(msg({ texto: "hola" }), puertos);
    // El segundo mensaje es una consulta: mismos puertos, otro clasificador.
    const clasificar = puertos.clasificar.bind(puertos);
    const conConsulta = {
      ...puertos,
      clasificar: async (...args: Parameters<typeof clasificar>) => ({
        ...(await clasificar(...args)),
        intencion: "consulta_libre" as const,
      }),
    };
    const ultimo = await procesarMensaje(msg({ texto: "¿qué días pasa el camión?" }), conConsulta);
    assert.equal(ultimo.flujoActivo, null);
    assert.doesNotMatch(puertos.registro.salientes.at(-1)!.texto, /eleg[ií] una opci[oó]n/i);
    assert.equal(puertos.almacen.tamano(), 0, "no quedó el menú guardado");
  });

  it("sin pedido en curso, el saludo de siempre", async () => {
    const { puertos } = await conversar([{ texto: "hola" }], { intencion: "saludo", pedidoAbierto: null });
    assert.deepEqual(
      puertos.registro.salientes.at(-1)!.opciones.map((o) => o.id),
      OPCIONES_MENU.map((o) => o.id),
    );
  });
});

describe("¿se hizo el servicio?", () => {
  it("«Sí» en el botón del seguimiento registra el cumplimiento y quita el botón", async () => {
    const { puertos, ultimo } = await conversar([{ seleccion: "cumplido_si:t-9" }]);
    assert.deepEqual(efectosDe(puertos, "registrar_cumplimiento"), [
      { tipo: "registrar_cumplimiento", ticketId: "t-9", cumplido: true },
    ]);
    assert.equal(efectosDe(puertos, "crear_alerta_asesor").length, 0);
    assert.equal(ultimo.quitarBotones, true);
    assert.match(dicho(puertos), /gracias por avisarnos/i);
  });

  it("«No» además avisa al área como un pedido de asesor", async () => {
    const { puertos } = await conversar([{ seleccion: "cumplido_no:t-9" }]);
    assert.deepEqual(efectosDe(puertos, "registrar_cumplimiento"), [
      { tipo: "registrar_cumplimiento", ticketId: "t-9", cumplido: false },
    ]);
    const [alerta] = efectosDe(puertos, "crear_alerta_asesor");
    assert.ok(alerta?.tipo === "crear_alerta_asesor");
    assert.match(alerta.datos.motivo ?? "", /Incumplimiento/);
  });

  it("el botón vale aunque haya un trámite a medias, y el trámite sigue donde estaba", async () => {
    const { puertos, ultimo } = await conversar(
      [{ texto: "necesito que retiren escombros" }, { seleccion: "cumplido_si:t-9" }],
      { intencion: "retiro_no_habitual", confianza: 0.95 },
    );
    assert.equal(efectosDe(puertos, "registrar_cumplimiento").length, 1);
    assert.equal(ultimo.flujoActivo, "retiro_no_habitual");
    assert.equal(puertos.almacen.tamano(), 1, "el estado del retiro sigue guardado");
  });

  it("«no» escrito contesta la pregunta si el pedido la está esperando", async () => {
    const { puertos } = await conversar([{ texto: "no, todavía no pasaron" }], {
      pedidoAbierto: { ...PEDIDO, esperaRespuesta: true },
    });
    const [registro] = efectosDe(puertos, "registrar_cumplimiento");
    assert.deepEqual(registro, { tipo: "registrar_cumplimiento", ticketId: "t-1", cumplido: false });
    const [alerta] = efectosDe(puertos, "crear_alerta_asesor");
    assert.ok(alerta?.tipo === "crear_alerta_asesor");
    assert.match(alerta.datos.motivo ?? "", /Lamadrid 550/, "el área ve de qué pedido se trata");
  });

  it("un «sí» suelto sin pregunta pendiente no cierra nada", async () => {
    const { puertos } = await conversar([{ texto: "si" }], { pedidoAbierto: PEDIDO });
    assert.equal(efectosDe(puertos, "registrar_cumplimiento").length, 0);
  });

  it("«listo» cierra el pedido si el servicio ya pudo haber pasado", async () => {
    // AHORA es el jueves 20; con la orden el miércoles 19, ya pudo pasar.
    const { puertos } = await conversar([{ texto: "listo" }], {
      pedidoAbierto: { ...PEDIDO, diaCarga: "2026-08-19" },
    });
    assert.deepEqual(efectosDe(puertos, "registrar_cumplimiento"), [
      { tipo: "registrar_cumplimiento", ticketId: "t-1", cumplido: true },
    ]);
  });

  it("«listo» antes del día de la orden habla de otra cosa", async () => {
    const { puertos } = await conversar([{ texto: "listo" }], { pedidoAbierto: PEDIDO });
    assert.equal(efectosDe(puertos, "registrar_cumplimiento").length, 0);
  });

  it("«listo, gracias» recién hecho el pedido es un agradecimiento", async () => {
    const recien = { ...PEDIDO, diaCarga: null, creadoEn: "2026-08-20T12:55:00.000Z" };
    const { puertos } = await conversar([{ texto: "listo, gracias" }], { pedidoAbierto: recien });
    assert.equal(efectosDe(puertos, "registrar_cumplimiento").length, 0);
  });

  it("sin pedido en curso, «listo» sigue su curso normal", async () => {
    const { puertos } = await conversar([{ texto: "listo" }], { pedidoAbierto: null });
    assert.equal(efectosDe(puertos, "registrar_cumplimiento").length, 0);
  });
});

describe("el asesor fuera de horario", () => {
  it("un sábado registra el pedido y dice cuándo se atiende", async () => {
    const sabado = new Date("2026-08-22T13:00:00.000Z");
    const { puertos } = await conversar([{ texto: "quiero hablar con una persona", recibidoEn: sabado }], {
      intencion: "pedir_asesor",
      confianza: 0.95,
      ahora: sabado,
    });
    assert.equal(efectosDe(puertos, "crear_alerta_asesor").length, 1, "el pedido se toma igual");
    assert.match(dicho(puertos), /fuera del horario/);
    assert.match(dicho(puertos), /lunes a viernes de 8 a 13 h/);
  });
});

describe("la dirección escrita, en el mapa", () => {
  const hastaDireccion = [
    { texto: "necesito que retiren escombros" },
    { media: { tipo: "imagen" as const, referencia: "foto-abc" } },
    { texto: "4 bolsas de escombros" },
  ];
  const opciones = {
    intencion: "retiro_no_habitual" as const,
    confianza: 0.95,
    geocodificar: new Map([["Lamadrid 550", { lat: -26.84, lon: -65.22 }]]),
  };

  function ticketDe(puertos: ReturnType<typeof puertosPrueba>) {
    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    if (ticket?.tipo !== "crear_ticket") throw new Error(`no hubo ticket. Dicho: ${dicho(puertos)}`);
    return ticket.datos;
  }

  it("se busca sólo la dirección, y el ticket queda con la zona y el punto", async () => {
    const { puertos } = await conversar([...hastaDireccion, { texto: "Lamadrid 550" }], opciones);
    assert.deepEqual(puertos.registro.direccionesUbicadas, ["Lamadrid 550"], "nada más sale a buscarse");
    const t = ticketDe(puertos);
    assert.equal(t.zona, "Zona Sur");
    assert.deepEqual(t.punto, { lat: -26.84, lon: -65.22 });
  });

  it("si el geocodificador no la encuentra, el pedido se registra igual, sin zona", async () => {
    const { puertos } = await conversar([...hastaDireccion, { texto: "Junín 450" }], opciones);
    assert.equal(ticketDe(puertos).zona ?? null, null);
  });

  it("con `geocodificar_direcciones` apagado en Reglas, no sale nada", async () => {
    const configuracion = new Map(catalogoPrueba().configuracion);
    configuracion.set("geocodificar_direcciones", false);
    const { puertos } = await conversar([...hastaDireccion, { texto: "Lamadrid 550" }], {
      ...opciones,
      catalogo: catalogoPrueba({ configuracion }),
    });
    assert.deepEqual(puertos.registro.direccionesUbicadas, []);
    assert.equal(ticketDe(puertos).zona ?? null, null);
  });

  it("un texto que no es una dirección no se manda a buscar", async () => {
    const { puertos } = await conversar([...hastaDireccion, { texto: "no se la direccion" }], opciones);
    assert.deepEqual(puertos.registro.direccionesUbicadas, []);
  });
});

describe("alguien tira basura: la patente no sale a buscarse", () => {
  const geocodificar = new Map([
    ["una Hilux patente AE 456", { lat: -26.81, lon: -65.21 }],
    ["Lamadrid 550", { lat: -26.84, lon: -65.22 }],
  ]);
  const opciones = { intencion: "reclamo_arrojo" as const, confianza: 0.95, geocodificar };

  it("lo que describe al vehículo, mientras pide la foto, no va al geocodificador", async () => {
    // El lector de direcciones lee «una Hilux patente AE 456» como calle y
    // altura. Fuera del paso que pregunta el lugar, en este trámite no se busca.
    const { puertos } = await conversar(
      [{ texto: "están tirando basura" }, { seleccion: "vehiculo" }, { texto: "una Hilux patente AE 456 KL" }],
      opciones,
    );
    assert.deepEqual(puertos.registro.direccionesUbicadas, []);
  });

  it("«fue en Lamadrid 550» mientras pide la foto se busca, y el reclamo lleva el punto", async () => {
    const { puertos } = await conversar(
      [
        { texto: "están tirando basura" },
        { seleccion: "vehiculo" },
        { texto: "sin foto, fue en Lamadrid 550" },
        // Desde el 21/12/2026 se pide la patente escrita (punto 10 del área).
        { texto: "AB 123 CD" },
        { texto: "anoche" },
      ],
      opciones,
    );
    assert.deepEqual(puertos.registro.direccionesUbicadas, ["Lamadrid 550"]);
    const ticket = puertos.registro.efectos.find((e) => e.tipo === "crear_ticket");
    assert.deepEqual(ticket?.tipo === "crear_ticket" ? ticket.datos.punto : null, { lat: -26.84, lon: -65.22 });
  });

  it("la dirección del mensaje con que lo pide se busca antes de arrancar", async () => {
    const { puertos } = await conversar([{ texto: "una camioneta tira escombros en Lamadrid 550" }], opciones);
    assert.deepEqual(puertos.registro.direccionesUbicadas, ["Lamadrid 550"]);
  });

  it("en el paso que pregunta dónde, la dirección sí se busca", async () => {
    const { puertos } = await conversar(
      [
        { texto: "están tirando basura" },
        { seleccion: "vehiculo" },
        { texto: "sin foto" },
        { texto: "AB 123 CD" },
        { texto: "Lamadrid 550" },
      ],
      opciones,
    );
    assert.deepEqual(puertos.registro.direccionesUbicadas, ["Lamadrid 550"]);
  });
});
