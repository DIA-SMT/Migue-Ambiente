"use client";

import { useEffect, useRef, useState } from "react";
import { prepararFoto, type FotoLista } from "@/lib/foto";
import type { Envio } from "@/lib/useChat";
import { Hoja } from "./Hoja";
import { IconoCamara, IconoCerrar, IconoClip, IconoEnviar } from "./Iconos";

const MAXIMO_TEXTO = 2000;
const botonEnviar =
  "grid size-12 shrink-0 place-items-center rounded-full bg-vivo text-white shadow-md transition-opacity disabled:opacity-45";

export function Redactor({
  habilitado,
  alEnviar,
}: {
  readonly habilitado: boolean;
  readonly alEnviar: (envio: Envio) => void;
}) {
  const [texto, setTexto] = useState("");
  const [foto, setFoto] = useState<FotoLista | null>(null);
  const [pie, setPie] = useState("");
  const [problema, setProblema] = useState<string | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const galeria = useRef<HTMLInputElement>(null);
  const camara = useRef<HTMLInputElement>(null);

  // El campo crece con lo que se escribe, hasta cinco renglones.
  useEffect(() => {
    const c = campo.current;
    if (c === null) return;
    c.style.height = "auto";
    c.style.height = `${Math.min(c.scrollHeight, 132)}px`;
  }, [texto]);

  function mandar() {
    const limpio = texto.trim();
    if (limpio === "" || !habilitado) return;
    alEnviar({ texto: limpio });
    setTexto("");
    campo.current?.focus();
  }

  async function elegir(entrada: HTMLInputElement) {
    const archivo = entrada.files?.[0];
    // Se vacía para que elegir la misma foto dos veces vuelva a avisar.
    entrada.value = "";
    if (archivo === undefined) return;
    try {
      setFoto(await prepararFoto(archivo));
      setProblema(null);
    } catch {
      setProblema("No pude abrir ese archivo. Probá con otra foto.");
    }
  }

  return (
    <footer className="relative z-10 shrink-0 px-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4 sm:pb-4">
      {problema !== null && (
        <p role="alert" className="mb-1.5 rounded-lg bg-papel px-3 py-2 text-sm text-alerta shadow-burbuja">
          {problema}
        </p>
      )}

      <form
        className="flex items-end gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          mandar();
        }}
      >
        <div className="flex min-w-0 flex-1 items-end rounded-[24px] bg-campo shadow-burbuja">
          <textarea
            ref={campo}
            rows={1}
            value={texto}
            maxLength={MAXIMO_TEXTO}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              // En la compu Enter manda; en el teléfono baja de renglón, que
              // para mandar está el botón al lado del pulgar.
              const conMouse = window.matchMedia("(pointer: fine)").matches;
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && conMouse) {
                e.preventDefault();
                mandar();
              }
            }}
            placeholder="Mensaje"
            aria-label="Escribí un mensaje"
            // 16px exactos: con menos, el iPhone hace zoom al tocar el campo.
            className="max-h-[132px] min-h-12 flex-1 resize-none bg-transparent py-3 pl-5 text-[16px] leading-6 text-tinta outline-none placeholder:text-tenue"
          />
          <button
            type="button"
            aria-label="Adjuntar una foto"
            disabled={!habilitado}
            onClick={() => galeria.current?.click()}
            className="grid h-12 w-11 shrink-0 place-items-center rounded-full text-tenue hover:text-tinta"
          >
            <IconoClip />
          </button>
          {texto === "" && (
            <button
              type="button"
              aria-label="Sacar una foto"
              disabled={!habilitado}
              onClick={() => camara.current?.click()}
              // La cámara sólo tiene sentido en un teléfono: en la compu abriría
              // el mismo selector de archivos que el clip.
              className="mr-1 hidden h-12 w-11 shrink-0 place-items-center rounded-full text-tenue hover:text-tinta pointer-coarse:grid"
            >
              <IconoCamara />
            </button>
          )}
        </div>
        <button type="submit" aria-label="Enviar" disabled={!habilitado || texto.trim() === ""} className={botonEnviar}>
          <IconoEnviar />
        </button>
        <input ref={galeria} type="file" accept="image/*" hidden onChange={(e) => void elegir(e.currentTarget)} />
        <input ref={camara} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void elegir(e.currentTarget)} />
      </form>

      {foto !== null && (
        <Hoja
          titulo="Enviar foto"
          alCerrar={() => {
            URL.revokeObjectURL(foto.vista);
            setFoto(null);
            setPie("");
          }}
          className="h-dvh max-h-none bg-[#0b141a]! text-white! sm:h-[min(720px,90dvh)] sm:max-w-xl!"
        >
          <form
            method="dialog"
            className="flex h-full flex-col"
            onSubmit={(e) => {
              if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") !== "enviar") return;
              alEnviar({ foto, ...(pie.trim() === "" ? {} : { texto: pie.trim() }) });
            }}
          >
            {/* Primero en el DOM para que Enter en el pie de foto la mande, que
                es lo que uno espera, y no la descarte. */}
            <button value="enviar" hidden aria-hidden="true" tabIndex={-1} />
            <div className="p-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
              <button value="cancelar" aria-label="Descartar la foto" className="grid size-11 place-items-center rounded-full hover:bg-white/10">
                <IconoCerrar />
              </button>
            </div>
            <div className="grid min-h-0 flex-1 place-items-center p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={foto.vista} alt="La foto elegida" className="max-h-full w-full object-contain" />
            </div>
            <div className="flex items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <input
                value={pie}
                onChange={(e) => setPie(e.target.value)}
                maxLength={MAXIMO_TEXTO}
                placeholder="Agregá un comentario"
                aria-label="Comentario de la foto"
                className="h-12 min-w-0 flex-1 rounded-full bg-white/10 px-5 text-[16px] outline-none placeholder:text-white/60"
              />
              <button value="enviar" aria-label="Enviar la foto" className={botonEnviar}>
                <IconoEnviar />
              </button>
            </div>
          </form>
        </Hoja>
      )}
    </footer>
  );
}
