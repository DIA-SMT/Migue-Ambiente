/**
 * Dónde es: lo que el bot entiende como un lugar.
 *
 * Los casos con comillas son, textuales o casi, los de las capturas que mandó
 * el área en diciembre de 2026. Cada uno terminó mal en producción.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { leerPin, leerUbicacion, pedirUbicacion, type MemoriaUbicacion } from "./ubicacion.ts";

const leer = (texto: string, previa?: MemoriaUbicacion) => leerUbicacion({ texto }, previa);

/** Corre varios mensajes seguidos, como llegan en una charla. */
function charla(textos: readonly string[]) {
  let memoria: MemoriaUbicacion = {};
  let ultima = leer("");
  for (const t of textos) {
    ultima = leer(t, memoria);
    memoria = ultima.memoria;
  }
  return ultima;
}

describe("la esquina", () => {
  it("«Vivo en 9 de Julio y Matheu» es un lugar, aunque no tenga altura", () => {
    const l = leer(
      "Buen dia. Vivo en 9 de Julio y Matheu. Desde hace 5 meses estan usando la esquina, para dejar residuos en la vereda.",
    );
    assert.equal(l.ubicacion?.tipo, "esquina");
    assert.equal(l.ubicacion?.texto, "Esquina 9 de Julio y Matheu");
  });

  it("la esquina en medio de una frase", () => {
    assert.equal(
      leer("Están tirando basura en la esquina de Lavalle y Salta hace meses").ubicacion?.texto,
      "Esquina Lavalle y Salta",
    );
    assert.equal(leer("Viamonte e Italia").ubicacion?.texto, "Esquina Viamonte e Italia");
  });

  it("calle, altura y la esquina van juntas", () => {
    assert.equal(leer("9 de Julio 1400 y Matheu").ubicacion?.texto, "9 de Julio 1400, esquina Matheu");
  });

  it("una «y» que no une dos calles no es una esquina", () => {
    for (const t of [
      "el camión no pasó y tengo la basura afuera",
      "tiran escombros y basura en el baldío",
      "necesito que limpien un volcadero",
      "Pero es un volcadero, no viste la foto?",
    ]) {
      assert.equal(leer(t).ubicacion, null, t);
    }
  });
});

describe("calle y altura", () => {
  it("el número de una fecha es parte del nombre de la calle", () => {
    assert.equal(charla(["9 de julio"]).memoria.calle, "9 de julio");
    assert.equal(charla(["9 de julio"]).memoria.numero ?? null, null);
  });

  it("«1400» y después «9 de julio» se juntan en una dirección", () => {
    const l = charla(["1400", "9 de julio"]);
    assert.equal(l.ubicacion?.texto, "9 de julio 1400");
  });

  it("lo que se dice antes de la dirección no es parte de la calle", () => {
    assert.equal(leer("vivo en Lavalle 500").ubicacion?.texto, "Lavalle 500");
    // Errores de tipeo y texto pegado con comillas.
    assert.equal(leer("ivo en Lavalle 500").ubicacion?.texto, "Lavalle 500");
    assert.equal(leer("che vivo en Lavalle 500").ubicacion?.texto, "Lavalle 500");
    assert.equal(leer("ivo en 9 de Julio y Matheu").ubicacion?.texto, "Esquina 9 de Julio y Matheu");
    assert.equal(leer("«Vivo en 9 de Julio y Matheu»").ubicacion?.texto, "Esquina 9 de Julio y Matheu");
    assert.equal(leer("hola, mi dirección es San Juan 112, hace 3 días no pasan").ubicacion?.texto, "San Juan 112");
  });

  it("«Entre Ríos» es una calle, no el principio de las entrecalles", () => {
    assert.equal(leer("Entre Ríos 300").ubicacion?.texto, "Entre Ríos 300");
    assert.equal(
      leer("Lavalle 500 entre Salta y Corrientes").ubicacion?.texto,
      "Lavalle 500, entre Salta y Corrientes",
    );
  });

  it("«ya te la pasé» no es una calle", () => {
    const l = leer("ya te la pase");
    assert.equal(l.ubicacion, null);
    assert.equal(l.senal, "ya_la_dio");
    assert.equal(l.memoria.calle ?? null, null);
    assert.match(pedirUbicacion(l, "web"), /no me quedó guardada/);
  });
});

describe("la ubicación de Google Maps", () => {
  it("el pin compartido, con su precisión", () => {
    const bueno = leerPin("-26.83,-65.21,30");
    assert.equal(bueno?.texto, "Ubicación compartida: https://www.google.com/maps?q=-26.830000,-65.210000");
    assert.equal(bueno?.aproximada, false);

    const flojo = leerPin("-26.83,-65.21,2500");
    assert.equal(flojo?.aproximada, true, "a más de 150 m el equipo tiene que saberlo");
    assert.match(flojo!.texto, /precisión aproximada: 2500 m/);

    assert.equal(leerPin("120,-65"), null);
    assert.equal(leerPin("hola"), null);
  });

  it("llega como media, sin texto", () => {
    const l = leerUbicacion({ texto: "", media: { tipo: "ubicacion", referencia: "-26.83,-65.21" } });
    assert.equal(l.ubicacion?.tipo, "coordenadas");
    assert.equal(l.ubicacion?.legible, "la ubicación que me mandaste");
  });

  it("un enlace con coordenadas se guarda como coordenadas", () => {
    assert.equal(
      leer("https://www.google.com/maps/place/@-26.8241,-65.2226,17z").ubicacion?.texto,
      "Ubicación compartida: https://www.google.com/maps?q=-26.824100,-65.222600",
    );
    assert.equal(
      leer("-26.8241, -65.2226").ubicacion?.texto,
      "Ubicación compartida: https://www.google.com/maps?q=-26.824100,-65.222600",
    );
  });

  it("un enlace corto se guarda tal cual, y siempre con https", () => {
    assert.equal(
      leer("https://maps.app.goo.gl/AbCdEf123").ubicacion?.texto,
      "Ubicación compartida: https://maps.app.goo.gl/AbCdEf123",
    );
    assert.equal(
      leer("te paso: http://maps.app.goo.gl/AbCdEf123").ubicacion?.texto,
      "Ubicación compartida: https://maps.app.goo.gl/AbCdEf123",
    );
  });

  it("un sitio que se disfraza de mapa no pasa por enlace de mapa", () => {
    // El enlace termina en el panel como «Ver en el mapa»: tiene que ser un mapa.
    const l = leer("https://maps.app.goo.gl.otrositio.com/abc");
    assert.notEqual(l.ubicacion?.tipo, "enlace");
  });
});

describe("quien no tiene calle ni altura", () => {
  it("«no sabe su domicilio, la calle no tiene nombre» recibe cómo mandar la ubicación", () => {
    const l = leer(
      "Consulta soy una persona mayor que no sabe su domicilio, y la calle no tiene nombre, como hago para decirles donde vivo",
    );
    assert.equal(l.senal, "no_tiene");
    const respuesta = pedirUbicacion(l, "web");
    assert.match(respuesta, /botón 📍/);
    assert.match(respuesta, /cómo llegar/);
    assert.doesNotMatch(respuesta, /dirección exacta/i);
  });

  it("«¿puedo pasarte la ubicación de Google Maps?» se contesta que sí", () => {
    const l = leer("puedo pasarte la ubicacion de google maps?");
    assert.equal(l.senal, "pregunta_como");
    assert.match(pedirUbicacion(l, "whatsapp"), /^¡Sí, claro!.*clip 📎/);
  });

  it("cada canal da sus propias instrucciones", () => {
    const l = leer("mi calle no tiene nombre");
    assert.match(pedirUbicacion(l, "web"), /📍/);
    assert.match(pedirUbicacion(l, "telegram"), /clip 📎/);
    assert.match(pedirUbicacion(l, "whatsapp"), /«Ubicación»/);
  });

  it("después de las instrucciones, una descripción del lugar sirve como referencia", () => {
    const l = charla([
      "la calle no tiene nombre",
      "puedo pasarte la ubicacion de google maps?",
      "Barrio San Cayetano, atrás de la escuela Belgrano",
    ]);
    assert.equal(l.ubicacion?.tipo, "referencia");
    assert.equal(l.ubicacion?.aproximada, true);
    assert.match(l.ubicacion!.texto, /San Cayetano, atrás de la escuela Belgrano/);
  });

  it("manzana y casa de un barrio es un lugar desde el primer mensaje", () => {
    const l = leer("Barrio Oeste II manzana C casa 14");
    assert.equal(l.ubicacion?.tipo, "referencia");
    assert.match(l.ubicacion!.texto, /manzana C casa 14/);
  });
});
