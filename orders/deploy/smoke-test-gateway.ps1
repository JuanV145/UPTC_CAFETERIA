<#
Prueba de humo de Pedidos a través del gateway real. Nunca imprime tokens ni contraseñas.

  $env:SMOKE_EMAIL = Read-Host 'Correo'
  $env:SMOKE_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Contraseña' -AsSecureString)).Password
  .\deploy\smoke-test-gateway.ps1         # crea un pedido (queda en CREATED)
  .\deploy\smoke-test-gateway.ps1 -Pay    # además lo paga: descuenta saldo real

Opcionales: API_URL, SMOKE_STAFF_EMAIL y SMOKE_STAFF_PASSWORD (la cafetería lista los pedidos).
Funciona con Windows PowerShell 5.1 y PowerShell 7.

Código de salida: 0 = bien; 1 = falla de Pedidos; 2 = no se pudo comprobar por otra causa.
#>
param([switch]$Pay)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$apiUrl = 'https://cafe-api.yung-accountant.com'
if ($env:API_URL) { $apiUrl = $env:API_URL }
$apiUrl = $apiUrl.TrimEnd('/')
$script:failed = $false
$http = New-Object System.Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(30)
$http.DefaultRequestHeaders.Add('User-Agent', 'orders-smoke-test/1.0')

function Write-Ok($text) { Write-Output "OK    $text" }
function Write-Aviso($text) { Write-Output "AVISO $text" }
function Write-Fail($text) { $script:failed = $true; Write-Output "FAIL  $text" }

function Stop-Smoke([int]$code, [string]$text = 'Pedidos responde bien') {
    if ($script:failed) { $code = 1; $text = 'FALLA en Pedidos' }
    Write-Output "Resultado: $text"
    $http.Dispose()
    exit $code
}

# Returns Status (0 = no connection), Body (parsed JSON or $null) and CorrelationId.
function Invoke-Api([string]$method, [string]$path, [string]$token, [string]$json) {
    $request = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::new($method)), "$apiUrl$path"
    if ($token) { $request.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue 'Bearer', $token }
    if ($json) { $request.Content = New-Object System.Net.Http.StringContent $json, ([Text.Encoding]::UTF8), 'application/json' }
    try {
        $response = $http.SendAsync($request).GetAwaiter().GetResult()
        # Decoded as UTF-8 even if the response does not declare a charset.
        $text = [Text.Encoding]::UTF8.GetString($response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    } catch {
        return [pscustomobject]@{ Status = 0; Body = $null; CorrelationId = '' }
    }
    $body = $null
    try { $body = ConvertFrom-Json $text } catch { $body = $null }
    $values = $null
    $correlationId = ''
    if ($response.Headers.TryGetValues('X-Correlation-ID', [ref]$values)) { $correlationId = @($values)[0] }
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $body; CorrelationId = $correlationId }
}

function Get-Detail($r) { "HTTP $($r.Status) $($r.Body.code) (X-Correlation-ID: $($r.CorrelationId))" }

function Invoke-Login([string]$email, [string]$password) {
    Invoke-Api 'POST' '/api/v1/auth/login' '' (ConvertTo-Json @{ email = $email; password = $password } -Compress)
}

Write-Output "Gateway: $apiUrl"

# 1. Health
$r = Invoke-Api 'GET' '/health/orders'
if ($r.Status -eq 200 -and $r.Body.status -eq 'UP') {
    Write-Ok '1. GET /health/orders'
} elseif ($r.Status -eq 0) {
    Write-Aviso '1. No se pudo conectar con el gateway'
    Stop-Smoke 2 'no se pudo comprobar'
} else {
    Write-Fail "1. GET /health/orders: $(Get-Detail $r). ¿ORDERS_UPSTREAM registrado y contenedor healthy?"
}

# 2. Login
if (-not $env:SMOKE_EMAIL -or -not $env:SMOKE_PASSWORD) {
    Write-Aviso '2. Faltan SMOKE_EMAIL y SMOKE_PASSWORD'
    Stop-Smoke 2 'solo se comprobó /health'
}
$r = Invoke-Login $env:SMOKE_EMAIL $env:SMOKE_PASSWORD
if ($r.Status -ne 200 -or -not $r.Body.accessToken) {
    Write-Aviso "2. POST /api/v1/auth/login: $(Get-Detail $r). No es una falla de Pedidos"
    Stop-Smoke 2 'no se pudo iniciar sesión'
}
$customerToken = $r.Body.accessToken
Write-Ok '2. POST /api/v1/auth/login'

# 3. List orders
$r = Invoke-Api 'GET' '/api/v1/orders' $customerToken
if ($r.Status -eq 200) {
    Write-Ok "3. GET /api/v1/orders ($(@($r.Body | Where-Object { $_ }).Count) pedidos)"
} else {
    Write-Fail "3. GET /api/v1/orders: $(Get-Detail $r). Un 401 aquí suele ser GATEWAY_SHARED_SECRET distinto"
}

# 4. Menu
$r = Invoke-Api 'GET' '/api/v1/products?isAvailable=true' $customerToken
if ($r.Status -ne 200) {
    Write-Aviso "4. Menú no desplegado o no disponible: $(Get-Detail $r)"
    Stop-Smoke 0 'Menú no desplegado; no se pudo crear un pedido'
}
$products = $r.Body
if ($r.Body.PSObject.Properties['items']) { $products = $r.Body.items }
elseif ($r.Body.PSObject.Properties['content']) { $products = $r.Body.content }
$product = @($products | Where-Object { $_.isAvailable })[0]
if (-not $product) {
    Write-Aviso '4. El Menú no tiene productos disponibles'
    Stop-Smoke 0 'sin productos; no se pudo crear un pedido'
}
Write-Ok '4. GET /api/v1/products'

# 5. Create order
$order = @{ items = @(@{ productId = $product.id; quantity = 1 }) }
$r = Invoke-Api 'POST' '/api/v1/orders' $customerToken (ConvertTo-Json $order -Depth 4 -Compress)
if ($r.Status -eq 201 -and $r.Body.status -eq 'CREATED') {
    $orderId = $r.Body.id
    Write-Ok "5. POST /api/v1/orders (pedido $orderId, total $($r.Body.total))"
    Write-Output "      X-Correlation-ID: $($r.CorrelationId)"
} else {
    Write-Fail "5. POST /api/v1/orders: $(Get-Detail $r). Con MENU_SERVICE_UNAVAILABLE ejecuta check-service-token.sh"
    Stop-Smoke 1
}

# 6. Pay (optional)
if ($Pay) {
    $r = Invoke-Api 'POST' "/api/v1/orders/$orderId/pay" $customerToken
    if ($r.Status -eq 200 -and $r.Body.status -eq 'PAID') {
        Write-Ok '6. POST /pay (PAID)'
    } elseif ($r.Status -eq 503 -and $r.Body.code -eq 'PAYMENTS_SERVICE_UNAVAILABLE') {
        Write-Aviso '6. POST /pay: Pagos no disponible. Pedidos respondió 503 como indica el contrato'
    } elseif ($r.Status -eq 422 -and $r.Body.code -eq 'INSUFFICIENT_BALANCE') {
        Write-Aviso '6. POST /pay: el cliente de prueba no tiene saldo'
    } else {
        Write-Fail "6. POST /pay: $(Get-Detail $r)"
    }
    Write-Output "      X-Correlation-ID: $($r.CorrelationId)"
}

# 7. Staff list (optional)
if ($env:SMOKE_STAFF_EMAIL -and $env:SMOKE_STAFF_PASSWORD) {
    $r = Invoke-Login $env:SMOKE_STAFF_EMAIL $env:SMOKE_STAFF_PASSWORD
    if ($r.Status -eq 200 -and $r.Body.accessToken) {
        $r = Invoke-Api 'GET' '/api/v1/orders' $r.Body.accessToken
        if ($r.Status -eq 200 -and @($r.Body | Where-Object { $_.id -eq $orderId }).Count -eq 1) {
            Write-Ok '7. La cafetería ve el pedido'
        } else {
            Write-Fail "7. La cafetería no ve el pedido: $(Get-Detail $r)"
        }
    } else {
        Write-Aviso "7. No se pudo iniciar sesión como cafetería: $(Get-Detail $r)"
    }
}

Stop-Smoke 0
