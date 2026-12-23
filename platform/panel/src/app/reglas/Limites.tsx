"use client";

import { useState } from "react";
import type { FilaLimite } from "@/lib/tipos";
import { guardarLimite, simularVolumen, type Resultado } from "./acciones";

/**
 * Los límites del servicio gratuito, con un simulador.
 *
 * El simulador no es un adorno: `limites_volumen` NO decide sola. Dos constantes
 * del código intervienen y no se ven desde ninguna parte —la equivalencia de una
 * bolsa en metros cúbicos, y un margen de duda alrededor del límite— así que un
 * operador que ponga un límite en metros cúbicos y vea que el bot pregunta de más
 * no tendría forma de entender por qué.
 *
 * Se muestra el EFECTO en vez de exponer las constantes: lo que hace falta saber
 * es qué va a pasar con «3 bolsas», no que el factor de conversión sea 0,04.
 *
 * La unidad se elige entre bolsas y unidades, que es lo que un vecino puede
 * contar: el área pidió el 21/12/2026 que no haya nada en metros cúbicos. Si una
 * fila ya está en m³ o en kilos se sigue mostrando, para no cambiarla sin querer.
 *
 * Y las categorías son FIJAS: un CHECK de la base las limita, y agregar otra
 * necesita una migración más un cambio en el tipo del dominio y en las opciones
 * del flujo, como pasó con «otro» en la 045. Por eso no hay botón de «agregar»: fallaría con un 23514.
 */
const UNIDAD_LEGIBLE: Readonly<Record<string, string>> = {
  bolsas: "bolsas",
  unidades: "unidades (muebles y artefactos)",
  m3: "metros cúbicos",
  kg: "kilos",
};

export function Limites({
  filas,
  alGuardar,
}: {
  filas: FilaLimite[];
  alGuardar: (r: Resultado) => void;
}) {
  const [borradores, setBorradores] = useState<Record<string, Partial<FilaLimite>>>({});
  const [guardando, setGuardando] = useState<string | null>(null);

  const [categoriaPrueba, setCategoriaPrueba] = useState<FilaLimite["categoria"]>("escombros");
  const [frase, setFrase] = useState("3 bolsas");
  const [simulando, setSimulando] = useState(false);
  const [simulacion, setSimulacion] = useState<
    { resumen: string; detalle: string; tono: string } | { error: string } | null
  >(null);

  function valorDe<K extends keyof FilaLimite>(f: FilaLimite, campo: K): FilaLimite[K] {
    const b = borradores[f.categoria];
    return (b && campo in b ? (b[campo] as FilaLimite[K]) : f[campo])!;
  }

  function editar(cat: string, cambio: Partial<FilaLimite>) {
    setBorradores((b) => ({ ...b, [cat]: { ...b[cat], ...cambio } }));
  }

  async function guardar(f: FilaLimite) {
    setGuardando(f.categoria);
    const r = await guardarLimite({
      categoria: f.categoria,
      limiteValor: String(valorDe(f, "limite_valor")),
      limiteUnidad: String(valorDe(f, "limite_unidad")),
      accionAlExceder: String(valorDe(f, "accion_al_exceder")),
      textoExceso: String(valorDe(f, "texto_exceso") ?? ""),
      activo: Boolean(valorDe(f, "activo")),
    });
    alGuardar(r);
    setGuardando(null);
    if (r.ok) {
      setBorradores((b) => {
        const { [f.categoria]: _, ...resto } = b;
        return resto;
      });
    }
  }

  async function simular() {
    setSimulando(true);
    // Se le pasan los límites tal como están GUARDADOS, no los borradores: el
    // simulador tiene que decir qué hace el bot hoy, y el bot lee la base.
    const r = await simularVolumen(
      categoriaPrueba,
      frase,
      filas.map((f) => ({
        categoria: f.categoria,
        etiqueta: f.etiqueta,
        limiteValor: Number(f.limite_valor),
        limiteUnidad: f.limite_unidad as "bolsas" | "m3" | "kg" | "unidades",
        pesoMaxBolsaKg: f.peso_max_bolsa_kg,
        accionAlExceder: f.accion_al_exceder,
        textoExceso: f.texto_exceso,
        palabras: f.palabras,
        activo: f.activo,
      })),
    );
    setSimulacion(r.ok ? { resumen: r.resumen, detalle: r.detalle, tono: r.tono } : { error: r.mensaje });
    setSimulando(false);
  }

  return (
    <>
      <p className="bajada" style={{ marginTop: 16 }}>
        Hasta cuánto carga Migue solo, por categoría. Pasado el límite puede dejárselo a un asesor
        con todos los datos, tomar el pedido avisando que el retiro es parcial, o no tomarlo y
        derivar. Los escombros y la poda que están sueltos van siempre a un asesor.
      </p>

      <div className="aviso info">
        Las categorías son fijas: agregar otra necesita un cambio en la base y en el código del
        bot, no se puede desde acá.
      </div>

      {filas.map((f) => {
        const b = borradores[f.categoria];
        const cambiado = b !== undefined && Object.keys(b).length > 0;
        const activo = Boolean(valorDe(f, "activo"));
        const accion = String(valorDe(f, "accion_al_exceder"));
        const unidades = [...new Set(["bolsas", "unidades", f.limite_unidad])];

        return (
          <div
            key={f.categoria}
            className={`tarjeta regla ${activo ? "" : "de-baja"}`}
            style={{ padding: 16, marginBottom: 12 }}
          >
            <div className="regla-cabecera">
              <div>
                <div className="titulo-fila">{f.etiqueta}</div>
                <div className="sub-fila">{f.categoria}</div>
              </div>
              <label style={{ display: "flex", gap: 7, alignItems: "center", fontWeight: 400 }}>
                <input
                  type="checkbox"
                  checked={activo}
                  onChange={(e) => editar(f.categoria, { activo: e.target.checked })}
                  style={{ width: "auto" }}
                />
                <span>Activo</span>
              </label>
            </div>

            {!activo && (
              // El switch parece inocuo y no lo es: desactivar un límite no
              // relaja el flujo, lo ROMPE. `limiteDe()` devuelve null y el paso
              // aborta con «sin_limite_configurado», después de que el vecino ya
              // mandó la foto y la dirección.
              <div className="aviso mal" style={{ marginTop: 4 }}>
                Desactivar un límite no lo relaja: lo rompe. Un pedido de esta categoría se cae en
                el último paso, después de que el vecino mandó la foto y la dirección, y queda sin
                ticket. Para permitir más cantidad, subí el límite en lugar de desactivarlo.
              </div>
            )}

            <div className="regla-control">
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span className="sub-fila">Hasta</span>
                <input
                  type="text"
                  value={String(valorDe(f, "limite_valor"))}
                  onChange={(e) => editar(f.categoria, { limite_valor: e.target.value as never })}
                  style={{ maxWidth: 90 }}
                />
                <select
                  aria-label="Unidad del límite"
                  value={String(valorDe(f, "limite_unidad"))}
                  onChange={(e) => editar(f.categoria, { limite_unidad: e.target.value })}
                  style={{ width: "auto" }}
                >
                  {unidades.map((u) => (
                    <option key={u} value={u}>
                      {UNIDAD_LEGIBLE[u] ?? u}
                    </option>
                  ))}
                </select>
              </div>

              <select
                aria-label="Qué hace Migue si se pasa"
                value={accion}
                onChange={(e) =>
                  editar(f.categoria, { accion_al_exceder: e.target.value as never })
                }
                style={{ width: "auto" }}
              >
                <option value="derivar_a_asesor">Si se pasa: lo decide un asesor</option>
                <option value="parcial_con_ticket">Si se pasa: retiro parcial, con ticket</option>
                <option value="derivar_sin_ticket">Si se pasa: derivar sin tomar el pedido</option>
              </select>
            </div>

            {accion === "derivar_sin_ticket" && (
              <p className="ayuda">
                Con esta opción, y sólo con esta, Migue le muestra al vecino la lista de Puntos
                Verdes.
              </p>
            )}

            {accion === "derivar_a_asesor" ? (
              // El cuadro se esconde porque con esta acción no se usa: editarlo no
              // cambiaría nada de lo que ve el vecino.
              <p className="ayuda">
                Migue no carga el pedido: junta la foto y la dirección y lo deja en «Pedidos de
                asesor». Lo que le dice al vecino se edita en Conocimiento, en «Retiro que decide un
                asesor».
              </p>
            ) : (
              <div className="campo" style={{ marginTop: 12 }}>
                <label>Lo que Migue le dice al vecino cuando se pasa</label>
                <textarea
                  value={String(valorDe(f, "texto_exceso") ?? "")}
                  onChange={(e) => editar(f.categoria, { texto_exceso: e.target.value })}
                  style={{ minHeight: 74 }}
                />
                <p className="ayuda">
                  Se envía tal cual. Si queda vacío, Migue usa un texto genérico armado con el nombre
                  de la categoría.
                </p>
              </div>
            )}

            {cambiado && (
              <div className="acciones">
                <button
                  className="primario chico"
                  disabled={guardando === f.categoria}
                  onClick={() => void guardar(f)}
                >
                  {guardando === f.categoria ? "Guardando…" : "Guardar"}
                </button>
                <button
                  className="chico"
                  onClick={() =>
                    setBorradores((prev) => {
                      const { [f.categoria]: _, ...resto } = prev;
                      return resto;
                    })
                  }
                >
                  Deshacer
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* ---------------------------------------------------------------- */}

      <section style={{ marginTop: 28 }}>
        <h2>Probar qué haría Migue</h2>
        <p className="bajada" style={{ marginTop: 4 }}>
          Escribí una cantidad como la diría un vecino y fijate cómo la cuenta Migue. Si no la
          entiende, o si la unidad no es la del límite, prefiere repreguntar antes que equivocarse:
          eso explica por qué a veces pregunta de más, y no se ve en los números de arriba.
        </p>

        <div className="tarjeta" style={{ padding: 16 }}>
          <div className="regla-control">
            <select
              value={categoriaPrueba}
              onChange={(e) => setCategoriaPrueba(e.target.value as FilaLimite["categoria"])}
              style={{ width: "auto" }}
            >
              {filas.map((f) => (
                <option key={f.categoria} value={f.categoria}>
                  {f.etiqueta}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={frase}
              onChange={(e) => setFrase(e.target.value)}
              placeholder="3 bolsas, una heladera y un colchón…"
              style={{ maxWidth: 280 }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void simular();
              }}
            />
            <button className="primario" disabled={simulando} onClick={() => void simular()}>
              {simulando ? "Probando…" : "Probar"}
            </button>
          </div>

          <p className="ayuda">
            Se prueba contra los límites <strong>guardados</strong>, no contra lo que estés
            editando arriba: el bot lee la base.
          </p>

          {simulacion !== null &&
            ("error" in simulacion ? (
              <div className="aviso mal" style={{ marginTop: 12 }}>
                {simulacion.error}
              </div>
            ) : (
              <div style={{ marginTop: 14 }}>
                <span className={`chip ${simulacion.tono}`}>{simulacion.resumen}</span>
                <p style={{ marginTop: 8, maxWidth: "72ch", color: "var(--tinta-media)" }}>
                  {simulacion.detalle}
                </p>
              </div>
            ))}
        </div>
      </section>
    </>
  );
}
