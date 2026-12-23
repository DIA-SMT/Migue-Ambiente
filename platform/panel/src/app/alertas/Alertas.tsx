"use client";

/**
 * La cola de pedidos de asesor.
 *
 * Refresca sola cada 15 segundos MIENTRAS está abierta: acá «tiempo real» es
 * polling, coherente con la decisión escrita del proyecto contra Realtime
 * (worker/bucle.ts) — para contestarle a un vecino, 15 segundos de latencia
 * alcanzan y sobran, y no agregan un websocket que pueda fallar distinto. Es
 * también lo que hace que «por salir» pase solo a «entregada».
 */
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fechaLegible, type AlertaAsesor, type RespuestaAsesor } from "@/lib/tipos";
import { queQuiereRetirar, resumenDeRespuestas } from "@/lib/alertas";
import { haceCuanto } from "@/lib/metricas";
import { atenderAlerta, type Resultado } from "./acciones";
import { FichaPedido } from "./FichaPedido";

const REFRESCO_MS = 15_000;

type Filtro = "pendientes" | "todas";

export function Alertas({
  alertas,
  respuestas,
  hayRespuestas,
  nombres,
}: {
  alertas: AlertaAsesor[];
  /** De la más vieja a la más nueva. */
  respuestas: RespuestaAsesor[];
  /** false si falta la 051: la lista se ve igual, y no se puede contestar. */
  hayRespuestas: boolean;
  /** usuario_id → nombre, resuelto en el servidor con personal_nombres(). */
  nombres: Record<string, string>;
}) {
  const router = useRouter();
  const [pendiente, empezar] = useTransition();
  const [filtro, setFiltro] = useState<Filtro>("pendientes");
  const [aviso, setAviso] = useState<Resultado | null>(null);
  const [confirmandoDescarte, setConfirmandoDescarte] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [borradores, setBorradores] = useState<Record<string, string>>({});

  // `ahora` en estado y no en el render: el «hace 5 minutos» del servidor y el
  // del navegador diferirían y React avisaría de la discrepancia de hidratación.
  const [ahora, setAhora] = useState<number | null>(null);
  useEffect(() => setAhora(Date.now()), [alertas]);

  // El refresco de la página completa está bien ACÁ (la lista ES el contenido);
  // el badge de la barra hace su propio conteo sin recargar nada.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, REFRESCO_MS);
    return () => clearInterval(timer);
  }, [router]);

  const pendientes = useMemo(() => alertas.filter((a) => a.estado === "pendiente"), [alertas]);
  const visibles = filtro === "pendientes" ? pendientes : alertas;
  const respuestasDe = useMemo(() => {
    const porAlerta = new Map<string, RespuestaAsesor[]>();
    for (const r of respuestas) porAlerta.set(r.alerta_id, [...(porAlerta.get(r.alerta_id) ?? []), r]);
    return porAlerta;
  }, [respuestas]);
  // Se busca en la lista recién traída y no se guarda la fila: así la ficha
  // abierta también se entera de que la respuesta salió.
  const enLaFicha = alertas.find((a) => a.id === abierto) ?? null;

  function resolver(id: string, estado: "atendida" | "descartada" | "pendiente") {
    setConfirmandoDescarte(null);
    empezar(async () => {
      setAviso(await atenderAlerta(id, estado));
      router.refresh();
    });
  }

  return (
    <>
      {aviso && (
        <div className={`aviso ${aviso.ok ? "ok" : "mal"}`} role="status">
          {aviso.mensaje}
        </div>
      )}

      <div className="resumen">
        <div>
          <span className="n" style={{ color: pendientes.length > 0 ? "var(--alerta)" : undefined }}>
            {pendientes.length}
          </span>
          <span className="r">esperando</span>
        </div>
        <div>
          <span className="n">{alertas.length}</span>
          <span className="r">en total</span>
        </div>
      </div>

      <div className="pestanas" role="tablist">
        <button
          role="tab"
          aria-selected={filtro === "pendientes"}
          className={filtro === "pendientes" ? "activa" : ""}
          onClick={() => setFiltro("pendientes")}
        >
          Pendientes
          <span className="cuenta">{pendientes.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={filtro === "todas"}
          className={filtro === "todas" ? "activa" : ""}
          onClick={() => setFiltro("todas")}
        >
          Todas
          <span className="cuenta">{alertas.length}</span>
        </button>
      </div>

      {visibles.length === 0 ? (
        <div className="tarjeta vacio">
          {filtro === "pendientes"
            ? "Nadie está esperando un asesor en este momento."
            : "Todavía no hubo ningún pedido de asesor."}
        </div>
      ) : (
        <div className="envoltorio-tabla tarjeta">
          <table>
            <thead>
              <tr>
                <th>Vecino</th>
                <th>Qué pide</th>
                <th>Contacto</th>
                <th>Cuándo</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((a) => {
                const retiro = queQuiereRetirar(a);
                const contestada = resumenDeRespuestas(respuestasDe.get(a.id) ?? [], a.canal, ahora);
                return (
                <tr key={a.id}>
                  <td>
                    {a.nombre_usuario ?? "—"}
                    <div className="sub-fila">{a.canal}</div>
                  </td>
                  <td style={{ maxWidth: 340 }}>
                    {retiro !== null ? (
                      <>
                        <strong>{retiro}</strong>
                        {a.razon && <div className="ayuda">{a.razon}</div>}
                      </>
                    ) : (
                      (a.motivo ?? "—")
                    )}
                  </td>
                  <td>
                    {a.telefono && <div className="sub-fila">{a.telefono}</div>}
                    {a.email && <div className="sub-fila">{a.email}</div>}
                    {!a.telefono && !a.email && (
                      <span title="No dejó teléfono ni mail: se le contesta desde acá y le llega por el chat">
                        por el chat
                      </span>
                    )}
                  </td>
                  <td title={fechaLegible(a.creado_en, true)}>
                    {ahora === null ? "—" : haceCuanto(ahora - new Date(a.creado_en).getTime())}
                  </td>
                  <td>
                    {a.estado === "pendiente" ? (
                      <span className="chip alerta">esperando</span>
                    ) : a.estado === "atendida" ? (
                      <span className="chip ok" title={a.atendida_en ? fechaLegible(a.atendida_en, true) : undefined}>
                        atendida{a.atendida_por ? ` · ${nombres[a.atendida_por] ?? "—"}` : ""}
                      </span>
                    ) : (
                      <span className="chip pend">descartada</span>
                    )}
                    {contestada && (
                      <div style={{ marginTop: 5 }}>
                        <span className={`chip ${contestada.tono}`} title={contestada.detalle ?? undefined}>
                          {contestada.etiqueta}
                        </span>
                      </div>
                    )}
                    {a.notas && <div className="sub-fila">{a.notas}</div>}
                  </td>
                  <td>
                    {/* `.acciones` los separa y los alinea. «Ver conversación»
                        está en la ficha: cuatro botones por fila no entran. */}
                    <div className="acciones">
                      <button className="boton chico primario" onClick={() => setAbierto(a.id)}>
                        {a.estado === "pendiente" ? "Ver y responder" : "Ver"}
                      </button>
                      {a.estado === "pendiente" ? (
                        confirmandoDescarte === a.id ? (
                          <>
                            <button
                              className="boton chico peligro"
                              disabled={pendiente}
                              onClick={() => resolver(a.id, "descartada")}
                            >
                              Sí, descartar
                            </button>
                            <button
                              className="boton chico"
                              onClick={() => setConfirmandoDescarte(null)}
                            >
                              No
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="boton chico"
                              disabled={pendiente}
                              onClick={() => resolver(a.id, "atendida")}
                            >
                              Marcar atendida
                            </button>
                            <button
                              className="boton chico"
                              disabled={pendiente}
                              onClick={() => setConfirmandoDescarte(a.id)}
                            >
                              Descartar
                            </button>
                          </>
                        )
                      ) : (
                        <button
                          className="boton chico"
                          disabled={pendiente}
                          onClick={() => resolver(a.id, "pendiente")}
                        >
                          Reabrir
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {enLaFicha && (
        <FichaPedido
          // Sin la clave, pasar de un pedido a otro dejaría el error del anterior.
          key={enLaFicha.id}
          alerta={enLaFicha}
          respuestas={respuestasDe.get(enLaFicha.id) ?? []}
          hayRespuestas={hayRespuestas}
          nombres={nombres}
          ahora={ahora}
          borrador={borradores[enLaFicha.id] ?? ""}
          alEscribir={(texto) => setBorradores((b) => ({ ...b, [enLaFicha.id]: texto }))}
          alResponder={(r) => {
            setAviso(r);
            router.refresh();
          }}
          alCerrar={() => setAbierto(null)}
        />
      )}
    </>
  );
}
