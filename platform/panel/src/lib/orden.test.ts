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
  diaCorto,
  diasConPedidos,
  direccionCorregida,
  entraEnLaOrden,
  hoyEnTucuman,
  leerFiltro,
  nombreDePlanilla,
  planillaCsv,
  SIN_ZONA,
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

const TODO: FiltroOrden = { dia: "2026-12-22", zona: null, canal: null, todos: false };

describe("hoyEnTucuman", () => {
  it("a las 23 h de Tucumán sigue siendo hoy, aunque en UTC ya sea mañana", () => {
    assert.equal(hoyEnTucuman(new Date("2026-12-22T02:00:00Z")), "2026-12-21");
    assert.equal(hoyEnTucuman(new Date("2026-12-22T03:00:00Z")), "2026-12-22");
  });
});

describe("leerFiltro", () => {
  it("sin parámetros es hoy, todas las zonas, todos los canales y sólo en curso", () => {
    assert.deepEqual(leerFiltro({}, "2026-12-21"), {
      dia: "2026-12-21", zona: null, canal: null, todos: false,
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
    const f: FiltroOrden = { dia: "2026-12-22", zona: SIN_ZONA, canal: "web", todos: true };
    const params = Object.fromEntries(new URLSearchParams(aParametros(f)));
    assert.deepEqual(leerFiltro(params, "2026-12-21"), f);
  });
});

describe("diaCorto", () => {
  it("dice el día de la semana sin correrse por la zona horaria", () => {
    assert.equal(diaCorto("2026-12-22"), "martes 22/12");
    assert.equal(diaCorto("2027-01-04"), "lunes 04/01");
  });
});

describe("entraEnLaOrden", () => {
  it("sólo retiros: un reclamo no se va a buscar con el camión", () => {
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

describe("agruparOrden", () => {
  const norte1 = tk({ zone: "Norte", neighborhood: "Villa Luján", address: "Calle B 200" });
  const norte2 = tk({ zone: "Norte", neighborhood: "Barrio Norte", address: "Calle A 900" });
  const sur = tk({ zone: "Sur", neighborhood: "Villa 9 de Julio" });
  const otroDia = tk({ zone: "Norte", pickup_date: "2026-12-24" });
  const sinZona = tk({ zone: null, pickup_date: null, created_at: "2026-12-18T10:00:00Z" });
  const sinZonaVieja = tk({ zone: null, pickup_date: null, created_at: "2026-12-10T10:00:00Z" });

  it("una zona por grupo, en el orden de Reglas, y «sin zona» al final", () => {
    const g = agruparOrden([norte1, norte2, sur, otroDia], [sinZona, sinZonaVieja], ["Norte", "Sur"], TODO);
    assert.deepEqual(g.map((x) => x.zona), ["Norte", "Sur", null]);
    // Por barrio y después por dirección, para que salga parecido a un recorrido.
    assert.deepEqual(g[0]!.pedidos.map((t) => t.id), [norte2.id, norte1.id]);
    // El de otro día no entra en la orden de hoy.
    assert.ok(!g.flatMap((x) => x.pedidos).includes(otroDia));
    // Los sin zona, del más viejo al más nuevo.
    assert.deepEqual(g[2]!.pedidos.map((t) => t.id), [sinZonaVieja.id, sinZona.id]);
  });

  it("con una zona elegida, sólo esa y sin el grupo de sin zona", () => {
    const g = agruparOrden([norte1, sur], [sinZona], ["Norte", "Sur"], { ...TODO, zona: "Sur" });
    assert.deepEqual(g.map((x) => x.zona), ["Sur"]);
  });

  it("con «sin zona» elegido, sólo esos", () => {
    const g = agruparOrden([norte1, sur], [sinZona], ["Norte", "Sur"], { ...TODO, zona: SIN_ZONA });
    assert.deepEqual(g.map((x) => x.zona), [null]);
  });

  // Si alguien renombra una zona en Reglas, los pedidos ya registrados guardan
  // el nombre viejo. No pueden desaparecer de la orden por eso.
  it("un pedido con una zona que ya no está en Reglas no se pierde", () => {
    const viejo = tk({ zone: "Centro" });
    const g = agruparOrden([norte1, viejo], [], ["Norte", "Sur"], TODO);
    assert.deepEqual(g.map((x) => x.zona), ["Norte", "Centro"]);
  });

  it("no arma grupos vacíos", () => {
    assert.deepEqual(agruparOrden([], [], ["Norte", "Sur"], TODO), []);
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

describe("nombreDePlanilla", () => {
  it("dice el día, la zona y el canal, sin tildes ni espacios", () => {
    assert.equal(nombreDePlanilla(TODO), "orden-2026-12-22-todas.csv");
    assert.equal(nombreDePlanilla({ ...TODO, zona: "Zona Sur Oeste" }), "orden-2026-12-22-zona-sur-oeste.csv");
    assert.equal(nombreDePlanilla({ ...TODO, zona: SIN_ZONA, canal: "web" }), "orden-2026-12-22-sin-zona-web.csv");
    assert.equal(nombreDePlanilla({ ...TODO, zona: "Área Única" }), "orden-2026-12-22-area-unica.csv");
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
  // La hoja junta de a dos lo que la planilla separa, pero tiene que decir lo
  // mismo: un retiro parcial o una foto que no coincide no pueden perderse en
  // el papel.
  it("lo que avisa a la cuadrilla está en las dos", () => {
    const t = tk({
      exceeds_limit: true, partial_pickup: true, photo_ref: "ref", photo_verdict: "dudosa",
      photo_mismatch: "en la foto el escombro se ve suelto, sin bolsas",
      neighborhood: "Barrio Inventado", district: 4,
    });
    const enHoja = COLUMNAS_HOJA.flatMap((c) => [c.principal(t), c.secundario?.(t) ?? null]).join(" | ");
    for (const aviso of ["retiro parcial", "se ve suelto", "foto: dudosa", "distrito 4"]) {
      const enLaHoja = aviso === "foto: dudosa" ? enHoja.includes("sí, dudosa") : enHoja.includes(aviso);
      assert.ok(enLaHoja, `la hoja no dice «${aviso}»`);
    }
    const csv = planillaCsv([{ zona: "Norte", pedidos: [t] }]);
    assert.ok(csv.includes("sí, excede el límite") && csv.includes("se ve suelto") && csv.includes("sí, dudosa"));
  });

  it("la planilla trae lo que en papel sobra: zona, día y coordenadas", () => {
    const titulos = COLUMNAS.map((c) => c.titulo);
    for (const t of ["Zona", "Día de la orden", "Latitud", "Longitud", "Entró"]) assert.ok(titulos.includes(t), t);
    const enHoja = COLUMNAS_HOJA.map((c) => c.titulo);
    for (const t of ["Zona", "Día de la orden", "Latitud"]) assert.ok(!enHoja.includes(t), t);
  });
});

describe("la dirección que hay que mirar antes de salir (052)", () => {
  const corregido = tk({
    address: "Calle Inventada 532",
    previous_address: "Calle Inventada 523 · Ubicación compartida: https://www.google.com/maps?q=-26.81,-65.21",
    address_corrected_at: "2026-12-23T13:40:00Z",
  });
  const direccion = COLUMNAS_HOJA.find((c) => c.titulo === "Dirección")!;

  it("cuándo se corrigió, en hora de Tucumán, y cuál tenía", () => {
    assert.equal(direccionCorregida(corregido)?.cuando, "23/12 a las 10:40");
    assert.match(direccionCorregida(corregido)!.antes, /^Calle Inventada 523/);
    assert.equal(direccionCorregida(tk()), null, "sin corregir, o sin la 052, nada");
  });

  it("la hoja la marca, sin el enlace del mapa, que en una línea de papel no entra", () => {
    assert.equal(direccion.marca!(corregido), "corregida el 23/12 a las 10:40, antes: Calle Inventada 523");
    assert.equal(direccion.marca!(tk()), null);
  });

  it("la que el mapa no encontró sale marcada en la hoja y en la planilla", () => {
    const t = tk({ address_unverified: true });
    assert.equal(direccion.marca!(t), "sin verificar en el mapa");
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
