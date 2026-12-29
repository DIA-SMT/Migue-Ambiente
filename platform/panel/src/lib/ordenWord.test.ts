/**
 * La orden de servicio en Word.
 *
 * Un .docx con un solo carácter mal puesto no se ve feo: Word dice que está
 * dañado y no abre ninguna de las tareas. Por eso lo que más se prueba acá es
 * lo que escribe el vecino. Que el archivo cumpla el esquema de Word y cómo se
 * ve no se puede probar desde acá: hay que abrirlo.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { ordenEnWord } from "./ordenWord.ts";
import type { FiltroOrden, GrupoOrden } from "./orden.ts";
import type { Ticket } from "./tipos.ts";

let n = 0;
function tk(parcial: Partial<Ticket> = {}): Ticket {
  n += 1;
  return {
    id: `0000000${n}-aaaa-bbbb-cccc-dddddddddddd`, ticket_type: "Pedido No Habitual",
    status: "En Proceso", address: "Calle Inventada 100", user_name: "Vecina de Prueba",
    chat_id: "5493810000001", channel: "whatsapp", waste_type: "escombros",
    quantity: "3 bolsas", quantity_value: 3, quantity_unit: "bolsas", exceeds_limit: false,
    partial_pickup: false, days_without_service: null, derived_to: null, photo_ref: null,
    photo_url: null, photo_verdict: null, photo_category: null, photo_detail: null,
    notes: null, sla_deadline: null, resolved_at: null,
    created_at: "2026-12-19T15:00:00Z", updated_at: "2026-12-19T15:00:00Z",
    conversation_id: null, zone: "Zona Norte", pickup_date: "2026-12-22",
    ...parcial,
  };
}

const FILTRO: FiltroOrden = { dia: "2026-12-22", zona: null, canal: null, todos: false, numero: null };
const LOGO = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function abrir(grupos: readonly GrupoOrden[], filtro: Partial<FiltroOrden> = {}) {
  const partes = unzipSync(
    ordenEnWord(grupos, { ...FILTRO, ...filtro }, { logo: LOGO, armada: new Date("2026-12-22T02:30:00Z") }),
  );
  const parte = (ruta: string) => strFromU8(partes[ruta]!);
  /** Lo que se lee, sin las etiquetas. */
  const texto = (ruta: string) => parte(ruta).replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
  return { partes, parte, texto };
}

/** Todas las etiquetas cierran en el orden en que abrieron, y no quedó un «&» suelto. */
function bienFormado(xml: string): void {
  const abiertas: string[] = [];
  for (const [, cierra, nombre, sola] of xml.matchAll(/<(\/?)([\w:]+)(?:\s[^<>]*?)?(\/?)>/g)) {
    if (cierra) assert.equal(abiertas.pop(), nombre);
    else if (!sola) abiertas.push(nombre!);
  }
  assert.deepEqual(abiertas, []);
  assert.doesNotMatch(xml, /&(?!amp;|lt;|gt;|quot;)/);
}

describe("ordenEnWord", () => {
  it("trae las partes que Word necesita, y el logo tal cual", () => {
    const { partes, parte } = abrir([{ zona: "Zona Norte", pedidos: [tk()] }]);
    for (const ruta of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/header1.xml", "word/footer1.xml"]) {
      assert.ok(partes[ruta], ruta);
      bienFormado(parte(ruta));
    }
    assert.deepEqual(partes["word/media/secretaria.png"], LOGO);
  });

  it("las columnas del modelo, numeradas de corrido, y cada zona en su hoja", () => {
    const { parte, texto } = abrir([
      { zona: "Zona Norte", pedidos: [tk(), tk({ ticket_type: "Basural o Volcadero", waste_type: "volcadero" })] },
      { zona: "Zona Sur", pedidos: [tk({ zone: "Zona Sur" })] },
    ]);
    const lineas = texto("word/document.xml").split("\n");
    for (const t of ["Nº", "Cumplió", "Sí", "No", "01", "02", "03", "Volcadero", "Wsp, Calle Inventada 100"]) {
      assert.ok(lineas.includes(t), t);
    }
    assert.ok(lineas.some((l) => l.startsWith("Martes 22 de diciembre de 2026")));
    assert.equal(parte("word/document.xml").match(/<w:pageBreakBefore\/>/g)?.length, 1);
  });

  it("el número de la orden va en el encabezado, que se repite; sin número, el renglón", () => {
    assert.match(abrir([], { numero: "000270" }).texto("word/header1.xml"), /Nº 000270/);
    assert.match(abrir([]).texto("word/header1.xml"), /Nº _{5,}/);
  });

  it("dice cuándo se armó en hora de Tucumán: a las 2:30 de UTC todavía es el día anterior", () => {
    assert.match(abrir([]).texto("word/footer1.xml"), /21\/12\/2026 a las 23:30/);
  });

  it("lo que escribió el vecino no puede romper el archivo", () => {
    const { parte, texto } = abrir([
      {
        zona: "Zona Norte",
        pedidos: [tk({ address: 'Calle "Falsa" & <Otra> 12\u0000\u000b3 \ud83d fin', notes: "</w:t></w:r>\n]]> 🌳" })],
      },
    ]);
    const xml = parte("word/document.xml");
    bienFormado(xml);
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(xml, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    assert.ok(texto("word/document.xml").includes("Calle &quot;Falsa&quot; &amp; &lt;Otra&gt;"));
    assert.ok(xml.includes("🌳"), "un emoji entero sí se puede");
  });

  it("la ubicación de un mapa queda como enlace, y el enlace se lee en el papel", () => {
    const url = "https://www.google.com/maps?q=-26.83,-65.2&z=17";
    const { parte, texto } = abrir([{ zona: null, pedidos: [tk({ zone: null, address: `Ubicación compartida: ${url}` })] }]);
    assert.match(parte("word/document.xml"), /<w:hyperlink r:id="rIdMapa1">/);
    assert.match(
      parte("word/_rels/document.xml.rels"),
      /Id="rIdMapa1"[^>]*Target="https:\/\/www\.google\.com\/maps\?q=-26\.83,-65\.2&amp;z=17" TargetMode="External"/,
    );
    assert.ok(texto("word/document.xml").includes("google.com/maps?q=-26.83,-65.2"));
  });

  it("un enlace que no es de un mapa queda como texto", () => {
    const { parte } = abrir([{ zona: null, pedidos: [tk({ address: "https://ejemplo.com/maps" })] }]);
    assert.ok(!parte("word/document.xml").includes("<w:hyperlink"));
  });

  // Anda en la calle. El teléfono lo define el área más adelante.
  it("no lleva el nombre del vecino ni el identificador de su chat, que en WhatsApp es el teléfono", () => {
    const { partes } = abrir([{ zona: "Zona Norte", pedidos: [tk()] }]);
    const todo = Object.values(partes).map((b) => strFromU8(b)).join("");
    assert.ok(!todo.includes("Vecina de Prueba") && !todo.includes("5493810000001"));
  });
});
