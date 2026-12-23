"use client";

/** El estado de la charla: qué se ve, qué está saliendo y qué contestó Migue. */
import { useCallback, useEffect, useRef, useState } from "react";
import { abrirSesion, mandarMensaje, pedirNovedades, Rechazo, subirFoto } from "./api";
import type { FotoLista } from "./foto";
import { guardarHistorial, leerHistorial } from "./historial";
import type { Mensaje, MensajeDelBot, Ubicacion } from "./tipos";

export type Conexion = "conectando" | "en línea" | "sin conexión";

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Cada cuánto se pregunta si Migue dijo algo por su cuenta (la encuesta, la respuesta de un asesor). */
const CADA_NOVEDAD_MS = 30_000;
/** Y hasta cuándo: pasado esto, sólo al volver a mirar la página. */
const VENTANA_NOVEDADES_MS = 10 * 60_000;

export interface Envio {
  readonly texto?: string;
  readonly seleccion?: string;
  readonly enRespuestaA?: string;
  readonly foto?: FotoLista;
  readonly ubicacion?: Ubicacion;
}

export function useChat() {
  const [mensajes, setMensajes] = useState<readonly Mensaje[]>([]);
  const [conexion, setConexion] = useState<Conexion>("conectando");
  /** Cuántos turnos está contestando Migue. Más de uno si el vecino se apuró. */
  const [enCurso, setEnCurso] = useState(0);
  const [mostrando, setMostrando] = useState(false);

  // Las fotos enteras de lo que todavía no llegó, por si hay que reintentar.
  const archivos = useRef(new Map<string, Blob>());
  // Lo que Migue dice se muestra de a uno y en orden, aunque lleguen dos
  // respuestas juntas.
  const fila = useRef<Promise<void>>(Promise.resolve());
  // Sube con cada charla nueva: lo que quedó en camino de la anterior se tira.
  const charla = useRef(0);
  const cargado = useRef(false);
  const ultimaActividad = useRef(0);

  useEffect(() => {
    if (cargado.current) guardarHistorial(mensajes);
  }, [mensajes]);

  const cambiar = useCallback((id: string, cambios: Partial<Mensaje>) => {
    setMensajes((todos) => todos.map((m) => (m.id === id ? { ...m, ...cambios } : m)));
  }, []);

  const mostrar = useCallback((nuevos: readonly MensajeDelBot[]) => {
    const deCual = charla.current;
    fila.current = fila.current.then(async () => {
      for (const [i, nuevo] of nuevos.entries()) {
        if (i > 0) {
          setMostrando(true);
          // Una pausa corta, proporcional a lo que hay para leer.
          await esperar(Math.min(1100, 350 + nuevo.texto.length * 5));
          setMostrando(false);
        }
        if (charla.current !== deCual) return;
        ultimaActividad.current = Date.now();
        setMensajes((todos) => [
          ...todos,
          { id: nuevo.id, de: "migue", texto: nuevo.texto, hora: Date.now(), opciones: nuevo.opciones },
        ]);
      }
    });
    return fila.current;
  }, []);

  /** Pregunta si Migue dijo algo mientras la página no miraba, y lo muestra. */
  const mirar = useCallback(async () => {
    if (!cargado.current || document.hidden) return;
    try {
      const { mensajes: nuevos } = await pedirNovedades();
      setConexion("en línea");
      if (nuevos.length > 0) void mostrar(nuevos);
    } catch {
      /* El aviso de «sin conexión» lo da un mensaje que no sale, no esto. */
    }
  }, [mostrar]);

  // -------------------------------------------------------------------------
  // Abrir
  // -------------------------------------------------------------------------
  const abrir = useCallback(
    async (reiniciar = false) => {
      const url = new URL(window.location.href);
      const enlace = url.searchParams.get("c");
      try {
        const { nueva, saludo } = await abrirSesion({ enlace, reiniciar });

        // El código ya cumplió. Sacarlo de la barra evita que quede en el
        // historial o que se copie al compartir la página.
        if (enlace !== null) {
          url.searchParams.delete("c");
          window.history.replaceState(null, "", url);
        }

        if (!cargado.current || reiniciar) {
          const previos = nueva ? [] : leerHistorial();
          charla.current += 1;
          archivos.current.clear();
          cargado.current = true;
          setMensajes(previos);
          if (previos.length === 0) void mostrar(saludo);
          // Quien vuelve días después abre la página de cero, y no hay ningún
          // «volver a mirar la pestaña» que pregunte por él. Es justo el que
          // espera la respuesta de un asesor.
          if (!nueva) void mirar();
        }
        setConexion("en línea");
        return true;
      } catch {
        setConexion("sin conexión");
        return false;
      }
    },
    [mirar, mostrar],
  );

  const yaAbrio = useRef(false);
  useEffect(() => {
    // React monta dos veces en desarrollo, y acá abrir dos veces son dos charlas.
    if (yaAbrio.current) return;
    yaAbrio.current = true;
    void abrir();
  }, [abrir]);

  // -------------------------------------------------------------------------
  // Mandar
  // -------------------------------------------------------------------------
  const entregar = useCallback(
    async (mensaje: Mensaje) => {
      const deCual = charla.current;
      let { fotoSubida } = mensaje;
      let contando = false;

      for (let intento = 0; ; intento++) {
        try {
          if (mensaje.foto !== undefined && fotoSubida === undefined) {
            const archivo = archivos.current.get(mensaje.id);
            if (archivo === undefined) throw new Rechazo(410, "la foto ya no está");
            fotoSubida = (await subirFoto(archivo)).referencia;
          }
          if (charla.current !== deCual) return;

          cambiar(mensaje.id, { estado: "enviado", fotoSubida });
          if (!contando) {
            contando = true;
            setEnCurso((n) => n + 1);
          }

          const turno = await mandarMensaje({
            id: mensaje.id,
            // Si tocó un botón va el botón y no su rótulo, que es para leer.
            texto: mensaje.seleccion === undefined ? mensaje.texto : undefined,
            seleccion: mensaje.seleccion,
            foto: fotoSubida,
            ubicacion: mensaje.ubicacion,
          });
          setEnCurso((n) => n - 1);
          if (charla.current !== deCual) return;

          setConexion("en línea");
          archivos.current.delete(mensaje.id);
          cambiar(mensaje.id, { estado: "leido" });
          if (turno.quitarBotones && mensaje.enRespuestaA !== undefined) {
            cambiar(mensaje.enRespuestaA, { opciones: undefined });
          }
          await mostrar(turno.mensajes);
          return;
        } catch (error) {
          const sesionVencida = error instanceof Rechazo && error.estado === 401;
          const vale = sesionVencida ? intento === 0 : !(error instanceof Rechazo) && intento < 2;

          if (vale && charla.current === deCual) {
            if (sesionVencida) {
              await abrir();
              // La foto quedó a nombre de la sesión vencida: hay que subirla
              // de nuevo con ésta.
              fotoSubida = undefined;
            } else {
              await esperar(1200 * (intento + 1));
            }
            continue;
          }

          if (contando) setEnCurso((n) => n - 1);
          if (!(error instanceof Rechazo)) setConexion("sin conexión");
          cambiar(mensaje.id, { estado: "fallo", fotoSubida });
          return;
        }
      }
    },
    [abrir, cambiar, mostrar],
  );

  const enviar = useCallback(
    (envio: Envio) => {
      const mensaje: Mensaje = {
        id: crypto.randomUUID?.() ?? `m-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        de: "yo",
        texto: envio.texto ?? "",
        hora: Date.now(),
        estado: "enviando",
        seleccion: envio.seleccion,
        enRespuestaA: envio.enRespuestaA,
        foto: envio.foto?.miniatura,
        ubicacion: envio.ubicacion,
      };
      if (envio.foto !== undefined) archivos.current.set(mensaje.id, envio.foto.archivo);
      ultimaActividad.current = Date.now();
      setMensajes((todos) => [...todos, mensaje]);
      void entregar(mensaje);
    },
    [entregar],
  );

  const reintentar = useCallback(
    (mensaje: Mensaje) => {
      cambiar(mensaje.id, { estado: "enviando" });
      void entregar({ ...mensaje, estado: "enviando" });
    },
    [cambiar, entregar],
  );

  // -------------------------------------------------------------------------
  // Volver: la señal, la pestaña y lo que Migue dijo mientras tanto
  // -------------------------------------------------------------------------
  useEffect(() => {
    const volver = () => {
      if (cargado.current) void mirar();
      else void abrir();
    };
    const alVerse = () => {
      if (!document.hidden) volver();
    };
    const sinRed = () => setConexion("sin conexión");

    const reloj = setInterval(() => {
      if (Date.now() - ultimaActividad.current < VENTANA_NOVEDADES_MS) void mirar();
    }, CADA_NOVEDAD_MS);
    window.addEventListener("online", volver);
    window.addEventListener("offline", sinRed);
    document.addEventListener("visibilitychange", alVerse);
    return () => {
      clearInterval(reloj);
      window.removeEventListener("online", volver);
      window.removeEventListener("offline", sinRed);
      document.removeEventListener("visibilitychange", alVerse);
    };
  }, [abrir, mirar]);

  return {
    mensajes,
    conexion,
    escribiendo: enCurso > 0 || mostrando,
    enviar,
    reintentar,
    reconectar: () => void abrir(),
    reiniciar: () => abrir(true),
  };
}
