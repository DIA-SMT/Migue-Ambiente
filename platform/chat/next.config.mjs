/**
 * El chat web de Migue.
 *
 * Es una app aparte del panel a propósito: ésta la abre cualquier vecino y
 * aquélla tiene datos de todos. Separadas, un error acá no puede mostrar nada de
 * allá — no comparten proceso, ni sesión, ni credenciales. De hecho ésta no
 * tiene ninguna: ni siquiera sabe que existe Supabase.
 */

/** Dónde contesta el bot. Tiene que coincidir con su CHAT_API_PUERTO. */
const API = process.env.CHAT_API_URL?.trim() || "http://127.0.0.1:3033";

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  compress: false, // Comprime nginx, igual que en el panel.

  // El navegador le habla siempre a esta misma página y ella reenvía: así la
  // cookie es de un solo sitio y el puerto del bot no sale de la máquina.
  async rewrites() {
    return [{ source: "/api/chat/:ruta*", destination: `${API}/chat/:ruta*` }];
  },

  // Una respuesta con documentos y visión puede pasar los 30 s que trae Next.
  experimental: { proxyTimeout: 60_000 },

  // El botoncito de Next cae justo arriba del campo para escribir.
  devIndicators: false,

  // Sólo en desarrollo: para abrirlo desde el celular por la red de casa.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
};
