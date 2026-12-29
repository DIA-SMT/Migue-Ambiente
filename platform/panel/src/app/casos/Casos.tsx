"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  datosFaltantes,
  comparable,
  esEstadoConocido,
  estaCerrado,
  ESTADOS_PROGRAMA,
  ESTADOS_TICKET,
  fechaLegible,
  situacionSla,
  textoDelCaso,
  veredictoDeFoto,
  type SolicitudPrograma,
  type Ticket,
} from "@/lib/tipos";
import {
  diaCorto,
  direccionCorregida,
  nombreDeZona,
  SIN_VERIFICAR,
  SIN_ZONA,
  TIPO_RETIRO,
} from "@/lib/orden";
import { cambiarEstado, type Resultado } from "./acciones";
import { FichaCaso } from "./FichaCaso";
import { Direccion } from "@/componentes/Direccion";

type Filtro = "abiertos" | "vencidos" | "todos";

export function Casos({
  tickets,
  solicitudes,
}: {
  tickets: Ticket[];
  solicitudes: SolicitudPrograma[];
}) {
  const router = useRouter();
  const [pendiente, empezar] = useTransition();
  const [pestana, setPestana] = useState<"tickets" | "programas">("tickets");
  const [filtro, setFiltro] = useState<Filtro>("abiertos");
  const [busqueda, setBusqueda] = useState("");
  // "" es todas. Las zonas salen de los casos mismos y no de Reglas: así un
  // caso con una zona que después se renombró también se puede filtrar.
  const [zona, setZona] = useState("");
  const [aviso, setAviso] = useState<Resultado | null>(null);
  const [abierto, setAbierto] = useState<Ticket | SolicitudPrograma | null>(null);

  // `ahora` en estado y no leído en el render: el servidor y el navegador
  // calcularían distinto el vencimiento y React avisaría de una discrepancia de
  // hidratación.
  const [ahora, setAhora] = useState<number | null>(null);
  useEffect(() => setAhora(Date.now()), [tickets]);

  const ordenados = useMemo(() => {
    if (ahora === null) return tickets;
    return [...tickets].sort((a, b) => {
      const ua = situacionSla(a, ahora).urgencia;
      const ub = situacionSla(b, ahora).urgencia;
      if (ua !== ub) return ua - ub;
      // A igual urgencia, el más viejo primero: lleva más tiempo esperando.
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }, [tickets, ahora]);

  const visibles = useMemo(() => {
    const q = comparable(busqueda.trim());

    // La búsqueda se aplica DESPUÉS del filtro de estado y no en su lugar: si
    // alguien busca una dirección mientras mira «Vencidos», espera que le
    // muestre los vencidos de esa dirección, no todos los de esa dirección.
    const porEstado =
      filtro === "todos"
        ? ordenados
        : filtro === "vencidos"
          ? ordenados.filter(
              (t) => !estaCerrado(t) && situacionSla(t, ahora ?? Date.now()).urgencia === 0,
            )
          : ordenados.filter((t) => !estaCerrado(t));

    // La zona recorta igual que la búsqueda: sobre lo que ya filtró el estado.
    const porZona =
      zona === ""
        ? porEstado
        : zona === SIN_ZONA
          ? porEstado.filter((t) => !t.zone)
          : porEstado.filter((t) => t.zone === zona);

    if (q === "") return porZona;
    return porZona.filter((t) => textoDelCaso(t).includes(q));
  }, [ordenados, filtro, ahora, busqueda, zona]);

  const zonas = useMemo(
    () => [...new Set(tickets.map((t) => t.zone).filter((z): z is string => !!z))].sort(),
    [tickets],
  );

  const abiertos = tickets.filter((t) => !estaCerrado(t)).length;
  const vencidos =
    ahora === null
      ? 0
      : tickets.filter((t) => !estaCerrado(t) && situacionSla(t, ahora).urgencia === 0).length;
  const programasAbiertos = solicitudes.filter((s) => !estaCerrado(s)).length;

  function mover(tabla: "tickets" | "program_requests", id: string, estado: string) {
    empezar(async () => {
      setAviso(await cambiarEstado(tabla, id, estado));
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
          <span className="n">{abiertos}</span>
          <span className="r">abiertos</span>
        </div>
        <div>
          <span className="n" style={{ color: vencidos > 0 ? "var(--alerta)" : undefined }}>
            {ahora === null ? "—" : vencidos}
          </span>
          <span className="r">con el plazo vencido</span>
        </div>
        <div>
          <span className="n">{programasAbiertos}</span>
          <span className="r">solicitudes de programas</span>
        </div>
      </div>

      <div className="pestanas" role="tablist">
        <button
          role="tab"
          aria-selected={pestana === "tickets"}
          className={pestana === "tickets" ? "activa" : ""}
          onClick={() => setPestana("tickets")}
        >
          Retiros y reclamos
          <span className="cuenta">{tickets.length}</span>
        </button>
        <button
          role="tab"
          aria-selected={pestana === "programas"}
          className={pestana === "programas" ? "activa" : ""}
          onClick={() => setPestana("programas")}
        >
          Programas
          <span className="cuenta">{solicitudes.length}</span>
        </button>
      </div>

      {pestana === "tickets" ? (
        <>
          <div className="filtros">
            {(
              [
                ["abiertos", `Abiertos (${abiertos})`],
                ["vencidos", `Vencidos (${ahora === null ? "—" : vencidos})`],
                ["todos", `Todos (${tickets.length})`],
              ] as const
            ).map(([valor, texto]) => (
              <button
                key={valor}
                className={filtro === valor ? "primario chico" : "chico"}
                onClick={() => setFiltro(valor)}
              >
                {texto}
              </button>
            ))}

            <select
              value={zona}
              onChange={(e) => setZona(e.target.value)}
              aria-label="Filtrar por zona"
            >
              <option value="">Todas las zonas</option>
              {zonas.map((z) => (
                <option key={z} value={z}>
                  {nombreDeZona(z)}
                </option>
              ))}
              <option value={SIN_ZONA}>Sin zona</option>
            </select>

            {/* Para armar la orden de un día con todos sus retiros, no sólo los
                200 últimos que trae esta pantalla. */}
            <Link href="/orden" className="boton">
              Orden del día →
            </Link>

            {/* El buscador va JUNTO a los filtros de estado y no arriba: los dos
                recortan la misma lista, y separarlos hacía pensar que uno
                reemplazaba al otro. */}
            <input
              type="search"
              className="buscador"
              placeholder="Buscar por dirección, vecino o tipo de caso…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              aria-label="Buscar en los casos"
              style={{ marginLeft: "auto" }}
            />
          </div>

          {visibles.length === 0 ? (
            <div className="tarjeta vacio">
              {/* Que no diga «no hay casos abiertos» cuando en realidad hay
                  veinte y ninguno coincide con lo que se buscó: son dos
                  situaciones distintas y se arreglan de manera distinta. */}
              {busqueda.trim() !== ""
                ? `Ningún caso coincide con «${busqueda.trim()}».`
                : zona !== ""
                  ? "Ningún caso de esa zona con este filtro."
                : filtro === "vencidos"
                  ? "Nada vencido. Buena señal."
                  : filtro === "abiertos"
                    ? "No hay casos abiertos."
                    : "Todavía no hay pedidos ni reclamos."}
            </div>
          ) : (
            <div className="envoltorio-tabla tarjeta">
              <table>
                <thead>
                  <tr>
                    <th>Plazo</th>
                    <th>Caso</th>
                    <th>Dirección</th>
                    <th>Estado</th>
                    <th>Entró</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((t) => {
                    const s = situacionSla(t, ahora ?? new Date(t.created_at).getTime());
                    const faltan = datosFaltantes(t);
                    return (
                      <tr key={t.id}>
                        <td>
                          <span className={`chip ${s.tono}`}>{s.etiqueta}</span>
                        </td>
                        <td>
                          <button
                            className="enlace-tabla"
                            onClick={() => setAbierto(t)}
                            title="Ver la ficha completa"
                          >
                            {t.ticket_type}
                          </button>
                          <div className="sub-fila">
                            {[t.waste_type, t.quantity].filter(Boolean).join(" · ") || "—"}
                          </div>
                          {t.exceeds_limit && (
                            <span className="chip curso" style={{ marginTop: 4 }}>
                              excede el límite
                            </span>
                          )}
                          {/* Sólo los veredictos problemáticos: en la lista, un
                              chip por foto verificada sería ruido; el detalle
                              completo vive en la ficha. */}
                          {(t.photo_verdict === "no_corresponde" || t.photo_verdict === "dudosa") && (
                            <span
                              className={`chip ${veredictoDeFoto(t)!.tono}`}
                              style={{ marginTop: 4 }}
                              title={t.photo_detail ?? undefined}
                            >
                              {veredictoDeFoto(t)!.etiqueta}
                            </span>
                          )}
                          {/* La foto no coincide con lo declarado (049): se
                              marca, no se rechaza. El motivo va en el título y
                              completo en la ficha. */}
                          {t.photo_mismatch && (
                            <span className="chip alerta" style={{ marginTop: 4 }} title={t.photo_mismatch}>
                              la foto no coincide
                            </span>
                          )}
                          {faltan.length > 0 && (
                            <div className="detalle-problema">Falta: {faltan.join(", ")}</div>
                          )}
                        </td>
                        <td style={{ maxWidth: 220 }}>
                          <Direccion texto={t.address} />
                          {/* La zona y el día de la orden, que antes se veían
                              sólo abriendo la ficha. «sin zona» sólo en los
                              retiros: son los que necesitan una zona para
                              entrar en una orden; un reclamo sin zona es
                              normal. */}
                          {t.zone ? (
                            <div className="sub-fila">
                              {nombreDeZona(t.zone)}
                              {t.pickup_date ? ` · orden del ${diaCorto(t.pickup_date)}` : ""}
                            </div>
                          ) : t.ticket_type === TIPO_RETIRO && !estaCerrado(t) ? (
                            <div className="sub-fila">sin zona</div>
                          ) : null}
                          {/* Las dos dicen que la dirección hay que mirarla
                              antes de salir (052). Cerrado el caso ya no son
                              tarea, y quedan en la ficha. */}
                          {t.address_unverified && !estaCerrado(t) && (
                            <span className="chip alerta" style={{ marginTop: 4 }}>
                              {SIN_VERIFICAR}
                            </span>
                          )}
                          {direccionCorregida(t) && !estaCerrado(t) && (
                            <span
                              className="chip curso"
                              style={{ marginTop: 4 }}
                              title={`Antes: ${direccionCorregida(t)!.antes}`}
                            >
                              dirección corregida
                            </span>
                          )}
                        </td>
                        <td>
                          <span className={esEstadoConocido(t.status) ? "chip ok" : "chip pend"}>
                            {t.status}
                          </span>
                          {!esEstadoConocido(t.status) && (
                            // Un estado que el panel no ofrece en el
                            // desplegable. Se muestra igual —esconderlo dejaría
                            // un caso invisible— pero marcado, porque no salió
                            // de acá.
                            <div className="sub-fila" style={{ marginTop: 3 }}>
                              estado cargado por fuera del panel
                            </div>
                          )}
                        </td>
                        <td>{fechaLegible(t.created_at)}</td>
                        <td>
                          <div className="acciones">
                            <select
                              value=""
                              disabled={pendiente}
                              onChange={(e) => {
                                if (e.target.value) mover("tickets", t.id, e.target.value);
                              }}
                              className="chico"
                              aria-label="Mover a"
                            >
                              <option value="">Mover a…</option>
                              {ESTADOS_TICKET.filter((x) => x !== t.status).map((x) => (
                                <option key={x} value={x}>
                                  {x}
                                </option>
                              ))}
                            </select>
                            <button className="chico" onClick={() => setAbierto(t)}>
                              Abrir
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div style={{ marginTop: 16 }}>
          {solicitudes.length === 0 ? (
            <div className="tarjeta vacio">Todavía no hay solicitudes de programas.</div>
          ) : (
            <div className="envoltorio-tabla tarjeta">
              <table>
                <thead>
                  <tr>
                    <th>Programa</th>
                    <th>Institución</th>
                    <th>Contacto</th>
                    <th>Estado</th>
                    <th>Entró</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {solicitudes.map((s) => (
                    <tr key={s.id} className={estaCerrado(s) ? "de-baja" : undefined}>
                      <td>
                        <button className="enlace-tabla" onClick={() => setAbierto(s)}>
                          {s.program_type.toUpperCase()}
                        </button>
                        {s.student_count !== null && (
                          <div className="sub-fila">{s.student_count} personas</div>
                        )}
                      </td>
                      <td style={{ maxWidth: 220 }}>
                        {s.institution_name ?? "—"}
                        {s.address && (
                          <div className="sub-fila">
                            <Direccion texto={s.address} />
                          </div>
                        )}
                        {s.address_unverified && !estaCerrado(s) && (
                          <span className="chip alerta" style={{ marginTop: 4 }}>
                            {SIN_VERIFICAR}
                          </span>
                        )}
                      </td>
                      <td>
                        {s.responsible_person ?? "—"}
                        {s.contact_phone && <div className="sub-fila">{s.contact_phone}</div>}
                      </td>
                      <td>
                        <span className="chip ok">{s.status}</span>
                      </td>
                      <td>{fechaLegible(s.created_at)}</td>
                      <td>
                        <div className="acciones">
                          <select
                            value=""
                            disabled={pendiente}
                            onChange={(e) => {
                              if (e.target.value) mover("program_requests", s.id, e.target.value);
                            }}
                            className="chico"
                            aria-label="Mover a"
                          >
                            <option value="">Mover a…</option>
                            {ESTADOS_PROGRAMA.filter((x) => x !== s.status).map((x) => (
                              <option key={x} value={x}>
                                {x}
                              </option>
                            ))}
                          </select>
                          <button className="chico" onClick={() => setAbierto(s)}>
                            Abrir
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {abierto && (
        <FichaCaso
          caso={abierto}
          alCerrar={() => setAbierto(null)}
          alCambiar={(r) => {
            setAviso(r);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
