/**
 * El enlace al mapa que viene adentro de una dirección.
 *
 * Lo escribe un vecino y termina siendo un enlace para tocar, en el panel y en
 * el Word de la orden de servicio: lo que importa probar es que uno que no es de
 * un mapa quede como texto.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { partirDireccion } from "./direccion.ts";

describe("partirDireccion", () => {
  it("una dirección común queda entera", () => {
    assert.deepEqual(partirDireccion("Calle Inventada 532"), { antes: "Calle Inventada 532", enlace: null, despues: "" });
  });

  it("separa la ubicación de Google Maps de lo que tiene alrededor", () => {
    const url = "https://www.google.com/maps?q=-26.83,-65.2";
    assert.deepEqual(partirDireccion(`Calle Inventada 532 Ubicación compartida: ${url} portón verde`), {
      antes: "Calle Inventada 532", enlace: url, despues: "portón verde",
    });
    assert.equal(partirDireccion("https://maps.app.goo.gl/abc123").enlace, "https://maps.app.goo.gl/abc123");
  });

  it("lo que no es de un mapa, o se le parece, no se vuelve enlace", () => {
    for (const url of [
      "https://ejemplo.com/maps", "http://www.google.com/maps?q=1,2", "https://google.com.ejemplo.com/maps",
      "https://www.google.com/search?q=maps", "https://goo.gl/otra-cosa",
    ]) {
      assert.deepEqual(partirDireccion(url), { antes: url, enlace: null, despues: "" }, url);
    }
  });
});
