"use client";

/**
 * Un aviso sin evidencia clara, completo: la foto grande, y qué hacer con él.
 *
 * Lo que dijo el modelo va al lado de la foto y marcado como estimación: esta
 * pantalla existe para los casos en que se equivocó.
 */
import Link from "next/link";
import type { AvisoSinEvidencia } from "@/lib/tipos";
import { porQueNoAlcanza, QUIEN_LEGIBLE } from "@/lib/avisos";
import { CANAL_LEGIBLE, fechaYHora, SIN_VERIFICAR, type CanalOrden } from "@/lib/orden";
import { Dato } from "@/componentes/Dato";
import { Direccion } from "@/componentes/Direccion";
import { FotoDelVecino } from "@/componentes/FotoDelVecino";

export function FichaAviso({
  aviso: a,
  error,
  alCerrar,
  children,
}: {
  aviso: AvisoSinEvidencia;
  /** El último intento falló: se muestra acá, porque la lista queda tapada. */
  error: string | null;
  alCerrar: () => void;
  /** Los botones. */
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="velo" onClick={alCerrar} aria-hidden="true" />
      <aside className="cajon" role="dialog" aria-modal="true" aria-label="Aviso sin evidencia clara">
        <div className="cajon-cabecera">
          <div>
            <h2>{QUIEN_LEGIBLE[a.quien]} tirando basura</h2>
            <div className="sub-fila">{fechaYHora(a.avisado_en)}</div>
          </div>
          <button className="chico" onClick={alCerrar}>
            Cerrar
          </button>
        </div>

        <div className="cajon-cuerpo">
          <div className="aviso atencion">
            <strong>Por qué no es un reclamo:</strong> {porQueNoAlcanza(a).texto}.
          </div>

          <dl className="ficha">
            <Dato rotulo="Lo que contó">{a.relato}</Dato>
            <Dato rotulo="Patente">{a.patente}</Dato>
            <Dato rotulo="Dónde">
              {a.direccion ? (
                <>
                  <Direccion texto={a.direccion} />
                  {a.direccion_sin_verificar && <span className="chip alerta">{SIN_VERIFICAR}</span>}
                </>
              ) : (
                "no pudo decirlo"
              )}
            </Dato>
            <Dato rotulo="Sobre el lugar">{a.nota}</Dato>
            <Dato rotulo="Zona">{a.zona}</Dato>
            <Dato rotulo="Barrio">{a.barrio}</Dato>
            <Dato rotulo="Distrito">{a.distrito ? `Distrito ${a.distrito}` : null}</Dato>
            <Dato rotulo={a.foto_ref ? "Mandó la foto" : "Avisó"}>{fechaYHora(a.avisado_en)}</Dato>
            <Dato rotulo="Vecino">{a.nombre_usuario}</Dato>
            <Dato rotulo="Canal">{CANAL_LEGIBLE[a.canal as CanalOrden] ?? a.canal}</Dato>
          </dl>
          <p className="ayuda">
            Es la hora en que lo mandó, no la del hecho: si la foto es vieja, no se sabe. Si contó
            cuándo pasó, está en lo que contó.
          </p>

          {a.conversacion_id && (
            <p style={{ marginTop: 14 }}>
              <Link className="boton chico" href={`/interacciones?abrir=${a.conversacion_id}`}>
                Ver conversación
              </Link>
            </p>
          )}

          <h3 style={{ marginTop: 22 }}>Foto</h3>
          {a.foto_detalle && (
            <p className="ayuda">Lo que vio el modelo: «{a.foto_detalle}». Es una estimación.</p>
          )}
          <FotoDelVecino ruta={a.foto_url} referencia={a.foto_ref} />

          <h3 style={{ marginTop: 22 }}>Qué hacer</h3>
          {error !== null && (
            <div className="aviso mal" role="alert">
              {error}
            </div>
          )}
          {children}
        </div>
      </aside>
    </>
  );
}
