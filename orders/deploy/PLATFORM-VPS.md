# Pedidos en la VPS del equipo D (dentro de la red Docker del gateway)

Opción para correr el servicio de Pedidos junto al gateway en lugar de en una VPS o un PC propio. El gateway lo alcanza por la red Docker interna (`http://orders-service:8082`): no hay túnel, no se publica ningún puerto y la URL no cambia nunca.

## 1. Preparar el código y el `.env`

```bash
cd <ruta-del-repo>/proyecto-final-software-ii
git pull origin main
cd orders
nano .env        # contenido entregado por el equipo B por privado (nunca en el repo)
chmod 600 .env
```

`.env` usa las mismas variables de `.env.example`. Las obligatorias son `POSTGRES_PASSWORD`, `GATEWAY_SHARED_SECRET` (el mismo valor del `.env` del gateway) y `SERVICE_CLIENT_SECRET` (el mismo `KC_SVC_ORDERS_SECRET`).

## 2. Comprobar el nombre de la red del gateway

```bash
docker network ls | grep edge
```

Por defecto se usa `cafeteria-platform_edge` (red `edge` del proyecto Compose `cafeteria-platform`). Si se llama distinto, agregar `PLATFORM_NETWORK=<nombre>` al `.env` de `orders/`. Debe ser una red **con salida a Internet**: Pedidos llama a `https://cafe-api.yung-accountant.com` y a Keycloak.

## 3. Levantar Pedidos

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.platform.yml --env-file .env up -d --build orders-db orders-service
docker compose -f docker-compose.prod.yml -f docker-compose.platform.yml --env-file .env ps
```

Los dos contenedores deben quedar `healthy`. `orders-db` solo está en la red interna de Pedidos; nadie más la ve.

## 4. Apuntar el gateway a Pedidos

En `gateway/.env`:

```
ORDERS_UPSTREAM=http://orders-service:8082
```

Después recrear Caddy para que lea el valor:

```bash
cd ../gateway
docker compose --env-file .env up -d caddy
```

## 5. Verificar

```bash
curl -s https://cafe-api.yung-accountant.com/health/orders     # 200, "service":"orders-service"
docker compose -f ../orders/docker-compose.prod.yml -f ../orders/docker-compose.platform.yml --env-file ../orders/.env logs --tail 20 orders-service
```

Con un token de cliente (`POST /api/v1/auth/login`), `GET /api/v1/orders` por el gateway debe responder 200. Para la prueba completa: colección `gateway/e2e/almuerzo-de-ana.postman_collection.json`.

## Actualizar

```bash
git pull origin main
cd orders
docker compose -f docker-compose.prod.yml -f docker-compose.platform.yml --env-file .env up -d --build orders-service
```

## Memoria

`orders-service` y `orders-db` tienen un límite de 512 MB cada uno (`docker-compose.prod.yml`). En reposo usan bastante menos.
