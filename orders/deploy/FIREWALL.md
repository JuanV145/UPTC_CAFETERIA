# Firewall de la VPS del equipo B

Objetivo: que solo el API Gateway del equipo D (`150.136.104.39`) llegue al servicio de Pedidos. `X-Gateway-Secret` ya protege las rutas `/api/v1/*`; el firewall es la segunda barrera y además cubre `/health` y `/docs`, que no exigen el secreto.

## 1. Elegir cómo se expone el servicio

| Modo | Perfil | Certificado | DNS en Cloudflare | Entrada permitida |
|---|---|---|---|---|
| **A. Proxy de Cloudflare** | `caddy` | Origin Certificate | Nube naranja (proxied) | 443 desde los rangos de Cloudflare |
| **B. Directo** | `caddy` | Let's Encrypt (ACME) | Nube gris (DNS only) | 443 desde `150.136.104.39`; 80 abierto para el reto ACME |
| **C. Túnel** (recomendado) | `tunnel` | Lo gestiona Cloudflare | Lo crea el túnel | Ninguna, salvo SSH |

Dos restricciones que no son evidentes:

- El Origin Certificate solo es válido para Cloudflare. En el modo B, el gateway lo rechazaría: usa ACME.
- Let's Encrypt valida desde IP que no publica. Si el puerto 80 se limita a la IP del gateway, el certificado no se emite ni se renueva. El puerto 80 solo redirige a HTTPS.

Si el proveedor de la VPS tiene su propio firewall (security list, security group), aplica ahí las mismas reglas. Filtra antes de llegar a la máquina y no le afecta el problema del paso 3.

## 2. Reglas base con ufw

Permite SSH **antes** de activar ufw y mantén abierta otra sesión SSH hasta terminar.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH            # o: sudo ufw allow <puerto-ssh>/tcp
```

**Modo A, proxy de Cloudflare** (rangos de <https://www.cloudflare.com/ips/>):

```bash
for ip in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do
  sudo ufw allow from "$ip" to any port 443 proto tcp
done
```

**Modo B, directo:**

```bash
sudo ufw allow from 150.136.104.39 to any port 443 proto tcp
sudo ufw allow 80/tcp             # solo si usan ACME
```

**Modo C, túnel:** ninguna regla más. `cloudflared` solo abre conexiones salientes.

```bash
sudo ufw enable
sudo ufw status verbose
```

## 3. Docker se salta ufw (modos A y B)

Los puertos que publica Docker **no pasan por las reglas de ufw**: sin este paso, el 443 queda abierto a todo Internet aunque `ufw status` diga lo contrario. El filtro debe ir en la cadena `DOCKER-USER`.

Agrega al **final** de `/etc/ufw/after.rules`, con la interfaz pública en lugar de `eth0` (se ve con `ip route get 1.1.1.1`):

```
*filter
:DOCKER-USER - [0:0]
-A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
-A DOCKER-USER ! -i eth0 -j RETURN
# Modo B: IP del gateway
-A DOCKER-USER -s 150.136.104.39 -p tcp -m conntrack --ctorigdstport 443 -j RETURN
# Modo B: reto ACME
-A DOCKER-USER -p tcp -m conntrack --ctorigdstport 80 -j RETURN
# Modo A: en lugar de las dos anteriores, una línea por cada rango IPv4 de Cloudflare
# -A DOCKER-USER -s 173.245.48.0/20 -p tcp -m conntrack --ctorigdstport 443 -j RETURN
-A DOCKER-USER -j DROP
COMMIT
```

Si en la VPS hay otros contenedores con puertos publicados, agrega sus reglas antes del `DROP`. Si la VPS tiene IPv6, repite el bloque en `/etc/ufw/after6.rules` con los rangos IPv6 (en el modo B, solo el `DROP`).

```bash
sudo ufw reload
sudo iptables -L DOCKER-USER -n -v
```

## 4. Limitar el dominio público a la IP del gateway (modos A y C)

En estos modos Cloudflare acepta a cualquier visitante y lo reenvía, así que el firewall de la VPS no distingue al gateway. Crea una regla en Cloudflare → Security → WAF → Custom rules, acción **Block**:

```
(http.host eq "<dominio>" and ip.src ne 150.136.104.39)
```

## 5. Verificar desde fuera de la VPS

Desde un equipo que no sea ni la VPS ni el gateway:

```bash
# Debe FALLAR: timeout (modo B) o 403 de Cloudflare (modos A y C)
curl -m 10 -i https://<dominio>/health

# Debe FALLAR siempre: directo a la IP de la VPS, sin pasar por Cloudflare
curl -m 10 -k -i --resolve <dominio>:443:<IP-VPS> https://<dominio>/health
curl -m 10 -i http://<IP-VPS>:8082/health

# Debe FUNCIONAR: por el gateway
curl -i https://cafe-api.yung-accountant.com/health/orders
```

En la VPS, `sudo ss -tlnp` no debe mostrar los puertos 8082 ni 5432.

## 6. Datos que se intercambian con el equipo D

| Dirección | Dato | Uso |
|---|---|---|
| Enviar | `ORDERS_UPSTREAM=https://<dominio>` | URL base de Pedidos en el `.env` del gateway |
| Recibir | `GATEWAY_SHARED_SECRET` | Valor de `X-Gateway-Secret`; va en nuestro `.env` |
| Recibir | `KC_SVC_ORDERS_SECRET` | Va en nuestro `.env` como `SERVICE_CLIENT_SECRET` |

Los secretos se entregan por un canal privado, nunca por el repositorio ni por un chat de grupo.
