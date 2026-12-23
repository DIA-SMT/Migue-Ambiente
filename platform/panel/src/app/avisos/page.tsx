import { redirect } from "next/navigation";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";
import { Armazon } from "@/componentes/Armazon";
import { Avisos } from "./Avisos";
import type { AvisoSinEvidencia } from "@/lib/tipos";

export const dynamic = "force-dynamic";

/** Techo de la lista de los ya resueltos, que es historia. */
const RESUELTOS = 200;
const PENDIENTES = 1000;

interface PersonaNombre {
  usuario_id: string;
  nombre: string | null;
  rol: string;
}

/**
 * Alguien que tira basura, sin una foto que sirva de prueba.
 *
 * Hasta diciembre de 2026 entraban como reclamos, mezclados con los que sí se
 * pueden multar. El área pidió verlos aparte: acá se mira la foto, si hay, y se
 * decide. El vecino no sabe que lo suyo quedó acá.
 *
 * Los pendientes se traen en su propia consulta para que una historia larga no
 * los deje afuera: son la tarea.
 */
export default async function PaginaAvisos() {
  const persona = await personaActual();
  if (!persona) redirect("/ingresar");

  const supabase = await clienteServidor();
  const leer = () =>
    supabase.from("avisos_sin_evidencia").select("*").order("avisado_en", { ascending: false });
  const [pendientes, resueltos, personas] = await Promise.all([
    leer().eq("estado", "pendiente").limit(PENDIENTES).returns<AvisoSinEvidencia[]>(),
    leer().in("estado", ["reclamo", "descartado"]).limit(RESUELTOS).returns<AvisoSinEvidencia[]>(),
    supabase.rpc("personal_nombres"),
  ]);

  const error = pendientes.error ?? resueltos.error;
  const falta053 = error?.code === "42P01" || error?.code === "PGRST205";
  const nombres = Object.fromEntries(
    ((personas.data ?? []) as PersonaNombre[]).map((p) => [p.usuario_id, p.nombre ?? "—"]),
  );

  return (
    <Armazon persona={persona} actual="/avisos">
      <main>
        <div className="titulo-pagina">
          <h1>Avisos sin evidencia clara</h1>
        </div>
        <p className="bajada">
          Vecinos que avisaron que alguien tira basura, sin una foto donde se vea quién fue o se lea
          la patente. No son reclamos y no entran en las métricas. Mirá la foto, si hay: si alcanza,
          pasalo a reclamo; si no, descartalo. Al vecino se le agradeció el aviso, y no se le dijo que
          faltaba evidencia.
        </p>

        {error && (
          <div className="aviso mal">
            {falta053
              ? "Falta aplicar la migración 053 en Supabase. Hasta entonces, estos avisos entran como reclamos comunes."
              : `No pude leer los avisos: ${error.message}`}
          </div>
        )}

        {!error && (
          <Avisos avisos={[...(pendientes.data ?? []), ...(resueltos.data ?? [])]} nombres={nombres} />
        )}
      </main>
    </Armazon>
  );
}
