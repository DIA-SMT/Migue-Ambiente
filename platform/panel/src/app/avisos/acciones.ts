"use server";

/**
 * Qué hacer con un aviso sin evidencia clara: pasarlo a reclamo, descartarlo o
 * recuperarlo.
 *
 * Las tres van por funciones de la base (053). El panel no tiene permiso para
 * insertar tickets ni para tocar los avisos, y así tiene que seguir: la función
 * copia lo que contó el vecino sin que nadie lo cambie en el camino, y sella
 * quién y cuándo.
 *
 * El vencimiento del reclamo sí se calcula acá, con la función del dominio que
 * usa el bot y la configuración de Reglas: es una cuenta de días hábiles y
 * feriados, y tenerla dos veces es la forma segura de que un día no coincidan.
 */
import { revalidatePath } from "next/cache";
import { calcularVencimiento, configSla } from "@migue/dominio";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";

export interface Resultado {
  readonly ok: boolean;
  readonly mensaje: string;
}

const SIN_PERMISO: Resultado = { ok: false, mensaje: "Tu cuenta no está habilitada." };

function traducir(error: { code?: string; message: string }): Resultado {
  // PGRST202: PostgREST no conoce la función.
  if (error.code === "PGRST202") {
    return { ok: false, mensaje: "Falta aplicar la migración 053 en Supabase." };
  }
  if (error.code === "42501") return { ok: false, mensaje: "No tenés permiso para resolver avisos." };
  // El resto ya viene en castellano desde la función, en minúscula.
  return { ok: false, mensaje: `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}.` };
}

export async function pasarAReclamo(id: string): Promise<Resultado> {
  if (!(await personaActual())) return SIN_PERMISO;
  const supabase = await clienteServidor();

  const { data: config } = await supabase
    .from("configuracion")
    .select("clave, valor")
    .or("clave.like.sla_*,clave.eq.feriados");
  const configuracion = new Map<string, unknown>((config ?? []).map((c) => [c.clave, c.valor]));

  const { data, error } = await supabase.rpc("pasar_aviso_a_reclamo", {
    p_aviso_id: id,
    p_vencimiento: calcularVencimiento(new Date(), configSla({ configuracion })).toISOString(),
  });
  if (error) return traducir(error);

  revalidatePath("/avisos");
  revalidatePath("/casos");
  return {
    ok: true,
    mensaje: `Ya es un reclamo. Está en «Pedidos y reclamos» con el código ${String(data).slice(0, 8)}.`,
  };
}

export async function resolverAviso(id: string, estado: "descartado" | "pendiente"): Promise<Resultado> {
  if (!(await personaActual())) return SIN_PERMISO;
  const supabase = await clienteServidor();
  const { error } = await supabase.rpc("resolver_aviso", { p_aviso_id: id, p_estado: estado });
  if (error) return traducir(error);

  revalidatePath("/avisos");
  return { ok: true, mensaje: estado === "descartado" ? "Descartado." : "Volvió a la lista de pendientes." };
}
