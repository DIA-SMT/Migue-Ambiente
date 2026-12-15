"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mismoDia, nombreDelDia } from "@/lib/formato";
import type { Mensaje, Opcion } from "@/lib/tipos";
import { useChat } from "@/lib/useChat";
import { Burbuja, Escribiendo } from "./Burbuja";
import { Cabecera } from "./Cabecera";
import { IconoBajar } from "./Iconos";
import { Redactor } from "./Redactor";

/** A esta distancia del final se considera que el vecino está leyendo lo último. */
const CERCA_DEL_FINAL = 120;

/**
 * El alto que deja libre el teclado.
 *
 * El iPhone no achica la página cuando aparece el teclado: la tapa, y la barra
 * para escribir queda abajo. `visualViewport` dice el alto que de verdad se ve.
 */
function useAltoVisible() {
  useEffect(() => {
    const vista = window.visualViewport;
    if (vista === null) return;
    const ajustar = () => {
      document.documentElement.style.setProperty("--alto", `${vista.height}px`);
      window.scrollTo(0, 0);
    };
    ajustar();
    vista.addEventListener("resize", ajustar);
    return () => vista.removeEventListener("resize", ajustar);
  }, []);
}

export function Chat() {
  const { mensajes, conexion, escribiendo, enviar, reintentar, reconectar, reiniciar } = useChat();
  const lienzo = useRef<HTMLDivElement>(null);
  const abajo = useRef(true);
  const alturaAnterior = useRef(0);
  const [sinLeer, setSinLeer] = useState(0);
  const [lejos, setLejos] = useState(false);
  const cantidad = useRef(0);
  useAltoVisible();

  const bajar = useCallback((suave = true) => {
    lienzo.current?.scrollTo({ top: lienzo.current.scrollHeight, behavior: suave ? "smooth" : "instant" });
  }, []);

  // Se sigue la charla sólo si el vecino estaba mirando el final o acaba de
  // escribir: si subió a releer algo, moverle la pantalla es arrancarle el dedo
  // del renglón.
  useLayoutEffect(() => {
    const nuevos = mensajes.length - cantidad.current;
    const primeraVez = cantidad.current === 0;
    cantidad.current = mensajes.length;
    if (abajo.current || mensajes.at(-1)?.de === "yo") bajar(!primeraVez);
    else if (nuevos > 0) setSinLeer((n) => n + nuevos);
  }, [mensajes, escribiendo, bajar]);

  // Con el teclado abierto cambia el alto: si estaba al final, sigue al final.
  useEffect(() => {
    const caja = lienzo.current;
    if (caja === null) return;
    const observador = new ResizeObserver(() => {
      if (abajo.current) bajar(false);
    });
    observador.observe(caja);
    return () => observador.disconnect();
  }, [bajar]);

  const elegir = useCallback(
    (opcion: Opcion, mensaje: Mensaje) =>
      enviar({ texto: opcion.etiqueta, seleccion: opcion.id, enRespuestaA: mensaje.id }),
    [enviar],
  );

  // El chat ES la página: ocupa la pestaña entera en cualquier pantalla. El dibujo
  // va en `main` y no en la lista, para que siga por detrás de la barra de escribir.
  return (
    <main className="fondo-dibujado relative flex h-[var(--alto,100dvh)] flex-col overflow-hidden bg-lienzo">
      <Cabecera conexion={conexion} escribiendo={escribiendo} alReiniciar={() => void reiniciar()} />

      <div className="relative min-h-0 flex-1">
        <div
          ref={lienzo}
          role="log"
          aria-label="Charla con Migue"
          tabIndex={0}
          onScroll={(e) => {
            const c = e.currentTarget;
            const falta = c.scrollHeight - c.scrollTop - c.clientHeight;
            // Deja de seguir la charla sólo si se movió hacia ARRIBA. Estar
            // lejos del final no alcanza: mientras la animación baja hasta un
            // mensaje largo también está lejos, y el siguiente quedaría tapado.
            if (falta < CERCA_DEL_FINAL) abajo.current = true;
            else if (c.scrollTop < alturaAnterior.current) abajo.current = false;
            alturaAnterior.current = c.scrollTop;
            setLejos(!abajo.current);
            if (abajo.current) setSinLeer(0);
          }}
          className="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain pt-3 pb-4 outline-none [mask-image:linear-gradient(to_top,transparent,#000_14px)]"
        >
          <p className="mx-auto mb-1 w-fit max-w-[min(86%,38rem)] rounded-lg bg-aviso px-3 py-1.5 text-center text-[12.3px] leading-snug text-aviso-tinta shadow-burbuja">
            Estás hablando con un asistente virtual de la Municipalidad de San Miguel de Tucumán. No
            compartas claves ni datos bancarios.
          </p>

          {mensajes.map((m, i) => {
            const anterior = mensajes[i - 1];
            const otroDia = anterior === undefined || !mismoDia(anterior.hora, m.hora);
            return (
              <Fragment key={m.id}>
                {otroDia && (
                  <p className="mx-auto mt-3 w-fit rounded-lg bg-papel px-3 py-1 text-[12.3px] text-tenue shadow-burbuja">
                    {nombreDelDia(m.hora)}
                  </p>
                )}
                <Burbuja
                  mensaje={m}
                  primero={otroDia || anterior?.de !== m.de}
                  alElegir={elegir}
                  alReintentar={reintentar}
                />
              </Fragment>
            );
          })}

          {escribiendo && <Escribiendo />}

          {/* Si hay un mensaje sin salir, el aviso ya lo tiene ése. */}
          {conexion === "sin conexión" && !mensajes.some((m) => m.estado === "fallo") && (
            <button
              type="button"
              onClick={reconectar}
              className="mx-auto mt-4 block rounded-full bg-papel px-4 py-2 text-[13.5px] font-medium text-accion shadow-burbuja"
            >
              No me pude conectar · Reintentar
            </button>
          )}
        </div>

        {lejos && (
          <button
            type="button"
            aria-label={sinLeer > 0 ? `Ir al final, ${sinLeer} sin leer` : "Ir al final"}
            onClick={() => bajar()}
            className="animate-entra absolute right-4 bottom-3 grid size-11 sm:right-6 place-items-center rounded-full bg-papel text-tenue shadow-lg"
          >
            <IconoBajar />
            {sinLeer > 0 && (
              <span className="absolute -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-vivo px-1 text-[11px] font-semibold text-white">
                {sinLeer}
              </span>
            )}
          </button>
        )}
      </div>

      <Redactor habilitado={conexion !== "conectando"} alEnviar={enviar} />
    </main>
  );
}
