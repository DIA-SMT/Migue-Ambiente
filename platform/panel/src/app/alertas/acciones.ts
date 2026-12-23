"use server";

/**
 * Acciones sobre los pedidos de asesor: cerrar (o reabrir) uno, y contestarle
 * al vecino.
 *
 * Las dos van por funciones de la base y no por un UPDATE o un INSERT directo, a
 * propósito: las tablas no tienen política de escritura para el panel — una
 * política dejaría editar el teléfono y el motivo, que son palabras del vecino —
 * y las funciones sellan quién y cuándo con `auth.uid()` y `now()`, que el
 * cliente no puede falsear.
 *
 * Contestar NO manda nada: deja la respuesta en la base y la entrega el bot, que
 * es el único con las credenciales de los canales.
 */
import { revalidatePath } from "next/cache";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";

export interface Resultado {
  readonly ok: boolean;
  readonly mensaje: string;
}

export async function atenderAlerta(
  id: string,
  estado: "atendida" | "descartada" | "pendiente",
  notas?: string,
): Promise<Resultado> {
  const persona = await personaActual();
  if (!persona) return { ok: false, mensaje: "Tu cuenta no está habilitada." };

  const supabase = await clienteServidor();
  const { error } = await supabase.rpc("atender_alerta", {
    p_alerta_id: id,
    p_estado: estado,
    p_notas: notas?.trim() || null,
  });

  if (error) {
    return {
      ok: false,
      mensaje: /no autorizado|insufficient/i.test(error.message)
        ? "No tenés permiso para cerrar alertas."
        : error.message,
    };
  }

  revalidatePath("/alertas");
  return {
    ok: true,
    mensaje:
      estado === "atendida"
        ? "Marcada como atendida."
        : estado === "descartada"
          ? "Descartada."
          : "Reabierta.",
  };
}

export async function responderAlerta(id: string, texto: string): Promise<Resultado> {
  const persona = await personaActual();
  if (!persona) return { ok: false, mensaje: "Tu cuenta no está habilitada." };

  const supabase = await clienteServidor();
  const { error } = await supabase.rpc("responder_alerta", {
    p_alerta_id: id,
    p_texto: texto,
  });

  if (error) {
    // PGRST202: PostgREST no conoce la función.
    if (error.code === "PGRST202") {
      return { ok: false, mensaje: "Para contestar desde acá falta aplicar la migración 051 en Supabase." };
    }
    if (error.code === "42501") {
      return { ok: false, mensaje: "No tenés permiso para contestar pedidos de asesor." };
    }
    // El resto ya viene en castellano desde la función, en minúscula.
    return { ok: false, mensaje: `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.` };
  }

  revalidatePath("/alertas");
  return { ok: true, mensaje: "Respuesta guardada. Migue se la hace llegar al vecino." };
}
