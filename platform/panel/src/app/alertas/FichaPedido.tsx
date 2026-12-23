"use client";

/**
 * La ficha de un pedido de asesor: todo lo que Migue juntó, y dónde contestar.
 *
 * Está en un cajón y no en la fila porque un retiro trae foto, dirección y
 * cantidad, y quien decide necesita verlo junto a lo que va a escribir.
 *
 * Contestar NO cierra el pedido: son dos cosas distintas. Se puede pedir un dato
 * y seguir esperando, o resolverlo por teléfono sin escribir nada.
 */
import { useState } from "react";
import Link from "next/link";
import { fechaLegible, type AlertaAsesor, type RespuestaAsesor } from "@/lib/tipos";
import {
  cantidadDelPedido,
  comoLeLlega,
  entregaLegible,
  LARGO_MAXIMO_RESPUESTA,
  porQueNoSePuedeResponder,
} from "@/lib/alertas";
import { RESIDUO_LEGIBLE, SIN_VERIFICAR } from "@/lib/orden";
import { Direccion } from "@/componentes/Direccion";
import { FotoDelVecino } from "@/componentes/FotoDelVecino";
import { responderAlerta, type Resultado } from "./acciones";

/** Un dato de la ficha. Se omite si no hay: una fila vacía es ruido. */
function Dato({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </>
  );
}

export function FichaPedido({
  alerta: a,
  respuestas,
  hayRespuestas,
  nombres,
  ahora,
  borrador,
  alEscribir,
  alResponder,
  alCerrar,
}: {
  alerta: AlertaAsesor;
  respuestas: readonly RespuestaAsesor[];
  /** false si la base todavía no tiene la 051: se puede leer, no contestar. */
  hayRespuestas: boolean;
  nombres: Readonly<Record<string, string>>;
  ahora: number | null;
  /** Lo guarda la lista: cerrar la ficha para mirar otra no borra lo escrito. */
  borrador: string;
  alEscribir: (texto: string) => void;
  alResponder: (r: Resultado) => void;
  alCerrar: () => void;
}) {
  const [mandando, setMandando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const esRetiro = a.origen === "retiro";
  const impedimento = porQueNoSePuedeResponder(a, hayRespuestas);

  async function mandar(texto: string, esElBorrador: boolean) {
    setMandando(true);
    setError(null);
    const r = await responderAlerta(a.id, texto);
    setMandando(false);
    if (!r.ok) {
      // Acá y no en la lista, que queda tapada por el cajón.
      setError(r.mensaje);
      return;
    }
    if (esElBorrador) alEscribir("");
    alResponder(r);
  }

  return (
    <>
      <div className="velo" onClick={alCerrar} aria-hidden="true" />
      <aside className="cajon" role="dialog" aria-modal="true" aria-label="Pedido de asesor">
        <div className="cajon-cabecera">
          <div>
            <h2>{esRetiro ? "Retiro para decidir" : "Pedido de hablar con alguien"}</h2>
            <div className="sub-fila">{fechaLegible(a.creado_en, true)}</div>
          </div>
          <button className="chico" onClick={alCerrar}>
            Cerrar
          </button>
        </div>

        <div className="cajon-cuerpo">
          {a.razon && (
            <div className="aviso atencion">
              <strong>Por qué llegó acá:</strong> {a.razon}
            </div>
          )}

          <dl className="ficha">
            {esRetiro && (
              <>
                <Dato rotulo="Tipo de residuo">
                  {a.tipo_residuo ? (RESIDUO_LEGIBLE[a.tipo_residuo] ?? a.tipo_residuo) : null}
                </Dato>
                <Dato rotulo="Cómo está">{a.presentacion ?? null}</Dato>
                <Dato rotulo="Cantidad">{cantidadDelPedido(a)}</Dato>
                <Dato rotulo="Dirección">
                  {a.direccion ? (
                    <>
                      <Direccion texto={a.direccion} />
                      {a.direccion_sin_verificar && <span className="chip alerta">{SIN_VERIFICAR}</span>}
                    </>
                  ) : null}
                </Dato>
                <Dato rotulo="Zona">{a.zona ?? null}</Dato>
                <Dato rotulo="Barrio">{a.barrio ?? null}</Dato>
                <Dato rotulo="Distrito">{a.distrito ? `Distrito ${a.distrito}` : null}</Dato>
              </>
            )}
            <Dato rotulo="Lo que escribió">{a.motivo}</Dato>
            <Dato rotulo="Vecino">{a.nombre_usuario}</Dato>
            <Dato rotulo="Canal">{a.canal}</Dato>
            <Dato rotulo="Teléfono">{a.telefono}</Dato>
            <Dato rotulo="Mail">{a.email ? <a href={`mailto:${a.email}`}>{a.email}</a> : null}</Dato>
          </dl>

          {a.conversacion_id && (
            <p style={{ marginTop: 14 }}>
              <Link className="boton chico" href={`/interacciones?abrir=${a.conversacion_id}`}>
                Ver conversación
              </Link>
            </p>
          )}

          {esRetiro && (
            <>
              <h3 style={{ marginTop: 22 }}>Foto</h3>
              {a.foto_detalle && (
                <p className="ayuda">Lo que vio el modelo: «{a.foto_detalle}». Es una estimación.</p>
              )}
              <FotoDelVecino ruta={a.foto_url} referencia={a.foto_ref} />
            </>
          )}

          <h3 style={{ marginTop: 22 }}>Respuesta</h3>
          {respuestas.map((r) => {
            const e = entregaLegible(r, a.canal, ahora);
            return (
              <div key={r.id} className="respuesta-asesor">
                <p>{r.texto}</p>
                <div className="acciones">
                  <span className={`chip ${e.tono}`}>{e.etiqueta}</span>
                  <span className="sub-fila">
                    {(r.escrita_por && nombres[r.escrita_por]) || "—"} · {fechaLegible(r.creada_en, true)}
                  </span>
                  {r.entrega === "fallida" && impedimento === null && (
                    <button className="chico" disabled={mandando} onClick={() => void mandar(r.texto, false)}>
                      Volver a mandar
                    </button>
                  )}
                </div>
                {e.detalle && <p className="ayuda">{e.detalle}</p>}
              </div>
            );
          })}

          {impedimento !== null ? (
            <p className="ayuda">{impedimento}</p>
          ) : (
            <>
              <label htmlFor="respuesta-al-vecino">Escribile al vecino</label>
              <textarea
                id="respuesta-al-vecino"
                value={borrador}
                maxLength={LARGO_MAXIMO_RESPUESTA}
                onChange={(e) => alEscribir(e.target.value)}
                placeholder="Por ejemplo: pasamos el martes a la mañana, dejalo en la vereda a partir de las 8."
              />
              <p className="ayuda">
                {comoLeLlega(a.canal)} Si te contesta, le responde Migue: lo que diga queda en su
                conversación.
              </p>
              {error !== null && (
                <div className="aviso mal" role="alert" style={{ marginTop: 10 }}>
                  {error}
                </div>
              )}
              <button
                className="primario"
                style={{ marginTop: 8 }}
                disabled={mandando || borrador.trim() === ""}
                onClick={() => void mandar(borrador, true)}
              >
                {mandando ? "Mandando…" : "Mandar respuesta"}
              </button>
            </>
          )}
        </div>
      </aside>
    </>
  );
}
