# Esquema de base de datos — Migue Ambiente

Postgres sobre Supabase, región São Paulo. Qué proyecto es está en la tabla
«Dónde corre» del [README principal](../README.md#dónde-corre): se anota en un
solo lugar para que no vuelva a quedar desactualizado acá.

Qué guarda cada tabla y quién la escribe está en
[`docs/arquitectura.md`](../docs/arquitectura.md#las-tablas).

## Cómo aplicarlo

Pegá **[aplicar_todo.sql](aplicar_todo.sql)** en el SQL Editor de Supabase y ejecutá.
Es idempotente: se puede correr las veces que haga falta sin romper nada ni
duplicar semillas. Verás varios `NOTICE ... does not exist, skipping` en la
primera corrida — son los `drop if exists` sobre una base vacía, no son errores.

Ese archivo se **genera**, no se edita. Para cambiar el esquema: editá la
migración correspondiente en `migraciones/` y regenerá con

```bash
bash db/generar_aplicar_todo.sh
```

## Migraciones

Cada archivo empieza con un comentario largo que explica por qué existe; esta
tabla es el índice. Una migración nueva se suma al final de la tabla en el mismo
PR.

| Archivo | Qué hace |
|---|---|
| `000_tablas_heredadas_del_bot_anterior.sql` | Crea `tickets` y `program_requests`, que venían del bot de ManyChat y hasta el 14/12/2026 se daban por existentes |
| `001_base.sql` | Extensiones, configuración de búsqueda en español sin acentos, tablas `configuracion` y `textos_bot` |
| `002_conocimiento.sql` | `documentos`, `fragmentos`, `faqs`, `respuestas_fijas` + índices FTS y trigram |
| `003_reglas.sql` | `limites_volumen`, `reglas_exclusion`, `puntos_verdes`, `zonas_recoleccion` |
| `004_conversaciones.sql` | `conversaciones`, `mensajes`, `sin_respuesta` |
| `005_transaccional.sql` | Extiende `tickets` y `program_requests` |
| `006_trabajos.sql` | Cola panel → worker, con toma atómica |
| `007_rls.sql` | RLS activo en todas las tablas y ningún acceso `anon`, más una vista de auditoría. La 017 la corrigió |
| `008_semillas.sql` | Reglas y textos institucionales de la Especificación MVP |
| `009_modelos_y_sla.sql` | Corrige los modelos de IA y agrega claves de plazo que faltaban |
| `010_palabras_categoria.sql` | Palabras clave por categoría de residuo |
| `011_textos_con_marcadores.sql` | Marcadores como `{plazo}` en los textos que mencionan el plazo |
| `012_referencia_de_foto.sql` | Separa la referencia de la foto en el canal de la URL final |
| `013_agrupar_sin_respuesta.sql` | Agrupa preguntas sin responder parecidas (`agrupar_sin_respuesta`) |
| `014_buscar_conocimiento.sql` | La búsqueda que usa el bot (`buscar_conocimiento`) |
| `015_umbral_router.sql` | Umbral de confianza del router de intención |
| `016_ingesta.sql` | Lo que necesita el worker para indexar documentos (`terminar_trabajo`, `reemplazar_fragmentos`) |
| `017_cierra_acceso_autenticado.sql` | Cierra el acceso de cualquier usuario autenticado: crea `personal_panel` y exige `es_personal_panel()` |
| `018_panel.sql` | Lo que el panel necesitaba y la 017 no le dejaba |
| `019_respuestas.sql` | Lo que necesita la sección de respuestas del panel |
| `020_amabilidad.sql` | Dos mensajes que estaban en el código pasan a `textos_bot`, y uno nuevo |
| `021_resolver.sql` | De una pregunta sin responder a una respuesta: `resolver_con_faq`, `resolver_con_fija` |
| `022_valoraciones.sql` | El vecino vota si la respuesta le sirvió: `valoraciones` y `v_conversaciones` |
| `023_conversaciones_honestas.sql` | Dos arreglos en `v_conversaciones` |
| `024_auditar_funciones.sql` | `v_auditoria_funciones`: la auditoría mira también las funciones |
| `025_cerrar_funciones_internas.sql` | Cierra a la clave pública las funciones que la 024 encontró abiertas |
| `026_derivar_a_migue.sql` | Deriva a Migue, el asistente general, lo que no es de Ambiente; `v_derivaciones` |
| `027_personal.sql` | La pantalla Personal: altas, bajas y cambios de rol, sin que nadie pueda tocarse a sí mismo |
| `028_encuesta_de_tramite.sql` | Pregunta cómo le resultó el trámite |
| `029_el_voto_se_cierra.sql` | El primer voto sobre un mensaje es el que cuenta |
| `030_tipo_de_cambio.sql` | El tipo de cambio, editable |
| `031_encuesta_final.sql` | La encuesta va al final de la charla, no después de cada respuesta |
| `032_identidad_editable.sql` | Quién es Migue y cómo habla, editable desde el panel |
| `033_avisar_que_falta.sql` | El reclamo avisa qué quedó sin cargar |
| `034_ramas_enfardadas.sql` | Las ramas enfardadas van con los voluminosos, no con la poda |
| `035_id_del_mensaje_en_el_canal.sql` | Guarda el id del mensaje en el canal, para no atender dos veces el mismo |
| `036_lo_que_sabia_el_bot_de_ambiente.sql` | Datos que tenía el bot propio del área y nosotros no |
| `037_veredicto_de_foto_y_pedido_de_asesor.sql` | Veredicto del modelo de visión en el ticket, y `alertas_asesor` |
| `038_la_presentacion_y_otra_consulta.sql` | La presentación, y «Otra consulta», que no preguntaba nada |
| `039_a_quien_avisarle_cuando_piden_asesor.sql` | A quién avisarle cuando un vecino pide hablar con una persona |
| `040_la_encuesta_de_cierre_no_veia_los_tramites.sql` | La encuesta de cierre no le llegaba a quien había hecho un trámite |
| `041_la_encuesta_interrumpia_el_tramite.sql` | La encuesta de cierre interrumpía al vecino en medio del trámite |
| `042_el_chat_web.sql` | Textos para que WhatsApp y Telegram inviten al chat web |
| `043_basurales_y_ubicacion_de_maps.sql` | Basurales y volcaderos, y la ubicación de Google Maps |
| `044_el_registro_no_se_reescribe.sql` | El panel ya no reescribe mensajes ni conversaciones; de los pedidos sólo cambia estado y notas (auditoría de diciembre de 2026) |
| `045_reglas_del_bot_del_area_y_zonas.sql` | Las reglas del bot de WhatsApp del área: la forma de cada zona, la zona y el seguimiento del pedido, la hora de corte de la orden, el horario de los asesores, «otro tipo de residuo», los electrónicos como voluminosos y «alguien tira basura» como reclamo |
| `046_lo_que_ya_dijo_no_se_pregunta.sql` | El texto `reclamo_completar`: cuando el vecino ya dijo dónde al pedir el reclamo por falta de recolección, se le confirma el lugar y se le pide sólo lo que falta |
| `047_barrio_y_distrito.sql` | El barrio y el distrito de cada pedido, con las capas del GIS municipal que usa CIMBA, y `ubicar_por_barrio`: si el barrio que nombra el vecino puede decidir la zona |
| `048_mensajes_largos_en_renglones.sql` | Los textos largos del bot, de las derivaciones y del aviso de límite, en renglones y con íconos, con las mismas palabras. Sólo cambia los que siguen como los dejó la semilla: lo que el área editó queda como está |
| `049_la_foto_contra_lo_declarado.sql` | Lo que la visión estima de la foto del retiro —cuánto se ve y si está embolsado o suelto— y, si no coincide con lo que declaró el vecino, por qué. Marca el pedido para el área; no cambia la conversación. El panel lo ve y no lo edita |

## Decisiones que conviene conocer

**Búsqueda sin acentos.** Hay una configuración de búsqueda propia,
`es_sin_acentos`, que combina `unaccent` con el stemmer español. Sin eso, un
vecino que escribe "recoleccion organico" no encuentra "recolección orgánico",
que es exactamente cómo se escribe en un chat. Verificado: la consulta sin
tildes encuentra el texto con tildes, y `reciclable` encuentra `reciclables`.

**Las etiquetas de FAQ no están en el `tsvector`.** `array_to_string()` es
`STABLE`, no `IMMUTABLE`, y Postgres rechaza la columna generada. Se indexan
aparte con GIN sobre el array, que además habilita búsqueda exacta por etiqueta.

**`setweight` en las FAQs.** La pregunta pesa `'A'` y la respuesta `'B'`, así una
coincidencia en la pregunta rankea por encima de una mención suelta en el cuerpo.
Medido: 0.608 contra 0.243.

**`faqs` y `respuestas_fijas` son cosas distintas.** Una FAQ es material que el
modelo lee para redactar. Una respuesta fija se envía **textual, sin pasar por el
modelo** — es la herramienta para cuando la redacción institucional no es
negociable y no se puede permitir que el modelo la parafrasee.

**Reglas de negocio como datos.** Ni un límite, plazo ni texto al vecino vive en
el código. Si un operador necesita esperar un deploy para corregir un límite de
bolsas, el sistema falló.

**RLS activo no alcanza: tiene que restringir.** Se cerró en dos tiempos:

- El relevamiento encontró que con la clave `anon` (pública, va en el JS del
  navegador) se leían nombre, teléfono y dirección de vecinos reales. La 007
  activó RLS en todas las tablas y le sacó todo acceso a `anon`.
- Pero la 007 dejó `using (true)` para `authenticated`, y el registro público de
  Supabase Auth estaba abierto: cualquiera que se creara una cuenta leía y
  modificaba todo. La 017 lo cerró. Ahora toda política del panel exige
  `es_personal_panel()`, o sea, estar en `personal_panel`. Administrar al
  personal exige `es_admin_panel()`.

La 024 y la 025 hicieron lo mismo con las funciones, que PostgREST publica como
RPC y que nacen ejecutables por cualquiera.

Para auditar en cualquier momento, en el editor SQL:

```sql
select * from public.v_auditoria_rls       where alerta is not null;
select * from public.v_auditoria_funciones where alerta is not null;
```

En la primera, la única alerta aceptable es «sin politicas: nadie accede»:
falla cerrada. Cualquier otra fila es un problema. **Toda tabla nueva se crea
con RLS activo y políticas que piden `es_personal_panel()`. Toda función nueva,
con su `revoke` explícito.**

**Borrado de datos personales no pasa por el panel.** Las tablas con datos de
vecinos (`conversaciones`, `mensajes`, `sin_respuesta`, `tickets`,
`program_requests`) le permiten `select` y `update` al personal habilitado,
pero no `delete`: son el respaldo documental de un reclamo municipal. Una
supresión se hace con `service_role` y queda registrada.

**Lo que contestó el vecino no lo edita el panel.** La 045 suma a `tickets` la
zona, el punto, el día de la orden y el seguimiento del plazo (`followup_sent_at`,
`fulfillment`, `fulfillment_at`). El panel las lee, pero el permiso por columna
de la 044 sigue dejándole cambiar sólo estado, fecha de resolución y notas: lo
que dijo el vecino es evidencia, como el veredicto de la foto. Lo prueba la
sección S de las pruebas funcionales.

**El barrio y el distrito, también.** La 047 suma `tickets.neighborhood` y
`tickets.district`. Como la zona, el panel los lee y no los edita: no están en el
GRANT por columna de la 044. Los polígonos de barrios y distritos no están en la
base sino en el código (`platform/packages/migue-dominio/src/territorio/`): son
la geografía de la ciudad, la misma capa del GIS municipal que usa CIMBA, y no
una decisión del área. Lo prueba la sección T.

**Lo que la visión estimó de la foto, también.** La 049 suma a `tickets`
cuánto se ve en la foto del retiro (`photo_estimate_value`,
`photo_estimate_unit`), si está embolsado o suelto (`photo_packaging`) y, si no
coincide con lo declarado, por qué (`photo_mismatch`). Es la opinión del modelo
sobre la evidencia, como el veredicto de la 037: el panel la ve y no la edita,
porque no está en el GRANT por columna de la 044. Un `check` exige que la
cantidad vaya con su unidad; con la unidad en null, `in (...)` da null y el
`check` pasaba, y lo encontró la sección U de las pruebas antes del primer
deploy.

**Las zonas tienen forma, y la forma es un dato.** `zonas_recoleccion.poligono`
guarda cada zona en GeoJSON. La 045 sembró Norte y Sur desde el mapa del área,
sólo si la zona no tenía forma. Una zona sin forma sigue existiendo, pero el bot
no puede ubicar a nadie en ella y el mapa del panel lo avisa.

**Idempotencia.** Postgres no tiene `CREATE TRIGGER IF NOT EXISTS`, así que cada
trigger va precedido de su `drop trigger if exists`. Lo mismo con las
constraints de `005`. Verificado en tres pasadas consecutivas.

## Pruebas

`pruebas/` corre contra un Postgres desechable, **nunca contra Supabase**:

- `roles_supabase.sql` — crea `anon`, `authenticated`, `service_role`, que un
  Postgres común no tiene y que las políticas de `007` necesitan
- `000_stub_tablas_legado.sql` — filas de prueba en `tickets` y
  `program_requests`, para que las migraciones que hacen `update` tengan algo
  que tocar. Se aplica **después** de las migraciones: hasta diciembre de 2026
  iba antes, y tapaba justo el hueco que encontró la 000
- `010_pruebas_funcionales.sql` — verifica semillas sin duplicar, FTS sin
  acentos, stemming, ranking por `setweight`, tolerancia a errores de tipeo,
  toma atómica de la cola con dos workers, recuperación de trabajos colgados,
  el trigger contador de mensajes y, por sección, lo que trajo cada migración
  que toca permisos o reglas (la S es la de la 045: zonas con forma, «otro
  residuo», la regla de infracciones y que el panel no reescriba el seguimiento;
  la T, la de la 047: el barrio y el distrito se ven y no se reescriben; la U,
  la de la 049: la cantidad y la presentación de la foto tienen su lista y el
  panel ve la marca sin reescribirla)

`validar.sh` aplica las migraciones tres veces seguidas, para probar que son
idempotentes, y después corre las pruebas funcionales. Por último hace una
**prueba de actualización**: aplica el esquema de la última versión commiteada
y encima el actual, que es lo que hace quien pega el SQL en Supabase. Así se
detectó un `create or replace function` con otra firma, que no reemplaza la
función: crea una segunda con el mismo nombre.

Para correrlas en la VPS:

```bash
bash db/pruebas/validar.sh
```

## Pendientes de definición de Ambiente

Cargados con un valor por defecto. Los que viven en la base están marcados en
su columna `descripcion`; los que viven en el código dicen en qué archivo:

| Punto | Valor actual | Por qué está abierto |
|---|---|---|
| SLA | 72 hs hábiles | La spec dice 72; un borrador dice 48-72 |
| Al exceder el límite | `parcial_con_ticket` | La spec dice rechazo parcial con ticket; un borrador dice derivar sin ticket |
| Límite de poda | 10 bolsas | La spec dice 10 bolsas; un borrador agrega "o 1 m³" |
| Foto obligatoria | `true` | Los borradores preguntan si hay excepciones |
| Puntos Verdes | 3 de la spec | Falta el listado oficial con horarios y materiales por punto |
| Residuos fuera de alcance | Lista conservadora | Falta la lista oficial |
| Días de carga de cada zona | Norte lunes, miércoles y viernes; Sur martes, jueves y sábado | El mapa de zonas del área dice Norte «Mar, Mie y Sáb» y Sur «Lun, Mie y Vie». Puede ser la frecuencia de la recolección domiciliaria y no la de la orden de no habituales. El bot usa los de Reglas hasta que el área lo confirme |
| Columnas de la orden del día | Las que el pedido ya guarda: dirección, barrio, distrito, qué y cuánto, vecino, canal, la foto y si coincide, vencimiento y notas | El área no mandó todavía un modelo de su orden de servicio. Las columnas están en `platform/panel/src/lib/orden.ts` |
| Canales de la orden del día | Todos, con un filtro por canal | Falta saber si la orden lleva los pedidos de todos los canales o sólo los del chat web |
| Cuando la foto no coincide con lo declarado | Sólo se marca en el panel y en la orden; al vecino no se le dice nada distinto | Falta saber si el bot le avisa al vecino, lo deriva a un asesor o sólo lo marca. También qué categorías de foto quiere el área. Ver `reglas/fotoYDeclarado.ts` |
