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
| `050_direccion_exacta_domingos_y_patentes.sql` | Los textos de cuatro correcciones del área del 21/12/2026 que ya están en el código: la dirección exacta cuando la altura es redonda, el lugar fuera de San Miguel de Tucumán, el reclamo por un domingo y la patente escrita del vehículo |
| `051_retiros_al_asesor_y_su_respuesta.sql` | Los retiros que decide un asesor: la acción `derivar_a_asesor` al pasarse del límite, los límites en bolsas y en unidades, lo que el asesor necesita ver en `alertas_asesor`, y `respuestas_asesor`, donde queda lo que contesta desde el panel hasta que el bot lo entrega |
| `052_corregir_la_direccion_y_sin_verificar.sql` | La dirección que el mapa no encontró (`address_unverified` en `tickets` y `program_requests`, `direccion_sin_verificar` en `alertas_asesor`) y la que el vecino corrigió (`previous_address`, `address_corrected_at`), más los textos del aviso del pedido en curso, de la pregunta por la ubicación y de la corrección |
| `053_avisos_sin_evidencia_clara.sql` | `avisos_sin_evidencia`: alguien que tira basura, sin una foto que sirva de prueba, con las funciones para pasarlo a reclamo o descartarlo. `tickets.reported_at`, cuándo mandó la foto. Los textos dejan de ofrecer «sin foto», y se borra el de «¿cuándo pasó?», que el bot ya no pregunta |
| `054_modelos_de_diciembre_de_2026.sql` | Los modelos de IA al día: `claude-haiku-5.5` clasifica y mira las fotos, `claude-sonnet-5.6` redacta. **Va después del deploy**: el código anterior les da un cupo chico y dejan de contestar. No pisa un modelo elegido desde el panel, ni siquiera si alguien volvió al anterior |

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
pero no `delete`: son el respaldo documental de un reclamo municipal.
`alertas_asesor`, `respuestas_asesor` y `avisos_sin_evidencia`, sólo `select`. Una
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

**El panel no le escribe a nadie: deja la respuesta y la entrega el bot.** La 051
crea `respuestas_asesor`. El panel no tiene permiso de `insert` ni de `update`
sobre ella: escribe con la función `responder_alerta()`, que sella quién
contestó y hace que toda respuesta nazca pendiente. Con un `insert` directo,
alguien con sesión podría firmar por otra persona o dejar como «entregada» una
respuesta que nunca salió. El bot la toma con `service_role`, la manda y anota
cómo le fue. `alertas_asesor` sigue sin política de `update` (037): los datos del
retiro, el mail incluido, el panel los ve y no los edita. Lo prueba la sección V.

**La dirección anterior la escribe el bot, y el panel no la toca.** La 052 guarda
en el ticket la dirección que el vecino corrigió, cuándo, y si la que vale quedó
sin verificar en el mapa. Quedan fuera del GRANT por columna de la 044: son lo que
la cuadrilla usa para saber cuál de las dos vale, y borrarlas borraría el rastro.
Un `check` exige que la anterior y la fecha vayan juntas. Guarda una sola
corrección, la última: el recorrido completo está en la conversación. Lo prueba
la sección W.

**Los avisos sin evidencia van en su tabla, y sólo una función los vuelve
reclamos.** La 053 crea `avisos_sin_evidencia` en vez de sumarle un estado a
`tickets`: los tickets los leen la bandeja, la orden, el mapa, las métricas y el bot,
y habría que acordarse de excluirlos en cada lado. El panel los lee y no los
escribe. `pasar_aviso_a_reclamo()` crea el ticket copiando lo que contó el vecino,
porque el panel no puede insertar tickets y así tiene que seguir; toma la fila con
candado, y dos personas que tocan el botón a la vez no crean dos reclamos. El
vencimiento lo recibe del panel, que lo calcula con la función del dominio, para no
tener la cuenta de días hábiles dos veces. Lo prueba la sección X.

**Los límites que cambió la 051 se cambian una sola vez.** La migración los
ajusta en la misma pasada en que habilita `derivar_a_asesor`. Pegarla de nuevo no
los toca: si el área los corrigió desde Reglas, lo suyo queda.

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
  panel ve la marca sin reescribirla; la V, la de la 051: los límites nuevos, que
  sólo el padrón lea y escriba respuestas, y que la firma no se pueda falsear;
  la W, la de la 052: la dirección anterior y la marca del mapa se ven en el
  panel y las escribe sólo el bot; la X, la de la 053: los avisos los ve y los
  resuelve sólo el padrón, y pasar uno a reclamo crea un ticket y uno solo)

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
| Peso de la bolsa de escombros | 15 kg, y el bot no lo controla | El área dijo que lo ve el asesor en la foto. Queda cargado en `limites_volumen.peso_max_bolsa_kg` y sale en los textos que listan los límites; con «lo decide un asesor» no frena ningún pedido |
| Puntos Verdes | 3 de la spec | Falta el listado oficial con horarios y materiales por punto |
| Residuos fuera de alcance | Lista conservadora | Falta la lista oficial |
| Días de carga de cada zona | Norte lunes, miércoles y viernes; Sur martes, jueves y sábado | El mapa de zonas del área dice Norte «Mar, Mie y Sáb» y Sur «Lun, Mie y Vie». Puede ser la frecuencia de la recolección domiciliaria y no la de la orden de no habituales. El 29/12/2026 se indicó como referencia el [mapa de recolección por turno](https://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/), el mismo que ya manda el bot en `reclamo_info_turnos`. El texto de esa página divide la ciudad en turnos mañana, tarde y noche, no en Norte y Sur, y no dice los días: el mapa es un tablero de Power BI que no se pudo leer. El bot usa los de Reglas hasta que el área lo confirme |
| Teléfono del vecino en la orden de servicio | Todavía no va | El 30/12/2026 se decidió que va cuando llega solo. Si no llega queda vacío: no se le pide al vecino ni frena el pedido. Llega solo en WhatsApp y en el chat web abierto desde WhatsApp; no en Telegram, en el chat abierto directo ni con el número oculto. Falta guardarlo en el pedido y mostrarlo en la ficha y en la orden, que tiene sentido hacer cuando se encienda WhatsApp, después del testeo |
| Encabezado de la orden de servicio | El de la Secretaría, el día y un «Nº» que se escribe a mano o en el filtro de la pantalla | El modelo que mandó el área el 28/12/2026 vino sin el encabezado de la primera hoja: falta saber si lleva destinatario o firmas. La numeración la lleva el área y el panel no la conoce |
| Tareas de la orden que no llegan por el bot | No están: el área las suma en el Word | El modelo lleva también barrido, limpieza de cestos y lo que entra por Atención Ciudadana o por inspección. Con el barrido y los incumplimientos el área decidió no avanzar todavía (28/12/2026). Los basurales, volcaderos y faltas de recolección que sí llegan por el bot van todos los pendientes, y los retiros que no se hicieron siguen saliendo (29/12/2026) |
| Canales de la orden del día | Todos, con un filtro por canal | El modelo marca como «Wsp» lo que entró por WhatsApp. El 30/12/2026 se confirmó que «Wsp» es WhatsApp, y así lo escribe la orden. Falta saber si la orden lleva también lo de Telegram y el chat web |
| Cuando la foto no coincide con lo declarado, en poda y en «otro» | Marca el pedido en el panel y en la orden, y se carga igual | El área definió que en escombros decide un asesor, y en muebles también si la foto no se puede analizar. De poda y de «otro» no dijo nada. Ver `reglas/fotoYDeclarado.ts` |
| Árbol caído | Una regla de Reglas contesta «lo derivamos» a Arbolado | La regla no registra nada: ni pedido ni aviso a nadie. La poda suelta o con troncos la decide un asesor desde la 051; lo del árbol caído, el 23/12/2026 se decidió dejarlo como está |

### Correcciones del 21/12/2026

El 21/12/2026 el área mandó «Correcciones al bot de WhatsApp»: 21 puntos que
salieron de probar el bot ese día, con el texto propuesto para cada mensaje. El
documento no está en el repo; esta tabla es dónde quedó cada punto y por qué.
Lo que dice «hoy» se verificó contra el código ese mismo día.

El 23/12/2026 el área contestó lo que faltaba definir, y con eso se armaron
cuatro tandas de código. La primera, los retiros que decide un asesor (puntos 2
a 7), es la 051. La segunda, el aviso del pedido en curso, el mapa y la
corrección de la dirección (puntos 9, 12 y 17), es la 052. La tercera, los avisos
sin evidencia clara (puntos 18 y 19), es la 053. «Definido, falta código» quiere decir que la decisión ya está
tomada y es la que dice la fila.

Desde el panel, sin código, se cargó ese día, según quien lo cargó (no se
verificó desde el repo):

- una respuesta textual para el ecocanje y otra para el Campus Ambiental, con
  los textos del área;
- el texto `sin_respuesta` ya no termina pidiendo que le escriban a la
  Secretaría (el bot es de la Secretaría): ofrece escribir «asesor»;
- el límite de escombros, de 5 a 7 bolsas, sin «servicio gratuito» en el texto
  de cuando se pasa.

| N° | Corrección | Estado | Qué falta y por qué |
|---|---|---|---|
| 1 | Menú de tipos con ejemplos | Hecho en código | Cada tipo con los ejemplos del área. La etiqueta va corta, porque WhatsApp corta el título en 24 caracteres; los ejemplos van debajo en WhatsApp y en el chat web, y en el texto de la pregunta en Telegram. La pregunta («¿Qué tipo de residuo necesitás retirar?») se cambia desde el panel |
| 2 | Escombros: embolsados o sueltos, y más de 7 bolsas a un asesor | Hecho en código (051) | Se pregunta si está embolsado o suelto. Suelto, más de 7 bolsas, o una foto que no coincide: decide un asesor. El peso lo ve el asesor en la foto |
| 3 | Poda: embolsada o suelta | Hecho en código (051) | Embolsada, hasta 10 bolsas se carga. Suelta, en cualquier cantidad, o con troncos: decide un asesor |
| 4 | Muebles: analizar la foto o pedir la lista | Hecho en código (051) | Se le pregunta cuántos son y puede nombrarlos («una heladera y un colchón»). Hasta 2 se cargan; 3 o más, o una foto que no se puede analizar, los decide un asesor |
| 5 | Cantidades grandes a un asesor, sin cargar el pedido | Hecho en código (051) | El asesor ve en Pedidos de asesor por qué llegó, el tipo, la cantidad, la foto, la dirección, el canal, el nombre y, en el chat web, el mail si el vecino lo dejó. Contesta desde ahí y lo entrega el bot: el área eligió esto en vez de pedir un teléfono. Mandar un mail automático y contestar por WhatsApp quedan para más adelante |
| 6 | Texto de «otro tipo de residuo» | Hecho en código (051) | Hasta 5 bolsas, y si es más, un asesor. El área corrigió su propio texto, que decía 7. El número sale del límite cargado en Reglas |
| 7 | Nada en metros cúbicos | Hecho en código (051) | Muebles en unidades y «otro» en bolsas. La unidad se elige desde Reglas |
| 8 | Resumen y confirmación antes de cargar | Definido, falta código | Va en todos los trámites |
| 9 | Avisar siempre del pedido en curso, y mostrarlos todos | Hecho en código (052) | Una línea detrás de cada respuesta, salvo en medio de un trámite, y sólo el último pedido entre retiros y faltas de recolección. Tampoco va al saludar, donde el menú ya lo nombra, ni debajo de un aviso por olor a gas |
| 10 | Patentes con formato argentino y legibles en la foto | Hecho en código (050) | A un vehículo se le pide la patente escrita después de la foto; si no tiene formato argentino, se le pide de nuevo, hasta tres veces, y después el reclamo se carga con la que se lee en la foto, marcada para confirmar (definido el 23/12/2026). Desde el punto 18, sólo si la foto sirve |
| 11 | Rechazar alturas terminadas en 00 | Hecho en código (050) | En todos los trámites que piden dónde. Una casa real con número terminado en 00 queda frenada hasta que el vecino use la salida que propone el área («entre qué calles está») |
| 12 | Sólo direcciones válidas, verificadas en el mapa | Hecho en código (052) | Si el mapa no la encuentra se pide la ubicación; con «No puedo», se carga la dirección escrita, marcada «sin verificar en el mapa» en el panel. Las esquinas todavía no se ubican, así que a quien da una siempre se le pide. Al mapa le faltan alturas reales: el 23/12/2026 encontró 28 de 40 probadas |
| 13 | Sólo direcciones de San Miguel de Tucumán | Hecho en código (050) | Se rechaza cuando el vecino nombra uno de los cinco municipios que nombró el área como la localidad, o cuando la ubicación que mandó él cae fuera de los distritos de CIMBA. El punto que pone el geocodificador no alcanza para rechazar, porque puede confundir una calle de la ciudad con una homónima de otro municipio: a confirmar con el área. Sin punto ni municipio nombrado se carga, y desde el 12 queda «sin verificar en el mapa» |
| 14 | Los domingos no hay recolección | Hecho en código (050) | Un reclamo por un domingo se aclara y no se carga; si el vecino nombra otro día, se registra con lo que ya dijo. «Desde el domingo no pasa» y «el domingo y el lunes» se registran como siempre |
| 15 | Ecocanje: a Instagram, no al bot de Telegram | Hecho en parte, desde el panel | La pregunta por el ecocanje ya tiene su respuesta textual. «¿Cómo les escribo?» se sigue derivando a Telegram: el clasificador lo toma como algo fuera de Ambiente antes de que se miren las respuestas textuales. Es código, en el router |
| 16 | Campus Ambiental: datos básicos y teléfono | Hecho en parte, desde el panel | Falta el documento «Campus Ambiental Yolanda Ortiz – base de conocimiento del bot», que el área menciona y no mandó |
| 17 | Corregir la dirección de un pedido cargado | Hecho en código (052) | Sólo en el retiro y mientras no esté Resuelto. Si cambia de zona, cambian el día de la orden y el plazo, y se le dice; en la misma zona, nada. En la orden y en el panel se marca, con la dirección anterior. Una hoja que ya se imprimió no se entera |
| 18 | Multas sin «sin foto», con fecha y hora | Hecho en código (053) | Sin foto queda como «aviso sin evidencia clara», que lo ve sólo el área; al vecino se le agradece el aviso. El área había propuesto explicarle que no se puede multar y ofrecerle cargarlo como basural; el 23/12/2026 se decidió no decírselo. La fecha y la hora se guardan solas, y son las del envío: los canales le borran a la foto su fecha original |
| 19 | Validar la foto de la persona | Hecho en código (053) | Vale si se ve a la persona, o la casa o el negocio de donde salió, como pidió el área. Si no, se pide otra una vez y después va a la misma lista que el 18, igual que una que no se pudo analizar. El área la pasa a reclamo o la descarta. El criterio lo aplica un modelo: falta mirarlo con fotos reales |
| 20 | SEPARÁ: contestar, no suponer, pedir todos los datos | Definido, falta código | Reciben vidrio y telgopor, y la foto es obligatoria. Hoy cualquier respuesta que no sea «dentro» o «fuera» se toma como «no sé», y el pedido se cierra con la dirección sola |
| 21 | Una sola pregunta de cierre | Quedó como estaba | Se decidió el 21/12/2026 mantener las tres preguntas («¿Te sirvió esta respuesta?», «¿Te resultó fácil hacer el pedido?» y «¿Pudiste resolver lo que necesitabas?»). El área pidió una sola: hay que conversarlo. Se cambia desde el panel, vaciando el texto de la que sobre |
