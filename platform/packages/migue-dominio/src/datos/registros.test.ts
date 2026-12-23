/**
 * Qué se le pide a la base al corregir una dirección, y qué pasa si el deploy
 * llegó antes que la migración 052.
 *
 * Contra un PostgREST de mentira, que anota cada pedido y contesta lo que se le
 * diga. No prueba el esquema —eso lo hacen `db/pruebas/` y la suite de
 * integración—: prueba que ninguna escritura salga sin los filtros que la atan
 * al vecino, y que un pedido no se pierda por una columna que falta.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { reiniciarCliente } from "./cliente.ts";
import {
  corregirDireccion,
  crearAlertaAsesor,
  crearAviso,
  crearSolicitudPrograma,
  crearTicket,
  retiroParaCorregir,
  type Procedencia,
} from "./registros.ts";
import { ultimoOrigenSaliente } from "./conversaciones.ts";
import type { DatosAviso, DatosCorreccion, DatosTicket } from "../flujos/tipos.ts";

interface Pedido {
  readonly metodo: string;
  readonly tabla: string;
  readonly filtros: Readonly<Record<string, string>>;
  readonly cuerpo: Record<string, unknown> | null;
}

const pedidos: Pedido[] = [];
let contestar: (p: Pedido) => { estado?: number; datos: unknown };
const fetchDeVerdad = globalThis.fetch;

/** Lo que contesta PostgREST si el cuerpo nombra una columna que no existe. */
const FALTA_COLUMNA = { estado: 400, datos: { code: "PGRST204", message: "columna desconocida" } };

beforeEach(() => {
  pedidos.length = 0;
  process.env["SUPABASE_URL"] = "http://base.de.prueba";
  process.env["SUPABASE_SERVICE_ROLE_KEY"] = "clave-de-prueba";
  reiniciarCliente();
  globalThis.fetch = (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
    const pedido: Pedido = {
      metodo: init.method ?? "GET",
      tabla: url.pathname.split("/").at(-1)!,
      filtros: Object.fromEntries(url.searchParams),
      cuerpo: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    };
    pedidos.push(pedido);
    const { estado = 200, datos } = contestar(pedido);
    return new Response(JSON.stringify(datos), {
      status: estado,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = fetchDeVerdad;
  delete process.env["SUPABASE_URL"];
  delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
  reiniciarCliente();
});

const VECINO: Procedencia = {
  canal: "web",
  canalUsuarioId: "vecino-1",
  nombreUsuario: "Vecino de prueba",
  conversacionId: "conv-1",
};

const CORRECCION: DatosCorreccion = {
  direccion: "Lavalle 532",
  anterior: "la que recordaba el trámite",
  punto: { lat: -26.81, lon: -65.21 },
  sinVerificar: false,
  barrio: "Barrio Norte",
  distrito: 3,
  zonaNueva: null,
  nota: null,
};

describe("corregirDireccion", () => {
  const FILA = {
    address: "Lavalle 523",
    notes: "Dejarlo en la puerta. Ubicación aproximada: confirmar con el vecino antes de salir.",
  };
  const base = (p: Pedido) => ({ datos: p.metodo === "GET" ? FILA : [{ id: "t-1" }] });

  it("escribe sólo si es de este vecino, es un retiro y sigue En Proceso", async () => {
    contestar = base;
    await corregirDireccion("t-1", CORRECCION, VECINO);
    const cambio = pedidos.find((p) => p.metodo === "PATCH")!;
    assert.equal(cambio.tabla, "tickets");
    assert.equal(cambio.filtros["id"], "eq.t-1");
    assert.equal(cambio.filtros["channel"], "eq.web");
    assert.equal(cambio.filtros["chat_id"], "eq.vecino-1");
    assert.equal(cambio.filtros["ticket_type"], "eq.Pedido No Habitual");
    assert.equal(cambio.filtros["status"], "eq.En Proceso");
  });

  it("guarda la anterior tal como estaba en la base, y la nota vieja sobre el lugar se va", async () => {
    contestar = base;
    await corregirDireccion("t-1", CORRECCION, VECINO);
    const { cuerpo } = pedidos.find((p) => p.metodo === "PATCH")!;
    assert.equal(cuerpo!["address"], "Lavalle 532");
    assert.equal(cuerpo!["previous_address"], "Lavalle 523");
    assert.ok(cuerpo!["address_corrected_at"]);
    assert.equal(cuerpo!["notes"], "Dejarlo en la puerta.");
  });

  it("en la misma zona no toca la zona, el día ni el plazo", async () => {
    contestar = base;
    await corregirDireccion("t-1", CORRECCION, VECINO);
    const { cuerpo } = pedidos.find((p) => p.metodo === "PATCH")!;
    for (const columna of ["zone", "pickup_date", "sla_deadline", "followup_sent_at"]) {
      assert.ok(!(columna in cuerpo!), columna);
    }
  });

  it("en otra zona cambia el día y el plazo, y se vuelve a preguntar si pasaron", async () => {
    contestar = base;
    const vencimiento = new Date("2026-08-26T19:00:00.000Z");
    await corregirDireccion(
      "t-1",
      { ...CORRECCION, zonaNueva: { zona: "Zona Sur", diaCarga: "2026-08-22", vencimiento } },
      VECINO,
    );
    const { cuerpo } = pedidos.find((p) => p.metodo === "PATCH")!;
    assert.equal(cuerpo!["zone"], "Zona Sur");
    assert.equal(cuerpo!["pickup_date"], "2026-08-22");
    assert.equal(cuerpo!["sla_deadline"], vencimiento.toISOString());
    assert.equal(cuerpo!["followup_sent_at"], null);
  });

  it("si no cambió ninguna fila lanza: el vecino no puede creer que quedó", async () => {
    contestar = (p) => ({ datos: p.metodo === "GET" ? FILA : [] });
    await assert.rejects(corregirDireccion("t-1", CORRECCION, VECINO), /ya no está en curso/);
  });

  it("sin la 052 la cambia igual, y la anterior va a las notas", async () => {
    contestar = (p) =>
      p.cuerpo && "previous_address" in p.cuerpo ? FALTA_COLUMNA : base(p);
    await corregirDireccion("t-1", CORRECCION, VECINO);
    const { cuerpo, filtros } = pedidos.at(-1)!;
    assert.equal(cuerpo!["address"], "Lavalle 532");
    assert.match(String(cuerpo!["notes"]), /Antes: Lavalle 523\.$/);
    assert.equal(filtros["chat_id"], "eq.vecino-1", "el segundo intento lleva los mismos filtros");
  });
});

describe("retiroParaCorregir", () => {
  it("busca siempre por el vecino que escribe, también con el id del botón", async () => {
    contestar = () => ({ datos: [] });
    for (const id of [null, "t-ajeno"]) {
      assert.equal(await retiroParaCorregir("web", "vecino-1", id), null);
      const { filtros } = pedidos.at(-1)!;
      assert.equal(filtros["channel"], "eq.web");
      assert.equal(filtros["chat_id"], "eq.vecino-1");
      assert.equal(filtros["status"], "eq.En Proceso");
      assert.equal(filtros["ticket_type"], "eq.Pedido No Habitual");
    }
    assert.equal(pedidos.at(-1)!.filtros["id"], "eq.t-ajeno");
  });
});

describe("la marca «sin verificar en el mapa», si falta la 052", () => {
  const TICKET: DatosTicket = {
    tipo: "Pedido No Habitual",
    direccion: "Lavalle 523",
    tipoResiduo: "escombros",
    cantidadValor: 4,
    cantidadUnidad: "bolsas",
    excedeLimite: false,
    retiroParcial: false,
    fotoReferencia: null,
    diasSinServicio: null,
    vencimiento: new Date("2026-08-24T13:00:00.000Z"),
    derivadoA: null,
    zona: "Zona Norte",
    sinVerificar: true,
  };
  const sin052 = (columna: string) => (p: Pedido) =>
    p.cuerpo && columna in p.cuerpo ? FALTA_COLUMNA : { datos: { id: "x" } };

  it("el ticket pierde sólo la marca: la zona y lo demás quedan", async () => {
    contestar = sin052("address_unverified");
    await crearTicket(TICKET, VECINO);
    assert.equal(pedidos[0]!.cuerpo!["address_unverified"], true, "primero lo intenta con la marca");
    const { cuerpo } = pedidos.at(-1)!;
    assert.equal(cuerpo!["zone"], "Zona Norte");
    assert.ok("photo_mismatch" in cuerpo!, "y las columnas de la 049");
  });

  it("si la que falta es la 053, la marca de la 052 queda", async () => {
    contestar = sin052("reported_at");
    await crearTicket({ ...TICKET, avisadoEn: new Date("2026-12-23T13:40:00.000Z") }, VECINO);
    assert.equal(pedidos[0]!.cuerpo!["reported_at"], "2026-12-23T13:40:00.000Z");
    assert.equal(pedidos.at(-1)!.cuerpo!["address_unverified"], true);
    assert.equal(pedidos.length, 2);
  });

  it("la solicitud de un programa también se guarda", async () => {
    contestar = sin052("address_unverified");
    await crearSolicitudPrograma(
      {
        programa: "educa",
        institucion: "Escuela de prueba",
        responsable: null,
        cantidadAlumnos: 30,
        direccion: "Lavalle 523",
        sinVerificar: true,
        telefonoContacto: null,
        informacionAdicional: null,
        fotoReferencia: null,
      },
      VECINO,
    );
    assert.equal(pedidos.length, 2);
    assert.equal(pedidos[1]!.cuerpo!["address"], "Lavalle 523");
  });

  it("el retiro que va a un asesor conserva todos sus datos", async () => {
    contestar = sin052("direccion_sin_verificar");
    await crearAlertaAsesor(
      {
        telefono: null,
        motivo: "retiro",
        retiro: {
          razon: "está suelto",
          tipoResiduo: "escombros",
          presentacion: "suelto",
          cantidadValor: null,
          cantidadUnidad: null,
          cantidadDicha: "media camioneta",
          fotoReferencia: null,
          fotoDetalle: null,
          direccion: "Lavalle 523",
          punto: null,
          sinVerificar: true,
          zona: null,
          barrio: null,
          distrito: null,
          email: null,
        },
      },
      VECINO,
    );
    assert.equal(pedidos.length, 2);
    assert.equal(pedidos[1]!.cuerpo!["cantidad_dicha"], "media camioneta");
  });
});

describe("ultimoOrigenSaliente", () => {
  it("saltea el aviso del pedido en curso, que va detrás de la respuesta", async () => {
    contestar = () => ({
      datos: [
        { origen_respuesta: null, intencion: "pedido_activo_aviso" },
        { origen_respuesta: "fallback", intencion: "no_entendido" },
      ],
    });
    assert.equal(await ultimoOrigenSaliente("conv-1"), "fallback");
  });

  it("sin aviso, vale el último: después de «¿te sirvió?» no hay un menú a la vista", async () => {
    contestar = () => ({
      datos: [
        { origen_respuesta: null, intencion: null },
        { origen_respuesta: "fallback", intencion: "no_entendido" },
      ],
    });
    assert.equal(await ultimoOrigenSaliente("conv-1"), null);
  });
});

describe("crearAviso", () => {
  const AVISO: DatosAviso = {
    quien: "vehiculo",
    direccion: "Lamadrid 550",
    sinVerificar: false,
    punto: null,
    zona: null,
    barrio: null,
    distrito: null,
    relato: "una camioneta blanca, anoche",
    patente: "AB 123 CD",
    nota: null,
    fotoReferencia: null,
    fotoVeredicto: null,
    fotoCategoria: null,
    fotoDetalle: null,
    avisadoEn: new Date("2026-12-23T13:40:00.000Z"),
  };

  it("va a su tabla, con quién lo mandó y cuándo, y no toca los tickets", async () => {
    contestar = () => ({ datos: { id: "a-1" } });
    assert.equal(await crearAviso(AVISO, VECINO), "a-1");
    assert.deepEqual(pedidos.map((p) => p.tabla), ["avisos_sin_evidencia"]);
    const { cuerpo } = pedidos[0]!;
    assert.equal(cuerpo!["canal_usuario_id"], "vecino-1");
    assert.equal(cuerpo!["avisado_en"], "2026-12-23T13:40:00.000Z");
    assert.ok(!("estado" in cuerpo!), "lo pone la base");
  });

  it("sin la 053 no se pierde: queda como un reclamo, con la advertencia", async () => {
    contestar = (p) =>
      p.tabla === "tickets"
        ? { datos: { id: "t-9" } }
        : { estado: 404, datos: { code: "PGRST205", message: "no conozco esa tabla" } };
    assert.equal(await crearAviso(AVISO, VECINO), "t-9");
    const { cuerpo } = pedidos.at(-1)!;
    assert.equal(cuerpo!["ticket_type"], "Vehículo arrojando basura");
    assert.match(String(cuerpo!["notes"]), /^Aviso sin evidencia clara: sin foto\. Patente: AB 123 CD\. .*anoche/);
  });

  it("otro error no se disfraza de reclamo", async () => {
    contestar = () => ({ estado: 400, datos: { code: "23514", message: "check" } });
    await assert.rejects(crearAviso(AVISO, VECINO));
    assert.equal(pedidos.length, 1);
  });
});
