/**
 * La orden del día: qué pedidos entran, en qué grupo y cómo sale la planilla.
 *
 * Lo que más importa probar es lo que se ve recién con la planilla en la mano:
 * un pedido que falta en la orden es un vecino con los escombros en la vereda
 * esperando a un camión que no tiene su dirección.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aParametros,
  agruparOrden,
  COLUMNAS,
  COLUMNAS_HOJA,
  corteDeAtrasados,
  diaCorto,
  diaLargo,
  diasConPedidos,
  direccionCorregida,
  entraComoAtrasado,
  entraComoPendiente,
  entraEnLaOrden,
  hoyEnTucuman,
  leerFiltro,
  nombreDeZona,
  nombreDeArchivo,
  numerar,
  planillaCsv,
  resumirOrden,
  SIN_ZONA,
  tituloDeGrupo,
  type FiltroOrden,
} from "./orden.ts";
import type { Ticket } from "./tipos.ts";

let n = 0;
function tk(parcial: Partial<Ticket> = {}): Ticket {
  n += 1;
  return {
    id: `0000000${n}-aaaa-bbbb-cccc-dddddddddddd`, ticket_type: "Pedido No Habitual",
    status: "En Proceso", address: "Calle Inventada 100", user_name: "Vecina de Prueba",
    chat_id: "5493810000001", channel: "telegram", waste_type: "escombros",
    quantity: "3 bolsas", quantity_value: 3, quantity_unit: "bolsas", exceeds_limit: false,
    partial_pickup: false, days_without_service: null, derived_to: null, photo_ref: null,
    photo_url: null, photo_verdict: null, photo_category: null, photo_detail: null,
    notes: null, sla_deadline: null, resolved_at: null,
    created_at: "2026-12-19T15:00:00Z", updated_at: "2026-12-19T15:00:00Z",
    conversation_id: null, zone: "Norte", pickup_date: "2026-12-22",
    ...parcial,
  };
}

const TODO: FiltroOrden = { dia: "2026-12-22", zona: null, canal: null, todos: false, numero: null };

/** Todo lo que dice una fila de la hoja, en una sola línea. */
function enLaHoja(t: Ticket, dia = "2026-12-22"): string {
  return COLUMNAS_HOJA.flatMap((c) => [
    c.antes?.(t), c.principal(t), c.marca(t, dia), c.secundario?.(t), c.notas?.(t),
  ]).filter(Boolean).join(" | ");
}

describe("hoyEnTucuman", () => {
  it("a las 23 h de Tucumán sigue siendo hoy, aunque en UTC ya sea mañana", () => {
    assert.equal(hoyEnTucuman(new Date("2026-12-22T02:00:00Z")), "2026-12-21");
    assert.equal(hoyEnTucuman(new Date("2026-12-22T03:00:00Z")), "2026-12-22");
  });
});

describe("leerFiltro", () => {
  it("sin parámetros es hoy, todas las zonas, todos los canales y sólo en curso", () => {
    assert.deepEqual(leerFiltro({}, "2026-12-21"), {
      dia: "2026-12-21", zona: null, canal: null, todos: false, numero: null,
    });
  });

  it("un día mal escrito vuelve a hoy; un canal desconocido, a todos", () => {
    const f = leerFiltro({ dia: "22/12/2026", canal: "fax" }, "2026-12-21");
    assert.equal(f.dia, "2026-12-21");
    assert.equal(f.canal, null);
  });

  it("toma el primero si el parámetro viene repetido", () => {
    assert.equal(leerFiltro({ zona: ["Sur", "Norte"] }, "2026-12-21").zona, "Sur");
  });

  it("ida y vuelta por la URL da el mismo filtro", () => {
    const f: FiltroOrden = { dia: "2026-12-22", zona: SIN_ZONA, canal: "web", todos: true, numero: "000270" };
    const params = Object.fromEntries(new URLSearchParams(aParametros(f)));
    assert.deepEqual(leerFiltro(params, "2026-12-21"), f);
  });
});

describe("el número de la orden", () => {
  // Lo escribe el área y sale impreso en todas las hojas de un documento oficial.
  it("se limpia y se recorta; vacío es null, y queda el renglón para completar", () => {
    assert.equal(leerFiltro({ numero: " 000270 " }, "2026-12-21").numero, "000270");
    assert.equal(leerFiltro({ numero: "270/26-A" }, "2026-12-21").numero, "270/26-A");
    assert.equal(leerFiltro({ numero: "<b>270</b>" }, "2026-12-21").numero, "b270/b");
    assert.equal(leerFiltro({ numero: "9".repeat(50) }, "2026-12-21").numero?.length, 20);
    assert.equal(leerFiltro({ numero: "<>" }, "2026-12-21").numero, null);
  });
});

describe("diaCorto", () => {
  it("dice el día de la semana sin correrse por la zona horaria", () => {
    assert.equal(diaCorto("2026-12-22"), "martes 22/12");
    assert.equal(diaCorto("2027-01-04"), "lunes 04/01");
    assert.equal(diaLargo("2027-01-04"), "lunes 4 de enero de 2027");
  });
});

describe("entraEnLaOrden", () => {
  it("sólo retiros: los demás entran como pendientes, sin día", () => {
    assert.equal(entraEnLaOrden(tk({ ticket_type: "Falta de Recolección" }), TODO), false);
  });

  // «Derivado» sigue abierto en la bandeja, pero no lo va a buscar esta
  // cuadrilla: si entrara, el camión iría a una dirección de la que se
  // encarga otro.
  it("por defecto, sólo los En Proceso: ni resueltos ni derivados", () => {
    assert.equal(entraEnLaOrden(tk({ status: "Resuelto" }), TODO), false);
    assert.equal(entraEnLaOrden(tk({ status: "Derivado" }), TODO), false);
    assert.equal(entraEnLaOrden(tk({ resolved_at: "2026-12-20T10:00:00Z" }), TODO), false);
    assert.equal(entraEnLaOrden(tk({ status: "Derivado" }), { ...TODO, todos: true }), true);
  });

  it("filtra por canal cuando se elige uno", () => {
    const web = { ...TODO, canal: "web" as const };
    assert.equal(entraEnLaOrden(tk({ channel: "web" }), web), true);
    assert.equal(entraEnLaOrden(tk({ channel: "telegram" }), web), false);
  });
});

describe("entraComoPendiente", () => {
  const basural = (o: Partial<Ticket> = {}) =>
    tk({ ticket_type: "Basural o Volcadero", waste_type: null, quantity: null, pickup_date: null, ...o });

  // Lo definió el área el 29/12/2026: van todos los pendientes, no sólo los nuevos.
  it("basurales y faltas de recolección, por viejos que sean", () => {
    assert.equal(entraComoPendiente(basural({ created_at: "2026-03-01T15:00:00Z" }), TODO), true);
    assert.equal(entraComoPendiente(basural({ ticket_type: "Falta de Recolección" }), TODO), true);
  });

  it("ni los retiros, que tienen su día, ni quien arroja basura, que es una multa", () => {
    assert.equal(entraComoPendiente(tk(), TODO), false);
    assert.equal(entraComoPendiente(basural({ ticket_type: "Vehículo arrojando basura" }), TODO), false);
    assert.equal(entraComoPendiente(basural({ ticket_type: "Persona arrojando basura" }), TODO), false);
  });

  it("los resueltos y derivados no vuelven, ni pidiendo también los cerrados", () => {
    const conCerrados = { ...TODO, todos: true };
    assert.equal(entraComoPendiente(basural({ status: "Resuelto" }), conCerrados), false);
    assert.equal(entraComoPendiente(basural({ status: "Derivado" }), conCerrados), false);
    assert.equal(entraComoPendiente(basural({ resolved_at: "2026-12-20T10:00:00Z" }), conCerrados), false);
  });

  it("el que entró después de ese día no estaba en esa orden, con el día de Tucumán", () => {
    assert.equal(entraComoPendiente(basural({ created_at: "2026-12-23T02:59:00Z" }), TODO), true);
    assert.equal(entraComoPendiente(basural({ created_at: "2026-12-23T03:00:00Z" }), TODO), false);
  });

  it("respeta el canal elegido", () => {
    assert.equal(entraComoPendiente(basural({ channel: "web" }), { ...TODO, canal: "whatsapp" }), false);
  });
});

describe("los retiros atrasados", () => {
  const TARDE = { ...TODO, dia: "2026-12-24" };

  // Lo definió el área el 29/12/2026: si no se hizo, sigue saliendo.
  it("el que no se hizo sigue saliendo en las órdenes siguientes, y dice de qué día era", () => {
    const t = tk({ pickup_date: "2026-12-22" });
    assert.equal(entraComoAtrasado(t, TARDE), true);
    assert.match(enLaHoja(t, TARDE.dia), /atrasado: era para el martes 22\/12/);
    assert.doesNotMatch(enLaHoja(t, "2026-12-22"), /atrasado/, "en la orden de su día no está atrasado");
  });

  it("el que se hizo o se derivó no vuelve, ni pidiendo también los cerrados", () => {
    const conCerrados = { ...TARDE, todos: true };
    assert.equal(entraComoAtrasado(tk({ status: "Resuelto" }), conCerrados), false);
    assert.equal(entraComoAtrasado(tk({ status: "Derivado" }), conCerrados), false);
    assert.equal(entraComoAtrasado(tk({ resolved_at: "2026-12-23T10:00:00Z" }), conCerrados), false);
  });

  it("ni el de un día posterior, ni el que no tiene día, ni un basural", () => {
    assert.equal(entraComoAtrasado(tk({ pickup_date: "2026-12-26" }), TARDE), false);
    assert.equal(entraComoAtrasado(tk({ pickup_date: null }), TARDE), false);
    assert.equal(entraComoAtrasado(tk({ ticket_type: "Basural o Volcadero" }), TARDE), false);
  });

  // El martes se arma la orden del miércoles: los del martes se están haciendo.
  it("al armar la orden de mañana, los de hoy todavía no están atrasados", () => {
    assert.equal(corteDeAtrasados("2026-12-23", "2026-12-22"), "2026-12-22");
    assert.equal(corteDeAtrasados("2026-12-22", "2026-12-22"), "2026-12-22");
    assert.equal(corteDeAtrasados("2026-12-20", "2026-12-22"), "2026-12-20");
  });

  it("van en su zona, una sola vez, y respetan la zona elegida", () => {
    const viejo = tk({ zone: "Norte", pickup_date: "2026-12-22", neighborhood: "A" });
    const nuevo = tk({ zone: "Norte", pickup_date: "2026-12-24", neighborhood: "B" });
    const listas = { delDia: [nuevo], atrasados: [viejo], sinZona: [], pendientes: [] };
    assert.deepEqual(agruparOrden(listas, ["Norte", "Sur"], TARDE).map((g) => g.pedidos), [[viejo, nuevo]]);
    assert.deepEqual(agruparOrden(listas, ["Norte", "Sur"], { ...TARDE, zona: "Sur" }), []);
    assert.deepEqual(agruparOrden(listas, ["Norte", "Sur"], { ...TARDE, zona: SIN_ZONA }), []);
  });
});

describe("agruparOrden", () => {
  const norte1 = tk({ zone: "Norte", neighborhood: "Villa Luján", address: "Calle B 200" });
  const norte2 = tk({ zone: "Norte", neighborhood: "Barrio Norte", address: "Calle A 900" });
  const sur = tk({ zone: "Sur", neighborhood: "Villa 9 de Julio" });
  const otroDia = tk({ zone: "Norte", pickup_date: "2026-12-24" });
  const sinZona = tk({ zone: null, pickup_date: null, created_at: "2026-12-18T10:00:00Z" });
  const sinZonaVieja = tk({ zone: null, pickup_date: null, created_at: "2026-12-10T10:00:00Z" });

  it("una zona por grupo, en el orden de Reglas, y «sin zona» al final", () => {
    const g = agruparOrden({ delDia: [norte1, norte2, sur, otroDia], atrasados: [], sinZona: [sinZona, sinZonaVieja], pendientes: [] }, ["Norte", "Sur"], TODO);
    assert.deepEqual(g.map((x) => x.zona), ["Norte", "Sur", null]);
    // Por barrio y después por dirección, para que salga parecido a un recorrido.
    assert.deepEqual(g[0]!.pedidos.map((t) => t.id), [norte2.id, norte1.id]);
    // El de otro día no entra en la orden de hoy.
    assert.ok(!g.flatMap((x) => x.pedidos).includes(otroDia));
    // Los sin zona, del más viejo al más nuevo.
    assert.deepEqual(g[2]!.pedidos.map((t) => t.id), [sinZonaVieja.id, sinZona.id]);
  });

  it("con una zona elegida, sólo esa y sin el grupo de sin zona", () => {
    const g = agruparOrden({ delDia: [norte1, sur], atrasados: [], sinZona: [sinZona], pendientes: [] }, ["Norte", "Sur"], { ...TODO, zona: "Sur" });
    assert.deepEqual(g.map((x) => x.zona), ["Sur"]);
  });

  it("con «sin zona» elegido, sólo esos", () => {
    const g = agruparOrden({ delDia: [norte1, sur], atrasados: [], sinZona: [sinZona], pendientes: [] }, ["Norte", "Sur"], { ...TODO, zona: SIN_ZONA });
    assert.deepEqual(g.map((x) => x.zona), [null]);
  });

  // Si alguien renombra una zona en Reglas, los pedidos ya registrados guardan
  // el nombre viejo. No pueden desaparecer de la orden por eso.
  it("un pedido con una zona que ya no está en Reglas no se pierde", () => {
    const viejo = tk({ zone: "Centro" });
    const g = agruparOrden({ delDia: [norte1, viejo], atrasados: [], sinZona: [], pendientes: [] }, ["Norte", "Sur"], TODO);
    assert.deepEqual(g.map((x) => x.zona), ["Norte", "Centro"]);
  });

  it("los pendientes van en su zona, mezclados con los retiros por barrio y calle", () => {
    const volcadero = tk({ ticket_type: "Basural o Volcadero", pickup_date: null, zone: "Norte", neighborhood: "Barrio Norte", address: "Calle A 1000" });
    const falta = tk({ ticket_type: "Falta de Recolección", pickup_date: null, zone: "Sur" });
    const perdido = tk({ ticket_type: "Basural o Volcadero", pickup_date: null, zone: null });
    const listas = { delDia: [norte1, norte2], atrasados: [], sinZona: [], pendientes: [volcadero, falta, perdido] };

    const g = agruparOrden(listas, ["Norte", "Sur"], TODO);
    assert.deepEqual(g.map((x) => x.pedidos.map((t) => t.id)), [
      [norte2.id, volcadero.id, norte1.id],
      [falta.id],
      [perdido.id],
    ]);
    const sur = agruparOrden(listas, ["Norte", "Sur"], { ...TODO, zona: "Sur" });
    assert.deepEqual(sur.map((x) => x.pedidos), [[falta]]);
    const sinZonaSolos = agruparOrden(listas, ["Norte", "Sur"], { ...TODO, zona: SIN_ZONA });
    assert.deepEqual(sinZonaSolos.map((x) => x.pedidos), [[perdido]]);
  });

  it("no arma grupos vacíos", () => {
    assert.deepEqual(agruparOrden({ delDia: [], atrasados: [], sinZona: [], pendientes: [] }, ["Norte", "Sur"], TODO), []);
  });
});

describe("numerar y resumir", () => {
  const grupos = [
    { zona: "Zona Norte", pedidos: [tk(), tk({ ticket_type: "Basural o Volcadero", waste_type: "volcadero" })] },
    { zona: null, pedidos: [tk({ ticket_type: "Falta de Recolección" }), tk({ ticket_type: "Basural o Volcadero", waste_type: null })] },
  ];

  // Cada zona va en su hoja, pero «la 03» tiene que ser una sola en toda la orden.
  it("el número sigue de corrido de una zona a la otra", () => {
    assert.deepEqual(numerar(grupos).map((g) => g.tareas.map((t) => t.numero)), [["01", "02"], ["03", "04"]]);
  });

  it("cuenta por tipo, y no inventa si es basural o volcadero cuando no se sabe", () => {
    assert.deepEqual(resumirOrden(grupos), [
      { clase: "rnh", cantidad: 1 },
      { clase: "falta", cantidad: 1 },
      { clase: "volcadero", cantidad: 1 },
      { clase: "basural_o_volcadero", cantidad: 1 },
    ]);
  });

  it("el título no repite «zona» si el nombre ya la trae", () => {
    assert.equal(tituloDeGrupo(grupos[0]!), "Zona Norte");
    assert.equal(tituloDeGrupo({ zona: "Norte", pedidos: [] }), "Zona Norte");
    assert.equal(tituloDeGrupo(grupos[1]!), "Sin zona");
  });

  // En Pedidos y reclamos se leía «Zona Zona Norte» (29/12/2026).
  it("una zona se dice una sola vez, la hayan cargado como la hayan cargado", () => {
    assert.equal(nombreDeZona("Zona Norte"), "Zona Norte");
    assert.equal(nombreDeZona("zona sur"), "zona sur");
    assert.equal(nombreDeZona("Norte"), "Zona Norte");
    assert.equal(nombreDeZona("Zonalta"), "Zona Zonalta");
  });
});

describe("planillaCsv", () => {
  function lineas(csv: string): string[] {
    return csv.replace(/^\uFEFF/, "").split("\r\n").filter((l) => l !== "");
  }

  it("empieza con la marca BOM y separa con punto y coma, para Excel en español", () => {
    const csv = planillaCsv([{ zona: "Norte", pedidos: [tk()] }]);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(lineas(csv)[0]!.startsWith("Código;Zona;Día de la orden;Dirección"));
    assert.equal(lineas(csv).length, 2);
  });

  it("entrecomilla lo que trae punto y coma, comillas o saltos de línea", () => {
    const csv = planillaCsv([
      { zona: "Norte", pedidos: [tk({ address: 'Calle "Falsa" 123; dpto 2\nal fondo' })] },
    ]);
    assert.ok(csv.includes('"Calle ""Falsa"" 123; dpto 2\nal fondo"'));
  });

  // Lo escribe el vecino y lo abre el área con Excel: una dirección que empieza
  // con «=» no puede ejecutarse como fórmula.
  it("un texto que empieza como fórmula sale como texto", () => {
    const csv = planillaCsv([{ zona: "Norte", pedidos: [tk({ address: "=HYPERLINK(\"x\")" })] }]);
    assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
    const csv2 = planillaCsv([{ zona: "Norte", pedidos: [tk({ notes: "-llamar antes" })] }]);
    assert.ok(csv2.includes("'-llamar antes"));
  });

  it("los números negativos —la latitud— siguen siendo números", () => {
    const csv = planillaCsv([{ zona: "Norte", pedidos: [tk({ latitude: -26.83, longitude: -65.2 })] }]);
    assert.ok(csv.includes(";-26.83;-65.2;"));
  });

  // La cuadrilla tiene que saber antes de llegar que puede encontrar más de lo
  // que entra en el camión (049).
  it("la foto: lo que se ve y por qué no coincide", () => {
    const csv = planillaCsv([
      {
        zona: "Norte",
        pedidos: [
          tk({
            photo_ref: "ref", photo_verdict: "valida", photo_estimate_value: 50,
            photo_estimate_unit: "bolsas", photo_packaging: "embolsado",
            photo_mismatch: "en la foto se ven unas 50 bolsas, más que el límite de 5 bolsas",
          }),
        ],
      },
    ]);
    assert.ok(csv.includes(";sí, verificada;unas 50 bolsas, embolsado;"));
    assert.ok(csv.includes(";en la foto se ven unas 50 bolsas, más que el límite de 5 bolsas;"));
  });

  it("el retiro parcial se lee sin abrir la ficha", () => {
    const csv = planillaCsv([{ zona: "Norte", pedidos: [tk({ exceeds_limit: true, partial_pickup: true })] }]);
    assert.ok(csv.includes("sí, excede el límite"));
  });
});

describe("nombreDeArchivo", () => {
  it("dice el día, la zona y el canal, sin tildes ni espacios", () => {
    assert.equal(nombreDeArchivo(TODO, "csv"), "orden-2026-12-22-todas.csv");
    assert.equal(nombreDeArchivo({ ...TODO, zona: "Zona Sur Oeste" }, "docx"), "orden-2026-12-22-zona-sur-oeste.docx");
    assert.equal(nombreDeArchivo({ ...TODO, zona: SIN_ZONA, canal: "web" }, "csv"), "orden-2026-12-22-sin-zona-web.csv");
    assert.equal(nombreDeArchivo({ ...TODO, zona: "Área Única" }, "csv"), "orden-2026-12-22-area-unica.csv");
  });
});

describe("diasConPedidos", () => {
  it("cuenta por día y por zona, y saltea los que no tienen día", () => {
    const d = diasConPedidos([
      { pickup_date: "2026-12-23", zone: "Sur" },
      { pickup_date: "2026-12-22", zone: "Norte" },
      { pickup_date: "2026-12-22", zone: "Norte" },
      { pickup_date: "2026-12-22", zone: "Sur" },
      { pickup_date: null, zone: null },
    ]);
    assert.deepEqual(d, [
      { dia: "2026-12-22", porZona: [{ zona: "Norte", cantidad: 2 }, { zona: "Sur", cantidad: 1 }] },
      { dia: "2026-12-23", porZona: [{ zona: "Sur", cantidad: 1 }] },
    ]);
  });
});

describe("la hoja y la planilla", () => {
  it("el servicio, con las palabras del modelo del área", () => {
    const servicio = (o: Partial<Ticket>) => COLUMNAS_HOJA[0]!.principal(tk(o));
    assert.equal(servicio({}), "RNH escombros · 3 bolsas");
    assert.equal(servicio({ waste_type: "otro", quantity: null }), "RNH");
    assert.equal(servicio({ ticket_type: "Basural o Volcadero", waste_type: "basural" }), "Basural");
    assert.equal(servicio({ ticket_type: "Basural o Volcadero", waste_type: null }), "Basural o volcadero");
    assert.equal(servicio({ ticket_type: "Falta de Recolección", days_without_service: 1 }), "Falta de recolección · hace 1 día");
    assert.equal(servicio({ ticket_type: "Falta de Recolección" }), "Falta de recolección");
  });

  it("por dónde entró, con la abreviatura del modelo", () => {
    assert.match(enLaHoja(tk({ channel: "whatsapp" })), /Wsp \| Calle Inventada 100/);
  });

  // La hoja lleva menos que la planilla, pero lo que cambia la salida no se
  // puede perder en el papel.
  it("lo que avisa a la cuadrilla está en las dos", () => {
    const t = tk({
      exceeds_limit: true, partial_pickup: true, address_unverified: true, district: 4,
      photo_mismatch: "en la foto el escombro se ve suelto, sin bolsas",
      neighborhood: "Barrio Inventado", notes: "Portón verde.",
    });
    const csv = planillaCsv([{ zona: "Norte", pedidos: [t] }]);
    for (const aviso of ["excede el límite", "se ve suelto", "sin verificar en el mapa", "Barrio Inventado", "Portón verde"]) {
      assert.ok(enLaHoja(t).includes(aviso), `la hoja no dice «${aviso}»`);
      assert.ok(csv.includes(aviso), `la planilla no dice «${aviso}»`);
    }
  });

  it("un retiro ya resuelto se distingue de uno por hacer", () => {
    assert.match(enLaHoja(tk({ status: "Resuelto" })), /resuelto/);
  });

  // El papel anda en la calle: no hace falta que diga quién lo pidió, y el
  // modelo del área tampoco lo dice. El identificador del chat, menos: en
  // WhatsApp es el teléfono, y el área todavía no definió si va.
  it("el nombre del vecino y su chat no salen en el papel; el nombre, sólo en la planilla", () => {
    const hoja = enLaHoja(tk({ channel: "whatsapp" }));
    assert.ok(!hoja.includes("Vecina de Prueba") && !hoja.includes("5493810000001"));
    const csv = planillaCsv([{ zona: "Norte", pedidos: [tk()] }]);
    assert.ok(csv.includes("Vecina de Prueba") && !csv.includes("5493810000001"));
  });

  it("las notas largas se cortan en el papel, y lo del retiro parcial no se dice dos veces", () => {
    const notas = (notes: string) => COLUMNAS_HOJA[1]!.notas!(tk({ notes }));
    assert.ok(notas("a".repeat(600))!.length <= 160);
    assert.equal(
      notas("Retiro parcial: excede el límite gratuito, se retira hasta el máximo permitido. Portón verde."),
      "Portón verde.",
    );
    assert.equal(notas("Retiro parcial: excede el límite gratuito, se retira hasta el máximo permitido."), null);
  });

  it("la planilla trae lo que en papel sobra: vecino, foto, día y coordenadas", () => {
    const titulos = COLUMNAS.map((c) => c.titulo);
    for (const t of ["Vecino", "Foto", "Vence", "Zona", "Día de la orden", "Latitud", "Longitud", "Entró"]) {
      assert.ok(titulos.includes(t), t);
    }
  });
});

describe("la dirección que hay que mirar antes de salir (052)", () => {
  const corregido = tk({
    address: "Calle Inventada 532",
    previous_address: "Calle Inventada 523 · Ubicación compartida: https://www.google.com/maps?q=-26.81,-65.21",
    address_corrected_at: "2026-12-23T13:40:00Z",
  });
  const direccion = COLUMNAS_HOJA.find((c) => c.esDireccion)!;

  it("cuándo se corrigió, en hora de Tucumán, y cuál tenía", () => {
    assert.equal(direccionCorregida(corregido)?.cuando, "23/12 a las 10:40");
    assert.match(direccionCorregida(corregido)!.antes, /^Calle Inventada 523/);
    assert.equal(direccionCorregida(tk()), null, "sin corregir, o sin la 052, nada");
  });

  it("la hoja la marca, sin el enlace del mapa, que en una línea de papel no entra", () => {
    assert.equal(direccion.marca(corregido, TODO.dia), "corregida el 23/12 a las 10:40, antes: Calle Inventada 523");
    assert.equal(direccion.marca(tk(), TODO.dia), null);
  });

  it("la que el mapa no encontró sale marcada en la hoja y en la planilla", () => {
    const t = tk({ address_unverified: true });
    assert.equal(direccion.marca(t, TODO.dia), "sin verificar en el mapa");
    assert.ok(planillaCsv([{ zona: null, pedidos: [t] }]).includes(";sin verificar en el mapa;"));
  });

  it("la planilla trae la anterior en su columna", () => {
    const fila = planillaCsv([{ zona: "Norte", pedidos: [corregido] }]).split("\r\n")[1]!.split(";");
    const de = (titulo: string) => fila[COLUMNAS.findIndex((c) => c.titulo === titulo)];
    assert.equal(de("Dirección"), "Calle Inventada 532");
    assert.equal(de("Dirección corregida"), "23/12 a las 10:40");
    assert.match(de("Dirección anterior")!, /^Calle Inventada 523/);
  });
});
