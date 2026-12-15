"use client";

import { useEffect, useRef, useState } from "react";
import type { Conexion } from "@/lib/useChat";
import { Avatar } from "./Avatar";
import { Hoja } from "./Hoja";
import { IconoMenu } from "./Iconos";

export function Cabecera({
  conexion,
  escribiendo,
  alReiniciar,
}: {
  readonly conexion: Conexion;
  readonly escribiendo: boolean;
  readonly alReiniciar: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [info, setInfo] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const zonaMenu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const afuera = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !zonaMenu.current?.contains(e.target as Node)) {
        setMenu(false);
      }
    };
    document.addEventListener("pointerdown", afuera);
    document.addEventListener("keydown", afuera);
    return () => {
      document.removeEventListener("pointerdown", afuera);
      document.removeEventListener("keydown", afuera);
    };
  }, [menu]);

  const estado = conexion !== "en línea" ? `${conexion}…` : escribiendo ? "escribiendo…" : "en línea";
  const opcion = "block w-full px-5 py-3 text-left text-[15px] hover:bg-realce";

  return (
    <header className="relative z-20 flex shrink-0 items-center bg-barra pt-[env(safe-area-inset-top)] pr-1 pl-2 text-white shadow-md sm:pr-4 sm:pl-4">
      <button
        type="button"
        onClick={() => setInfo(true)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-2.5 text-left focus-visible:outline-white"
      >
        <Avatar lado={42} />
        <span className="min-w-0">
          <span className="block truncate text-[16.5px] leading-tight font-medium">Migue Ambiente</span>
          <span className="block truncate text-[12.5px] leading-snug text-barra-suave" role="status">
            {estado}
          </span>
        </span>
      </button>

      <div ref={zonaMenu} className="relative">
        <button
          type="button"
          aria-label="Más opciones"
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
          className="grid size-11 place-items-center rounded-full hover:bg-white/10 focus-visible:outline-white"
        >
          <IconoMenu />
        </button>
        {menu && (
          <div className="animate-entra absolute top-12 right-2 w-56 origin-top-right overflow-hidden rounded-lg bg-papel py-1.5 text-tinta shadow-xl ring-1 ring-linea">
            <button type="button" className={opcion} onClick={() => { setMenu(false); setInfo(true); }}>
              Sobre este chat
            </button>
            <button type="button" className={opcion} onClick={() => { setMenu(false); setConfirmar(true); }}>
              Empezar de nuevo
            </button>
          </div>
        )}
      </div>

      {info && (
        <Hoja titulo="Sobre este chat" alCerrar={() => setInfo(false)} className="rounded-t-2xl">
          <div className="flex flex-col items-center px-7 pt-8 pb-[max(1.75rem,env(safe-area-inset-bottom))] text-center">
            <Avatar lado={112} />
            <h2 className="mt-4 text-xl font-semibold">Migue Ambiente</h2>
            <p className="text-sm text-tenue">Asistente virtual · Municipalidad de San Miguel de Tucumán</p>
            <p className="mt-5 text-[14.5px] leading-relaxed">
              Contesta consultas de la Secretaría de Ambiente y Desarrollo Sustentable, y toma pedidos de
              retiro y reclamos de recolección.
            </p>
            <p className="mt-3 text-[13px] leading-relaxed text-tenue">
              Esta charla también queda guardada en este navegador, para que la encuentres al volver. Si la
              compu no es tuya, usá «Empezar de nuevo» antes de irte.
            </p>
            <form method="dialog" className="mt-6 w-full">
              <button className="w-full rounded-full bg-vivo py-3 font-medium text-white">Volver al chat</button>
            </form>
          </div>
        </Hoja>
      )}

      {confirmar && (
        <Hoja titulo="Empezar de nuevo" alCerrar={() => setConfirmar(false)} className="rounded-t-2xl">
          <div className="p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <h2 className="text-lg font-semibold">¿Empezar de nuevo?</h2>
            <p className="mt-2 text-[14.5px] leading-relaxed text-tenue">
              Se borra la charla de este navegador. Los pedidos y reclamos que ya hiciste siguen en pie.
            </p>
            <form method="dialog" className="mt-6 flex justify-end gap-2 text-[15px] font-medium">
              <button className="rounded-full px-5 py-2.5 text-accion hover:bg-realce">Cancelar</button>
              <button onClick={alReiniciar} className="rounded-full bg-vivo px-5 py-2.5 text-white">
                Empezar de nuevo
              </button>
            </form>
          </div>
        </Hoja>
      )}
    </header>
  );
}
