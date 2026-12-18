/**
 * El barrio y el distrito de un lugar, y el barrio que nombra el vecino.
 *
 * Las reglas de geometría se prueban con cuadrados inventados, donde se sabe la
 * respuesta sin mirar un mapa. Los datos de verdad (`territorio/capas.ts`) se
 * prueban aparte: que se lean todos, y que cada barrio se encuentre a sí mismo
 * por su nombre y por un punto de adentro.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  barriosMencionados,
  clavesDeNombre,
  distanciaAlBordeM,
  lugarDelPunto,
  lugarQueContieneATodos,
  lugarQueContieneLaForma,
  palabrasDeLugar,
  TOLERANCIA_BORDE_M,
  type LugarConForma,
} from "./territorio.ts";
import { contienePunto, type Poligonos } from "./zonas.ts";
import { BARRIOS, DISTRITOS, GEOJSON } from "../territorio/capas.ts";

/** Un grado de latitud son 111 km: 0,001° son 111 m. */
const M = 1 / 111_320;

function cuadrado(oeste: number, sur: number, lado: number): Poligonos {
  return [[[
    [oeste, sur],
    [oeste + lado, sur],
    [oeste + lado, sur + lado],
    [oeste, sur + lado],
    [oeste, sur],
  ]]];
}

const A: LugarConForma = { nombre: "A", poligonos: cuadrado(-65.22, -26.84, 0.01) };
const B: LugarConForma = { nombre: "B", poligonos: cuadrado(-65.21, -26.84, 0.01) };

describe("lugarDelPunto", () => {
  it("el que lo contiene", () => {
    assert.equal(lugarDelPunto({ lon: -65.215, lat: -26.835 }, [A, B])?.nombre, "A");
    assert.equal(lugarDelPunto({ lon: -65.205, lat: -26.835 }, [A, B])?.nombre, "B");
  });

  it("sobre el borde o a pocos metros, el más cercano: la regla de CIMBA", () => {
    // Veinte metros al oeste de A, que no tiene a nadie al lado.
    const afuera = { lon: -65.22 - (20 * M) / Math.cos((26.835 * Math.PI) / 180), lat: -26.835 };
    assert.equal(lugarDelPunto(afuera, [A, B])?.nombre, "A");
  });

  it("más lejos que la tolerancia, ninguno: no está en la ciudad", () => {
    const lejos = { lon: -65.22, lat: -26.84 - 80 * M };
    assert.equal(lugarDelPunto(lejos, [A, B]), null);
    assert.equal(TOLERANCIA_BORDE_M, 50);
  });

  it("con tolerancia cero, sólo contención", () => {
    const afuera = { lon: -65.22, lat: -26.84 - 10 * M };
    assert.equal(lugarDelPunto(afuera, [A, B], 0), null);
  });
});

describe("distanciaAlBordeM", () => {
  it("mide en metros, igual al norte que al este", () => {
    const centro = { lon: -65.215, lat: -26.835 };
    // La mitad del lado: 0,005° de latitud son 556 m.
    const d = distanciaAlBordeM(centro, A.poligonos);
    assert.ok(Math.abs(d - 0.005 * Math.cos((26.835 * Math.PI) / 180) * 111_320) < 2, `fue ${d}`);
  });
});

describe("lugarQueContieneLaForma", () => {
  const chico = cuadrado(-65.218, -26.838, 0.002);

  it("la forma entera adentro de un lugar: ese", () => {
    assert.equal(lugarQueContieneLaForma(chico, [A, B])?.nombre, "A");
  });

  it("una forma que cruza de un lugar al otro: ninguno", () => {
    const cruza = cuadrado(-65.212, -26.838, 0.004);
    assert.equal(lugarQueContieneLaForma(cruza, [A, B]), null);
  });

  it("asomar unos metros por el borde se perdona; una manzana, no", () => {
    const asoma10 = cuadrado(-65.21 - 0.003, -26.838, 0.003 + 10 * M);
    const asoma100 = cuadrado(-65.21 - 0.003, -26.838, 0.003 + 100 * M);
    assert.equal(lugarQueContieneLaForma(asoma10, [A])?.nombre, "A");
    assert.equal(lugarQueContieneLaForma(asoma100, [A]), null);
  });

  it("los lugares sin forma se saltean, como las zonas sin polígono", () => {
    assert.equal(lugarQueContieneLaForma(chico, [{ nombre: "X", poligonos: null }, A])?.nombre, "A");
  });

  it("varios con el mismo nombre: sólo si todos caen en el mismo", () => {
    const enA = { nombre: "San José", poligonos: chico };
    const enB = { nombre: "San José", poligonos: cuadrado(-65.208, -26.838, 0.002) };
    assert.equal(lugarQueContieneATodos([enA], [A, B])?.nombre, "A");
    assert.equal(lugarQueContieneATodos([enA, enB], [A, B]), null);
    assert.equal(lugarQueContieneATodos([], [A, B]), null);
  });
});

describe("palabrasDeLugar y clavesDeNombre", () => {
  it("sin tildes, con las siglas juntas y los romanos como números", () => {
    assert.deepEqual(palabrasDeLugar("B° S.M.A.T.A. II"), ["b", "smata", "2"]);
    assert.deepEqual(palabrasDeLugar("1° de Julio"), ["1", "de", "julio"]);
    assert.deepEqual(palabrasDeLugar("24 de Septiembre"), ["24", "de", "setiembre"]);
    assert.deepEqual(palabrasDeLugar("Bº Echeverría"), ["b", "echeverria"]);
  });

  it("el nombre entero primero, y las formas cortas", () => {
    assert.deepEqual(clavesDeNombre("1° de Mayo (Vicente Haro)"), ["1 de mayo vicente haro", "1 de mayo"]);
    assert.deepEqual(clavesDeNombre("8 de Marzo-Juan Pablo VI"), [
      "8 de marzo juan pablo 6",
      "8 de marzo",
      "juan pablo 6",
    ]);
  });
});

describe("barriosMencionados, con los barrios de verdad", () => {
  const nombres = (texto: string) => barriosMencionados(texto, BARRIOS).map((b) => b.nombre);

  it("después de «barrio», «B°» o «Bº»", () => {
    assert.deepEqual(nombres("Bolívar 350, barrio Sur"), ["Sur"]);
    assert.deepEqual(nombres("B° Oeste 2 manzana C casa 14"), ["Oeste II"]);
    assert.deepEqual(nombres("Bº Sur"), ["Sur"]);
    assert.deepEqual(nombres("en el barrio Echeverría frente a la plaza"), ["Echeverria"]);
  });

  it("una calle que se llama como un barrio no es el barrio", () => {
    assert.deepEqual(nombres("San Martín 800"), []);
    assert.deepEqual(nombres("Juan B. Justo 1200"), []);
    assert.deepEqual(nombres("Pasaje Libertad 300"), []);
    assert.deepEqual(nombres("manzana b casa 4"), []);
  });

  it("los nombres que ya dicen que son un barrio no necesitan la palabra", () => {
    assert.deepEqual(nombres("vivo en Villa Alem, al fondo"), ["Villa Alem"]);
  });

  it("gana el nombre más largo, y a igual largo el que se llama exactamente así", () => {
    assert.deepEqual(nombres("barrio Ampliación Villa Alem"), ["Ampliacion Villa Alem"]);
    assert.deepEqual(nombres("barrio El Manantial II"), ["El Manantial II"]);
    assert.deepEqual(nombres("barrio 1 de mayo"), ["1° de Mayo (Vicente Haro)"]);
  });

  it("un nombre repetido trae todos sus lugares", () => {
    assert.deepEqual(nombres("barrio San José"), ["San Jose", "San Jose"]);
  });

  it("un barrio de otra ciudad no es ninguno de acá", () => {
    assert.deepEqual(nombres("Villa Carmela, Yerba Buena"), []);
  });
});

describe("las capas de CIMBA", () => {
  it("se leen enteras: 327 barrios y los 20 distritos, sin uno de menos", () => {
    assert.equal(BARRIOS.length, GEOJSON.barrios.features.length);
    assert.equal(BARRIOS.length, 327);
    assert.deepEqual(
      DISTRITOS.map((d) => d.numero),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
  });

  it("cada barrio se encuentra por su nombre", () => {
    for (const b of BARRIOS) {
      const encontrados = barriosMencionados(`barrio ${b.nombre}`, BARRIOS);
      assert.ok(
        encontrados.includes(b) && encontrados.every((e) => e.nombre === b.nombre),
        `${b.nombre} → ${encontrados.map((e) => e.nombre).join(", ")}`,
      );
    }
  });

  it("un punto de adentro de cada barrio da un barrio que lo contiene", () => {
    for (const b of BARRIOS) {
      const borde = b.poligonos[0]![0]!;
      // Un punto de adentro: se prueban puntos entre vértices hasta dar con uno.
      let adentro = null;
      for (let i = 0; i < borde.length && !adentro; i++) {
        for (let j = i + 2; j < borde.length && !adentro; j++) {
          const p = {
            lon: (borde[i]![0] + borde[j]![0]) / 2,
            lat: (borde[i]![1] + borde[j]![1]) / 2,
          };
          if (contienePunto(b.poligonos, p)) adentro = p;
        }
      }
      if (!adentro) continue;
      const encontrado = lugarDelPunto(adentro, BARRIOS);
      assert.ok(encontrado && contienePunto(encontrado.poligonos, adentro), b.nombre);
    }
  });
});
