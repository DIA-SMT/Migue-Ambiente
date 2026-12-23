import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { startHttpServer } from "@bots/core";
import type { ClienteRedis, MensajeEntrante, Puertos } from "@migue/dominio";
import { puertosDemo } from "@migue/dominio/demo";
import { crearCanalWeb, type CanalWeb, type TurnoWeb } from "./adaptador.ts";
import { esSuya, MAXIMO_BYTES_FOTO, mimeDeImagen, nuevaReferencia } from "./fotos.ts";
import { armarCookie, crearSesiones, leerCookie, usuarioDeSesion } from "./sesiones.ts";
import { normalizarMensaje } from "./normalizar.ts";

function redisFalso(): ClienteRedis & { readonly claves: () => string[] } {
  const mapa = new Map<string, string>();
  return {
    get: async (c) => mapa.get(c) ?? null,
    set: async (c, v) => void mapa.set(c, v),
    del: async (c) => void mapa.delete(c),
    claves: () => [...mapa.keys()],
  };
}

const ANA = { origen: "whatsapp:5493810000001", telefono: "5493810000001", nombre: "Ana" };
const BETO = { origen: "whatsapp:5493810000002", telefono: "5493810000002", nombre: "Beto" };
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

describe("las sesiones", () => {
  it("el enlace no lleva el teléfono ni el nombre", async () => {
    const codigo = await crearSesiones(redisFalso()).crearEnlace(ANA);
    assert.ok(!codigo.includes(ANA.telefono));
    assert.match(codigo, /^[\w-]{16}$/);
  });

  it("dos navegadores con el mismo enlace son dos charlas con el mismo contacto", async () => {
    const s = crearSesiones(redisFalso());
    const enlace = await s.crearEnlace(ANA);
    const uno = await s.abrir({ id: null, enlace, reiniciar: false });
    const otro = await s.abrir({ id: null, enlace, reiniciar: false });

    assert.notEqual(uno.sesion.usuario, otro.sesion.usuario);
    assert.deepEqual(uno.sesion.perfil, ANA);
    assert.deepEqual(otro.sesion.perfil, ANA);
  });

  it("volver a entrar sigue la misma charla", async () => {
    const s = crearSesiones(redisFalso());
    const primera = await s.abrir({ id: null, enlace: null, reiniciar: false });
    const segunda = await s.abrir({ id: primera.sesion.id, enlace: null, reiniciar: false });
    assert.equal(primera.nueva, true);
    assert.equal(segunda.nueva, false);
    assert.equal(segunda.sesion.usuario, primera.sesion.usuario);
  });

  it("en una compu compartida, el enlace de otro no sigue la charla anterior", async () => {
    const s = crearSesiones(redisFalso());
    const ana = await s.abrir({ id: null, enlace: await s.crearEnlace(ANA), reiniciar: false });
    const beto = await s.abrir({
      id: ana.sesion.id,
      enlace: await s.crearEnlace(BETO),
      reiniciar: false,
    });
    assert.equal(beto.nueva, true);
    assert.notEqual(beto.sesion.usuario, ana.sesion.usuario);
    assert.deepEqual(beto.sesion.perfil, BETO);
  });

  it("empezar de nuevo cambia de charla y conserva el contacto", async () => {
    const s = crearSesiones(redisFalso());
    const antes = await s.abrir({ id: null, enlace: await s.crearEnlace(ANA), reiniciar: false });
    const despues = await s.abrir({ id: antes.sesion.id, enlace: null, reiniciar: true });
    assert.equal(despues.nueva, true);
    assert.notEqual(despues.sesion.usuario, antes.sesion.usuario);
    assert.deepEqual(despues.sesion.perfil, ANA);
  });

  it("un código inventado entra como anónimo, no falla", async () => {
    const s = crearSesiones(redisFalso());
    const { sesion } = await s.abrir({ id: "x", enlace: "no-existe-este-codigo", reiniciar: false });
    assert.deepEqual(sesion.perfil, { origen: null, telefono: null, nombre: null });
  });

  it("el secreto de la cookie no aparece en lo que se guarda", async () => {
    const redis = redisFalso();
    const sesion = await crearSesiones(redis).crear();
    assert.equal(sesion.usuario, usuarioDeSesion(sesion.id));
    assert.ok(!sesion.usuario.includes(sesion.id));
    assert.ok(redis.claves().every((c) => !c.includes(sesion.id)));
  });

  it("la cookie va y vuelve, y es Secure sólo con https", () => {
    const cookie = armarCookie("abc", true);
    assert.equal(leerCookie(`otra=1; ${cookie.split(";")[0]}`), "abc");
    assert.match(cookie, /HttpOnly; SameSite=Lax/);
    assert.match(cookie, /; Secure$/);
    assert.doesNotMatch(armarCookie("abc", false), /Secure/);
  });
});

describe("el mensaje que llega del navegador", () => {
  const sesion = { id: "s", usuario: usuarioDeSesion("s"), perfil: ANA };
  const leer = (cuerpo: unknown) => normalizarMensaje(cuerpo, sesion, new Date());

  it("trae el teléfono de la sesión, nunca el del cuerpo", () => {
    const m = leer({ id: "mensaje-1", texto: " hola ", telefono: "666" });
    assert.equal(m?.telefono, ANA.telefono);
    assert.equal(m?.texto, "hola");
    assert.equal(m?.canal, "web");
    assert.equal(m?.canalMensajeId, "mensaje-1");
  });

  it("lo que no es un mensaje no merece turno", () => {
    for (const malo of [null, "hola", {}, { id: "mensaje-1" }, { texto: "sin id" }, { id: "mensaje-1", texto: "  " }]) {
      assert.equal(leer(malo), null);
    }
  });

  it("no acepta la foto de otro vecino ni una ruta armada a mano", () => {
    const mia = nuevaReferencia(sesion.usuario, "image/jpeg");
    const ajena = nuevaReferencia(usuarioDeSesion("otro"), "image/jpeg");
    assert.equal(leer({ id: "mensaje-1", foto: mia })?.media?.referencia, mia);
    assert.equal(leer({ id: "mensaje-1", foto: ajena }), null);
    assert.equal(esSuya(`${sesion.usuario}/../../documentos/x.jpg`, sesion.usuario), false);
  });

  it("el botón 📍 llega como la ubicación de Telegram, con la precisión al final", () => {
    const m = leer({ id: "mensaje-1", ubicacion: { lat: -26.8241, lon: -65.2226, precision: 18.4 } });
    assert.deepEqual(m?.media, { tipo: "ubicacion", referencia: "-26.824100,-65.222600,18", mime: null, bytes: null });
    assert.equal(m?.texto, null);
    // Sin precisión también sirve.
    assert.equal(leer({ id: "mensaje-1", ubicacion: { lat: -26.8, lon: -65.2 } })?.media?.referencia, "-26.800000,-65.200000");
  });

  it("una ubicación imposible o mal formada no es un mensaje", () => {
    for (const ubicacion of [
      { lat: 120, lon: -65 },
      { lat: -26, lon: 200 },
      { lat: "-26.8", lon: "-65.2" },
      { lat: Number.NaN, lon: -65 },
      "-26.8,-65.2",
      null,
    ]) {
      assert.equal(leer({ id: "mensaje-1", ubicacion }), null, JSON.stringify(ubicacion));
    }
  });
});

describe("las fotos", () => {
  it("se reconocen por los bytes", () => {
    assert.equal(mimeDeImagen(JPG), "image/jpeg");
    assert.equal(mimeDeImagen(Buffer.from("RIFF0000WEBPVP8 ")), "image/webp");
    assert.equal(mimeDeImagen(Buffer.from("<svg onload=alert(1)>")), null);
    assert.equal(mimeDeImagen(Buffer.alloc(0)), null);
  });
});

describe("el canal web por HTTP", () => {
  let servidor: Server;
  let base = "";
  let canal: CanalWeb;
  let procesar: ((e: MensajeEntrante) => Promise<void>) | null = null;
  const atendidos: MensajeEntrante[] = [];
  const guardadas: string[] = [];

  before(async () => {
    const redis = redisFalso();
    const reales = puertosDemo(() => undefined);
    // Sin la espera simulada de la demo.
    const puertos: Puertos = {
      ...reales,
      clasificar: async () => ({
        intencion: "saludo", confianza: 1, porAtajo: true, modelo: null,
        tokensEntrada: 0, tokensSalida: 0, costoUsd: 0, latenciaMs: 0,
      }),
    };
    const { procesarMensaje } = await import("@migue/dominio");
    canal = crearCanalWeb({
      url: "https://chat.ejemplo.gob.ar",
      puertos,
      redis,
      sesiones: crearSesiones(redis),
      fotos: { guardar: async (ref) => void guardadas.push(ref) },
      procesar: async (entrante, p) => {
        atendidos.push(entrante);
        await procesar?.(entrante);
        return procesarMensaje(entrante, p);
      },
    });
    servidor = (await startHttpServer({
      port: 0,
      routes: canal.rutas,
      maxBodyBytes: MAXIMO_BYTES_FOTO,
    })) as Server;
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/chat`;
  });

  after(() => {
    canal.detener();
    servidor.close();
    servidor.closeAllConnections();
  });

  async function entrar(cuerpo: unknown = {}, cookie = "") {
    const r = await fetch(`${base}/sesion`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(cuerpo),
    });
    return {
      cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
      datos: (await r.json()) as { nueva: boolean; saludo: TurnoWeb["mensajes"] },
    };
  }

  const mandar = (cookie: string, cuerpo: unknown) =>
    fetch(`${base}/mensaje`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(cuerpo),
    });

  it("al abrir saluda y ofrece el menú, sin atender ningún mensaje", async () => {
    const antes = atendidos.length;
    const { datos } = await entrar();
    assert.equal(datos.nueva, true);
    assert.equal(datos.saludo.length, 2);
    assert.equal(datos.saludo[1]!.opciones?.length, 8, "las ocho del menú, con «Alguien tira basura»");
    assert.equal(atendidos.length, antes);
  });

  it("el enlace de WhatsApp le presta el teléfono a la charla", async () => {
    const enlace = new URL(await canal.enlacePara(ANA));
    assert.equal(enlace.origin, "https://chat.ejemplo.gob.ar");
    const { cookie } = await entrar({ enlace: enlace.searchParams.get("c") });
    await mandar(cookie, { id: "con-telefono", texto: "hola" });
    assert.equal(atendidos.at(-1)?.telefono, ANA.telefono);
    assert.equal(atendidos.at(-1)?.nombreUsuario, "Ana");
  });

  it("recorre un pedido de retiro hasta el final, con su foto", async () => {
    const { cookie } = await entrar();
    const turno = async (cuerpo: object): Promise<TurnoWeb> => {
      const r = await mandar(cookie, { id: crypto.randomUUID(), ...cuerpo });
      assert.equal(r.status, 200);
      return (await r.json()) as TurnoWeb;
    };
    const texto = (t: TurnoWeb) => t.mensajes.map((m) => m.texto).join("\n");

    await turno({ seleccion: "retiro_no_habitual" });
    const subida = await fetch(`${base}/foto`, { method: "POST", headers: { cookie }, body: JPG });
    const { referencia } = (await subida.json()) as { referencia: string };
    assert.ok(guardadas.includes(referencia));

    // Se contesta lo que vaya pidiendo hasta que confirme: el orden de los pasos
    // es del flujo, no de este canal.
    let ultimo = await turno({ foto: referencia });
    for (const dato of ["escombros, 3 bolsas", "Lamadrid 550, entre Chacabuco y Ayacucho"]) {
      if (/registrad/i.test(texto(ultimo))) break;
      ultimo = await turno({ texto: dato });
    }
    assert.match(texto(ultimo), /Solicitud registrada/);

    // Y la encuesta del trámite: el voto quita los botones y sólo cuenta una vez.
    const pulgar = ultimo.mensajes.at(-1)!.opciones![0]!;
    assert.equal((await turno({ seleccion: pulgar.id })).quitarBotones, true);
    assert.deepEqual((await turno({ seleccion: pulgar.id })).mensajes, []);
  });

  it("un reintento recibe la misma respuesta y no se procesa dos veces", async () => {
    const { cookie } = await entrar();
    const cuerpo = { id: "se-corto-la-senal", texto: "hola" };
    const primera = await (await mandar(cookie, cuerpo)).json();
    const antes = atendidos.length;
    const segunda = await (await mandar(cookie, cuerpo)).json();
    assert.deepEqual(segunda, primera);
    assert.equal(atendidos.length, antes);
  });

  it("dos mensajes juntos del mismo vecino se atienden de a uno", async () => {
    const { cookie } = await entrar();
    let dentro = 0;
    let maximo = 0;
    procesar = async () => {
      maximo = Math.max(maximo, ++dentro);
      await new Promise((r) => setTimeout(r, 20));
      dentro--;
    };
    await Promise.all(
      ["primero-x", "segundo-x", "tercero-x"].map((id) => mandar(cookie, { id, texto: id })),
    );
    procesar = null;
    assert.equal(maximo, 1);
  });

  it("si algo falla, el vecino recibe una disculpa y no un silencio", async () => {
    const { cookie } = await entrar();
    procesar = async () => {
      throw new Error("la base no responde");
    };
    const r = await mandar(cookie, { id: "va-a-fallar", texto: "hola" });
    procesar = null;
    assert.equal(r.status, 200);
    assert.match(((await r.json()) as TurnoWeb).mensajes[0]!.texto, /Tuve un problema/);
  });

  it("lo que Migue dice sin que le pregunten espera en el buzón, una sola vez", async () => {
    const { cookie } = await entrar();
    const usuario = usuarioDeSesion(cookie.split("=")[1]!);
    await canal.dejarEnBuzon(usuario, { texto: "¿Pudiste resolver lo que necesitabas?" });

    const pedir = async () =>
      (await (await fetch(`${base}/novedades`, { headers: { cookie } })).json()) as {
        mensajes: TurnoWeb["mensajes"];
      };
    assert.equal((await pedir()).mensajes[0]?.texto, "¿Pudiste resolver lo que necesitabas?");
    assert.deepEqual((await pedir()).mensajes, []);
  });

  it("cada mensaje del buzón vence por su cuenta: la respuesta de un asesor espera un mes", async () => {
    const DIA = 24 * 60 * 60;
    const guardados = new Map<string, { valor: string; segundos: number }>();
    const redis: ClienteRedis = {
      get: async (c) => guardados.get(c)?.valor ?? null,
      set: async (c, valor, _modo, segundos) => void guardados.set(c, { valor, segundos }),
      del: async (c) => void guardados.delete(c),
    };
    let ahora = new Date("2026-12-23T12:00:00Z");
    const sesiones = crearSesiones(redis);
    const suyo = crearCanalWeb({
      url: "http://localhost",
      puertos: { ...puertosDemo(() => undefined), ahora: () => ahora },
      redis,
      sesiones,
      fotos: { guardar: async () => undefined } as never,
    });
    try {
      const { usuario } = await sesiones.crear();
      const clave = `web:buzon:${usuario}`;
      await suyo.dejarEnBuzon(usuario, { texto: "Te responde el equipo" }, 30 * DIA);
      ahora = new Date(ahora.getTime() + DIA * 1000);
      await suyo.dejarEnBuzon(usuario, { texto: "¿Te sirvió?" });
      assert.equal(guardados.get(clave)!.segundos, 29 * DIA, "la encuesta no le acorta la vida a la respuesta");

      ahora = new Date(ahora.getTime() + 5 * DIA * 1000);
      await suyo.dejarEnBuzon(usuario, { texto: "otra" });
      const textos = (JSON.parse(guardados.get(clave)!.valor) as { texto: string }[]).map((m) => m.texto);
      assert.deepEqual(textos, ["Te responde el equipo", "otra"], "y la encuesta vieja ya no aparece");
    } finally {
      suyo.detener();
    }
  });

  it("sin cookie no se atiende, y un archivo que no es foto no entra", async () => {
    assert.equal((await mandar("", { id: "sin-cookie", texto: "hola" })).status, 401);
    const { cookie } = await entrar();
    const r = await fetch(`${base}/foto`, {
      method: "POST",
      headers: { cookie, "content-type": "image/jpeg" },
      body: "<svg onload=alert(1)>",
    });
    assert.equal(r.status, 415);
  });
});
