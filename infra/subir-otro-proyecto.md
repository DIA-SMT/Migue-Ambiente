# Subir otro proyecto a la VPS sin romper lo que ya hay

Este documento es para pasárselo a un chat nuevo, que va a trabajar sobre un
repositorio distinto y **no conoce esta máquina**. Está escrito el 2026-10-13
mirando el servidor, no de memoria.

Lo importante en una frase: **esta VPS no es tuya sola**. Corren tres proyectos
de tres equipos distintos, con dos gestores de procesos separados, y el usuario
con el que entrás tiene `sudo` sin contraseña. Un comando de limpieza mal
apuntado ya borró el código de otro equipo una vez, el 2026-09-25.

---

## 1 · Acceso

```
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168
```

- Usuario **`bots`** (uid 1000). No se entra como root directamente.
- `bots` está en el grupo `sudo` **con `NOPASSWD`** (`/etc/sudoers.d/90-bots`).
  O sea: cualquier `sudo` se ejecuta sin preguntar nada. No hay fricción que te
  frene si el comando está mal.
- Hostname: `srv1915283.hstgr.cloud` (Hostinger). Ubuntu 24.04.

**Capacidad hoy:** 2 vCPU · 7,9 GB RAM (1,2 en uso, 6,7 disponibles) · 96 GB de
disco (7 GB usados, 90 libres). Hay lugar de sobra; lo escaso es el cuidado, no
el hardware.

---

## 2 · Qué corre hoy: tres mundos separados

### A · `/srv/bots` — la plataforma multibot (usuario `bots`)

PM2 del usuario `bots`, que arranca solo con `pm2-bots.service`.

| Proceso | Qué es | Puerto |
|---|---|---|
| `migue-ambiente` | bot de Telegram de Ambiente | — |
| `migue-worker` | worker de fotos y documentos | — |
| `migue-panel` | panel Next.js | **3001** (loopback) |
| `cimba` | **bot de OTRO equipo** | — |

El registro es `/srv/bots/bots.json`, y `ecosystem.config.cjs` se **genera** de
ahí. Se despliega con `infra/deploy.sh` del repo Migue-Ambiente.

### B · `/var/www/bots/bot-turismo` — Migue Turista (usuario **root**)

PM2 **de root**, otro PM2 distinto, que arranca con `pm2-root.service`.

| Proceso | Puerto |
|---|---|
| `bot-turismo-smt` | **3000** |
| `bot-turismo-telegram` | — |

### C · `radar` — un sitio que apunta a un proceso caído

Hay un sitio nginx `radar.195-35-42-168.sslip.io` que hace proxy a **:8000**, y
no hay nada escuchando ahí. El certificado está vivo (vence 2026-11-29). El
puerto 8000 está **reservado aunque esté libre**: si alguien levanta el proyecto
radar, lo va a querer.

---

## 3 · Lo que ya está ocupado

**Puertos:** 22 (ssh) · 80 y 443 (nginx) · **3000** (turismo) · **3001** (panel)
· 5432 (postgres) · 6379 (redis) · **8000** (reservado por radar).

→ El proyecto nuevo elige otro: **3002 en adelante, o 8001 en adelante.**

**Firewall:** `ufw` activo, política `deny incoming`, abiertos sólo **22, 80 y
443**. Todo lo demás entra únicamente por nginx. Esto es lo que hace que el bot
de turismo, que escucha en `0.0.0.0:3000`, no esté expuesto a internet.

> **No abras puertos en ufw.** Si tu proyecto necesita ser accesible de afuera,
> se hace con un sitio de nginx, no agujereando el firewall.

**Dominios con certificado (certbot):**
`srv1915283.hstgr.cloud` (panel en `/`, turismo en `/turismo/`) ·
`panel.195-35-42-168.sslip.io` · `radar.195-35-42-168.sslip.io`

Para el proyecto nuevo, lo más barato es otro subdominio `sslip.io`
—p. ej. `miproyecto.195-35-42-168.sslip.io`—: resuelve solo a la IP, no hay que
tocar DNS en ningún lado, y certbot lo valida sin problema.

**Datos:**

- **PostgreSQL 16.15** en `127.0.0.1:5432`, `max_connections = 100`.
  Bases existentes: `botsdb` (dueño `bots`), `migue_combo`, `migue_prueba`.
  Roles: `bots`, `postgres`, y `anon` / `authenticated` / `service_role`
  (restos de un intento de Supabase local — **no los borres**).
- **Redis** en `127.0.0.1:6379`, hoy con el keyspace **vacío**. Se comparte
  entre proyectos usando un prefijo de clave por proyecto.

**Versiones instaladas:** node 22.23.2 · pnpm 11.22.0 · npm 10.9.8 ·
python 3.12.3 · nginx 1.24.0 · postgres 16.15.

**Docker: NO está instalado** (ni binario, ni paquete, ni servicio, ni grupo).
Ver la sección 7.

---

## 4 · Reglas duras: lo que no se toca

1. **No metas el proyecto nuevo adentro de `/srv/bots`.** Ese árbol lo barre
   `limpiar-sobrantes.sh` en cada deploy de Migue, borrando todo archivo que no
   esté en su manifiesto. Así se borró el código de `cimba` el 2026-09-25. Hay
   barreras ahora, pero la regla simple es: **carpeta propia, afuera.**
2. **No edites `/srv/bots/bots.json` ni `ecosystem.config.cjs`.** Los muta
   `botctl` en el servidor.
3. **Cuidado con PM2: hay DOS.** El de `bots` y el de `root`. Nunca corras
   `pm2 restart all`, `pm2 delete all` ni `pm2 save` sin saber bajo qué usuario
   estás parado: `pm2 save` con la lista equivocada deja al otro equipo sin
   arranque automático después de un reinicio.
4. **No edites los tres sitios de nginx que ya existen** (`bots`, `panel`,
   `radar`). Creá uno nuevo.
5. **No abras puertos en ufw.**
6. **No reuses ni toques las bases de datos existentes.** Base propia, rol
   propio, contraseña propia.
7. **No corras `certbot delete` ni `--force-renewal`** sobre los certificados
   que ya están. Pedí uno nuevo para tu dominio y listo.
8. **No corras scripts de limpieza, `rm -rf` ni `find -delete`** sobre
   directorios compartidos (`/srv`, `/var/www`, `/etc/nginx`).

---

## 5 · Procedimiento

### Paso 0 · Sacá la foto del estado, antes de tocar nada

Sin esto no hay forma de saber si algo se rompió por tu culpa:

```bash
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168 '
  echo "--- puertos";    ss -tlnp
  echo "--- pm2 bots";   pm2 list
  echo "--- pm2 root";   sudo -n env PATH=/usr/bin:/bin pm2 list
  echo "--- nginx";      sudo -n nginx -T 2>/dev/null | grep -E "server_name|proxy_pass"
  echo "--- disco";      df -h /
' > /tmp/antes.txt
```

Guardalo. Al final comparás.

### Paso 1 · Carpeta propia

```bash
sudo mkdir -p /srv/<proyecto>
sudo chown bots:bots /srv/<proyecto>
```

Fuera de `/srv/bots` y fuera de `/var/www/bots`. Así ningún deploy ajeno te
toca, y vos no tocás a nadie.

### Paso 2 · Puerto libre, escuchando SOLO en loopback

Elegí **3002+** u **8001+**, verificá que esté libre con `ss -tlnp | grep :<puerto>`,
y hacé que la app escuche en `127.0.0.1`, no en `0.0.0.0`. El único proceso que
debe atender de afuera es nginx.

### Paso 3 · Base de datos propia

```bash
sudo -u postgres createuser --pwprompt <proyecto>
sudo -u postgres createdb --owner=<proyecto> <proyecto>_db
```

Para **migrar una base existente** a esta VPS:

```bash
# en el origen
pg_dump --no-owner --no-acl -Fc -d <base_origen> -f dump.pgc
# subirla
scp -i ~/.ssh/multibot_vps dump.pgc bots@195.35.42.168:/tmp/
# en la VPS
sudo -u postgres pg_restore --no-owner --role=<proyecto> -d <proyecto>_db /tmp/dump.pgc
rm /tmp/dump.pgc        # el dump tiene datos: no lo dejes en /tmp
```

`--no-owner --no-acl` es a propósito: si el dump trae dueños y permisos de otra
instalación, `pg_restore` intenta crear roles que acá significan otra cosa.
Ojo especial si venís de Supabase: los roles `anon`, `authenticated` y
`service_role` **ya existen en esta máquina** y no son los de Supabase.

### Paso 4 · Cómo se mantiene el proceso arriba

**Recomendado: una unidad de systemd propia.** Queda aislada de los dos PM2, no
comparte `dump.pm2` con nadie, y arranca sola al reiniciar el servidor.

```ini
# /etc/systemd/system/<proyecto>.service
[Unit]
Description=<proyecto>
After=network.target postgresql.service

[Service]
Type=simple
User=bots
WorkingDirectory=/srv/<proyecto>
EnvironmentFile=/srv/<proyecto>/.env
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now <proyecto>
systemctl status <proyecto>
```

Si preferís PM2, usá el del usuario `bots` y **nombrá el proceso con un prefijo
propio**, pero sabé que vas a compartir el `dump.pm2` y el arranque con Migue y
con cimba. systemd es más limpio.

### Paso 5 · nginx: archivo nuevo, nunca editar los existentes

```nginx
# /etc/nginx/sites-available/<proyecto>
server {
    server_name <proyecto>.195-35-42-168.sslip.io;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:<puerto>;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
    }
    listen 80;
}
```

```bash
sudo ln -s /etc/nginx/sites-available/<proyecto> /etc/nginx/sites-enabled/
sudo nginx -t                    # SIEMPRE antes de recargar
sudo systemctl reload nginx      # reload, NO restart
sudo certbot --nginx -d <proyecto>.195-35-42-168.sslip.io
```

`nginx -t` antes de recargar no es ceremonia: un archivo con un error de sintaxis
hace que `restart` deje **los tres sitios caídos**. `reload` no corta las
conexiones en curso; `restart` sí.

### Paso 6 · Verificá que no rompiste nada ajeno

```bash
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168 '
  pm2 list
  sudo -n env PATH=/usr/bin:/bin pm2 list
  curl -s -o /dev/null -w "panel %{http_code}\n"   -L http://127.0.0.1:3001/
  curl -s -o /dev/null -w "turismo %{http_code}\n"    http://127.0.0.1:3000/
'
```

Los cuatro procesos de `bots` y los dos de root tienen que seguir `online`, y
los contadores de reinicio **no** deben haber subido. Compará contra
`/tmp/antes.txt`.

---

## 6 · Preguntas que conviene hacerle al usuario antes de empezar

1. ¿Qué stack es y con qué comando arranca? (node, python, binario, compose)
2. ¿Necesita URL pública, o es interno y alcanza con loopback?
3. ¿La base se crea vacía o se migra una existente? ¿Cuánto pesa?
4. ¿Qué variables de entorno y secretos necesita, y de dónde salen?
5. ¿Hay tareas programadas o workers aparte del proceso principal?
6. ¿Qué tiene que seguir funcionando sí o sí mientras se sube esto?

---

## 7 · Docker: se puede, pero no es gratis en esta máquina

**Hoy no está instalado en la VPS.** (Sí está en la máquina de Matías, versión
29.4.2 — no confundir.)

El costo real de instalarlo acá no es el disco ni la RAM, que sobran: es que
**Docker escribe sus propias reglas de iptables y puede saltear ufw**. Un
contenedor publicado como `-p 8080:8080` queda accesible desde internet aunque
`ufw status` siga diciendo `deny incoming`. En una máquina donde ufw es la única
barrera y hay tres proyectos de terceros, eso cambia la seguridad **de todos**,
no sólo la tuya.

**Si igual conviene usar Docker** —porque el proyecto ya viene con
`docker-compose.yml` y reproducirlo a mano sería peor—, entonces:

- Publicá **siempre** a loopback: `-p 127.0.0.1:8080:8080`, nunca `-p 8080:8080`.
  Con eso nginx sigue siendo la única puerta y ufw sigue valiendo.
- O instalá con `"iptables": false` en `/etc/docker/daemon.json`, pero eso
  requiere configurar el ruteo a mano.
- Avisale a Matías antes de instalarlo: es un cambio que afecta a los otros
  equipos, no una decisión del proyecto nuevo.

**Si no viene con compose**, no instales Docker: node 22 y python 3.12 ya están,
y una unidad de systemd hace el mismo trabajo sin tocar la red de nadie.

---

## 8 · Si algo sale mal

| Qué pasó | Qué hacer |
|---|---|
| nginx no levanta | `sudo nginx -t` dice en qué línea. Sacá el symlink de `sites-enabled/` y `reload`. |
| Se cayó un proceso ajeno | `pm2 resurrect` **bajo el usuario correcto**. La lista guardada está en `~/.pm2/dump.pm2`. |
| Borraste algo compartido | Hay respaldos en `/srv/respaldos/` (hoy, sólo de cimba). Avisá al equipo dueño enseguida: ocultarlo es peor. |
| El puerto ya estaba tomado | `ss -tlnp \| grep :<puerto>` dice quién. Elegí otro, no mates el proceso. |

**Regla general:** si una orden toca algo fuera de `/srv/<proyecto>`, de
`/etc/systemd/system/<proyecto>.service` y de `/etc/nginx/sites-*/<proyecto>`,
pará y preguntá antes de ejecutarla.
