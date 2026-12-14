#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# chat.sh — publica el chat web detrás de nginx, con HTTPS.
#
# Se corre UNA vez, después de un `deploy.sh --install` y con la dirección ya
# apuntando a esta VPS. De ahí en más el chat se actualiza con `deploy.sh`, como
# el panel. Correrlo de nuevo no rompe nada.
#
#   bash infra/chat.sh --dominio migue-chat.195-35-42-168.sslip.io --correo alguien@ejemplo.gob.ar
#
# Los `sslip.io` resuelven solos a esta VPS, sin pedirle nada a nadie. Para pasar
# a un dominio del municipio se corre de nuevo con el otro --dominio.
#
#   --solo-generar <archivo>   escribe el archivo de nginx ahí y no toca la VPS
#
# NO enciende nada en el bot: publicar la página y mandar gente son pasos
# aparte. Ver «Publicar el chat web» en infra/README.md.
#
# Sigue los pasos de panel.sh pero no comparte código con él a propósito: aquél
# ya está andando en producción y no hay dónde probar un cambio sin tocarla. Una
# diferencia: acá se entra siempre como `bots` y se usa sudo, porque a esta
# máquina ya no se entra como root (infra/subir-otro-proyecto.md).
# ---------------------------------------------------------------------------
set -euo pipefail

VPS_HOST="${VPS_HOST:-195.35.42.168}"
VPS_USER="${VPS_USER:-bots}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/multibot_vps}"
APP_ROOT="${APP_ROOT:-/srv/bots}"

NOMBRE="migue-chat"

DOMINIO=""
CORREO=""
GENERAR_EN=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dominio)       DOMINIO="${2:-}"; shift ;;
    --correo)        CORREO="${2:-}"; shift ;;
    --solo-generar)  GENERAR_EN="${2:?falta el archivo}"; shift ;;
    *) echo "opcion desconocida: $1" >&2; exit 2 ;;
  esac
  shift
done

[[ "$DOMINIO" =~ ^[a-z0-9.-]+\.[a-z]+$ ]] || {
  echo "falta --dominio, sin https:// (ej: chat.ejemplo.gob.ar)" >&2; exit 2; }
if [[ -z "$GENERAR_EN" && -z "$CORREO" ]]; then
  echo "falta --correo: Let's Encrypt lo usa para avisar vencimientos" >&2
  exit 2
fi

RAIZ_REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ssh_bots() { ssh -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$VPS_USER@$VPS_HOST" "$@"; }
# Los comandos viajan por la entrada y no como argumento: así no pasan por las
# comillas de ssh, de sudo y de bash una adentro de la otra.
ssh_sudo() { ssh_bots "sudo -n bash -s" <<< "$1"; }

# La entrada del registro sale del bots.json del repo, para no escribirla dos
# veces; y el puerto de la página, de ahí.
ENTRADA="$(node -e '
  const { bots } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
  const bot = bots.find((b) => b.name === process.argv[2]);
  if (!bot) throw new Error(`${process.argv[2]} no está en bots.json`);
  console.log(JSON.stringify(bot));
' "$RAIZ_REPO/platform/bots.json" "$NOMBRE")"
PUERTO_CHAT="$(node -p 'JSON.parse(process.argv[1]).port' "$ENTRADA")"

# ---------------------------------------------------------------------------
# 1 · El archivo de nginx, armado acá
#
# En el puerto 80 y con el proxy_pass real, no con un redirect: es lo que espera
# `certbot --nginx --redirect`. El porqué está en panel.sh.
# ---------------------------------------------------------------------------
TEMPORALES="$(mktemp -d)"
trap 'rm -rf "$TEMPORALES"' EXIT
CONF_LOCAL="$TEMPORALES/nginx.conf"

cat > "$CONF_LOCAL" <<CONF
# Chat web de Migue Ambiente.  Generado por infra/chat.sh
#
# Las cabeceras de seguridad NO van acá: las pone para todos los sitios
# /etc/nginx/conf.d/seguridad-panel.conf. Un solo add_header en este archivo
# haría que nginx deje de heredar todas las otras.

# Sin los parámetros de la dirección ni el Referer. El enlace que recibe el
# vecino lleva un código personal (/?c=…) que presta su nombre y su teléfono, y
# los logs de esta máquina los lee más gente.
log_format migue_chat '\$remote_addr [\$time_local] "\$request_method \$uri" '
                      '\$status \$body_bytes_sent \$request_time';

server {
    listen 80;
    listen [::]:80;
    server_name ${DOMINIO};

    access_log /var/log/nginx/migue-chat.log migue_chat;

    # Certbot deja acá el desafío de validación del certificado.
    location /.well-known/acme-challenge/ { root /var/www/html; }

    # Por acá SÍ pasan las fotos, a diferencia del panel. Es el mismo tope que
    # tiene el bot (MAXIMO_BYTES_FOTO). A un vecino no lo frena nunca: la página
    # achica la foto antes de mandarla.
    client_max_body_size 8m;

    # La página le deja la compresión a nginx. Importa: se abre desde el celular.
    gzip on;
    gzip_proxied any;
    gzip_types text/css application/javascript image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:${PUERTO_CHAT};
        proxy_http_version 1.1;

        # X-Real-IP no es decorativa: el bot limita por ella cuánto puede
        # escribir una misma dirección, que es lo que protege el gasto del
        # modelo en una página abierta a cualquiera. Va con \$remote_addr, que
        # pisa lo que haya mandado el visitante.
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host  \$host;

        # Más que los 60 s que espera la página (proxyTimeout): que el que corte
        # sea ella, que sabe ofrecer el reintento.
        proxy_read_timeout 75s;
        proxy_redirect off;
    }
}
CONF

if [[ -n "$GENERAR_EN" ]]; then
  cp "$CONF_LOCAL" "$GENERAR_EN"
  echo "==> Escrito en $GENERAR_EN (no se tocó la VPS)"
  exit 0
fi

[[ -f "$SSH_KEY" ]] || { echo "no encuentro la clave SSH en $SSH_KEY" >&2; exit 1; }

# ---------------------------------------------------------------------------
# 2 · Todo lo que puede faltar, ANTES de cambiar nada
# ---------------------------------------------------------------------------
echo "==> Revisando que esté todo"
if ! ssh_bots "test -f '$APP_ROOT/chat/.next/BUILD_ID'"; then
  echo "    el chat no está compilado en la VPS. Primero:  bash infra/deploy.sh --install" >&2
  exit 1
fi
echo "    el chat está compilado"

# Un DNS público y no `getent`; el porqué está en panel.sh.
resuelto=""
for dns in 1.1.1.1 8.8.8.8; do
  resuelto="$(ssh_bots "dig +short +time=3 +tries=2 @$dns '$DOMINIO' A 2>/dev/null" | grep -E '^[0-9.]+$' | head -1 || true)"
  [[ -n "$resuelto" ]] && break
done
if [[ "$resuelto" != "$VPS_HOST" ]]; then
  echo "    $DOMINIO resuelve a «${resuelto:-nada}» y tiene que resolver a $VPS_HOST." >&2
  echo "    Hace falta un registro A:  $DOMINIO  ->  $VPS_HOST" >&2
  echo "    Si ya está pedido, esperá la propagación y volvé a correr esto." >&2
  exit 1
fi
echo "    $DOMINIO resuelve a esta VPS"

# Hay más de cuarenta sitios ajenos. Si uno ya atiende esta dirección, nginx no
# falla: elige uno de los dos, y alguien se queda sin página.
ajeno="$(ssh_sudo "grep -lE 'server_name[^;]*[[:space:]]${DOMINIO//./[.]}[[:space:];]' /etc/nginx/sites-enabled/* || true" | grep -v "/$NOMBRE\$" || true)"
if [[ -n "$ajeno" ]]; then
  echo "    $DOMINIO ya lo atiende otro sitio: $ajeno. Elegí otra dirección." >&2
  exit 1
fi
echo "    ningún otro sitio usa esa dirección"

# Un puerto ocupado no se nota hasta que es tarde: el del bot es el peor, porque
# con CHAT_URL cargada y el puerto tomado el bot no arranca, y deja de atender
# también en Telegram.
revisar_puerto() {
  local puerto="$1" ruta="$2" marca="$3" salida estado=0
  salida="$(ssh_bots "curl -s -m 5 'http://127.0.0.1:$puerto$ruta'")" || estado=$?
  if [[ $estado -eq 7 ]]; then # Conexión rechazada: no hay nadie.
    echo "    puerto $puerto: libre"
  elif [[ "$salida" == *"$marca"* ]]; then
    echo "    puerto $puerto: ya es nuestro"
  else
    echo "    el puerto $puerto lo está usando otro programa. No sigo." >&2
    echo "    Cómo cambiarlo: «Publicar el chat web», en infra/README.md." >&2
    exit 1
  fi
}
revisar_puerto "$PUERTO_CHAT" "/" "Migue Ambiente"
# El del bot, el que la página tiene configurado: si no coincide con el
# CHAT_API_PUERTO del bot, se ve al final.
PUERTO_BOT="$(ssh_bots "grep -oE ':[0-9]+' '$APP_ROOT/chat/.env' | tail -1" | tr -d ':')"
revisar_puerto "$PUERTO_BOT" "/chat/novedades" "sin sesi"

# ---------------------------------------------------------------------------
# 3 · El proceso
#
# deploy.sh nunca pisa el bots.json del servidor, así que la entrada se suma
# desde acá, y con botctl: ese archivo lo comparten otros equipos.
# ---------------------------------------------------------------------------
echo "==> Registrando $NOMBRE y arrancándolo"
echo "$ENTRADA" > "$TEMPORALES/$NOMBRE.json"
scp -q -i "$SSH_KEY" -o BatchMode=yes "$TEMPORALES/$NOMBRE.json" "$VPS_USER@$VPS_HOST:/tmp/$NOMBRE.json"
ssh_bots "cd '$APP_ROOT' && node scripts/botctl.mjs registrar /tmp/$NOMBRE.json && rm -f /tmp/$NOMBRE.json"
ssh_bots "cd '$APP_ROOT' && pm2 start ecosystem.config.cjs --only $NOMBRE --update-env > /dev/null"

# Se guarda recién cuando contesta: `pm2 save` es lo que vuelve después de un
# reinicio de la máquina, y no tiene que volver algo roto.
if ! ssh_bots "for i in 1 2 3 4 5 6 7 8 9 10; do
    curl -sf -m 5 -o /dev/null http://127.0.0.1:$PUERTO_CHAT/ && exit 0; sleep 1
  done; exit 1"; then
  echo "    no contesta en el puerto $PUERTO_CHAT. Mirá:  pm2 logs $NOMBRE" >&2
  exit 1
fi
ssh_bots "cd '$APP_ROOT' && pm2 save > /dev/null"
echo "    contesta en 127.0.0.1:$PUERTO_CHAT"

# ---------------------------------------------------------------------------
# 4 · nginx
#
# Si la configuración nueva no pasa, se vuelve a la que había. nginx es uno solo
# para medio municipio: no puede quedar roto.
#
# Los archivos de paso van en una carpeta recién creada y no sueltos en /tmp: con
# tantos equipos en la máquina, un nombre fijo puede ser ya de otro, y Linux no
# deja ni a root escribirle encima.
# ---------------------------------------------------------------------------
echo "==> Instalando el sitio"
scp -q -i "$SSH_KEY" -o BatchMode=yes "$CONF_LOCAL" "$VPS_USER@$VPS_HOST:/tmp/$NOMBRE.nginx"
ssh_sudo "set -e
  sitio=/etc/nginx/sites-available/$NOMBRE
  enlace=/etc/nginx/sites-enabled/$NOMBRE
  paso=\$(mktemp -d); trap 'rm -rf \$paso' EXIT
  if [ -f \$sitio ]; then cp -p \$sitio \$paso/anterior; fi
  mv /tmp/$NOMBRE.nginx \$sitio
  chown root:root \$sitio; chmod 644 \$sitio
  ln -sf \$sitio \$enlace
  if nginx -t 2>\$paso/error; then
    systemctl reload nginx
    echo '    nginx recargado'
  else
    echo '    FALLÓ la configuración de nginx:'; cat \$paso/error
    if [ -f \$paso/anterior ]; then
      mv \$paso/anterior \$sitio; echo '    se volvió a la anterior'
    else
      rm -f \$enlace \$sitio; echo '    se sacó el sitio; el resto sigue igual'
    fi
    exit 1
  fi"

# ---------------------------------------------------------------------------
# 5 · El certificado
#
# Sin https el chat no anda ni a medias: la cookie de la sesión es Secure y el
# navegador la descarta. La salida de certbot se mira por su estado, no por el
# de `tail`: es el mismo error que una vez hizo pasar un build roto por bueno.
#
# `</dev/null` porque el resto de los comandos viene por la entrada, y certbot se
# los podría comer.
# ---------------------------------------------------------------------------
echo "==> Certificado de Let's Encrypt"
if ! ssh_sudo "salida=\$(certbot --nginx -d '$DOMINIO' \
    --non-interactive --agree-tos --email '$CORREO' \
    --redirect --keep-until-expiring 2>&1 </dev/null); estado=\$?
    tail -5 <<< \"\$salida\"; exit \$estado"; then
  echo "    certbot falló. Permite 5 intentos por hora: leé el motivo antes de repetir." >&2
  exit 1
fi
ssh_sudo "systemctl is-active --quiet certbot.timer || systemctl enable --now certbot.timer"

# ---------------------------------------------------------------------------
# 6 · Desde afuera, como lo va a ver un vecino
# ---------------------------------------------------------------------------
echo "==> Comprobando https://$DOMINIO"
cabeceras="$(curl -sS -m 15 -o /dev/null -D - "https://$DOMINIO/")"
if ! head -1 <<< "$cabeceras" | grep -q ' 200'; then
  echo "    no contestó 200: $(head -1 <<< "$cabeceras")" >&2
  exit 1
fi
echo "    la página carga"
grep -qi '^x-frame-options' <<< "$cabeceras" \
  || echo "    OJO: faltan las cabeceras de seguridad que instala panel.sh" >&2

# 401 es lo sano: hay alguien del otro lado y pide la cookie.
estado="$(curl -s -m 15 -o /dev/null -w '%{http_code}' "https://$DOMINIO/api/chat/novedades" || true)"
echo
if [[ "$estado" == "401" ]]; then
  echo "==> Listo. El bot ya atiende en https://$DOMINIO"
else
  echo "==> La página está publicada, pero el bot todavía no la atiende."
  echo "    Falta CHAT_URL=https://$DOMINIO en el .env del bot, y recargarlo."
  echo "    Sigue en «Publicar el chat web», en infra/README.md."
fi
