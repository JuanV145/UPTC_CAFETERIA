# **Proyecto: Sistema de pedidos de la cafetería basado en microservicios** 

# Ingeniería de Software II 

# **Objetivo general** 

Diseñar, construir, probar e integrar un sistema basado en microservicios desarrollado por equipos independientes, aplicando contratos de API, tomando decisiones de arquitectura documentadas y realizando pruebas en varios niveles. 

# **Objetivos específicos** 

**1.** Definir y respetar los contratos de API con OpenAPI antes de programar (enfoque de contrato primero). 

**2.** Construir un microservicio autónomo, con su propia base de datos, empaquetado en un contenedor Docker. 

**3.** Documentar las decisiones de arquitectura mediante ADR y relacionarlas con los atributos de calidad. 

**4.** Diseñar y ejecutar pruebas unitarias, de contrato, de integración y de extremo a extremo. 

**5.** Coordinar el trabajo entre equipos, negociar cambios y resolver conflictos de integración. 

**6.** Medir y comparar atributos de calidad (rendimiento, disponibilidad, modificabilidad) entre distintas tecnologías. 

# **1. Descripción del sistema** 

A la hora del almuerzo, se forman largas filas en la cafetería: los clientes esperan para pedir, pagar y recibir su comida. El sistema permite que estudiantes y docentes consulten el menú, hagan su pedido desde el celular, lo paguen con un saldo simulado y reciban una notificación cuando esté listo para recoger. 

# **Actores** 

|**Actor**|**Rol**|**Quépuede hacer**|
|---|---|---|
|**Cliente (estudiante o**|CLIENTE|Consultar el menú, crear y pagar pedidos, ver el|
|**docente)**||estado de suspedidosysus notificaciones|
|**Personal de la cafetería**|CAFETERIA|Ver los pedidos pagados, cambiar su estado y<br>marcarproductos como agotados|
|**Administrador**|ADMIN|Crear, modificar y retirar productos, recargar<br>saldosyver todos lospedidos|



# **Historias de usuario** 

|**ID**|**Historia de usuario**|**Servicio**|
|---|---|---|
|**HU01**|Como cliente quiero registrarme e iniciar sesión para hacer<br>pedidos a mi nombre|Autenticación|
|**HU02**|Como cliente quiero consultar el menú con precios y<br>disponibilidadpara decidirquépedir|Menú|
|**HU03**|Como administrador quiero crear, editar y retirar productos<br>para mantener el menú actualizado|Menú|
|**HU04**|Como personal de cafetería quiero marcar un producto como<br>agotadoparaque nadie lopida|Menú|
|**HU05**|Como cliente quiero crear un pedido con uno o varios<br>productosyconocer el total|Pedidos|
|**HU06**|Como cliente quiero pagar mi pedido con mi saldo para no<br>hacer fila en la caja|Pedidos y Pagos|
|**HU07**|Como personal de cafetería quiero cambiar el estado de un<br>pedidopara informar su avance|Pedidos|
|**HU08**|Como cliente quiero recibir una notificación cuando mi<br>pedido esté listo|Notificaciones|
|**HU09**|Como cliente quiero consultar mis pedidos anteriores y su<br>estado|Pedidos|
|**HU10**|Como clientequiero consultar mi saldo antes depagar|Pagos|



# **Ciclo de vida de un pedido** 

Un pedido pasa por estos estados, siempre en este orden: **CREADO - PAGADO - EN_PREPARACION - LISTO - ENTREGADO** . Un pedido solo puede pasar a **CANCELADO** mientras está en estado CREADO (antes de pagarlo). Cualquier otro cambio de estado debe ser rechazado por el servicio de Pedidos con el error TRANSICION_INVALIDA. 

# **Arquitectura general** 

Todas las peticiones externas entran por el API Gateway, que valida el token y las dirige al servicio correspondiente. El servicio de Pedidos coordina la compra: consulta el Menú para validar productos y precios, solicita el cobro a Pagos y avisa a Notificaciones. Cada servicio guarda sus datos en su propia base de datos. 

```
           CLIENTE (Postman o interfaz web)
                   │  HTTPS con token JWT
                   ▼
              API GATEWAY (D) ─────► AUTENTICACIÓN (D)
          ┌────────┤
          │        ▼
          │    PEDIDOS (B)
          │   ┌────┼───────────────┐
          ▼   ▼    ▼               ▼
       MENÚ (A)  PAGOS (C)   NOTIFICACIONES (C)
```

# **2. Organización de los equipos** 

|**Equipo**|**Integrantes**|**Servicio(s)**|**Responsabilidadprincipal**|
|---|---|---|---|
|**A**|3|Menú|Productos, categorías, precios y<br>disponibilidad|
|**B**|3|Pedidos|Crear pedidos, calcular totales, coordinar<br>el pago y la notificación, controlar el ciclo<br>de estados|
|**C**|3|Pagos simulados y<br>Notificaciones|Monedero con saldo simulado, aprobar o<br>rechazar pagos; registrar y enviar<br>notificaciones|
|**D**|4|Plataforma: API<br>Gateway, Autenticación<br>e integración|Emitir tokens, enrutar y proteger<br>peticiones, mantener el Docker Compose<br>general y las pruebas de extremo a<br>extremo|



El equipo D tiene un integrante más porque, además de sus dos componentes, actúa como integrador del sistema completo. 

# **Roles dentro de cada equipo** 

Cada integrante asume al menos un rol (en los equipos de 3, una persona combina dos roles). Todos los integrantes programan: los roles indican quién responde por cada tema. 

|**Rol**|**Responsabilidades**|
|---|---|
|**Arquitecto representante**|Representa al equipo en el consejo de arquitectura, negocia<br>cambios de contratoyredacta los ADR|
|**Responsable del contrato y**<br>**la documentación**|Mantiene el archivo OpenAPI, el README y la colección de<br>pruebas de la API|
|**Responsable de pruebas**|Diseña y ejecuta las pruebas unitarias y de contrato del<br>servicio|
|**Responsable de despliegue**|Mantiene el Dockerfile, la configuración por variables de<br>entornoylos datos semilla|



# **Consejo de arquitectura** 

Lo integran los cuatro arquitectos representantes, con el docente como moderador. Se reúne una vez por semana durante unos 20 minutos para revisar el avance y los bloqueos entre equipos, aprobar o rechazar solicitudes de cambio a los contratos, y registrar las decisiones comunes en ADR y en un acta. 

# **Reglas de colaboración** 

**1.** Ningún equipo modifica el código de otro. Si necesita algo, lo solicita a través del repositorio de integración. 

**2.** Un contrato solo cambia con la aprobación del consejo de arquitectura. 

**3.** Si un equipo depende de otro que aún no ha terminado, trabaja contra una simulación (mock) generada a partir del contrato; no se permite esperar sin avanzar. 

**4.** Los problemas de integración se resuelven entre los equipos involucrados; si no hay acuerdo, decide el consejo. 

# **3. Decisiones del proyecto** 

Las siguientes decisiones las toma el docente antes de iniciar el proyecto y no se discuten durante el mismo. Están escritas en formato ADR (contexto, decisión y consecuencias) para servir de ejemplo sobre cómo redactar las decisiones de cada equipo. 

# **DEC01. Dominio: cafetería universitaria** 

**Contexto:** El dominio debe ser conocido por todos, para concentrar el esfuerzo en la arquitectura. 

**Decisión:** El sistema gestiona los pedidos de la cafetería de la universidad. 

**Consecuencias:** Los estudiantes conocen el problema y pueden validar los requisitos sin necesidad de un experto externo. 

# **DEC02. Equipo de plataforma** 

**Contexto:** Configurar un API Gateway es poco trabajo para un equipo completo. 

**Decisión:** El equipo D asume el API Gateway, la autenticación y el entorno de integración. 

**Consecuencias:** El equipo D desempeña un rol central en la coordinación técnica y su avance es crítico para el cumplimiento de los hitos. 

# **DEC03. Libertad tecnológica por equipo** 

**Contexto:** Los microservicios permiten que cada servicio utilice la tecnología más adecuada. 

**Decisión:** Cada equipo elige el lenguaje, el framework y la base de datos, y justifica su elección en su ADR001. 

**Consecuencias:** El sistema será heterogéneo, al igual que en la industria. El Acuerdo de arquitectura es obligatorio y cada servicio se evalúa como una caja negra. 

# **DEC04. Contrato primero con OpenAPI 3** 

**Contexto:** Si los equipos programan sin acordar las interfaces, los errores aparecen tarde. 

**Decisión:** Cada servicio publica su contrato en formato OpenAPI 3 y todos los contratos se aprueban antes de programar. 

**Consecuencias:** Se invierte la primera semana en diseño; a cambio, los equipos trabajan en paralelo en simulaciones. 

**DEC05. Base de datos por servicio** 

**Contexto:** Compartir una base de datos acopla los servicios. 

**Decisión:** Cada servicio tiene su propia base de datos en su propio contenedor; solo se accede a los datos de otro servicio a través de su API. 

**Consecuencias:** Algunos datos se duplican (Pedidos guarda el nombre y el precio del producto al realizar la compra). Es correcto y esperado. 

# **DEC06. Comunicación síncrona con REST y JSON** 

**Contexto:** REST con JSON es bien conocido y está presente en prácticamente cualquier tecnología. 

**Decisión:** Los servicios se comunican vía HTTP con REST y JSON; RabbitMQ queda como reto opcional. 

**Consecuencias:** Un servicio caído afecta a quien lo llama; por eso se exige gestionar las fallas. 

# **DEC07. Docker y Docker Compose obligatorios** 

**Contexto:** Independientemente de la tecnología, cada servicio debe ejecutarse de la misma manera en cualquier computador. 

**Decisión:** Cada servicio se entrega en un contenedor y el sistema se levanta con docker compose up. 

**Consecuencias:** La tecnología interna de un servicio no afecta a los demás equipos. 

# **DEC08. Autenticación centralizada con JWT** 

**Contexto:** Validar tokens en cuatro tecnologías multiplica el trabajo y los errores. 

**Decisión:** Autenticación emite tokens JWT con el algoritmo RS256. El gateway los valida y envía la identidad en las cabeceras X-Usuario-Id y X-Usuario-Rol. 

**Consecuencias:** Los servicios de negocio no necesitan librerías de JWT; en la versión final, solo el gateway expone puertos. 

# **DEC09. Integración por hitos** 

**Contexto:** Integrar todo en la última semana casi siempre fracasa. 

**Decisión:** Hay cuatro hitos de integración verificados en clase (18, 23 y 26 de noviembre, y 2 de diciembre). 

**Consecuencias:** Los problemas aparecen temprano, cuando aún hay tiempo para resolverlos. 

# **DEC10. Nota común a todo el curso** 

**Contexto:** Si cada equipo solo responde por su servicio, nadie se ocupa del sistema en su conjunto. 

**Decisión:** El 30 % de la nota corresponde al sistema integrado y es el mismo para los 13 estudiantes. 

**Consecuencias:** La colaboración entre equipos se vuelve necesaria. 

# **4. Fases, actividades y entregables** 

|**Semana**|**Actividades**|**Entregable**|**Hito**|
|---|---|---|---|
|**1 (12 al**<br>**18 nov.)**|Conformación de equipos y roles, elección<br>de tecnología, nivelación en Docker y<br>OpenAPI; redacción y revisión conjunta de<br>los contratos OpenAPI; firma del Acuerdo de<br>arquitectura|Equipos y roles<br>registrados; ADR001;<br>contratos aprobados;<br>Acuerdo firmado;<br>repositorios creados|H1|
|**2 (19 al**<br>**25 nov.)**|Esqueleto andante: cada servicio corre en<br>Docker y responde /health a través del<br>gateway; implementación contra<br>simulaciones; pruebas unitarias|Docker Compose general<br>con todos los servicios;<br>servicio funcional con<br>pruebas unitarias|H2|
|**3 (26**<br>**nov. al 2**<br>**dic.)**|Primera integración real (iniciar sesión,<br>consultar el menú y crear un pedido); flujo<br>completo; pruebas de contrato, integración<br>y extremo a extremo; resiliencia;<br>mediciones|Flujo parcial sin<br>simulaciones; escenario<br>de extremo a extremo<br>aprobado; tabla de<br>mediciones|H3 y H4|
|**Jueves 3**<br>**dic.**|Entrega final: demostración, sustentación<br>individual,reflexiónycoevaluación|Informe final y<br>coevaluación||



# **Qué se verifica en cada hito** 

**1. H1 (miércoles 18 de noviembre):** existen los contratos OpenAPI de los cinco servicios y la tabla de rutas del gateway; los cuatro arquitectos firmaron el Acuerdo. 

**2. H2 (lunes 23 de noviembre):** con docker compose up arrancan todos los contenedores y /health de cada servicio responde a través del gateway. 

**3. H3 (jueves 26 de noviembre):** un usuario se registra, inicia sesión, consulta el menú y crea un pedido; Pedidos consulta el Menú real. 

**4. H4 (miércoles 2 de diciembre):** se ejecuta con éxito el escenario de extremo a extremo, incluidos los casos negativos y la prueba de resiliencia. 

Un hito no cumplido no detiene el proyecto, pero queda registrado en el acta del consejo y afecta la nota del equipo responsable. 

# **Entregables finales (jueves 3 de diciembre)** 

**1.** Repositorio de cada servicio con código, Dockerfile, OpenAPI, README, pruebas y ADR. 

**2.** Repositorio de integración con contratos, Docker Compose general, pruebas de extremo a extremo y actas del consejo. 

**3.** Informe final del curso (máximo 10 páginas) que incluya la arquitectura obtenida, las decisiones principales, la tabla de mediciones y la reflexión. 

**4.** Formato de coevaluación diligenciado por cada estudiante. 

**5. Requisitos de los servicios** 

Cada servicio debe implementar, como mínimo, los endpoints de esta sección; puede agregar más si los registra en su contrato. Todas las rutas externas se consumen a través del gateway con el prefijo /api/v1. Los precios y saldos se expresan en pesos colombianos como números enteros. 

# **Autenticación (equipo D)** 

|**Método**|**Ruta**|**Quién la usa**|**Descripción**|
|---|---|---|---|
|**POST**|/api/v1/auth/registro|Público|Crea un usuario con rol<br>CLIENTE|
|**POST**|/api/v1/auth/login|Público|Devuelve un token JWT con<br>vigencia de 60 minutos|
|**GET**|/api/v1/usuarios/me|Cualquier rol|Datos del usuario autenticado|
|**GET**|/api/v1/auth/llave-publica|Gateway|Llave pública para validar los<br>tokens|



Las contraseñas se almacenan hasheadas (por ejemplo, con bcrypt). Los datos semilla incluyen un usuario ADMIN y otro CAFETERIA. 

# **API Gateway (equipo D)** 

|**Ruta externa**|**Servicio destino**|**Restricción**|
|---|---|---|
|**/api/v1/auth/**|Autenticación|Pública(sin token)|
|**/api/v1/usuarios/**|Autenticación|Requiere token|
|**/api/v1/productos/**|Menú|GET con cualquier token; escritura<br>según rol|
|**/api/v1/pedidos/**|Pedidos|Requiere token|
|**/api/v1/monederos/ y GET**<br>**/api/v1/pagos/**|Pagos|Requiere token|
|**GET y PATCH**<br>**/api/v1/notificaciones/**|Notificaciones|Requiere token|



El gateway valida el token, agrega las cabeceras X-Usuario-Id, X-Usuario-Rol y X-Correlation-ID, y bloquea desde el exterior las rutas internas (POST de pagos y de notificaciones). 

# **Menú (equipo A)** 

Un producto tiene un identificador, un nombre, una descripción, una categoría (DESAYUNO, ALMUERZO, BEBIDA o SNACK), un precio y una disponibilidad. 

|**Método**|**Ruta**|**Quién la usa**|**Descripción**|
|---|---|---|---|
|**GET**|/api/v1/productos|Cualquier rol|Lista productos; filtros<br>?categoria= y<br>?disponible=|
|**GET**|/api/v1/productos/{id}|Cualquier rol y<br>Pedidos|Detalle de un producto|
|**POST**|/api/v1/productos|ADMIN|Crea unproducto|
|**PUT**|/api/v1/productos/{id}|ADMIN|Modifica unproducto|
|**DELETE**|/api/v1/productos/{id}|ADMIN|Retira un producto<br>(borrado lógico)|
|**PATCH**|/api/v1/productos/{id}/disponibilid<br>ad|CAFETERIA o<br>ADMIN|Marca disponible o<br>agotado|



# **Pedidos (equipo B)** 

|**Método**|**Ruta**|**Quién la usa**|**Descripción**|
|---|---|---|---|
|**POST**|/api/v1/pedidos|CLIENTE|Crea un pedido: consulta el<br>Menú, valida disponibilidad,<br>copia nombre y precio,<br>calcula el total; queda en<br>CREADO|
|**GET**|/api/v1/pedidos/{id}|Dueño,<br>CAFETERIA o<br>ADMIN|Detalle de un pedido|
|**GET**|/api/v1/pedidos|Cualquier rol|CLIENTE ve los suyos;<br>CAFETERIA y ADMIN filtran<br>con ?estado=|
|**POST**|/api/v1/pedidos/{id}/pagar|Dueño|Solicita el cobro a Pagos; si<br>se aprueba pasa a PAGADO y<br>avisa a Notificaciones|
|**PATCH**|/api/v1/pedidos/{id}/estado|CAFETERIA|Avanza el estado; al pasar a<br>LISTO avisa a Notificaciones|
|**POST**|/api/v1/pedidos/{id}/cancelar|Dueño|Cancela el pedido, solo si<br>está en CREADO|



# **Pagos simulados (equipo C)** 

Cada cliente tiene un monedero que se crea automáticamente con un saldo inicial de $50.000 la primera vez que se consulta o se utiliza. 

|**Método**|**Ruta**|**Quién la usa**|**Descripción**|
|---|---|---|---|
|**POST**|/api/v1/pagos|Solo Pedidos<br>(interna)|Si el saldo alcanza, lo<br>descuenta y responde<br>APROBADO; si no,<br>RECHAZADO con<br>SALDO_INSUFICIENTE|
|**GET**|/api/v1/pagos/{id}|Dueño o ADMIN|Detalle de unpago|
|**GET**|/api/v1/monederos/me|CLIENTE|Saldo actual|
|**POST**|/api/v1/monederos/{usuarioId}/r<br>ecargas|ADMIN|Recarga saldo a un cliente|



# **Notificaciones (equipo C)** 

El envío es simulado: la notificación se guarda en la base de datos y se registra un mensaje en el log del servicio. 

|**Método**|**Ruta**|**Quién la usa**|**Descripción**|
|---|---|---|---|
|**POST**|/api/v1/notificaciones|Solo Pedidos<br>(interna)|Registra una notificación<br>PEDIDO_PAGADO o<br>PEDIDO_LISTO|
|**GET**|/api/v1/notificaciones|CLIENTE|Lista las notificaciones del<br>usuario|
|**PATCH**|/api/v1/notificaciones/{id}/leida|CLIENTE|Marca una notificación<br>como leída|



**Requisitos técnicos comunes a todos los servicios** 

- Contrato OpenAPI 3 actualizado y documentación visible (Swagger UI o equivalente). 

- El endpoint /health responde con el código de estado 200 cuando el servicio está listo. 

- Dockerfile propio y base de datos en su propio contenedor. 

- Configuración mediante variables de entorno (puertos, URL de otros servicios, credenciales). 

- Logs en la salida estándar que incluyan el X-Correlation-ID de cada petición. 

- Respuestas de error en el formato común del Acuerdo de arquitectura. 

- Pruebas unitarias de las principales reglas de negocio. 

- Datos semilla para probar sin cargar información manualmente. 

- README que permita a otro equipo ejecutar el servicio sin tener que preguntar nada. 

- ADR001 de tecnología y los demás ADR del equipo. 

# **6. Prueba de aceptación: el almuerzo de Ana** 

Este escenario es la prueba de aceptación del sistema completo (hito H4). El equipo D lo automatiza mediante una colección de Postman ejecutada con Newman, y todas las peticiones pasan por el gateway. Datos semilla del Menú: "Almuerzo ejecutivo" a $12.000 y "Jugo natural" a $4.000, ambos disponibles. 

# **Flujo principal** 

**1.** Ana se registra. Resultado esperado: 201. 

**2.** Ana inicia sesión. Resultado esperado: código 200 y un token JWT. 

**3.** Ana consulta el menú disponible. Resultado esperado: aparecen los dos productos con sus respectivos precios. 

**4.** Ana crea un pedido con un almuerzo y un jugo. Resultado esperado: 201, estado CREADO y total $16.000. 

**5.** Ana paga el pedido. Resultado esperado: estado PAGADO, saldo de $34.000 y una notificación PEDIDO_PAGADO. 

**6.** La cafetería cambia el pedido a EN_PREPARACION y luego a LISTO. Resultado esperado: una notificación PEDIDO_LISTO. 

**7.** Ana consulta sus notificaciones. Resultado esperado: dos notificaciones. 

**8.** La cafetería cambia el pedido a ENTREGADO. Resultado esperado: 200. 

# **Casos negativos** 

**1.** Petición sin token a /api/v1/pedidos. Resultado esperado: 401 desde el gateway. 

**2.** Ana intenta crear un producto. Resultado esperado: 403. 

**3.** Ana pide un producto agotado. Resultado esperado: 409 con código PRODUCTO_NO_DISPONIBLE. 

**4.** Ana intenta pagar un pedido de $60.000 con su saldo restante. Resultado esperado: 422 con código SALDO_INSUFICIENTE; el pedido sigue en estado CREADO. 

**5.** Se intenta pasar un pedido de CREADO a LISTO directamente. Resultado esperado: 409 con código TRANSICION_INVALIDA. 

**6.** Ana intenta cancelar un pedido ya pagado. Resultado esperado: 409 con código TRANSICION_INVALIDA. 

# **Prueba de resiliencia** 

Se detiene Notificaciones con docker compose stop notificaciones y Ana paga un pedido nuevo. Resultado esperado: el pago se aprueba y el pedido queda en estado PAGADO. La falla queda registrada en el log de Pedidos, pero no impide completar la compra. Al reiniciar Notificaciones, el sistema sigue funcionando sin intervención manual. 

# **7. Evaluación** 

La nota del proyecto (escala de 0,0 a 5,0) tiene tres componentes: 40 % por el servicio del equipo, 30 % por el sistema integrado (nota común para los 13 estudiantes) y 30 % individual. 

|**Componente**|**Peso**|**Quién recibe la nota**|**Cómo se evalúa**|
|---|---|---|---|
|**Servicio del equipo**|40 %|Cada integrante del<br>equipo|Rúbrica A|
|**Sistema integrado**|30 %|Los 13 estudiantes por<br>igual|Rúbrica B|
|**Sustentación individual**|20 %|Cada estudiante|Preguntas del docente el<br>jueves 3 de diciembre|
|**Coevaluación**|10 %|Cada estudiante|Promedio de la calificación de<br>sus compañeros|



# **Sustentación** 

Cualquier integrante debe poder explicar cualquier parte del servicio de su equipo. Preguntas de ejemplo: ¿qué pasa en el sistema si su servicio deja de responder? ¿por qué eligieron esa tecnología? Muestre en los logs el recorrido de una petición con el identificador de correlación. ¿Qué cambio de contrato pidió o le pidieron, y cómo se resolvió? 

# **Herramientas sugeridas** 

Swagger Editor (contratos), Docker y Docker Compose, Postman y Newman (pruebas y simulaciones), WireMock (simulaciones), Schemathesis (pruebas desde OpenAPI), Pact (pruebas de contrato, opcional), jwt.io (inspección de tokens) y RabbitMQ (reto opcional). Para el gateway, el equipo D puede usar Spring Cloud Gateway, Kong, KrakenD, Traefik u otro, justificándolo en su ADR. 

# **Información de los Grupos** 

|**Grupo **|**Integrantes**|
|---|---|
|**A**|Diego Combariza<br>Henry Rodriguez<br>Jean Carlos Valencia(Arquitecto)|
|**B**|Didier Cristancho<br>Santiago Siachoque<br>Derick Ríos(Arquitecto)|
|**C**|Juan Manuel Pineda (Arquitecto)<br>David Sebastían Quijano<br>David Steven Sanchez|
|**D**|Camilo Antonio Merchán (Arquitecto)<br>Juan Esteban Vargas<br>Brayan Esneider Patiño<br>Camilo Andres Sanchez|



# **Repositorio** 

<u><mark>https://github.com/camilin69/proyecto-final-software-ii.git</mark></u> 

