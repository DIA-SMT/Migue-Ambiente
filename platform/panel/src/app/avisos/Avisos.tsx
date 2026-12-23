"use client";

/**
 * La lista de avisos sin evidencia clara, y qué hacer con cada uno.
 *
 * Los botones están en la fila y también en la ficha: el que no tiene foto se
 * descarta sin abrirlo, y el que tiene se decide mirándola.
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { comparable, type AvisoSinEvidencia } from "@/lib/tipos";
import { porQueNoAlcanza, QUIEN_LEGIBLE, textoDelAviso } from "@/lib/avisos";
import { CANAL_LEGIBLE, fechaYHora, SIN_VERIFICAR, type CanalOrden } from "@/lib/orden";
import { Direccion } from "@/componentes/Direccion";
import { pasarAReclamo, resolverAviso, type Resultado } from "./acciones";
import { FichaAviso } from "./FichaAviso";

export type Decision = "reclamo" | "descartado" | "pendiente";

export function Avisos({
  avisos,
  nombres,
}: {
  avisos: AvisoSinEvidencia[];
  /** usuario_id → nombre, resuelto en el servidor con personal_nombres(). */
  nombres: Readonly<Record<string, string>>;
}) {
  const router = useRouter();
  const [trabajando, empezar] = useTransition();
  const [filtro, setFiltro] = useState<"pendientes" | "resueltos">("pendientes");
  const [busqueda, setBusqueda] = useState("");
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);

  const pendientes = useMemo(() => avisos.filter((a) => a.estado === "pendiente"), [avisos]);
  const resueltos = useMemo(() => avisos.filter((a) => a.estado !== "pendiente"), [avisos]);
  const q = comparable(busqueda.trim());
  const visibles = (filtro === "pendientes" ? pendientes : resueltos).filter(
    (a) => q === "" || textoDelAviso(a).includes(q),
  );
  const enLaFicha = avisos.find((a) => a.id === abierto) ?? null;

  function decidir(id: string, decision: Decision) {
    empezar(async () => {
      const r = decision === "reclamo" ? await pasarAReclamo(id) : await resolverAviso(id, decision);
      setResultado(r);
      // Con error, la ficha queda abierta: lo muestra ella, que tapa la lista.
      if (r.ok) setAbierto(null);
      router.refresh();
    });
  }

  return (
    <>
      {resultado && (
        <div className={`aviso ${resultado.ok ? "ok" : "mal"}`} role="status">
          {resultado.mensaje}
        </div>
      )}

      <div className="pestanas" role="tablist">
        {(
          [
            ["pendientes", "Pendientes", pendientes.length],
            ["resueltos", "Resueltos", resueltos.length],
          ] as const
        ).map(([valor, rotulo, n]) => (
          <button
            key={valor}
            role="tab"
            aria-selected={filtro === valor}
            className={filtro === valor ? "activa" : ""}
            onClick={() => setFiltro(valor)}
          >
            {rotulo}
            <span className="cuenta">{n}</span>
          </button>
        ))}
      </div>

      <div className="filtros">
        <input
          type="search"
          className="buscador"
          placeholder="Buscar por lugar, patente o lo que contó…"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
          aria-label="Buscar en los avisos"
        />
      </div>

      {visibles.length === 0 ? (
        <div className="tarjeta vacio">
          {q !== ""
            ? `Ningún aviso coincide con «${busqueda.trim()}».`
            : filtro === "pendientes"
              ? "No hay avisos para mirar."
              : "Todavía no se resolvió ninguno."}
        </div>
      ) : (
        <div className="envoltorio-tabla tarjeta">
          <table>
            <thead>
              <tr>
                <th>Avisó</th>
                <th>Quién y qué contó</th>
                <th>Dónde</th>
                <th>Por qué está acá</th>
                <th>{filtro === "pendientes" ? "Acciones" : "Qué se hizo"}</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((a) => {
                const motivo = porQueNoAlcanza(a);
                return (
                  <tr key={a.id}>
                    <td>
                      {fechaYHora(a.avisado_en)}
                      <div className="sub-fila">{CANAL_LEGIBLE[a.canal as CanalOrden] ?? a.canal}</div>
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      <button className="enlace-tabla" onClick={() => setAbierto(a.id)} title="Ver el aviso completo">
                        {QUIEN_LEGIBLE[a.quien]}
                        {a.patente ? ` · ${a.patente}` : ""}
                      </button>
                      {a.relato && <div className="ayuda">«{a.relato}»</div>}
                    </td>
                    <td style={{ maxWidth: 220 }}>
                      {a.direccion ? <Direccion texto={a.direccion} /> : "no pudo decirlo"}
                      {a.barrio && <div className="sub-fila">{a.barrio}</div>}
                      {a.direccion_sin_verificar && <div className="sub-fila">{SIN_VERIFICAR}</div>}
                    </td>
                    <td>
                      <span className={`chip ${motivo.tono}`}>{motivo.texto}</span>
                    </td>
                    <td>
                      <Acciones aviso={a} trabajando={trabajando} alDecidir={decidir} nombres={nombres}>
                        <button className="chico" onClick={() => setAbierto(a.id)}>
                          {a.foto_ref ? "Ver la foto" : "Ver"}
                        </button>
                      </Acciones>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {enLaFicha && (
        <FichaAviso
          // Sin la clave, pasar de un aviso a otro dejaría la foto del anterior.
          key={enLaFicha.id}
          aviso={enLaFicha}
          error={resultado?.ok === false ? resultado.mensaje : null}
          alCerrar={() => {
            setAbierto(null);
            setResultado(null);
          }}
        >
          <Acciones aviso={enLaFicha} trabajando={trabajando} alDecidir={decidir} nombres={nombres} />
        </FichaAviso>
      )}
    </>
  );
}

/**
 * «Pasar a reclamo» pide confirmación y «Descartar» no: el primero crea un
 * reclamo y no se deshace, y el segundo se recupera de la otra pestaña.
 */
function Acciones({
  aviso,
  trabajando,
  alDecidir,
  nombres,
  children,
}: {
  aviso: AvisoSinEvidencia;
  trabajando: boolean;
  alDecidir: (id: string, decision: Decision) => void;
  nombres: Readonly<Record<string, string>>;
  children?: React.ReactNode;
}) {
  const [confirmando, setConfirmando] = useState(false);

  if (aviso.estado !== "pendiente") {
    const quien = (aviso.resuelto_por && nombres[aviso.resuelto_por]) || "—";
    return (
      <>
        <span className={`chip ${aviso.estado === "reclamo" ? "ok" : "pend"}`}>
          {aviso.estado === "reclamo" ? "es un reclamo" : "descartado"}
        </span>
        <div className="sub-fila">
          {quien}
          {aviso.resuelto_en ? ` · ${fechaYHora(aviso.resuelto_en)}` : ""}
          {aviso.ticket_id ? ` · código ${aviso.ticket_id.slice(0, 8)}` : ""}
        </div>
        <div className="acciones" style={{ marginTop: 6 }}>
          {children}
          {aviso.estado === "descartado" && (
            <button className="chico" disabled={trabajando} onClick={() => alDecidir(aviso.id, "pendiente")}>
              Recuperar
            </button>
          )}
        </div>
      </>
    );
  }

  return (
    <div className="acciones">
      {confirmando ? (
        <>
          <button
            className="chico primario"
            disabled={trabajando}
            onClick={() => {
              setConfirmando(false);
              alDecidir(aviso.id, "reclamo");
            }}
          >
            Sí, crear el reclamo
          </button>
          <button className="chico" onClick={() => setConfirmando(false)}>
            No
          </button>
        </>
      ) : (
        <>
          {children}
          <button className="chico" disabled={trabajando} onClick={() => setConfirmando(true)}>
            Pasar a reclamo
          </button>
          <button className="chico" disabled={trabajando} onClick={() => alDecidir(aviso.id, "descartado")}>
            Descartar
          </button>
        </>
      )}
    </div>
  );
}
