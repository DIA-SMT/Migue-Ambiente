import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import "./globals.css";

// Los mismos pesos que el panel, pero servidos desde acá: `next/font` baja los
// archivos al construir y el navegador del vecino no le pide nada a Google.
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-poppins",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Migue Ambiente",
  description:
    "El asistente de Ambiente de la Municipalidad de San Miguel de Tucumán: consultas, retiros y reclamos de recolección.",
  // Se entra por el enlace que manda el WhatsApp, no por un buscador.
  robots: { index: false, follow: false },
  // El enlace trae un código personal: que no viaje a los sitios que se abran
  // desde la charla.
  referrer: "same-origin",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Para pintar hasta los bordes en los teléfonos con muesca.
  viewportFit: "cover",
  // En Android, que el teclado achique la página en vez de taparle el final.
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#114532" },
    { media: "(prefers-color-scheme: dark)", color: "#0c2b20" },
  ],
};

export default function Raiz({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-AR" className={poppins.variable}>
      <body>{children}</body>
    </html>
  );
}
