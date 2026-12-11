<#
Prueba de humo de Notificaciones (Notifications Service) a través del API Gateway y verificación directa fail-closed.
Nunca imprime tokens, secretos ni contraseñas.

Uso:
  # Comprobación rápida (health del Gateway + rechazo 401 sin secreto si -DirectUrl responde):
  .\deploy\smoke-test-gateway.ps1

  # Con credenciales de un cliente de prueba para validar flujo autenticado completo:
  $env:SMOKE_EMAIL = Read-Host 'Correo'
  $env:SMOKE_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Contraseña' -AsSecureString)).Password
  .\deploy\smoke-test-gateway.ps1

  # Apuntando a una instancia local o URL directa específica para probar el 401 sin X-Gateway-Secret:
  .\deploy\smoke-test-gateway.ps1 -DirectUrl http://127.0.0.1:8084

Funciona en Windows PowerShell 5.1 y PowerShell 7.
Código de salida: 0 = bien; 1 = falla en Notificaciones; 2 = no se pudo comprobar por otra causa.
#>
param(
    [string]$GatewayUrl = $(if ($env:API_URL) { $env:API_URL } else { 'https://cafe-api.yung-accountant.com' }),
    [string]$DirectUrl = $(if ($env:NOTIFICATIONS_DIRECT_URL) { $env:NOTIFICATIONS_DIRECT_URL } else { '' })
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$apiUrl = $GatewayUrl.TrimEnd('/')
$explicitDirect = [bool]$DirectUrl
$directTarget = $(if ($DirectUrl) { $DirectUrl } else { 'http://127.0.0.1:8084' }).TrimEnd('/')

$script:failed = $false
$http = New-Object System.Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(20)
$http.DefaultRequestHeaders.Add('User-Agent', 'notifications-smoke-test/1.0')

function Write-Ok($text) { Write-Output "OK    $text" }
function Write-Aviso($text) { Write-Output "AVISO $text" }
function Write-Fail($text) { $script:failed = $true; Write-Output "FAIL  $text" }

function Stop-Smoke([int]$code, [string]$text = 'Notificaciones responde bien') {
    if ($script:failed) { $code = 1; $text = 'FALLA en Notificaciones' }
    Write-Output "Resultado: $text"
    $http.Dispose()
    exit $code
}

function Invoke-Http(
    [string]$baseUrl,
    [string]$method,
    [string]$path,
    [string]$token = '',
    [string]$json = '',
    [hashtable]$extraHeaders = @{}
) {
    $request = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::new($method)), "$baseUrl$path"
    if ($token) {
        $request.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue 'Bearer', $token
    }
    foreach ($key in $extraHeaders.Keys) {
        $null = $request.Headers.TryAddWithoutValidation($key, [string]$extraHeaders[$key])
    }
    if ($json) {
        $request.Content = New-Object System.Net.Http.StringContent $json, ([Text.Encoding]::UTF8), 'application/json'
    }
    try {
        $response = $http.SendAsync($request).GetAwaiter().GetResult()
        $rawText = [Text.Encoding]::UTF8.GetString($response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } catch {
        return [pscustomobject]@{ Status = 0; Body = $null; RawText = ''; CorrelationId = '' }
    }
    $body = $null
    try { $body = ConvertFrom-Json $rawText } catch { $body = $null }
    $values = $null
    $correlationId = ''
    if ($response.Headers.TryGetValues('X-Correlation-ID', [ref]$values)) { $correlationId = @($values)[0] }
    return [pscustomobject]@{
        Status = [int]$response.StatusCode
        Body = $body
        RawText = $rawText
        CorrelationId = $correlationId
    }
}

function Get-Detail($r) {
    $errCode = if ($r.Body -and $r.Body.PSObject.Properties['code']) { $r.Body.code } else { '' }
    "HTTP $($r.Status) $errCode (X-Correlation-ID: $($r.CorrelationId))"
}

function Invoke-Login([string]$email, [string]$password) {
    $payload = ConvertTo-Json @{ email = $email; password = $password } -Compress
    Invoke-Http $apiUrl 'POST' '/api/v1/auth/login' '' $payload
}

Write-Output "Gateway: $apiUrl"
Write-Output "Directo: $directTarget"

# 1. Health vía Gateway
$r = Invoke-Http $apiUrl 'GET' '/health/notifications'
if ($r.Status -eq 200 -and $r.Body -and $r.Body.status -eq 'UP' -and $r.Body.service -eq 'notifications-service') {
    Write-Ok '1. GET /health/notifications (200 UP)'
} elseif ($r.Status -eq 0) {
    Write-Aviso '1. No se pudo conectar con el Gateway'
    if (-not $explicitDirect) { Stop-Smoke 2 'no se pudo comprobar' }
} else {
    Write-Fail "1. GET /health/notifications: $(Get-Detail $r). ¿NOTIFICATIONS_UPSTREAM registrado y contenedor healthy?"
}

# 2. Rechazo 401 directo sin X-Gateway-Secret (fail-closed)
$directHeaders = @{
    'X-User-ID' = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
    'X-User-Role' = 'CUSTOMER'
}
$r = Invoke-Http $directTarget 'GET' '/api/v1/notifications' '' '' $directHeaders
if ($r.Status -eq 401 -and $r.Body -and $r.Body.code -eq 'UNAUTHORIZED') {
    Write-Ok "2. Rechazo directo sin X-Gateway-Secret -> 401 UNAUTHORIZED ($directTarget)"
} elseif ($r.Status -eq 0) {
    if ($explicitDirect) {
        Write-Fail "2. No hubo conexión hacia -DirectUrl $directTarget"
    } else {
        Write-Aviso "2. Servicio directo no accesible en $directTarget (en VPS o local Compose usar -DirectUrl)"
    }
} else {
    Write-Fail "2. Rechazo directo sin X-Gateway-Secret: esperado 401 UNAUTHORIZED, recibido $(Get-Detail $r)"
}

# 3. Rechazo 401 vía Gateway sin token Bearer
$r = Invoke-Http $apiUrl 'GET' '/api/v1/notifications'
if ($r.Status -eq 401) {
    Write-Ok '3. GET /api/v1/notifications sin Bearer vía Gateway -> 401'
} elseif ($r.Status -eq 0) {
    Write-Aviso '3. Gateway inaccesible para comprobar rechazo 401 sin token'
} else {
    Write-Fail "3. GET /api/v1/notifications sin Bearer vía Gateway: esperado 401, recibido $(Get-Detail $r)"
}

# 4. Validaciones básicas autenticadas vía Gateway
if (-not $env:SMOKE_EMAIL -or -not $env:SMOKE_PASSWORD) {
    Write-Aviso '4. Faltan SMOKE_EMAIL y SMOKE_PASSWORD; omitiendo validaciones autenticadas'
    if ($script:failed) { Stop-Smoke 1 }
    Stop-Smoke 2 'solo se comprobaron /health y rechazos 401'
}

$login = Invoke-Login $env:SMOKE_EMAIL $env:SMOKE_PASSWORD
if ($login.Status -ne 200 -or -not $login.Body -or -not $login.Body.accessToken) {
    Write-Aviso "4. POST /api/v1/auth/login falló: $(Get-Detail $login). No es una falla de Notificaciones"
    Stop-Smoke 2 'no se pudo iniciar sesión'
}
$token = $login.Body.accessToken
Write-Ok '4. POST /api/v1/auth/login'

# 4a. Listar notificaciones propias (debe ser arreglo JSON directo)
$r = Invoke-Http $apiUrl 'GET' '/api/v1/notifications' $token
if ($r.Status -eq 200 -and $r.RawText.TrimStart().StartsWith('[')) {
    $count = @($r.Body | Where-Object { $_ }).Count
    Write-Ok "4a. GET /api/v1/notifications ($count notificaciones, X-Correlation-ID=$($r.CorrelationId))"
} else {
    Write-Fail "4a. GET /api/v1/notifications: $(Get-Detail $r). Un 401 suele indicar GATEWAY_SHARED_SECRET distinto"
}

# 4b. Filtro booleano válido (?isRead=false)
$r = Invoke-Http $apiUrl 'GET' '/api/v1/notifications?isRead=false' $token
if ($r.Status -eq 200 -and $r.RawText.TrimStart().StartsWith('[')) {
    Write-Ok '4b. GET /api/v1/notifications?isRead=false -> 200 arreglo JSON'
} else {
    Write-Fail "4b. GET /api/v1/notifications?isRead=false: $(Get-Detail $r)"
}

# 4c. Filtro inválido -> 400 VALIDATION_ERROR
$r = Invoke-Http $apiUrl 'GET' '/api/v1/notifications?isRead=invalid' $token
if ($r.Status -eq 400 -and $r.Body -and $r.Body.code -eq 'VALIDATION_ERROR') {
    Write-Ok '4c. GET /api/v1/notifications?isRead=invalid -> 400 VALIDATION_ERROR'
} else {
    Write-Fail "4c. GET /api/v1/notifications?isRead=invalid: esperado 400 VALIDATION_ERROR, recibido $(Get-Detail $r)"
}

# 4d. Verificar que un CUSTOMER no puede invocar POST /api/v1/notifications (ruta interna SERVICE)
$fakeNotif = ConvertTo-Json @{
    userId = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
    orderId = "smoke-$([guid]::NewGuid().ToString('N'))"
    type = 'ORDER_PAID'
} -Compress
$r = Invoke-Http $apiUrl 'POST' '/api/v1/notifications' $token $fakeNotif
if ($r.Status -eq 403) {
    Write-Ok '4d. POST /api/v1/notifications con rol CUSTOMER bloqueado -> 403 FORBIDDEN'
} else {
    Write-Fail "4d. POST /api/v1/notifications con rol CUSTOMER: esperado 403, recibido $(Get-Detail $r)"
}

# 4e. Marcar notificación inexistente como leída -> 404 NOTIFICATION_NOT_FOUND
$r = Invoke-Http $apiUrl 'PATCH' '/api/v1/notifications/00000000-0000-4000-8000-000000000000/read' $token
if ($r.Status -eq 404 -and $r.Body -and $r.Body.code -eq 'NOTIFICATION_NOT_FOUND' -and $r.CorrelationId) {
    Write-Ok '4e. PATCH /api/v1/notifications/{inexistente}/read -> 404 NOTIFICATION_NOT_FOUND'
} else {
    Write-Fail "4e. PATCH /api/v1/notifications/{inexistente}/read: esperado 404 NOTIFICATION_NOT_FOUND, recibido $(Get-Detail $r)"
}

Stop-Smoke 0
