import { redirect } from "next/navigation";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";
import { Armazon } from "@/componentes/Armazon";
import { Alertas } from "./Alertas";
import type { AlertaAsesor, RespuestaAsesor } from "@/lib/tipos";

export const dynamic = "force-dynamic";

interface PersonaNombre {
  usuario_id: string;
  nombre: string | null;
  rol: string;
}

/**
 * Vecinos esperando que les conteste una persona: los que lo pidieron, y los
 * retiros que Migue no carga solo (sueltos, por encima del límite, o con una
 * foto que no coincide), que decide un asesor.
 *
 * Lo que queda es humano: mirar los datos, contestar —desde acá, y Migue lo
 * entrega por donde el vecino escribió, o por teléfono si dictó uno— y marcar el
 * pedido como atendido para que el resto del área sepa que ya está.
 */
export default async function PaginaAlertas() {
  const persona = await personaActual();
  if (!persona) redirect("/ingresar");

  const supabase = await clienteServidor();

  const { data: alertas, error } = await supabase
    .from("alertas_asesor")
    .select("*")
    .order("creado_en", { ascending: false })
    .limit(200)
    .returns<AlertaAsesor[]>();

  // Aparte y no embebidas en la consulta de arriba: si la 051 no está aplicada
  // la tabla no existe, y embeberla dejaría la pantalla entera sin pedidos. Las
  // más nuevas primero, para que si alguna queda afuera sea de las viejas.
  const { data: respuestas, error: sinRespuestas } = await supabase
    .from("respuestas_asesor")
    .select("id, alerta_id, texto, escrita_por, creada_en, entrega, entregada_en, error_entrega")
    .order("creada_en", { ascending: false })
    .limit(1000)
    .returns<RespuestaAsesor[]>();

  // `atendida_por` es un uuid sin foreign key (patrón revisada_por): PostgREST
  // no lo puede embeber, así que los nombres se traen aparte y se mapean.
  const { data: personasCrudo } = await supabase.rpc("personal_nombres");
  const nombres = new Map(
    ((personasCrudo ?? []) as PersonaNombre[]).map((p) => [p.usuario_id, p.nombre ?? "—"]),
  );

  return (
    <Armazon persona={persona} actual="/alertas">
      <main>
        <div className="titulo-pagina">
          <h1>Pedidos de asesor</h1>
        </div>
        <p className="bajada">
          Vecinos que pidieron hablar con una persona, y retiros que Migue no carga solo y tiene que
          decidir alguien del área. Abrí el pedido para ver los datos y contestarle: Migue le lleva
          la respuesta por donde escribió.
        </p>

        {error && <div className="aviso mal">No pude leer las alertas: {error.message}</div>}

        <Alertas
          alertas={alertas ?? []}
          respuestas={[...(respuestas ?? [])].reverse()}
          hayRespuestas={sinRespuestas === null}
          nombres={Object.fromEntries(nombres)}
        />
      </main>
    </Armazon>
  );
}
