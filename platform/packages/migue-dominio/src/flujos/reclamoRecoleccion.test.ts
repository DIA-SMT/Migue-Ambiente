import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoReclamoRecoleccion as flujo, reclamaPorElDomingo } from "./reclamoRecoleccion.ts";
import {
  AHORA,
  catalogoPrueba,
  contextoPrueba,
  dijo,
  efectoDe,
  PUNTO_FUERA,
  PUNTO_NORTE,
  PUNTO_SUR,
  simular,
} from "./_fixtures.ts";
import { configSla } from "../datos/catalogo.ts";
import { esDiaHabil } from "../reglas/sla.ts";

describe("apertura", () => {
  it("pide los tres datos del diagnóstico en un solo mensaje", () => {
    const s = simular(flujo, []);
    // Se mira el PRIMER mensaje y no la cantidad total: desde la migración 036
    // detrás viene el enlace al mapa de recorridos, que es información y no una
    // cuarta pregunta. Contar mensajes hacía que este test midiera eso.
    const diagnostico = s.dichos[0]!;
    assert.match(diagnostico, /direcci[oó]n/i, "no fragmenta el pedido en tres preguntas");
    assert.match(diagnostico, /foto/i, "no fragmenta el pedido en tres preguntas");
    assert.match(diagnostico, /desde cu[aá]ndo/i, "no fragmenta el pedido en tres preguntas");
  });

  it("suma el enlace a los recorridos sólo si está cargado", () => {
    // Desde la migración 036 la URL del mapa está cargada, así que el caso por
    // defecto es CON enlace y son dos mensajes.
    const conEnlace = simular(flujo, []);
    assert.equal(conEnlace.dichos.length, 2);
    assert.ok(dijo(conEnlace.dichos, "mapa"));

    // Y sigue siendo opcional: vaciarlo desde el panel tiene que apagar el
    // mensaje, no mandarle «[falta texto: ...]» al vecino. Se arma a mano
    // porque el fixture ya no es este caso.
    const textos = new Map(catalogoPrueba().textos);
    textos.set("reclamo_info_turnos", "");
    const sinEnlace = simular(flujo, [], contextoPrueba(catalogoPrueba({ textos })));
    assert.equal(sinEnlace.dichos.length, 1);
    assert.equal(dijo(sinEnlace.dichos, "falta texto"), false);
  });
});

describe("la dirección es lo único bloqueante", () => {
  it("con sólo la dirección ya genera el reclamo", () => {
    const s = simular(flujo, [{ texto: "Lavalle al 523" }]);
    assert.equal(s.estado, null, "el flujo terminó");
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Lavalle 523");
  });

  it("sin dirección no genera nada", () => {
    const s = simular(flujo, [{ texto: "no pasa el camion hace 3 dias" }]);
    assert.equal(s.estado?.paso, "diagnostico");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
  });

  it("repregunta nombrando la calle si falta la altura", () => {
    const s = simular(flujo, [{ texto: "Lavalle" }]);
    assert.ok(dijo(s.dichos, "altura de Lavalle"));
  });
});

describe("el veredicto de la visión", () => {
  it("una foto que no corresponde NO repregunta acá: la foto es opcional; sólo marca", () => {
    const s = simular(flujo, [
      {
        texto: "Lavalle 523",
        imagen: "selfie-r",
        veredicto: { veredicto: "no_corresponde", categoria: null, detalle: "es un documento" },
      },
    ]);
    assert.equal(s.estado, null, "el reclamo cerró en el mismo turno");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "no_corresponde");
    assert.equal(t.fotoDetalle, "es un documento");
  });

  it("la foto en un turno y la dirección en otro conservan el veredicto", () => {
    const s = simular(flujo, [
      {
        imagen: "foto-r1",
        veredicto: { veredicto: "valida", categoria: "basural", detalle: "bolsas acumuladas" },
      },
      { texto: "Lavalle 523" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, "valida");
    assert.equal(t.fotoCategoria, "basural");
  });

  it("sin foto no hay veredicto que guardar", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoVeredicto, null);
  });
});

describe("la foto es opcional, a diferencia del flujo A", () => {
  it("sin foto el reclamo se registra igual", () => {
    // La spec dice «opcional pero deseable». Exigirla dejaría afuera al vecino
    // que ya guardó la bolsa; la falla se verifica con el GPS del interno.
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoReferencia, null);
    assert.equal(efectoDe(s.efectos, "guardar_media"), undefined);
  });

  it("con foto y dirección juntas registra las dos cosas", () => {
    const s = simular(flujo, [{ texto: "Bolivar 350", imagen: "foto-b1" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoReferencia, "foto-b1");
    assert.equal(efectoDe(s.efectos, "guardar_media")?.referencia, "foto-b1");
  });

  it("REGRESIÓN · foto primero y dirección después: no pierde la foto", () => {
    const s = simular(flujo, [{ imagen: "foto-b2" }, { texto: "Salta 45" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.fotoReferencia, "foto-b2", "la foto sobrevivió al turno intermedio");
    assert.equal(t.direccion, "Salta 45");
  });

  it("si mandó sólo la foto, el pedido de dirección lo reconoce", () => {
    const s = simular(flujo, [{ imagen: "foto-b3" }]);
    assert.ok(dijo(s.dichos, "Recibí la foto"), "no ignora lo que ya mandó");
  });
});

describe("cuántos días hace que no pasan", () => {
  it("lee un número explícito", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 3 dias que no pasan" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.diasSinServicio, 3);
  });

  it("lee números escritos con palabras", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523, hace cuatro dias" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.diasSinServicio, 4);
  });

  it("convierte semanas a días", () => {
    assert.equal(
      efectoDe(simular(flujo, [{ texto: "Muñecas 215, hace una semana" }]).efectos, "crear_ticket")
        ?.datos.diasSinServicio,
      7,
    );
    assert.equal(
      efectoDe(simular(flujo, [{ texto: "Salta 45, hace dos semanas" }]).efectos, "crear_ticket")
        ?.datos.diasSinServicio,
      14,
    );
  });

  it("REGRESIÓN · no confunde la altura con la cantidad de días", () => {
    // «Muñecas 215, hace una semana» tiene dos números y sólo uno es la
    // respuesta. Antes se leía el 200 de la dirección como días.
    const s = simular(flujo, [{ texto: "Muñecas 215, hace una semana" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.diasSinServicio, 7);
    assert.equal(t.direccion, "Muñecas 215");
  });

  it("descarta plazos que no son del servicio diario", () => {
    // Seis meses sin recolección no es una falla del recorrido diario: es otro
    // problema, y registrarlo como éste falsearía las métricas.
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 6 meses" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.diasSinServicio, null);
  });

  it("es opcional: sin el dato el reclamo se registra igual", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.diasSinServicio, null);
  });
});

describe("el ticket que queda", () => {
  it("es de tipo Falta de Recolección y no arrastra datos del flujo A", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 2 dias" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.tipo, "Falta de Recolección");
    assert.equal(t.tipoResiduo, null);
    assert.equal(t.cantidadValor, null);
    assert.equal(t.excedeLimite, false);
    assert.equal(t.retiroParcial, false);
  });

  it("el vencimiento cae en día hábil", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(esDiaHabil(t.vencimiento, configSla(catalogoPrueba())), true);
    assert.ok(t.vencimiento > AHORA);
  });

  it("la confirmación interpola el plazo real y nombra a la empresa", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    // La confirmación es el PENÚLTIMO: el último es el aviso de lo que quedó
    // sin cargar, que va aparte para que la confirmación se pueda reenviar sola.
    const ultimo = s.dichos.at(-2)!;
    assert.ok(dijo([ultimo], "3 días hábiles"));
    assert.ok(dijo([ultimo], "Transporte 9 de Julio"));
    assert.ok(dijo([ultimo], "GPS"), "la spec promete verificar el GPS del interno");
    assert.doesNotMatch(ultimo, /\{\w+\}/, "sin marcadores sueltos");
  });
});

describe("avisa qué quedó sin cargar", () => {
  it("con la dirección sola registra el reclamo y dice qué faltó", () => {
    // EL CASO QUE REPORTÓ EL USUARIO. Antes el vecino mandaba la dirección y
    // recibía «Reclamo generado» a secas, idéntico a si hubiera mandado las tres
    // cosas: se iba creyendo que su reclamo tenía la foto.
    const s = simular(flujo, [{ texto: "Lavalle al 523" }]);

    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Lavalle 523");
    const ultimo = s.dichos.at(-1)!;
    assert.ok(dijo([ultimo], "Quedó registrado sin"));
    assert.ok(dijo([ultimo], "una foto de la basura sin recolectar"));
    assert.ok(dijo([ultimo], "desde cuándo no pasa el camión"));
  });

  it("el aviso NO invita a mandar el dato: no hay flujo que lo reciba", () => {
    // Una vez creado el ticket el flujo se cierra. Si el mensaje dijera
    // «mandámelo ahora», el vecino le mandaría la foto a un paso que ya no
    // existe. Prometer un turno inexistente es la misma falla, del otro lado.
    const s = simular(flujo, [{ texto: "Lavalle 523" }]);
    assert.equal(s.estado, null, "el flujo cerró");
    const ultimo = s.dichos.at(-1)!;
    assert.ok(!/ahora|mandame|manda me|escribime/i.test(ultimo), `invita: "${ultimo}"`);
    assert.equal((ultimo.match(/\?/g) ?? []).length, 0, "es un aviso, no una pregunta");
  });

  it("si no faltó nada, no dice nada de más", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 3 dias", imagen: "f1" }]);
    assert.equal(s.dichos.filter((d) => d.includes("Quedó registrado sin")).length, 0);
  });

  it("nombra sólo lo que falta, no lo que llegó", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523", imagen: "f1" }]);
    const ultimo = s.dichos.at(-1)!;
    assert.ok(dijo([ultimo], "desde cuándo no pasa el camión"));
    assert.ok(!dijo([ultimo], "foto"), "la foto llegó, no puede figurar como faltante");
  });

  it("el cierre nombra la dirección como la entendió", () => {
    // El eco es el único control de calidad del vecino: si el bot leyó mal, es
    // la única forma de darse cuenta antes de que salga una cuadrilla.
    const s = simular(flujo, [{ texto: "lavaye 523" }]);
    assert.ok(dijo(s.dichos, "lavaye 523"));
  });
});

describe("lo que el vecino ya dijo no se pierde", () => {
  it("REGRESIÓN · los días dichos en un turno previo llegan al ticket", () => {
    // `diasSinServicio` estaba declarado en los datos del flujo y se usaba al
    // armar el ticket, pero sólo se leía en la rama del cierre: decirlos en un
    // turno y la dirección en el siguiente los perdía en silencio.
    const s = simular(flujo, [{ texto: "hace 3 dias que no pasan" }, { texto: "Lavalle 523" }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.diasSinServicio, 3);
  });

  it("y con los días ya guardados, el aviso no los vuelve a nombrar", () => {
    const s = simular(flujo, [{ texto: "hace 3 dias que no pasan" }, { texto: "Lavalle 523" }]);
    const ultimo = s.dichos.at(-1)!;
    assert.ok(!dijo([ultimo], "desde cuándo"), "los días ya los tiene");
    assert.ok(dijo([ultimo], "foto"), "pero la foto sigue faltando");
  });
});

// ---------------------------------------------------------------------------
// Lo que reportó el área en diciembre de 2026
// ---------------------------------------------------------------------------

describe("si la foto muestra un volcadero", () => {
  const VOLCADERO = {
    veredicto: "valida",
    categoria: "volcadero",
    detalle: "escombros y residuos acumulados en la esquina",
  } as const;
  const conFoto = { texto: "9 de Julio y Matheu", imagen: "foto-v", veredicto: VOLCADERO };

  it("pregunta qué quiere reportar, con lo que vio la foto", () => {
    const s = simular(flujo, [conFoto]);
    assert.equal(s.estado?.paso, "aclarar_foto");
    assert.ok(dijo(s.dichos, "En la foto veo escombros y residuos acumulados en la esquina"));
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "todavía no registra nada");
  });

  it("«Basural o volcadero» pasa al otro trámite con el lugar y la foto", () => {
    const s = simular(flujo, [conFoto, { seleccion: "es_basural" }]);
    assert.equal(s.cambiarA?.flujo, "reclamo_basural");
    const datos = s.cambiarA!.datos as { ubicacion?: { texto: string }; fotoReferencia?: string };
    assert.equal(datos.ubicacion?.texto, "Esquina 9 de Julio y Matheu");
    assert.equal(datos.fotoReferencia, "foto-v");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "el reclamo de recolección no se registra");
  });

  it("escribirlo también vale: «pero es un volcadero, no viste la foto?»", () => {
    const s = simular(flujo, [conFoto, { texto: "Pero es un volcadero, no viste la foto?" }]);
    assert.equal(s.cambiarA?.flujo, "reclamo_basural");
  });

  it("«No pasó el camión» sigue como reclamo, sin volver a pedir la dirección", () => {
    const s = simular(flujo, [conFoto, { seleccion: "no_paso_camion" }]);
    assert.equal(s.cambiarA, undefined);
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Esquina 9 de Julio y Matheu");
  });

  it("una foto de bolsas («basural») no pregunta: puede ser lo que dejó el camión", () => {
    const s = simular(flujo, [
      {
        texto: "Lavalle 523",
        imagen: "foto-b",
        veredicto: { veredicto: "valida", categoria: "basural", detalle: "bolsas acumuladas" },
      },
    ]);
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.tipo, "Falta de Recolección");
  });

  it("vaciar el texto desde el panel apaga la pregunta", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("reclamo_foto_parece_basural", "");
    const s = simular(flujo, [conFoto], contextoPrueba(catalogoPrueba({ textos })));
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.tipo, "Falta de Recolección");
  });
});

describe("la esquina, la ubicación y el tiempo que el vecino ya dijo", () => {
  it("«9 de Julio y Matheu» alcanza como dirección", () => {
    const s = simular(flujo, [{ texto: "Vivo en 9 de Julio y Matheu" }]);
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "Esquina 9 de Julio y Matheu");
  });

  it("«hace 5 meses» no se pierde ni se da por faltante", () => {
    // Pasa del límite de días que se cargan como número, pero el vecino SÍ lo
    // dijo: decirle «quedó registrado sin desde cuándo» era decirle que no se
    // lo leyó.
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 5 meses que no pasa" }]);
    const aviso = s.dichos.at(-1)!;
    assert.match(aviso, /^Quedó registrado sin/, "el aviso de lo que faltó");
    assert.doesNotMatch(aviso, /desde cuándo/i, "no lista el tiempo como faltante");
    assert.match(efectoDe(s.efectos, "crear_ticket")?.datos.notas ?? "", /hace 5 meses/);
  });

  it("toma el pin compartido", () => {
    const s = simular(flujo, [{ ubicacion: "-26.8241,-65.2226" }]);
    assert.equal(s.estado, null);
    assert.match(efectoDe(s.efectos, "crear_ticket")!.datos.direccion, /google\.com\/maps\?q=-26\.824100,-65\.222600/);
  });

  it("si no se puede saber dónde, registra igual y avisa a una persona", () => {
    const s = simular(flujo, [
      { texto: "no tiene nombre mi calle" },
      { texto: "no se" },
      { texto: "no se" },
      { texto: "no se" },
      { texto: "no se" },
    ]);
    assert.equal(s.abandonadoPor, undefined, "no abandona");
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket")?.datos.direccion, "");
    assert.ok(efectoDe(s.efectos, "crear_alerta_asesor"));
    assert.ok(dijo(s.dichos, "le avisé a una persona del equipo"));
  });
});

describe("la zona del reclamo (045)", () => {
  it("con el pin, el ticket lleva la zona y el punto para el mapa del panel", () => {
    const s = simular(flujo, [{ ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` }]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.zona, "Zona Norte");
    assert.deepEqual(t.punto, PUNTO_NORTE);
  });

  it("una dirección escrita que el geocodificador ubicó también", () => {
    const s = simular(flujo, [{ texto: "Lavalle 523, hace 3 días que no pasa", geo: { ...PUNTO_SUR, consulta: "Lavalle 523" } }]);
    assert.equal(efectoDe(s.efectos, "crear_ticket")!.datos.zona, "Zona Sur");
  });
});

describe("lo que dijo al pedirlo no se vuelve a preguntar", () => {
  // Al probarlo (diciembre de 2026), «no pasa el camión por Lamadrid 550 hace
  // 3 días» recibía igual la lista de las tres cosas, empezando por la
  // dirección: el reclamo no leía el mensaje con que lo pedía.

  it("REGRESIÓN · con el lugar y los días, pide sólo la foto", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "no pasa el camión por Lamadrid 550 hace 3 días" });
    assert.ok(!dijo(s.dichos, "necesito tres cosas"));
    assert.ok(dijo(s.dichos, "Anoté el lugar: Lamadrid 550"));
    assert.ok(dijo(s.dichos, "una foto de la basura sin recolectar"));
    assert.ok(!dijo(s.dichos, "desde cuándo no pasa"), "los días ya los dijo");
    assert.ok(dijo(s.dichos, "«cancelar»"), "sigue pudiendo cancelar");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined, "no registra sin darle un turno");
  });

  it("y con lo que conteste, registra el reclamo con todo", () => {
    const s = simular(flujo, [{ texto: "no tengo foto" }], contextoPrueba(), {
      texto: "no pasa el camión por Lamadrid 550 hace 3 días",
    });
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lamadrid 550");
    assert.equal(t.diasSinServicio, 3);
    assert.equal(s.estado, null);
  });

  it("con una esquina y nada más, pide la foto y desde cuándo", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "no pasó el camión en 9 de Julio y Matheu" });
    assert.ok(dijo(s.dichos, "Anoté el lugar: 9 de Julio y Matheu"));
    assert.ok(dijo(s.dichos, "una foto de la basura sin recolectar y desde cuándo no pasa el camión"));
  });

  it("con el lugar, los días y la foto, registra directamente", () => {
    const s = simular(flujo, [], contextoPrueba(), {
      texto: "no pasa el camión por Lamadrid 550 hace 3 días",
      imagen: "foto-1",
    });
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lamadrid 550");
    assert.equal(t.fotoReferencia, "foto-1");
    assert.equal(s.estado, null);
  });

  it("con los días y sin el lugar, pide sólo el lugar", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "hace 4 días que no pasa el camión" });
    assert.equal(s.estado?.paso, "ubicacion");
    assert.ok(!dijo(s.dichos, "necesito tres cosas"));
    const s2 = simular(flujo, [{ texto: "Lamadrid 550" }], contextoPrueba(), { texto: "hace 4 días que no pasa el camión" });
    assert.equal(efectoDe(s2.efectos, "crear_ticket")!.datos.diasSinServicio, 4);
  });

  it("si el mensaje no traía nada, la lista de siempre", () => {
    const s = simular(flujo, [], contextoPrueba(), { texto: "no pasó el camión" });
    assert.equal(s.estado?.paso, "diagnostico");
    assert.ok(dijo(s.dichos, "necesito tres cosas"));
  });

  it("sin el texto de la 046, usa el de respaldo y no «[falta texto]»", () => {
    const textos = new Map([...catalogoPrueba().textos].filter(([clave]) => clave !== "reclamo_completar"));
    const s = simular(flujo, [], contextoPrueba(catalogoPrueba({ textos })), {
      texto: "no pasa el camión por Lamadrid 550 hace 3 días",
    });
    assert.ok(dijo(s.dichos, "Anoté el lugar: Lamadrid 550"));
    assert.ok(!dijo(s.dichos, "[falta texto"));
  });
});

describe("la dirección que no sirve (correcciones del área, 21/12/2026)", () => {
  it("la ubicación de otro municipio no genera el reclamo", () => {
    const s = simular(flujo, [{ texto: "no pasa el camión hace 3 días" }, { ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon}` }]);
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
    assert.ok(dijo(s.dichos, "no pertenece a San Miguel de Tucumán"));
  });

  it("dicho en el primer mensaje, tampoco", () => {
    const s = simular(flujo, [{ texto: "no pasa el camión por Aconquija 1525, Yerba Buena hace 3 días" }]);
    assert.equal(s.estado, null);
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
  });
});

describe("los domingos no hay recolección (correcciones del área, 21/12/2026)", () => {
  it("un reclamo por un domingo se aclara y no se carga", () => {
    const s = simular(flujo, [{ texto: "el recolector no pasa los domingos" }, { texto: "Lavalle 523" }]);
    assert.ok(dijo(s.dichos, "los domingos no hay servicio de recolección"));
    assert.ok(dijo(s.dichos, "smtendatos.gob.ar"), "con el enlace a los horarios de la zona");
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
    assert.notEqual(s.estado, null, "espera que diga otro día");
  });

  // Lo que ya dijo no se pierde: el lugar quedó anotado.
  it("si después cuenta que no pasó otro día, se registra sin volver a pedir el lugar", () => {
    const s = simular(flujo, [
      { texto: "el recolector no pasa los domingos" },
      { texto: "Lavalle 523" },
      { texto: "el lunes tampoco pasó" },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lavalle 523");
  });

  // Todo en un mensaje. Antes la queja que seguía a la «y» se leía como la
  // esquina, y la dirección quedaba «Lavalle 523, esquina el recolector…».
  it("con el lugar y la queja en un solo mensaje, la dirección queda limpia", () => {
    const s = simular(flujo, [
      { texto: "vivo en Lavalle 523 y el recolector no pasó el domingo" },
      { texto: "el lunes tampoco pasó" },
    ]);
    assert.ok(dijo(s.dichos, "los domingos no hay servicio de recolección"));
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lavalle 523");
  });

  it("si insiste con el domingo, no se carga", () => {
    const s = simular(flujo, [
      { texto: "el recolector no pasa los domingos" },
      { texto: "Lavalle 523, el domingo no pasó" },
    ]);
    assert.equal(efectoDe(s.efectos, "crear_ticket"), undefined);
  });

  it("distingue el domingo de los reclamos que lo nombran de pasada", () => {
    for (const texto of ["no pasa los domingos", "el domingo no vino el camión", "hoy domingo no pasaron"]) {
      assert.equal(reclamaPorElDomingo(texto), true, texto);
    }
    for (const texto of [
      "desde el domingo no pasa",
      "el domingo y el lunes no pasó",
      "no pasa hace 3 días, el domingo tampoco",
      "no pasa hace dos semanas",
      "no pasaron el sábado",
    ]) {
      assert.equal(reclamaPorElDomingo(texto), false, texto);
    }
  });
});

describe("el mapa no encuentra la dirección (correcciones del área, punto 12)", () => {
  const noEsta = { geo: { noEsta: true, consulta: "Lavalle 523" } } as const;

  it("dicha al pedir el reclamo: primero la ubicación, y después lo que falta", () => {
    const s = simular(flujo, [{ seleccion: "sin_ubicacion" }, { texto: "desde el lunes, sin foto" }], contextoPrueba(), {
      texto: "no pasó el camión por Lavalle 523",
      ...noEsta,
    });
    assert.ok(dijo([s.dichos[0]!], "No encontré esa dirección en el mapa: Lavalle 523"));
    const pedido = s.dichos.find((d) => d.includes("Lavalle 523") && /foto/i.test(d));
    assert.ok(pedido, "con el lugar resuelto, le pide lo demás como a cualquiera");
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.equal(t.direccion, "Lavalle 523");
    assert.equal(t.sinVerificar, true);
  });

  it("en el paso del diagnóstico, la foto y los días que ya mandó no se pierden", () => {
    const s = simular(flujo, [
      { texto: "Lavalle 523, hace 3 días", imagen: "foto-m", ...noEsta },
      { ubicacion: `${PUNTO_NORTE.lat},${PUNTO_NORTE.lon}` },
    ]);
    const t = efectoDe(s.efectos, "crear_ticket")!.datos;
    assert.match(t.direccion, /^Lavalle 523 · Ubicación compartida/);
    assert.equal(t.diasSinServicio, 3);
    assert.equal(t.fotoReferencia, "foto-m");
    assert.equal(t.zona, "Zona Norte");
    assert.equal(t.sinVerificar, false);
    assert.ok(dijo(s.dichos, "Lavalle 523"), "al vecino se le nombra la calle, no el enlace");
    assert.ok(!dijo(s.dichos, "google.com/maps?q"));
  });
});
