# Despliegue de Pedidos en una VPS

Guía paso a paso para dejar el servicio detrás del gateway `https://cafe-api.yung-accountant.com`. Los comandos se ejecutan en la VPS, salvo que se indique otra cosa.

Antes de empezar hacen falta tres datos que llegan **por un canal privado**, nunca por el repositorio ni por un chat de grupo:

| Dato | Quién lo entrega | Variable en nuestro `.env` |
|---|---|---|
| `GATEWAY_SHARED_SECRET` | Grupo D | `GATEWAY_SHARED_SECRET` |
| `KC_SVC_ORDERS_SECRET` | Grupo D | `SERVICE_CLIENT_SECRET` |
| Token del túnel | Dueño de la zona de Cloudflare | `CLOUDFLARE_TUNNEL_TOKEN` |

El servicio puede arrancar sin el Grupo D, pero responderá 401 a todo hasta que los secretos coincidan.

## 1. Crear la máquina virtual

En Oracle Cloud (Always Free), **Compute → Instances → Create instance**:

- **Imagen:** Ubuntu 24.04.
- **Shape:** `VM.Standard.A1.Flex` (ARM) con 1 OCPU y 6 GB. Si no hay capacidad, `VM.Standard.E2.1.Micro` (1 GB) sirve agregando swap. Las imágenes que usamos existen para ARM y x86.
- **Red:** IP pública y tu clave SSH pública. No abras más puertos en la *security list*: el túnel solo necesita salida.

Alternativa: AWS EC2 `t3.small` con Ubuntu 24.04 y un *security group* que solo permita SSH desde tu IP.

Solo si la máquina tiene 1 GB de memoria:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Instalar Docker Engine y el plugin compose

Procedimiento oficial para Ubuntu (<https://docs.docker.com/engine/install/ubuntu/>):

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git python3
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" |
  sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"   # cerrar la sesión SSH y volver a entrar
docker compose version
```

## 3. Clonar el repositorio

```bash
git clone <URL-del-repositorio>
cd proyecto-final-software-ii
git checkout main                 # o team-b/integration mientras no esté en main
cd orders
```

## 4. Configurar `.env`

```bash
cp .env.example .env
chmod 600 .env
openssl rand -hex 24              # valor para POSTGRES_PASSWORD
nano .env                         # reemplazar cada CHANGE_ME
grep -n CHANGE_ME .env            # no debe quedar ninguno de los que usas
```

`API_GATEWAY_URL`, `KEYCLOAK_TOKEN_URL` y `SERVICE_CLIENT_ID` ya traen los valores del Grupo D. Con `SEED_DATA=false` la base de datos empieza vacía.

La contraseña de PostgreSQL se fija la primera vez que se crea el volumen. Cambiarla después en `.env` no la cambia en la base de datos.

## 5. Opción recomendada: túnel de Cloudflare (perfil `tunnel`)

No abre puertos de entrada ni necesita certificados. Lo hace **el dueño de la zona**: el Grupo D si se usa `yung-accountant.com`, o nosotros si tenemos un dominio propio.

1. En Cloudflare Zero Trust, sección de túneles (**Networks → Tunnels**): crear un túnel de tipo *Cloudflared*, por ejemplo `orders-team-b`.
2. Copiar solo el token (la cadena larga después de `--token`) y entregarlo por privado.
3. Agregar un **public hostname**:
   - **Subdominio y dominio:** por ejemplo `orders` + `yung-accountant.com`. Un solo nivel: el certificado universal no cubre `a.b.dominio`.
   - **Servicio:** tipo `HTTP`, URL `orders-service:8082`, es decir `http://orders-service:8082`.
4. Crear la regla WAF que solo deja pasar la IP del gateway: [FIREWALL.md, sección 4](FIREWALL.md#4-limitar-el-dominio-público-a-la-ip-del-gateway-modos-a-y-c). Sin ella, cualquiera puede ver `/health` y `/docs`.
5. Poner el token en `CLOUDFLARE_TUNNEL_TOKEN`.

## 6. Opción alternativa: Caddy (perfil `caddy`)

Abre los puertos 80 y 443 y necesita certificado. Seguir completa la guía [FIREWALL.md](FIREWALL.md) (modos A y B): Docker se salta ufw, así que las reglas habituales no bastan. En los comandos siguientes, cambiar `tunnel` por `caddy`.

## 7. Levantar el servicio

Estas dos variables evitan repetir opciones y, sobre todo, usar por error el compose de desarrollo. Hay que definirlas en cada sesión SSH:

```bash
export COMPOSE_FILE=docker-compose.prod.yml COMPOSE_PROFILES=tunnel
docker compose up -d --build
```

Equivale a:

```bash
docker compose -f docker-compose.prod.yml --env-file .env --profile tunnel up -d --build
```

## 8. Verificar en la VPS

```bash
docker compose ps                 # orders-service y orders-db: healthy
docker compose exec orders-service python -c "from urllib.request import urlopen; print(urlopen('http://localhost:8082/health').read().decode())"
docker compose logs --tail 20 cloudflared      # debe decir "Registered tunnel connection"
```

Y que sin el secreto se rechaza (debe imprimir 401):

```bash
docker compose exec orders-service python -c "
import urllib.request, urllib.error
try: print(urllib.request.urlopen('http://localhost:8082/api/v1/orders').status)
except urllib.error.HTTPError as e: print(e.code)"
```

## 9. Verificar la integración

**Token de servicio**, en la VPS. Muestra `azp`, `aud`, `roles` y `exp`, nunca el token:

```bash
./deploy/check-service-token.sh
```

**A través del gateway**, cuando el Grupo D haya registrado `ORDERS_UPSTREAM`. Usa un cliente de prueba; las credenciales solo van en variables de entorno:

```bash
read -rp 'Correo: ' SMOKE_EMAIL; read -rsp 'Contraseña: ' SMOKE_PASSWORD; echo
export SMOKE_EMAIL SMOKE_PASSWORD
./deploy/smoke-test-gateway.sh          # crea un pedido, que queda en CREATED
./deploy/smoke-test-gateway.sh --pay    # además lo paga: descuenta saldo del cliente
unset SMOKE_EMAIL SMOKE_PASSWORD
```

Desde Windows: [`smoke-test-gateway.ps1`](smoke-test-gateway.ps1), con `-Pay`.

| Código de salida | Significado |
|---|---|
| 0 | Pedidos responde bien. Un `AVISO` señala que Menú o Pagos no están disponibles |
| 1 | Falla algo de Pedidos |
| 2 | No se pudo comprobar: faltan credenciales, falla el login o no hay conexión |

## 10. Actualizar y reiniciar

```bash
docker compose exec -T orders-db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > ~/orders-$(date +%F).sql   # respaldo
git pull
docker compose up -d --build
docker compose ps
```

- **Reiniciar solo el servicio:** `docker compose restart orders-service`.
- **Después de editar `.env`:** `docker compose up -d`; `restart` no lee los cambios.
- **Detener:** `docker compose down`. **No uses `-v`**: borra la base de datos.

## 11. Logs y errores típicos

```bash
docker compose logs -f orders-service
docker compose logs orders-service | grep <X-Correlation-ID>
docker compose logs orders-service | grep -E 'ERROR|CRITICAL'
```

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| 401 `UNAUTHORIZED` de Pedidos con un token válido | `GATEWAY_SHARED_SECRET` distinto al del gateway, o vacío (el log de arranque lo dice) | Pedir el valor al Grupo D por privado, editar `.env` y `docker compose up -d` |
| 503 `MENU_SERVICE_UNAVAILABLE` y el log menciona el token de servicio | `SERVICE_CLIENT_SECRET` inválido o Keycloak inaccesible | `./deploy/check-service-token.sh` |
| 503 `MENU_SERVICE_UNAVAILABLE` y el log dice `Menu Service returned 502`, `503` o `504` | Menú no desplegado o `MENU_UPSTREAM` mal registrado | `curl -i https://cafe-api.yung-accountant.com/health/menu` y avisar al Grupo A o D |
| El log dice `returned 401` o `403` | El token no tiene el rol `SERVICE`, o el secreto entre el gateway y ese servicio no coincide | `check-service-token.sh`; si está bien, avisar al Grupo D |
| `GATEWAY_RATE_LIMITED` en el log (429) | Se superó el límite por IP del gateway | Esperar lo que diga `retryAfter` y pedir al Grupo D que lo suba para nuestra IP |
| 403 con una página HTML de Cloudflare | Cloudflare bloquea la IP de la VPS | Pedir al dueño de la zona una excepción para esa IP |
| 503 `PAYMENTS_SERVICE_UNAVAILABLE` y `AMBIGUOUS_PAYMENT_TIMEOUT` | Pagos no respondió a tiempo; quizá cobró | Volver a pagar es seguro ([ADR002](../.docs/ADR002-team-B-failure-handling.md)) |
| `/health/orders` da 502, 503 o 504 en el gateway | `ORDERS_UPSTREAM` sin registrar, túnel caído o contenedor detenido | `docker compose ps` y los logs de `cloudflared` |
| `orders-service` se reinicia solo | La base de datos no responde tras 30 intentos | `docker compose logs orders-db` |
| `password authentication failed` | Se cambió `POSTGRES_PASSWORD` con el volumen ya creado | Restaurar el valor anterior en `.env` |

## Mensaje para el Grupo D

> Hola, Grupo D. Pedidos (Grupo B) está listo para registrarse en el gateway:
>
> - `ORDERS_UPSTREAM=https://<hostname>` (sin barra final)
> - Salud: `https://<hostname>/health`, que en el gateway queda en `/health/orders`.
> - No tenemos interfaz web propia, así que no necesitamos `GROUP_B_ORIGIN`.
> - Todas nuestras llamadas a Menú, Pagos y Notificaciones salen por el gateway desde una sola IP: `<IP-VPS>`. ¿Pueden revisar que `RATE_LIMIT_API_PER_MINUTE` alcance para ella o exceptuarla?
> - La política del gateway permite `PATCH /api/v1/orders/{id}/status` a `ADMIN`, pero el contrato de Pedidos solo lo permite a `CAFETERIA`: un `ADMIN` recibirá 403.
>
> Necesitamos **por privado**, no por este chat: `GATEWAY_SHARED_SECRET` y `KC_SVC_ORDERS_SECRET`. Si usamos su zona de Cloudflare, también el token de un túnel con *public hostname* hacia `http://orders-service:8082`, y una regla WAF que solo permita la IP del gateway.

## Mensaje para el Grupo C

> Hola, Grupo C. Para integrar Pedidos con Pagos y Notificaciones necesitamos dos cosas:
>
> 1. **Usar el `userId` del cuerpo**, no `X-User-ID`. Llamamos con una cuenta de servicio (rol `SERVICE`), así que `X-User-ID` es el de esa cuenta y no el del cliente.
> 2. **No congelar los pagos `REJECTED` por la idempotencia.** Si un cliente sin saldo recarga y vuelve a pagar, el mismo `orderId` debe poder aprobarse. La idempotencia debe devolver el pago original solo si fue `APPROVED`.
