-- ===========================================================================
-- 041 · La encuesta de cierre interrumpia al vecino en medio del tramite
-- ===========================================================================
-- El 14 de diciembre de 2026, con tres vecinos probando el bot en la misma
-- manana, la encuesta de cierre fallo de dos maneras distintas. Las dos se ven
-- en `mensajes` y las dos vienen de aca.
--
-- CASO 1 · Daniel estaba pidiendo un retiro no habitual. Migue le dijo que en
-- la foto no veia residuos y le pidio otra, a las 12:09:13. A las 12:10:20
-- --sesenta y siete segundos despues-- le llego «¿Pudiste resolver lo que
-- necesitabas?». Estaba buscando la segunda foto. La mando a las 12:10:52 y el
-- tramite termino bien, con ticket, a las 12:11:31 -- y ahi le llego la
-- SEGUNDA pregunta, «¿Te resultó fácil hacer el pedido?». Dos encuestas en
-- setenta y un segundos, una de ellas arriba de un tramite en curso.
--
-- CASO 2 · «F B» escribio /start, vio el menu, y ochenta y siete segundos
-- despues recibio la encuesta sin haber hecho nada todavia.
--
-- Hay dos causas, y se arreglan las dos.
--
-- ---------------------------------------------------------------------------
-- CAUSA A · `encuesta_final_minutos` valia 1
-- ---------------------------------------------------------------------------
-- La 031 la sembro en 1 y nadie la movio nunca: no fue una decision del area,
-- fue el valor con el que nacio. La ficha del panel ya advertia exactamente
-- esto --«Muy bajo molesta: alguien que tarda dos minutos en escribir la
-- direccion no termino la charla y va a recibir la pregunta en el medio»--
-- asi que la advertencia estaba escrita antes de que pasara. Pasa a 20.
--
-- El reloj cuenta desde `ultima_actividad_en`, que tambien mueven los mensajes
-- del propio bot. Con un minuto, Migue se interrumpia a si mismo: preguntaba
-- algo y encuestaba antes de que al vecino le diera el tiempo de contestar.
--
-- ---------------------------------------------------------------------------
-- CAUSA B · «hubo un flujo» no es lo mismo que «hay algo que preguntar»
-- ---------------------------------------------------------------------------
-- La 040 agrego `flujo` a la lista de origenes que cuentan como «hubo algo que
-- valorar», para que un tramite no quedara sin encuesta. La intencion era
-- buena y el proxy estaba mal, por dos lados a la vez:
--
--   · Por arriba: un tramite COMPLETADO ya tiene su propia encuesta. El
--     orquestador manda `seguimiento_tras_tramite` --«¿Te resultó fácil hacer
--     el pedido?»-- justo cuando se crea el ticket, que es el momento en que
--     la pregunta tiene sentido. La de cierre encima de esa es repetir.
--
--   · Por abajo: el SALUDO tambien es `origen = 'flujo'`. El menu de
--     bienvenida alcanzaba para que la charla calificara. Por eso «F B»
--     recibio la pregunta sin haber pedido nada. La 031 prometia, y el panel
--     todavia promete, que a quien solo saluda no se le pregunta nada: desde
--     la 040 eso era falso.
--
-- La senal correcta no es «hubo un flujo». Es «quedo PARADA en un flujo y se
-- fue»: `flujo_activo is not null`. Eso es exactamente un tramite abandonado a
-- la mitad, que es el unico caso de flujo donde «¿pudiste resolver?» aporta
-- algo que no sepamos. Un tramite terminado deja `flujo_activo` en null --lo
-- limpia el orquestador-- y queda afuera solo. Un saludo nunca lo prende.
--
-- Que esto siga valiendo depende de que cancelar y completar sigan limpiando
-- `flujo_activo`. Hoy lo hacen los dos, en `actualizarFlujo(id, null, null)`.
-- ===========================================================================

create or replace function public.conversaciones_para_encuestar(
  p_minutos int,
  p_limite  int default 20
)
returns table (
  id               uuid,
  canal            text,
  canal_usuario_id text
)
language sql
security definer
set search_path = public
as $$
  select c.id, c.canal, c.canal_usuario_id
    from public.conversaciones c
   where c.estado = 'abierta'
     and c.encuesta_enviada_en is null
     -- Silencio suficiente.
     and c.ultima_actividad_en < now() - make_interval(mins => p_minutos)
     -- Y no tanto silencio como para que preguntar sea raro. Sin este techo, al
     -- activar la funcion el bot le escribiria de golpe a todos los vecinos que
     -- pasaron alguna vez, meses despues.
     and c.ultima_actividad_en > now() - interval '24 hours'
     -- Hubo algo que preguntar. Dos formas, y ninguna es el saludo:
     and (
       -- Una respuesta de la cadena de conocimiento, o una derivacion.
       exists (
         select 1 from public.mensajes m
          where m.conversacion_id = c.id
            and m.direccion = 'saliente'
            and m.origen_respuesta in ('faq','documentos','respuesta_fija','exclusion')
       )
       -- O un tramite que quedo a la mitad: sigue parada en un paso y no
       -- volvio. Un tramite completado NO entra: ya recibio
       -- `seguimiento_tras_tramite` al crearse el ticket.
       or c.flujo_activo is not null
     )
     -- Y todavia no voto nada en esta charla.
     and not exists (
       select 1 from public.valoraciones v where v.conversacion_id = c.id
     )
   order by c.ultima_actividad_en
   limit p_limite;
$$;

comment on function public.conversaciones_para_encuestar(int, int) is
  'Conversaciones en silencio que merecen la encuesta de cierre. Entra quien recibio una respuesta de conocimiento o una derivacion, y quien quedo parado a la mitad de un tramite. NO entra el que solo saludo, el que recibio un fallback, ni el que COMPLETO un tramite: ese ya recibio seguimiento_tras_tramite.';

-- `create or replace` conserva los permisos, pero se repite para que la
-- funcion no dependa de que la 031 se haya aplicado antes en este entorno.
revoke all on function public.conversaciones_para_encuestar(int, int) from public, anon, authenticated;
grant execute on function public.conversaciones_para_encuestar(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- El minuto que nadie eligio
-- ---------------------------------------------------------------------------
-- Se pisa sin condicion a proposito: 1 no fue una eleccion del area, fue el
-- valor sembrado por la 031. Si manana el area quiere otro numero, lo cambia
-- desde Reglas y ninguna migracion se lo vuelve a tocar.
update public.configuracion
   set valor = '20'::jsonb
 where clave = 'encuesta_final_minutos';
