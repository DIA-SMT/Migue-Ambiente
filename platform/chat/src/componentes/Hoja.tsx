"use client";

import { useEffect, useRef } from "react";

/**
 * La hoja que sube desde abajo: en la compu, una ventana al medio.
 *
 * Es un `<dialog>` de verdad y no un `div` flotante: el foco atrapado, el Escape
 * y que el lector de pantalla ignore lo de atrás los resuelve el navegador.
 */
export function Hoja({
  titulo,
  alCerrar,
  className = "",
  children,
}: {
  readonly titulo: string;
  readonly alCerrar: () => void;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  const hoja = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = hoja.current;
    if (d !== null && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={hoja}
      aria-label={titulo}
      onClose={alCerrar}
      onClick={(e) => {
        // Tocar afuera cierra. «Afuera» es el propio dialog: el contenido tapa
        // todo lo demás.
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className={`animate-sube m-0 mt-auto w-full max-w-none bg-papel p-0 text-tinta sm:m-auto sm:max-w-md sm:rounded-2xl ${className}`}
    >
      {children}
    </dialog>
  );
}
