"use client";

import { memo, useState } from "react";
import { hora, partirEnlaces } from "@/lib/formato";
import type { Mensaje, Opcion } from "@/lib/tipos";
import { Hoja } from "./Hoja";
import { Colita, IconoCerrar, IconoLista, IconoReloj, IconoResponder, IconoTildes, IconoUbicacion } from "./Iconos";

/** El mismo enlace que arma el bot, para que el vecino vea qué mandó. */
const mapaDe = ({ lat, lon }: { lat: number; lon: number }) =>
  `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;

/** Como en WhatsApp: hasta tres van a la vista, más de tres se abren en lista. */
const MAXIMO_BOTONES = 3;

function Sello({ mensaje, sobreFoto }: { readonly mensaje: Mensaje; readonly sobreFoto: boolean }) {
  const { estado } = mensaje;
  const rotulo =
    estado === "leido" ? "Leído" : estado === "enviado" ? "Enviado" : estado === "enviando" ? "Enviando" : null;
  return (
    <span
      className={`absolute right-[7px] bottom-[4px] flex items-center gap-1 text-[11px] leading-[15px] ${
        sobreFoto ? "rounded-full bg-black/45 px-1.5 py-px text-white" : "text-tenue"
      }`}
    >
      <time dateTime={new Date(mensaje.hora).toISOString()}>{hora(mensaje.hora)}</time>
      {rotulo !== null && (
        <span role="img" aria-label={rotulo} className={estado === "leido" ? "text-leido" : ""}>
          {estado === "enviando" ? <IconoReloj /> : <IconoTildes dobles={estado === "leido"} />}
        </span>
      )}
    </span>
  );
}

export interface PropsBurbuja {
  readonly mensaje: Mensaje;
  /** El primero de una tanda lleva la colita; los que siguen van pegados. */
  readonly primero: boolean;
  readonly alElegir: (opcion: Opcion, mensaje: Mensaje) => void;
  readonly alReintentar: (mensaje: Mensaje) => void;
}

export const Burbuja = memo(function Burbuja({ mensaje, primero, alElegir, alReintentar }: PropsBurbuja) {
  const [lista, setLista] = useState(false);
  const mia = mensaje.de === "yo";
  const opciones = mensaje.opciones ?? [];
  const soloFoto = mensaje.foto !== undefined && mensaje.texto === "";
  const accion =
    "flex min-h-11 w-full items-center justify-center gap-2 border-t border-linea px-3 py-2.5 text-[14.5px] font-medium text-accion hover:bg-realce";

  return (
    <div className={`flex px-[4.5%] sm:px-[7%] ${mia ? "justify-end" : "justify-start"} ${primero ? "mt-2.5" : "mt-[3px]"}`}>
      <div className="flex max-w-[86%] flex-col sm:max-w-[min(68%,42rem)]">
        <div
          className={`animate-entra relative rounded-[9px] text-[14.8px] leading-[1.42] shadow-burbuja ${
            mia ? "origin-bottom-right bg-mia text-tinta" : "origin-bottom-left bg-suya text-tinta"
          } ${primero ? (mia ? "rounded-tr-none" : "rounded-tl-none") : ""}`}
        >
          {primero &&
            (mia ? (
              <Colita className="-right-2 text-mia" />
            ) : (
              <Colita className="-left-2 -scale-x-100 text-suya" />
            ))}
          <span className="sr-only">{mia ? "Vos:" : "Migue:"}</span>

          <div className="relative">
            {mensaje.foto !== undefined && (
              <div className={soloFoto ? "p-[3px]" : "p-[3px] pb-0"}>
                {/* Es una miniatura en memoria: `next/image` no tiene nada que optimizar. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mensaje.foto}
                  alt="Foto que mandaste"
                  className={`max-h-80 w-full min-w-44 rounded-[7px] object-cover ${
                    mensaje.estado === "enviando" ? "opacity-60" : ""
                  }`}
                />
              </div>
            )}
            {mensaje.ubicacion !== undefined ? (
              <p className="px-[9px] pt-[6px] pb-[7px]">
                <a
                  href={mapaDe(mensaje.ubicacion)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-medium text-accion underline"
                >
                  <IconoUbicacion className="size-[18px] shrink-0" />
                  Mi ubicación
                </a>
                <span className="inline-block w-[68px]" aria-hidden="true" />
              </p>
            ) : !soloFoto && (
              <p className="px-[9px] pt-[6px] pb-[7px] break-words whitespace-pre-wrap">
                {partirEnlaces(mensaje.texto).map((t, i) =>
                  t.enlace === null ? (
                    t.texto
                  ) : (
                    <a key={i} href={t.enlace} target="_blank" rel="noopener noreferrer" className="break-all text-accion underline">
                      {t.texto}
                    </a>
                  ),
                )}
                {/* El lugar de la hora: la empuja a la línea siguiente si no entra. */}
                <span className={`inline-block ${mia ? "w-[68px]" : "w-11"}`} aria-hidden="true" />
              </p>
            )}
            <Sello mensaje={mensaje} sobreFoto={soloFoto} />
          </div>

          {opciones.length > 0 &&
            (opciones.length <= MAXIMO_BOTONES ? (
              opciones.map((o) => (
                <button key={o.id} type="button" className={`${accion} last:rounded-b-[9px]`} onClick={() => alElegir(o, mensaje)}>
                  {/* En el renglón, y no al costado: si el rótulo ocupa dos, el
                      ícono se queda con la primera palabra. */}
                  <span className="text-balance">
                    <IconoResponder className="mr-1.5 inline size-4 align-[-2px]" />
                    {o.etiqueta}
                    {o.descripcion && (
                      <span className="mt-0.5 block text-[13px] font-normal text-tenue">{o.descripcion}</span>
                    )}
                  </span>
                </button>
              ))
            ) : (
              <button type="button" className={`${accion} rounded-b-[9px]`} onClick={() => setLista(true)}>
                <IconoLista className="size-5 shrink-0" />
                Ver opciones
              </button>
            ))}
        </div>

        {mensaje.estado === "fallo" && (
          <button
            type="button"
            onClick={() => alReintentar(mensaje)}
            className="mt-1 self-end rounded-full bg-papel px-3 py-1 text-[12.5px] font-medium text-alerta shadow-burbuja"
          >
            No se envió · Tocá para reintentar
          </button>
        )}
      </div>

      {lista && (
        <Hoja titulo="Opciones" alCerrar={() => setLista(false)} className="max-h-[80dvh] rounded-t-2xl">
          <form method="dialog" className="pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="sticky top-0 flex items-center gap-2 bg-papel px-3 py-2.5">
              <button aria-label="Cerrar" className="grid size-10 place-items-center rounded-full hover:bg-realce">
                <IconoCerrar />
              </button>
              <h2 className="text-[17px] font-semibold">Elegí una opción</h2>
            </div>
            {opciones.map((o) => (
              <button
                key={o.id}
                onClick={() => alElegir(o, mensaje)}
                className="flex min-h-14 w-full items-center justify-between gap-4 border-t border-linea px-5 py-3 text-left text-[15.5px] hover:bg-realce"
              >
                <span>
                  {o.etiqueta}
                  {o.descripcion && <span className="mt-0.5 block text-[13.5px] text-tenue">{o.descripcion}</span>}
                </span>
                <span aria-hidden="true" className="size-5 shrink-0 rounded-full border-2 border-tenue/60" />
              </button>
            ))}
          </form>
        </Hoja>
      )}
    </div>
  );
});

/** Los tres puntitos. */
export function Escribiendo() {
  return (
    <div className="mt-2.5 flex px-[4.5%] sm:px-[7%]" aria-hidden="true">
      <div className="animate-entra relative rounded-[9px] rounded-tl-none bg-suya px-3.5 py-3 shadow-burbuja">
        <Colita className="-left-2 -scale-x-100 text-suya" />
        <span className="flex gap-1">
          {[0, 160, 320].map((ms) => (
            <span key={ms} className="animate-late size-[7px] rounded-full bg-tenue" style={{ animationDelay: `${ms}ms` }} />
          ))}
        </span>
      </div>
    </div>
  );
}
