# Frontend · Cafetería UPTC

Landing de la cafetería en **React + Vite + TypeScript**, con escenas 3D en **Three.js**, animaciones con **GSAP / ScrollTrigger** y scroll suave con **Lenis**. Las tipografías (Anton, Manrope y EB Garamond, licencia OFL) están autoalojadas en `public/fonts/`: la aplicación no le pide nada a terceros.

## Cómo correrlo

Necesita Node 22.9 o superior.

```bash
npm install
npm run dev:mock   # http://localhost:5173 con un simulador del login (sin red ni secretos)
```

Con el login real (Keycloak y gateway del equipo D), en dos terminales:

```bash
cp bff/.env.example bff/.env   # y poner OIDC_CLIENT_SECRET (lo entrega el equipo D)
npm run bff                    # BFF en http://127.0.0.1:8787
npm run dev                    # http://localhost:5173 (Vite reenvía /auth y /api al BFF)
```

Para que el login real funcione en local, el cliente `group-d-bff` de Keycloak debe aceptar
`http://localhost:5173/auth/callback` como redirect URI y `http://localhost:5173/*` como post logout redirect URI.

```bash
npm run build      # compila a dist/
```

Con Docker (el BFF sirve la app ya compilada y maneja la sesión):

```bash
docker build -t cafeteria-frontend .
docker run -p 8787:8787 --env-file bff/.env -e PUBLIC_ORIGIN=https://cafe.yung-accountant.com cafeteria-frontend
```

**En producción** corre como el servicio `frontend` del Compose de la plataforma (`gateway/docker-compose.yml`), detrás de Caddy en `https://cafe.yung-accountant.com`; las variables del BFF salen del `.env` del gateway (`KC_GROUP_D_BFF_SECRET` es el `OIDC_CLIENT_SECRET`). Para publicar cambios: `docker compose up -d --build frontend` en la VPS.

## Estructura

```
src/
  api/          Cliente HTTP (todo pasa por el BFF), sesión y contrato del menú.
  auth/         Sesión del usuario (pregunta al BFF quién es; el token nunca llega al navegador).
  router.tsx    Rutas: / (landing) y /ingresar (acceso).
  components/   Secciones de la página (JSX). Solo marcado y estado de la interfaz.
  data/         Bebidas destacadas de la experiencia 3D y estados ilustrativos del pedido.
  experience/   Motor de la experiencia, sin React:
    kit.ts            texturas, materiales y modelos 3D (tazas y vasos)
    vessels.ts        un modelo por producto y las imágenes que se renderizan de ellos
    hero.ts           tazas del hero: arrastrar, servir, desbordar y recargar
    slider.ts         producto 3D del menú y su transición
    loader.ts         preloader: carrusel; la taza se levanta y se voltea
    eagle.ts          águila 3D estilo mascota UPTC, con alas que aletean (acceso)
    choreography.ts   entrada y animaciones ligadas al scroll
    marquee.ts        cintas que se mueven con el scroll
    interactions.ts   Lenis, enlaces internos, cursor propio y botones magnéticos
    loginScene.ts     animación del acceso: logo UPTC → bebidas que giran solas, una cada 3 s, con su color y su decoración
  styles/             global.css (tokens de color en OKLCH) y auth.css (acceso)
bff/server.mjs        BFF: login OIDC con Keycloak, sesión en el servidor y reenvío de /api al gateway
mock/auth-mock.ts     simulador del BFF, Keycloak y menú para desarrollo (solo con --mode mock)
```

## Inicio de sesión

La página `/ingresar` es una vitrina: abre con el logo completo de la UPTC, el águila sale volando y vuelve en 3D, aleteando, trayendo un capuchino, y luego las bebidas pasan solas cada 3 s, cada una con su color de fondo y lo que flota alrededor. A la derecha están las pestañas "Ingresar" y "Crear cuenta" (`?modo=registro`) y un solo botón: al tocarlo, una cortina de café cubre la pantalla y se abre la pantalla de Keycloak de la plataforma (tema «cafeteria»), donde se escriben el correo y la contraseña.

Sigue el patrón BFF que pide la plataforma (`gateway/README.md`, sección 2): **el navegador nunca guarda el JWT**.

| Ruta del BFF | Qué hace |
|---|---|
| `GET /auth/login?next=/` | Genera `state`, `nonce` y PKCE (S256) y redirige a Keycloak. Con `&mode=register` abre el registro (`prompt=create`). |
| `GET /auth/callback` | Valida `state` y `nonce`, canjea el código con el secreto de `group-d-bff`, guarda los tokens en el servidor y entrega la cookie `__Host-session` (`HttpOnly; Secure; SameSite=Lax`). |
| `GET /auth/session` | Usuario de la sesión (`GET /api/v1/users/me` del gateway) o 401. |
| `POST /auth/logout` | Borra la sesión y devuelve la URL de Keycloak para cerrar también la sesión SSO. |
| `/api/v1/*` | Reenvía al gateway con `Authorization: Bearer`; renueva el token si le quedan menos de 60 s (el refresh token rota en cada uso). |

- Las peticiones que cambian datos deben traer `X-Requested-With: cafeteria-web` (protección CSRF; el cliente de `src/api/client.ts` la pone sola).
- Si el ingreso no se completa, el BFF vuelve a `/ingresar?error=cancelado|vencido|servicio` y la página muestra el motivo.
- Las sesiones viven en la memoria del BFF: si se reinicia, hay que volver a ingresar. Con una sola instancia es suficiente para el proyecto.
- En `npm run dev:mock` el simulador reemplaza al BFF y a Keycloak. Los usuarios de prueba (CUSTOMER, CAFETERIA y ADMIN) están en `mock/auth-mock.ts`; los registros nuevos viven en memoria hasta reiniciar.

## Menú

La sección `#menu` consulta `GET /api/v1/products` a través del BFF una vez que la sesión está lista. Las categorías visibles se construyen únicamente a partir de los productos devueltos por el servicio; desde allí se puede filtrar la carta y mostrar solo productos disponibles. Los precios enteros se presentan como pesos colombianos. También contempla carga, sesión ausente, error de servicio, resultados vacíos y productos agotados.

La selección editorial local se limita al preloader y a la escena de acceso; nunca se presenta como catálogo. Con `npm run dev:mock`, la carta devuelve los mismos dos productos definidos por las migraciones del microservicio de menú. Con `npm run dev`, las rutas `/api` pasan al BFF y de allí al gateway configurado en `API_BASE`.

## Rendimiento

La optimización vive en una capa aparte (`src/perf/`) y en una costura con el motor 3D, para poder ajustar la velocidad sin tocar las animaciones ni las escenas:

| Pieza | Qué hace |
|---|---|
| `index.html` (pantalla inicial) | Copia estática de la primera imagen del preloader: se pinta con el HTML, antes de que llegue el JavaScript. React la reemplaza al montar `<Loader>`. Si cambia el diseño del preloader, actualizarla también. |
| `experience/engine.ts` + `loadEngine.ts` | Fachada del motor 3D. Three.js (~500 KB) y todo lo que usa WebGL se descarga con `import()` después del primer pintado. Una escena nueva se exporta en `engine.ts` y se pide con `loadEngine()`. |
| `experience/math.ts` | Utilidades sin Three.js para la interfaz (cintas, scroll). Los módulos de interfaz no deben importar `kit.ts`. |
| `perf/schedule.ts` | `yieldToMain()` y `whenIdle()`: parte el trabajo pesado (modelos, imágenes de productos, fondos del menú) en tareas cortas. |
| `perf/images.ts` | Imágenes generadas con `toBlob` (codificación fuera del hilo principal, URL `blob:` corta) y `decode()` antes de mostrarlas, para que no aparezcan en blanco o por partes al hacer scroll. |
| `perf/quality.ts` | Densidad de píxeles de WebGL (1,5x en pantallas táctiles), antialiasing solo en pantallas de densidad normal y 1x si no hay GPU. |
| `perf/frameBudget.ts` | Si un cuadro 3D sale caro (equipo lento o sin GPU), el siguiente espera para dejar libre el hilo principal; con GPU normal no cambia nada. |
| `whenVisible(..., warm)` en `kit.ts` | Compila los shaders de una escena en paralelo (`compileAsync`) antes de su primer cuadro. Lo usan el hero, el menú, las imágenes de productos y la taza del preloader (que se prepara mientras gira el carrusel). |
| Cintas (`marquee.ts`) | Las que están fuera de pantalla siguen avanzando su posición pero no escriben estilos. |
| `perf/near.ts` | `whenNear()`: el menú 3D y sus fondos se preparan cuando el usuario está a pantalla y media de llegar, no al cargar la portada. |
| `perf/activity.ts` + modo bajo demanda | Sin GPU (WebGL por software) las escenas se animan mientras el usuario interactúa y, en reposo, actualizan la imagen cada 4 s. Con GPU la animación es continua, como siempre. |

Las animaciones, la coreografía GSAP y las escenas (`hero.ts`, `loader.ts`, `slider.ts`, `loginScene.ts`) no cambian: la capa de rendimiento decide cuándo y con qué costo se ejecutan, no qué dibujan.

## Animaciones

Las animaciones son parte de la identidad de la cafetería: siempre están activas, aunque el sistema operativo pida "reducir movimiento".

## Pendiente

- El logo de la UPTC está armado en vector (`src/components/UptcLogo.tsx`): el águila se trazó desde el logo provisional (`src/assets/uptcEagle.ts`) y el texto es tipografía real. Si consiguen el SVG oficial, basta con cambiar el trazo del águila en ese archivo.
