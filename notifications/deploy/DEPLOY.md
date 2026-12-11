# Despliegue de Notificaciones (`notifications-service`) en Producción

Guía paso a paso para publicar **Notifications Service** detrás del API Gateway del Equipo D (`https://cafe-api.yung-accountant.com`, IP `150.136.104.39`) mediante HTTPS, usando [`docker-compose.prod.yml`](../docker-compose.prod.yml).

> **Seguridad:** Ningún secreto real ni archivo `.env` o certificado (`*.pem`, `*.key`) se versiona en el repositorio.

---

## 1. Secretos y variables obligatorias

Antes de levantar producción se necesitan los siguientes valores (los marcados como **Equipo D** llegan por canal privado):

| Variable | Obligatoria | Origen | Descripción |
|---|---|---|---|
| `POSTGRES_PASSWORD` | Sí | Equipo C (`openssl rand -hex 24`) | Contraseña alfanumérica de `notifications-db` (PostgreSQL 16) |
| `GATEWAY_SHARED_SECRET` | Sí | Equipo D | Valor exacto esperado en `X-Gateway-Secret`. Si queda vacío o no coincide, todo `/api/v1/*` responde `401` |
| `CLOUDFLARE_TUNNEL_TOKEN` | Solo perfil `tunnel` | Dueño de zona Cloudflare | Token del túnel apuntando a `http://notifications-service:8084` |
| `NOTIFICATIONS_DOMAIN` | Solo perfil `caddy` | Equipo C / DNS | Hostname público HTTPS (ej. `notifications.yung-accountant.com`) |
| `CERTS_DIR` | Solo perfil `caddy` (default `./deploy/certs`) | Equipo C | Carpeta local con `cert.pem` y `key.pem` (Origin Certificate) |
| `POSTGRES_DB` / `POSTGRES_USER` | Opcional (`notifications`) | Equipo C | Nombre de BD y usuario |

> **Importante:** `POSTGRES_PASSWORD` se inicializa solo la primera vez que se crea el volumen `notifications-db-data`. Si se cambia después en `.env`, PostgreSQL no cambia su contraseña automáticamente.

---

## 2. Preparación de la VPS y `.env`

1. Instalar Docker Engine y Docker Compose v2 en Ubuntu 24.04 (Oracle Cloud Free Tier `VM.Standard.A1.Flex` o AWS EC2 `t3.small`).
2. Clonar el repositorio y ubicarse en `notifications/`:
   ```bash
   git clone <URL-del-repositorio>
   cd proyecto-final-software-ii/notifications
   ```
3. Crear `.env` (protegido con `chmod 600`) a partir de [`.env.example`](../.env.example):
   ```bash
   cp .env.example .env
   chmod 600 .env
   openssl rand -hex 24   # usar como POSTGRES_PASSWORD
   nano .env              # reemplazar CHANGE_ME y descomentar las variables del perfil elegido
   grep -n CHANGE_ME .env # confirmar que no queden marcadores sin reemplazar
   ```

---

## 3. Opción A (Recomendada): Túnel de Cloudflare (`--profile tunnel`)

No requiere abrir puertos entrantes en la VPS ni gestionar certificados TLS locales (`notifications-service` y `notifications-db` no publican puertos al host).

1. En **Cloudflare Zero Trust → Networks → Tunnels**, crear un túnel *Cloudflared* (por ejemplo `notifications-team-c`) y copiar el token.
2. Registrar un **Public Hostname**:
   - **Subdominio + dominio:** por ejemplo `notifications` + `yung-accountant.com` (un solo nivel de subdominio para cobertura del certificado universal).
   - **Service Type:** `HTTP`
   - **URL:** `notifications-service:8084` (`http://notifications-service:8084`)
3. **Regla WAF obligatoria en Cloudflare (Security → WAF → Custom rules → Action: Block):**
   Restringir el acceso público al dominio para aceptar únicamente tráfico proveniente de la IP del API Gateway del Equipo D (`150.136.104.39`), protegiendo también `/health` y `/docs`:
   ```text
   (http.host eq "<dominio>" and ip.src ne 150.136.104.39)
   ```
   *(Reemplazar `<dominio>` por el hostname asignado, p. ej. `notifications.yung-accountant.com`.)*
4. Colocar el token en `.env` (`CLOUDFLARE_TUNNEL_TOKEN=...`) y levantar el stack:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env --profile tunnel up -d --build
   ```

---

## 4. Opción B: Caddy Reverse Proxy (`--profile caddy`) + Firewall `DOCKER-USER`

Expone los puertos `80` y `443` mediante `caddy:2-alpine` con [`Caddyfile`](Caddyfile) (TLS, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `request_body max_size 1MB` y eliminación de `X-Gateway-Secret` en los logs).

1. Definir `NOTIFICATIONS_DOMAIN=<dominio>` en `.env`.
2. Elegir certificado:
   - **Con proxy Cloudflare (nube naranja, SSL Full Strict):** colocar `cert.pem` y `key.pem` (Origin Certificate) en `deploy/certs/` (`chmod 600 deploy/certs/*.pem`).
   - **Directo sin proxy Cloudflare (nube gris):** editar `Caddyfile` reemplazando `tls /certs/cert.pem /certs/key.pem` por `tls <tu-correo>` para emisión automática vía Let's Encrypt (ACME).
3. **Firewall obligatorio con `ufw` + `DOCKER-USER` (`iptables`):**
   Docker publica puertos saltándose las reglas habituales de `ufw`. Por eso se debe filtrar en la cadena `DOCKER-USER` en `/etc/ufw/after.rules` (cambiando `eth0` por la interfaz pública detectada con `ip route get 1.1.1.1`):

   ```ini
   *filter
   :DOCKER-USER - [0:0]
   -A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
   -A DOCKER-USER ! -i eth0 -j RETURN
   # Permitir HTTPS (443) únicamente desde la IP del API Gateway del Equipo D:
   -A DOCKER-USER -s 150.136.104.39 -p tcp -m conntrack --ctorigdstport 443 -j RETURN
   # (Si usas proxy Cloudflare en lugar de acceso directo, reemplaza la línea anterior
   # por los rangos IPv4 de https://www.cloudflare.com/ips-v4 y crea la regla WAF del paso 3)
   # (Solo si usas Let's Encrypt ACME HTTP-01: abrir puerto 80 para el reto)
   # -A DOCKER-USER -p tcp -m conntrack --ctorigdstport 80 -j RETURN
   -A DOCKER-USER -j DROP
   COMMIT
   ```
   Recargar y verificar:
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow OpenSSH
   sudo ufw enable
   sudo ufw reload
   sudo iptables -L DOCKER-USER -n -v
   ```
4. Levantar el stack con perfil `caddy`:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env --profile caddy up -d --build
   ```

---

## 5. Verificación en la VPS e Integración con Equipo D

### 5.1 Verificación local dentro de la VPS
```bash
docker compose -f docker-compose.prod.yml ps

# 1) Puerto 8084 y 5432 NO deben aparecer escuchando en el host
sudo ss -tlnp | grep -E '8084|5432' || echo "OK: puertos internos aislados"

# 2) Healthcheck interno responde 200 UP
docker compose -f docker-compose.prod.yml exec notifications-service python -c \
  "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8084/health').read().decode())"

# 3) Rechazo fail-closed 401 sin X-Gateway-Secret
docker compose -f docker-compose.prod.yml exec notifications-service python -c \
  "import urllib.request, urllib.error;
try: print(urllib.request.urlopen('http://127.0.0.1:8084/api/v1/notifications').status)
except urllib.error.HTTPError as e: print(e.code)"
```
Para el perfil `tunnel`, confirmar en `docker compose -f docker-compose.prod.yml logs --tail 25 cloudflared` el mensaje `Registered tunnel connection`.

### 5.2 Dato a entregar al Equipo D (API Gateway)
Enviar al Equipo D para su `.env` del Gateway:
- **`NOTIFICATIONS_UPSTREAM=https://<dominio>`** *(sin barra final)*
- Endpoint de salud que expone el Gateway: `GET https://cafe-api.yung-accountant.com/health/notifications` → proxy hacia `https://<dominio>/health`.

> **Recordatorio de integración (Equipo B - Pedidos):** `POST /api/v1/notifications` requiere rol `SERVICE`, registra la notificación para **`body.userId`** (no `X-User-ID` de `svc-orders`), soporta `ORDER_PAID` y `ORDER_READY`, y cumple ampliamente el presupuesto `NOTIFICATIONS_TIMEOUT_SECONDS=2` (`2000 ms`).

### 5.3 Smoke test end-to-end vía Gateway (Windows PowerShell)
```powershell
$env:SMOKE_EMAIL = Read-Host 'Correo cliente'
$env:SMOKE_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Contraseña' -AsSecureString)).Password
.\deploy\smoke-test-gateway.ps1
```

---

## 6. Respaldo, actualización y diagnóstico

- **Respaldo de PostgreSQL:**
  ```bash
  docker compose -f docker-compose.prod.yml exec -T notifications-db \
    sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > ~/notifications-$(date +%F).sql
  ```
- **Actualizar código:**
  ```bash
  git pull
  docker compose -f docker-compose.prod.yml --env-file .env --profile tunnel up -d --build
  ```
- **Detener sin perder datos:** `docker compose -f docker-compose.prod.yml down` *(no usar `-v` en producción porque elimina `notifications-db-data`)*.

| Síntoma | Causa probable | Acción |
|---|---|---|
| `401 UNAUTHORIZED` a través del Gateway | `GATEWAY_SHARED_SECRET` vacío o distinto al del Equipo D | Verificar `.env` y ejecutar `docker compose -f docker-compose.prod.yml --env-file .env up -d` |
| `503 SERVICE_NOT_READY` en `/health/notifications` | `notifications-db` caída o sin conectividad interna | Revisar `docker compose -f docker-compose.prod.yml logs notifications-db`; el servicio se recupera solo sin reinicios |
| `403` HTML de Cloudflare desde el Gateway | Regla WAF bloqueó la IP del Gateway o falta excepción | Verificar regla `(http.host eq "<dominio>" and ip.src ne 150.136.104.39)` |
