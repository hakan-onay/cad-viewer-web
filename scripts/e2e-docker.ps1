param(
    [switch] $KeepEnvironment,
    [string] $EnvironmentFile
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$composeFile = Join-Path $projectRoot 'docker-compose.yml'
$e2eComposeFile = Join-Path $projectRoot 'docker-compose.e2e.yml'
$composeProject = 'cad-viewer-e2e'
$webPort = 18080
$baseUrl = "http://localhost:$webPort"
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("cad-viewer-e2e-" + [Guid]::NewGuid().ToString('N'))
$externalEnvironmentFile = -not [string]::IsNullOrWhiteSpace($EnvironmentFile)
$envPath = if ($externalEnvironmentFile) {
    [System.IO.Path]::GetFullPath($EnvironmentFile)
}
else {
    Join-Path $tempRoot 'e2e.env'
}
$script:passed = 0
$completed = $false

function Write-Utf8NoBom([string] $Path, [string] $Content) {
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $encoding)
}

function New-RandomBase64([int] $ByteCount) {
    $bytes = New-Object byte[] $ByteCount
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) }
    finally { $generator.Dispose() }
    return [Convert]::ToBase64String($bytes)
}

function Complete-Check([string] $Name) {
    $script:passed += 1
    Write-Host "[PASS] $Name" -ForegroundColor Green
}

function Assert-Status($Response, [int[]] $Expected, [string] $Name) {
    if ($Expected -notcontains $Response.Status) {
        throw "$Name basarisiz: beklenen HTTP $($Expected -join '/'), gercek HTTP $($Response.Status)."
    }
    Complete-Check $Name
}

function Assert-True([bool] $Condition, [string] $Name) {
    if (-not $Condition) { throw "$Name basarisiz." }
    Complete-Check $Name
}

function Assert-Header([string] $Headers, [string] $Pattern, [string] $Name) {
    if ($Headers -notmatch $Pattern) { throw "$Name basarisiz: beklenen yanit basligi bulunamadi." }
    Complete-Check $Name
}

function Invoke-CadApi {
    param(
        [ValidateSet('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS')]
        [string] $Method = 'GET',
        [Parameter(Mandatory = $true)] [string] $Path,
        [string] $CookieJar,
        [hashtable] $Headers = @{},
        $JsonBody = $null,
        [string[]] $Form = @(),
        [string] $OutputFile
    )

    $requestId = [Guid]::NewGuid().ToString('N')
    $headerPath = Join-Path $tempRoot "$requestId.headers"
    $bodyPath = if ($OutputFile) { $OutputFile } else { Join-Path $tempRoot "$requestId.body" }
    $curlArgs = @(
        '--silent', '--show-error', '--request', $Method,
        '--output', $bodyPath, '--dump-header', $headerPath,
        '--write-out', '%{http_code}', "$baseUrl$Path"
    )

    if ($CookieJar) {
        $curlArgs += @('--cookie', $CookieJar, '--cookie-jar', $CookieJar)
    }
    if ($Headers.Count -gt 0) {
        $requestHeaderPath = Join-Path $tempRoot "$requestId.request-headers"
        $headerLines = @()
        foreach ($name in $Headers.Keys) {
            $value = [string] $Headers[$name]
            if ($name -match '[\r\n:]' -or $value -match '[\r\n]') {
                throw 'Test isteginde gecersiz HTTP header karakteri bulundu.'
            }
            $headerLines += ("{0}: {1}" -f $name, $value)
        }
        Write-Utf8NoBom $requestHeaderPath ($headerLines -join "`r`n")
        # PowerShell 5.1 native komut aktarimi, ETag icindeki cift tirnaklari
        # dusurebilir. curl header dosyasi ham RFC degerini aynen korur.
        $curlArgs += @('--header', "@$requestHeaderPath")
    }
    if ($null -ne $JsonBody) {
        $jsonPath = Join-Path $tempRoot "$requestId.json"
        Write-Utf8NoBom $jsonPath ($JsonBody | ConvertTo-Json -Depth 30 -Compress)
        $curlArgs += @('--header', 'Content-Type: application/json', '--data-binary', "@$jsonPath")
    }
    foreach ($part in $Form) { $curlArgs += @('--form', $part) }

    $statusOutput = & curl.exe @curlArgs
    $curlExit = $LASTEXITCODE
    if ($curlExit -ne 0) { throw "HTTP istegi calistirilamadi: $Method $Path (curl=$curlExit)." }
    $statusText = (($statusOutput | Out-String).Trim())
    if ($statusText -notmatch '^\d{3}$') { throw "HTTP durum kodu okunamadi: $Method $Path." }

    return [PSCustomObject]@{
        Status = [int] $statusText
        Headers = if (Test-Path $headerPath) { Get-Content $headerPath -Raw } else { '' }
        Body = if ((-not $OutputFile) -and (Test-Path $bodyPath)) { Get-Content $bodyPath -Raw } else { '' }
    }
}

function Convert-ResponseJson($Response) {
    if ([string]::IsNullOrWhiteSpace($Response.Body)) { throw 'JSON yaniti bos geldi.' }
    return $Response.Body | ConvertFrom-Json
}

function Get-CsrfToken([string] $CookieJar) {
    $response = Invoke-CadApi -Path '/api/auth/csrf' -CookieJar $CookieJar
    if ($response.Status -ne 200) { throw "CSRF belirteci alinamadi (HTTP $($response.Status))." }
    $null = Convert-ResponseJson $response

    # Spring Security SPA/BREACH korumasi response body'sinde maskeli token
    # dondurur. X-XSRF-TOKEN header'i ise tarayicinin okuyacagi cookie'deki
    # ham deger olmalidir. curl cookie jar bu davranisi gercek tarayici gibi
    # tekrarlar ve Windows PowerShell'de de kararlı calisir.
    $csrfValue = $null
    if (Test-Path $CookieJar) {
        foreach ($line in (Get-Content $CookieJar)) {
            if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith('#')) { continue }
            $parts = $line -split "`t"
            if ($parts.Count -ge 7 -and $parts[5] -eq 'XSRF-TOKEN') {
                $csrfValue = $parts[6]
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace([string] $csrfValue)) {
        $cookieHeader = [regex]::Match(
            $response.Headers, '(?im)^Set-Cookie:\s*XSRF-TOKEN=([^;]+)')
        if ($cookieHeader.Success) { $csrfValue = $cookieHeader.Groups[1].Value }
    }
    if ([string]::IsNullOrWhiteSpace([string] $csrfValue)) {
        throw 'XSRF-TOKEN cookie degeri okunamadi.'
    }
    return [Uri]::UnescapeDataString([string] $csrfValue)
}

function Login-TestUser([string] $Username, [string] $Password, [string] $CookieJar) {
    $csrf = Get-CsrfToken $CookieJar
    $response = Invoke-CadApi -Method POST -Path '/api/auth/login' -CookieJar $CookieJar `
        -Headers @{ 'X-XSRF-TOKEN' = $csrf } -JsonBody @{
            username = $Username
            password = $Password
            captchaToken = $null
        }
    $accessToken = if ($response.Status -eq 200) {
        [string] (Convert-ResponseJson $response).accessToken
    }
    else { '' }
    return [PSCustomObject]@{ Response = $response; Csrf = $csrf; AccessToken = $accessToken }
}

function New-TestCompanyManager {
    param(
        $RootSession,
        [string] $RootCookieJar,
        [string] $Username,
        [string] $PermanentPassword,
        [string] $CompanyName,
        [string] $ManagerCookieJar
    )

    # Uzun E2E kosularinda 10 dakikalik access token suresine bagli kalma.
    $RootSession = Login-TestUser 'e2e-superuser' 'E2e!SuperuserPassword123' $RootCookieJar
    Assert-Status $RootSession.Response @(200) "SuperUser oturum yenileme: $CompanyName"

    $rootCsrf = Get-CsrfToken $RootCookieJar
    $companyResponse = Invoke-CadApi -Method POST -Path '/api/admin/companies' -CookieJar $RootCookieJar `
        -Headers @{ Authorization = "Bearer $($RootSession.AccessToken)"; 'X-XSRF-TOKEN' = $rootCsrf } `
        -JsonBody @{
            name = $CompanyName; taxNumber = ''; taxOffice = ''; phone = '+90 312 000 00 00';
            email = "$Username@example.test"; address = 'E2E Test Address'; active = $true;
            logoDataUrl = $null
        }
    Assert-Status $companyResponse @(201) "Sirket olusturma: $CompanyName"
    $companyId = [string] (Convert-ResponseJson $companyResponse).id

    $temporaryPassword = 'Temporary!Provision123'
    $managerResponse = Invoke-CadApi -Method POST -Path '/api/admin/users' -CookieJar $RootCookieJar `
        -Headers @{ Authorization = "Bearer $($RootSession.AccessToken)"; 'X-XSRF-TOKEN' = $rootCsrf } `
        -JsonBody @{
            firstName = 'E2E'; lastName = 'Manager'; username = $Username; phone = '';
            companyId = $companyId; role = 'COMPANY_ADMIN'; temporaryPassword = $temporaryPassword;
            active = $true
        }
    Assert-Status $managerResponse @(201) "Sirket yoneticisi olusturma: $Username"

    $temporaryLogin = Login-TestUser $Username $temporaryPassword $ManagerCookieJar
    Assert-Status $temporaryLogin.Response @(200) "Gecici sifreyle giris: $Username"
    Assert-True ((Convert-ResponseJson $temporaryLogin.Response).user.mustChangePassword -eq $true) `
        "Gecici sifre degisim zorunlulugu: $Username"

    $passwordChange = Invoke-CadApi -Method POST -Path '/api/profile/password' -CookieJar $ManagerCookieJar `
        -Headers @{ Authorization = "Bearer $($temporaryLogin.AccessToken)"; 'X-XSRF-TOKEN' = $temporaryLogin.Csrf } `
        -JsonBody @{ currentPassword = $temporaryPassword; newPassword = $PermanentPassword }
    Assert-Status $passwordChange @(200) "Ilk sifre degisimi: $Username"

    $session = Login-TestUser $Username $PermanentPassword $ManagerCookieJar
    Assert-Status $session.Response @(200) "Kalici sifreyle giris: $Username"
    return [PSCustomObject]@{
        AccessToken = $session.AccessToken
        Csrf = $session.Csrf
        Response = $session.Response
        CompanyId = $companyId
    }
}

New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
$envParent = Split-Path -Parent $envPath
if (-not [string]::IsNullOrWhiteSpace($envParent)) {
    New-Item -ItemType Directory -Path $envParent -Force | Out-Null
}

$envText = @"
POSTGRES_DB=cadviewer_e2e
POSTGRES_USER=cadviewer_e2e
POSTGRES_PASSWORD=$(New-RandomBase64 36)
REDIS_PASSWORD=$(New-RandomBase64 36)
JWT_SECRET_BASE64=$(New-RandomBase64 64)
JWT_ISSUER=cad-viewer-e2e
JWT_AUDIENCE=cad-viewer-e2e-web
SUPERUSER_USERNAME=e2e-superuser
SUPERUSER_PASSWORD=E2e!SuperuserPassword123
SUPERUSER_FULL_NAME=E2E SuperUser
CORS_ALLOWED_ORIGINS=$baseUrl
SECURE_COOKIE=false
RATE_LIMIT_ENABLED=true
RATE_LIMIT_FAIL_CLOSED=true
LOGIN_MAX_ATTEMPTS=8
ACCOUNT_LOCK_DURATION=15m
TURNSTILE_ENABLED=false
FTP_HOST=ftp
FTP_PORT=21
FTP_USERNAME=e2e-cadviewer
FTP_PASSWORD=E2eFtpPassword123456
FTP_BASE_PATH=cad-viewer-e2e
FTP_TLS_ENABLED=false
FTP_TLS_IMPLICIT=false
FTP_PASSIVE_MODE=true
FTP_ALLOW_PLAINTEXT=true
FTP_LEGACY_MIGRATION_ENABLED=true
WEB_PORT=$webPort
"@
Write-Utf8NoBom $envPath $envText

$composeArgs = @('-p', $composeProject, '--env-file', $envPath, '-f', $composeFile, '-f', $e2eComposeFile)

function Invoke-E2EDatabaseScalar([string] $Sql) {
    $output = & docker compose @composeArgs exec -T postgres `
        psql -U cadviewer_e2e -d cadviewer_e2e -Atqc $Sql
    if ($LASTEXITCODE -ne 0) { throw 'E2E PostgreSQL dogrulama sorgusu calistirilamadi.' }
    return (($output | Out-String).Trim())
}

Push-Location $projectRoot
try {
    Get-Command docker -ErrorAction Stop | Out-Null
    Get-Command curl.exe -ErrorAction Stop | Out-Null
    docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose v2 bulunamadi.' }

    Write-Host 'Izole PostgreSQL, Redis, backend ve frontend test ortami kuruluyor...' -ForegroundColor Cyan
    docker compose @composeArgs config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'E2E Docker yapilandirmasi dogrulanamadi.' }
    docker compose @composeArgs down --volumes --remove-orphans | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Onceki izole E2E ortami temizlenemedi.' }
    # Hareketli tag kullanan taban imajlar her kosuda registry'den yenilenir.
    # Aksi halde yerel Docker cache'i guvenlik yamasi cikmis eski bir OS
    # katmanini aylarca yeniden kullanabilir ve image CVE kapisi yanlis kalir.
    docker compose @composeArgs build --pull
    if ($LASTEXITCODE -ne 0) { throw 'E2E container image build basarisiz.' }
    docker compose @composeArgs up -d --remove-orphans
    if ($LASTEXITCODE -ne 0) { throw 'E2E containerlari baslatilamadi.' }

    $ready = $false
    for ($attempt = 1; $attempt -le 90; $attempt++) {
        try {
            $health = Invoke-CadApi -Path '/healthz'
            $backend = Invoke-CadApi -Path '/api/auth/csrf' -CookieJar (Join-Path $tempRoot 'probe.cookies')
            if ($health.Status -eq 200 -and $backend.Status -eq 200) { $ready = $true; break }
        }
        catch { }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) { throw 'Uygulama 180 saniye icinde hazir olmadi.' }
    Complete-Check 'Docker saglik ve backend hazirlik kontrolu'

    $root = Invoke-CadApi -Path '/'
    Assert-Status $root @(200) 'SPA ana sayfasi'
    Assert-Header $root.Headers '(?im)^X-Content-Type-Options:\s*nosniff\s*$' 'MIME sniffing korumasi'
    Assert-Header $root.Headers '(?im)^X-Frame-Options:\s*DENY\s*$' 'Clickjacking korumasi'
    Assert-Header $root.Headers '(?im)^Content-Security-Policy:\s*.+frame-ancestors ''none''' 'Content Security Policy'
    Assert-Header $root.Headers '(?im)^Cross-Origin-Embedder-Policy:\s*require-corp\s*$' 'Cross-origin embedder izolasyonu'
    Assert-Header $root.Headers '(?im)^Content-Security-Policy:\s*.*style-src ''self'' ''nonce-[a-f0-9]+''.*$' 'CSP stil nonce politikasi'
    Assert-True ($root.Headers -notmatch "(?im)^Content-Security-Policy:.*style-src[^;]*'unsafe-inline'") 'CSP unsafe-inline stil reddi'
    Assert-True ($root.Body -notmatch '__CSP_NONCE__') 'CSP nonce sablonunun yanita sizmamasi'
    Assert-True ($root.Body -match '(?i)nonce="[a-f0-9]+"') 'CSP nonce degerinin HTML etiketlerine uygulanmasi'

    $fakeAssetRoot = Invoke-CadApi -Path '/assets%20/'
    Assert-Status $fakeAssetRoot @(404) 'Bosluk eklenmis asset kokunun reddi'
    $fakeBrandingAsset = Invoke-CadApi -Path '/assets/branding%20/'
    Assert-Status $fakeBrandingAsset @(404) 'Bosluk eklenmis branding yolunun reddi'
    $fakeAssetDelimiter = Invoke-CadApi -Path '/assets..;/'
    Assert-Status $fakeAssetDelimiter @(404) 'Gecersiz asset ayiracinin reddi'

    $unknownSpaRoute = Invoke-CadApi -Path '/anything'
    Assert-Status $unknownSpaRoute @(404) 'Bilinmeyen SPA rotasinin reddi'

    $originalUrlBypass = Invoke-CadApi -Path '/' -Headers @{ 'X-Original-URL' = '/api/projects' }
    Assert-Status $originalUrlBypass @(400) 'X-Original-URL proxy bypass basliginin reddi'
    $rewriteUrlBypass = Invoke-CadApi -Path '/anything' -Headers @{ 'X-Rewrite-URL' = '/api/projects' }
    Assert-Status $rewriteUrlBypass @(400) 'X-Rewrite-URL proxy bypass basliginin reddi'
    Assert-Status (Invoke-CadApi -Path '/robots.txt') @(404) 'Olmayan robots dosyasinda SPA geri donusunun engellenmesi'
    Assert-Status (Invoke-CadApi -Path '/sitemap.xml') @(404) 'Olmayan sitemap dosyasinda SPA geri donusunun engellenmesi'

    $anonymous = Invoke-CadApi -Path '/api/projects'
    Assert-Status $anonymous @(401) 'Kimliksiz proje erisimi reddi'

    $noCsrf = Invoke-CadApi -Method POST -Path '/api/auth/login' -JsonBody @{
        username = 'e2e-superuser'; password = 'E2e!SuperuserPassword123'; captchaToken = $null
    }
    Assert-Status $noCsrf @(403) 'CSRF olmadan giris reddi'

    $removedRegistrationJar = Join-Path $tempRoot 'removed-registration.cookies'
    $removedRegistrationCsrf = Get-CsrfToken $removedRegistrationJar
    $removedRegistration = Invoke-CadApi -Method POST -Path '/api/auth/register' `
        -CookieJar $removedRegistrationJar -Headers @{ 'X-XSRF-TOKEN' = $removedRegistrationCsrf } `
        -JsonBody @{ username = 'self.user'; password = 'Password!123' }
    Assert-Status $removedRegistration @(401, 404) 'Self servis kayit ucunun kaldirilmasi'

    $rootJar = Join-Path $tempRoot 'superuser.cookies'
    $rootSession = Login-TestUser 'e2e-superuser' 'E2e!SuperuserPassword123' $rootJar
    Assert-Status $rootSession.Response @(200) 'SuperUser kullanici adiyla giris'
    $rootAuth = @{ Authorization = "Bearer $($rootSession.AccessToken)" }
    Assert-Status (Invoke-CadApi -Path '/api/projects' -CookieJar $rootJar -Headers $rootAuth) @(403) `
        'SuperUser sirket calisma alanina erisim reddi'
    Assert-Status (Invoke-CadApi -Path '/api/admin/material-catalog' -CookieJar $rootJar -Headers $rootAuth) @(403) `
        'SuperUser eski sistem katalog yonetimine erisim reddi'

    $correlationJar = Join-Path $tempRoot 'correlation.cookies'
    $correlation = Invoke-CadApi -Path '/api/auth/csrf' -CookieJar $correlationJar `
        -Headers @{ 'X-Correlation-ID' = 'e2e-safe-correlation-01' }
    Assert-Header $correlation.Headers '(?im)^X-Correlation-ID:\s*e2e-safe-correlation-01\s*$' 'Korelasyon kimligi'

    $originAllowed = Invoke-CadApi -Method OPTIONS -Path '/api/projects' -Headers @{
        Origin = $baseUrl
        'Access-Control-Request-Method' = 'GET'
        'Access-Control-Request-Headers' = 'authorization'
    }
    Assert-Header $originAllowed.Headers ("(?im)^Access-Control-Allow-Origin:\s*" + [regex]::Escape($baseUrl) + '\s*$') 'CORS izinli origin'
    $originDenied = Invoke-CadApi -Method OPTIONS -Path '/api/projects' -Headers @{
        Origin = 'https://evil.example'
        'Access-Control-Request-Method' = 'GET'
    }
    Assert-Status $originDenied @(403) 'CORS yabanci origin reddi'

    $passwordA = 'CompanyA!Password123'
    $jarA = Join-Path $tempRoot 'company-a.cookies'
    $sessionA = New-TestCompanyManager $rootSession $rootJar 'company-a-manager' $passwordA 'Company A' $jarA
    $companyAId = $sessionA.CompanyId
    Assert-Header $sessionA.Response.Headers '(?im)^Set-Cookie:\s*cad_refresh=.+;.*Path=/api/auth;.*HttpOnly;.*SameSite=Strict' 'Refresh cookie guvenlik nitelikleri'
    Assert-True (-not ($sessionA.Response.Headers -match '(?im)^Set-Cookie:.*cad_refresh=.*;\s*Secure')) 'Yerel HTTP testinde Secure cookie kapali'

    $weakCsrf = Get-CsrfToken $rootJar
    $weak = Invoke-CadApi -Method POST -Path '/api/admin/users' -CookieJar $rootJar `
        -Headers @{ Authorization = "Bearer $($rootSession.AccessToken)"; 'X-XSRF-TOKEN' = $weakCsrf } `
        -JsonBody @{
            firstName = 'Weak'; lastName = 'Manager'; username = 'weak-manager'; phone = '';
            companyId = $companyAId; role = 'COMPANY_ADMIN'; temporaryPassword = 'password'; active = $true
        }
    Assert-Status $weak @(400) 'Zayif gecici parola dogrulamasi'

    $forbiddenCompanyUser = Invoke-CadApi -Method POST -Path '/api/admin/users' -CookieJar $rootJar `
        -Headers @{ Authorization = "Bearer $($rootSession.AccessToken)"; 'X-XSRF-TOKEN' = $weakCsrf } `
        -JsonBody @{
            firstName = 'Wrong'; lastName = 'Scope'; username = 'wrong-scope-user'; phone = '';
            companyId = $companyAId; role = 'COMPANY_USER'; temporaryPassword = 'Strong!Password123'; active = $true
        }
    Assert-Status $forbiddenCompanyUser @(403) 'SuperUser sirket calisani ekleme reddi'

    $duplicateManager = Invoke-CadApi -Method POST -Path '/api/admin/users' -CookieJar $rootJar `
        -Headers @{ Authorization = "Bearer $($rootSession.AccessToken)"; 'X-XSRF-TOKEN' = $weakCsrf } `
        -JsonBody @{
            firstName = 'Second'; lastName = 'Manager'; username = 'second-company-a-manager'; phone = '';
            companyId = $companyAId; role = 'COMPANY_ADMIN'; temporaryPassword = 'Strong!Password123'; active = $true
        }
    Assert-Status $duplicateManager @(409) 'Ayni şirkete ikinci yonetici ekleme reddi'

    $authA = @{ Authorization = "Bearer $($sessionA.AccessToken)" }
    $me = Invoke-CadApi -Path '/api/auth/me' -CookieJar $jarA -Headers $authA
    Assert-Status $me @(200) 'JWT ile kimlik goruntuleme'
    Assert-True ((Convert-ResponseJson $me).company.name -eq 'Company A') 'JWT sirket baglami'
    $tampered = Invoke-CadApi -Path '/api/auth/me' -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)x" }
    Assert-Status $tampered @(401) 'Degistirilmis JWT reddi'

    $preStatusAccessA = $sessionA.AccessToken
    $rootStatusCsrf = Get-CsrfToken $rootJar
    $companyDisable = Invoke-CadApi -Method PATCH -Path "/api/admin/companies/$companyAId/status" `
        -CookieJar $rootJar `
        -Headers @{ Authorization = "Bearer $($rootSession.AccessToken)"; 'X-XSRF-TOKEN' = $rootStatusCsrf } `
        -JsonBody @{ active = $false }
    Assert-Status $companyDisable @(200) 'Sirketi pasiflestirme'
    Assert-Status (Invoke-CadApi -Path '/api/auth/me' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $preStatusAccessA" }) @(401) `
        'Pasif sirketin mevcut JWT erisiminin aninda kesilmesi'
    $inactiveCompanyLogin = Login-TestUser 'company-a-manager' $passwordA `
        (Join-Path $tempRoot 'inactive-company.cookies')
    Assert-Status $inactiveCompanyLogin.Response @(401) 'Pasif sirket kullanicisi giris reddi'

    $rootStatusCsrf = Get-CsrfToken $rootJar
    $companyEnable = Invoke-CadApi -Method PATCH -Path "/api/admin/companies/$companyAId/status" `
        -CookieJar $rootJar `
        -Headers @{ Authorization = "Bearer $($rootSession.AccessToken)"; 'X-XSRF-TOKEN' = $rootStatusCsrf } `
        -JsonBody @{ active = $true }
    Assert-Status $companyEnable @(200) 'Sirketi yeniden aktifleştirme'
    Assert-Status (Invoke-CadApi -Path '/api/auth/me' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $preStatusAccessA" }) @(401) `
        'Aktiflestirme sonrasi eski JWT yeniden canlanmiyor'
    $sessionA = Login-TestUser 'company-a-manager' $passwordA $jarA
    Assert-Status $sessionA.Response @(200) 'Aktif sirket yoneticisinin yeniden girisi'
    $authA = @{ Authorization = "Bearer $($sessionA.AccessToken)" }

    $managerCsrfA = Get-CsrfToken $jarA
    $workerPassword = 'Worker!Temporary123'
    $workerCreate = Invoke-CadApi -Method POST -Path '/api/admin/users' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $managerCsrfA } `
        -JsonBody @{
            firstName = 'Company A'; lastName = 'Worker'; username = 'company-a-worker'; phone = '';
            companyId = $companyAId; role = 'COMPANY_USER'; temporaryPassword = $workerPassword;
            active = $true
        }
    Assert-Status $workerCreate @(201) 'Sirket yoneticisinin kendi kullanicisini eklemesi'
    $workerId = [string] (Convert-ResponseJson $workerCreate).user.id

    $workerJar = Join-Path $tempRoot 'company-a-worker.cookies'
    $workerSession = Login-TestUser 'company-a-worker' $workerPassword $workerJar
    Assert-Status $workerSession.Response @(200) 'Aktif sirket kullanicisi girisi'

    $workerDisable = Invoke-CadApi -Method PATCH -Path "/api/admin/users/$workerId/status" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $managerCsrfA } `
        -JsonBody @{ active = $false }
    Assert-Status $workerDisable @(200) 'Sirket kullanicisini pasiflestirme'
    Assert-Status (Invoke-CadApi -Path '/api/auth/me' -CookieJar $workerJar `
        -Headers @{ Authorization = "Bearer $($workerSession.AccessToken)" }) @(401) `
        'Pasif kullanicinin mevcut JWT erisiminin aninda kesilmesi'
    $disabledLogin = Login-TestUser 'company-a-worker' $workerPassword (Join-Path $tempRoot 'disabled-worker.cookies')
    Assert-Status $disabledLogin.Response @(401) 'Pasif kullanici giris reddi'

    $managerCsrfA = Get-CsrfToken $jarA
    $workerEnable = Invoke-CadApi -Method PATCH -Path "/api/admin/users/$workerId/status" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $managerCsrfA } `
        -JsonBody @{ active = $true }
    Assert-Status $workerEnable @(200) 'Sirket kullanicisini yeniden aktifleştirme'
    Assert-Status (Invoke-CadApi -Path '/api/auth/me' -CookieJar $workerJar `
        -Headers @{ Authorization = "Bearer $($workerSession.AccessToken)" }) @(401) `
        'Aktiflestirme sonrasi kullanicinin eski JWTsi yeniden canlanmiyor'

    $dxfPath = Join-Path $tempRoot 'e2e-plan.dxf'
    Write-Utf8NoBom $dxfPath "0`nSECTION`n2`nHEADER`n0`nENDSEC`n0`nSECTION`n2`nENTITIES`n0`nLINE`n8`nE2E_LAYER`n10`n0`n20`n0`n11`n100`n21`n100`n0`nENDSEC`n0`nEOF`n"
    $statePath = Join-Path $tempRoot 'project-state.json'
    $initialState = @{
        expectedRevisionNumber = $null
        schemaVersion = 1
        zoom = 1.25
        panX = 12.5
        panY = -8.25
        activeTool = 'select'
        layerVisibility = @{ E2E_LAYER = $true }
        measurements = @()
        materialEstimate = @{
            header = @{
                subject = ''; related = ''; address = ''; date = '2026-08-30';
                sectionTitle = ''; note = ''; vatRate = 20
            }
            items = @()
        }
        materialPanelWidth = 520
        layersCollapsed = $false
    }
    Write-Utf8NoBom $statePath ($initialState | ConvertTo-Json -Depth 30 -Compress)
    $csrfA = Get-CsrfToken $jarA
    $create = Invoke-CadApi -Method POST -Path '/api/projects?projectName=E2E%20Plan' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -Form @("file=@$dxfPath;type=application/dxf", "state=@$statePath;type=application/json")
    Assert-Status $create @(201) 'Gecerli DXF proje yukleme'
    $created = Convert-ResponseJson $create
    $projectId = [string] $created.project.id
    Assert-True ($created.state.revisionNumber -eq 1) 'Ilk proje revision kaydi'
    $cadStorageState = Invoke-E2EDatabaseScalar "
        select (blob.storage_key is not null)::text || '|' ||
               (select count(*) from cad_file_chunks chunk where chunk.blob_id = blob.id)::text
          from cad_projects project
          join cad_file_blobs blob on blob.id = project.file_blob_id
         where project.id = '$projectId'::uuid"
    Assert-True ($cadStorageState -eq 'true|0') 'CAD binary verisinin yalniz FTPde tutulmasi'

    $badDwgPath = Join-Path $tempRoot 'spoofed.dwg'
    Write-Utf8NoBom $badDwgPath 'this-is-not-a-dwg'
    $badFile = Invoke-CadApi -Method POST -Path '/api/projects?projectName=Spoofed' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -Form @("file=@$badDwgPath;type=application/octet-stream", "state=@$statePath;type=application/json")
    Assert-Status $badFile @(400) 'Sahte DWG imzasi reddi'

    $downloadPath = Join-Path $tempRoot 'downloaded.dxf'
    $download = Invoke-CadApi -Path "/api/projects/$projectId/file" -CookieJar $jarA `
        -Headers $authA -OutputFile $downloadPath
    Assert-Status $download @(200) 'CAD dosyasi indirme'
    $sourceHash = (Get-FileHash $dxfPath -Algorithm SHA256).Hash
    $downloadHash = (Get-FileHash $downloadPath -Algorithm SHA256).Hash
    Assert-True ($sourceHash -eq $downloadHash) 'CAD dosyasi SHA-256 butunlugu'
    $etagMatch = [regex]::Match($download.Headers, '(?im)^ETag:\s*(.+?)\s*$')
    Assert-True $etagMatch.Success 'CAD ETag basligi'
    $etagValue = $etagMatch.Groups[1].Value.Trim()
    Assert-True (-not [string]::IsNullOrWhiteSpace($etagValue)) 'CAD ETag degeri'
    $notModified = Invoke-CadApi -Path "/api/projects/$projectId/file" -Headers @{
        Authorization = "Bearer $($sessionA.AccessToken)"
        'If-None-Match' = $etagValue
    }
    Assert-Status $notModified @(304) 'Kosullu CAD indirme'

    $savedState = $initialState.Clone()
    $savedState.expectedRevisionNumber = 1
    $savedState.zoom = 2.5
    $savedState.panX = 44.0
    $savedState.activeTool = 'measure'
    $savedState.measurements = @(@{
        id = 'measurement-e2e-1'; kind = 'distance'; name = 'Koridor uzunlugu';
        value = '12,50 m'; secondaryValue = ''; createdAt = 1788120000000;
        points = @(@{ x = 0; y = 0 }, @{ x = 12500; y = 0 })
    })
    $savedState.materialEstimate = @{
        header = @{
            subject = 'E2E Metraj'; related = 'Test'; address = 'Test adresi';
            date = '2026-08-30'; sectionTitle = 'Mekanik'; note = 'E2E'; vatRate = 20
        }
        items = @(@{
            id = 'material-e2e-1'; order = 1; selected = $true; description = 'Boru';
            unit = 'METRE'; quantity = 12.5; brand = 'Test';
            materialUnitPrice = 100; laborUnitPrice = 25
        })
    }
    $save = Invoke-CadApi -Method POST -Path "/api/projects/$projectId/revisions" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -JsonBody $savedState
    Assert-Status $save @(200) 'Olcum ve malzeme revision kaydi'
    Assert-True ((Convert-ResponseJson $save).revisionNumber -eq 2) 'Revision numarasi artisi'
    $stale = Invoke-CadApi -Method POST -Path "/api/projects/$projectId/revisions" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -JsonBody $savedState
    Assert-Status $stale @(409) 'Eski revision ile veri ezme reddi'
    $reopen = Invoke-CadApi -Path "/api/projects/$projectId" -CookieJar $jarA -Headers $authA
    Assert-Status $reopen @(200) 'Kayitli projeyi yeniden acma'
    $reopened = Convert-ResponseJson $reopen
    Assert-True ($reopened.state.measurements[0].name -eq 'Koridor uzunlugu') 'Olcum adi ve geometrisi kaliciligi'
    Assert-True ($reopened.state.materialEstimate.items[0].description -eq 'Boru') 'Malzeme listesi kaliciligi'
    Assert-True ($reopened.state.zoom -eq 2.5 -and $reopened.state.panX -eq 44.0) 'Kamera konumu kaliciligi'

    $offerBody = @{
        materialEstimate = @{
            header = @{
                subject = 'E2E Teklif'; related = 'CAD senkron'; address = 'Test adresi';
                date = '2026-08-30'; sectionTitle = 'Mekanik'; note = 'Ilk teklif'; vatRate = 20
            }
            items = @(@{
                id = 'material-e2e-offer-1'; order = 1; selected = $true; description = 'Teklif Borusu';
                unit = 'METRE'; quantity = 15; brand = 'E2E';
                materialUnitPrice = 110; laborUnitPrice = 30
            })
        }
        sponsorIds = @()
        sourceProjectId = $projectId
        sourceRevisionNumber = 2
    }
    $offerCreate = Invoke-CadApi -Method POST -Path '/api/offers' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -JsonBody $offerBody
    Assert-Status $offerCreate @(201) 'CAD kaynakli teklif olusturma'
    $createdOffer = Convert-ResponseJson $offerCreate
    $offerId = [string] $createdOffer.id
    Assert-True ($createdOffer.sourceRevisionNumber -eq 3) 'Tekliften CAD revision senkronu'

    $afterOfferCreate = Convert-ResponseJson (Invoke-CadApi -Path "/api/projects/$projectId" `
        -CookieJar $jarA -Headers $authA)
    Assert-True ($afterOfferCreate.state.revisionNumber -eq 3 -and
        $afterOfferCreate.state.materialEstimate.items[0].description -eq 'Teklif Borusu') `
        'Teklif malzemesinin CAD projesine yazilmasi'
    Assert-True ($afterOfferCreate.state.measurements[0].name -eq 'Koridor uzunlugu') `
        'Teklif senkronunda olcumlerin korunmasi'

    $offerBody.materialEstimate.header.note = 'Guncel teklif'
    $offerBody.materialEstimate.items[0].description = 'Guncel Teklif Borusu'
    $offerBody.sourceRevisionNumber = 3
    $offerUpsert = Invoke-CadApi -Method POST -Path '/api/offers' -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -JsonBody $offerBody
    Assert-Status $offerUpsert @(201) 'Ayni CAD projesinde teklif POST upsert'
    $upsertedOffer = Convert-ResponseJson $offerUpsert
    Assert-True (([string] $upsertedOffer.id) -eq $offerId) 'Teklif upsert kimliginin korunmasi'
    Assert-True ($upsertedOffer.sourceRevisionNumber -eq 4) 'Teklif guncellemesinde CAD revision artisi'

    $offerList = Invoke-CadApi -Path '/api/offers' -CookieJar $jarA -Headers $authA
    Assert-Status $offerList @(200) 'Teklif ozet listesini yukleme'
    $sourceOffers = @((Convert-ResponseJson $offerList) | Where-Object {
        ([string] $_.sourceProjectId) -eq $projectId
    })
    Assert-True ($sourceOffers.Count -eq 1) 'CAD projesi basina tek teklif garantisi'

    $offerDelete = Invoke-CadApi -Method DELETE -Path "/api/offers/$offerId" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA }
    Assert-Status $offerDelete @(204) 'CAD kaynakli teklifi silme'
    $afterOfferDelete = Convert-ResponseJson (Invoke-CadApi -Path "/api/projects/$projectId" `
        -CookieJar $jarA -Headers $authA)
    Assert-True ($afterOfferDelete.state.revisionNumber -eq 5 -and
        @($afterOfferDelete.state.materialEstimate.items).Count -eq 0) `
        'Teklif silmede CAD malzemesini temizleme'
    Assert-True ($afterOfferDelete.state.measurements[0].name -eq 'Koridor uzunlugu') `
        'Teklif silmede olcumlerin korunmasi'

    $passwordB = 'CompanyB!Password123'
    $jarB = Join-Path $tempRoot 'company-b.cookies'
    $sessionB = New-TestCompanyManager $rootSession $rootJar 'company-b-manager' $passwordB 'Company B' $jarB
    $authB = @{ Authorization = "Bearer $($sessionB.AccessToken)" }
    $crossTenant = Invoke-CadApi -Path "/api/projects/$projectId" -CookieJar $jarB -Headers $authB
    Assert-Status $crossTenant @(404) 'Sirketler arasi proje izolasyonu'
    $listB = Invoke-CadApi -Path '/api/projects' -CookieJar $jarB -Headers $authB
    Assert-Status $listB @(200) 'Ikinci sirket proje listesi'
    Assert-True ((Convert-ResponseJson $listB).totalElements -eq 0) 'Tenant liste sizintisi yok'

    $share = Invoke-CadApi -Method POST -Path "/api/projects/$projectId/share" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA } `
        -JsonBody @{ expiresInDays = 30 }
    Assert-Status $share @(201) 'Paylasim baglantisi olusturma'
    $shareBody = Convert-ResponseJson $share
    $shareId = [string] $shareBody.id
    $shareToken = [string] $shareBody.token
    $publicOpen = Invoke-CadApi -Path "/api/public/shares/$shareToken"
    Assert-Status $publicOpen @(200) 'Kimliksiz paylasilan proje inceleme'
    Assert-True ((Convert-ResponseJson $publicOpen).state.measurements[0].name -eq 'Koridor uzunlugu') 'Paylasimda kayitli olcum goruntuleme'
    $publicFilePath = Join-Path $tempRoot 'public-download.dxf'
    $publicFile = Invoke-CadApi -Path "/api/public/shares/$shareToken/file" -OutputFile $publicFilePath
    Assert-Status $publicFile @(200) 'Paylasimdan dosyasiz CAD acma'
    Assert-True ((Get-FileHash $publicFilePath -Algorithm SHA256).Hash -eq $sourceHash) 'Paylasim dosya butunlugu'
    $tenantShareProbe = Invoke-CadApi -Path "/api/projects/$projectId/share" -CookieJar $jarB -Headers $authB
    Assert-Status $tenantShareProbe @(404) 'Sirketler arasi paylasim listesi izolasyonu'
    $revokeShare = Invoke-CadApi -Method DELETE -Path "/api/projects/$projectId/share/$shareId" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $($sessionA.AccessToken)"; 'X-XSRF-TOKEN' = $csrfA }
    Assert-Status $revokeShare @(204) 'Paylasim baglantisi iptali'
    $revokedPublic = Invoke-CadApi -Path "/api/public/shares/$shareToken"
    Assert-Status $revokedPublic @(404) 'Iptal edilen paylasimin reddi'

    # Angular istemcisi gibi her refresh isteginden hemen once guncel CSRF
    # cookie'sini al. Onceki proje islemlerinden kalan tokeni tekrar kullanmak,
    # Spring Security tarafindan hakli olarak 403 ile reddedilebilir.
    $csrfRefreshA = Get-CsrfToken $jarA
    $oldJarA = Join-Path $tempRoot 'company-a-old-refresh.cookies'
    Copy-Item $jarA $oldJarA -Force
    $refreshA = Invoke-CadApi -Method POST -Path '/api/auth/refresh' -CookieJar $jarA `
        -Headers @{ 'X-XSRF-TOKEN' = $csrfRefreshA } -JsonBody @{}
    Assert-Status $refreshA @(200) 'Refresh token rotasyonu'
    $rotatedAccessA = [string] (Convert-ResponseJson $refreshA).accessToken
    Assert-True ($rotatedAccessA -ne $sessionA.AccessToken) 'Yeni access token uretimi'
    $csrfOldFamily = Get-CsrfToken $oldJarA
    $reuseOld = Invoke-CadApi -Method POST -Path '/api/auth/refresh' -CookieJar $oldJarA `
        -Headers @{ 'X-XSRF-TOKEN' = $csrfOldFamily } -JsonBody @{}
    Assert-Status $reuseOld @(401) 'Eski refresh token tekrar kullanim reddi'
    $csrfNewFamily = Get-CsrfToken $jarA
    $revokedFamily = Invoke-CadApi -Method POST -Path '/api/auth/refresh' -CookieJar $jarA `
        -Headers @{ 'X-XSRF-TOKEN' = $csrfNewFamily } -JsonBody @{}
    Assert-Status $revokedFamily @(401) 'Tekrar kullanimda token ailesi iptali'

    $lockJar = Join-Path $tempRoot 'locked-user.cookies'
    $lockPassword = 'LockUser!Password123'
    $null = New-TestCompanyManager $rootSession $rootJar 'locked-manager' $lockPassword 'Lock Company' $lockJar
    for ($attempt = 1; $attempt -le 8; $attempt++) {
        $failed = Login-TestUser 'locked-manager' 'Wrong!Password123' $lockJar
        if ($failed.Response.Status -ne 401) {
            throw "Hesap kilidi hazirlik denemesi $attempt beklenmedik HTTP $($failed.Response.Status) dondu."
        }
    }
    Complete-Check 'Sekiz hatali parola denemesi kaydi'
    $locked = Login-TestUser 'locked-manager' $lockPassword $lockJar
    Assert-Status $locked.Response @(401) 'Gecici hesap kilidi kullanici adi varligini aciga cikarmiyor'

    $rateJar = Join-Path $tempRoot 'rate-limit.cookies'
    $lastRateResponse = $null
    for ($attempt = 1; $attempt -le 21; $attempt++) {
        $lastRateResponse = Login-TestUser 'rate-limit-user' 'Wrong!Password123' $rateJar
    }
    Assert-Status $lastRateResponse.Response @(429) 'Redis tabanli giris hiz siniri'

    $csrfB = Get-CsrfToken $jarB
    $profileUpdate = Invoke-CadApi -Method PATCH -Path '/api/profile/company' -CookieJar $jarB `
        -Headers @{ Authorization = "Bearer $($sessionB.AccessToken)"; 'X-XSRF-TOKEN' = $csrfB } `
        -JsonBody @{
            name = 'Company B Updated'; address = 'Test Address'; phone = '+90 555 000 00 00';
            email = 'office-b@example.test'; taxOffice = 'Test'; taxNumber = '1234567890'
        }
    Assert-Status $profileUpdate @(200) 'Sirket profilini guncelleme'
    Assert-True ((Convert-ResponseJson $profileUpdate).company.phone -eq '+90 555 000 00 00') 'Sirket profil kaliciligi'

    $pngPath = Join-Path $tempRoot 'logo.png'
    [System.IO.File]::WriteAllBytes($pngPath, [Convert]::FromBase64String(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
    $logoUpload = Invoke-CadApi -Method PUT -Path '/api/profile/company/logo' -CookieJar $jarB `
        -Headers @{ Authorization = "Bearer $($sessionB.AccessToken)"; 'X-XSRF-TOKEN' = $csrfB } `
        -Form @("logo=@$pngPath;type=image/png")
    Assert-Status $logoUpload @(200) 'PNG sirket logosu yukleme'
    $logoDownloadPath = Join-Path $tempRoot 'logo-downloaded.png'
    $logoDownload = Invoke-CadApi -Path '/api/profile/company/logo' -CookieJar $jarB `
        -Headers $authB -OutputFile $logoDownloadPath
    Assert-Status $logoDownload @(200) 'Sirket logosu indirme'
    Assert-True ((Get-FileHash $logoDownloadPath -Algorithm SHA256).Hash -eq
        (Get-FileHash $pngPath -Algorithm SHA256).Hash) 'Sirket logosu butunlugu'
    $companyBId = [string] $sessionB.CompanyId
    $companyLogoStorageState = Invoke-E2EDatabaseScalar "
        select (logo_storage_key is not null and logo_data is null)::text
          from companies where id = '$companyBId'::uuid"
    Assert-True ($companyLogoStorageState -eq 'true') 'Sirket PNG binary verisinin yalniz FTPde tutulmasi'

    $sponsorUpload = Invoke-CadApi -Method POST -Path '/api/sponsors' -CookieJar $jarB `
        -Headers @{ Authorization = "Bearer $($sessionB.AccessToken)"; 'X-XSRF-TOKEN' = $csrfB } `
        -Form @('displayName=E2E Sponsor', "file=@$pngPath;type=image/png")
    Assert-Status $sponsorUpload @(201) 'Sponsor PNG yukleme'
    $sponsorId = [string] (Convert-ResponseJson $sponsorUpload).id
    $sponsorDownloadPath = Join-Path $tempRoot 'sponsor-downloaded.png'
    $sponsorDownload = Invoke-CadApi -Path "/api/sponsors/$sponsorId/image" -CookieJar $jarB `
        -Headers $authB -OutputFile $sponsorDownloadPath
    Assert-Status $sponsorDownload @(200) 'Sponsor PNG indirme'
    Assert-True ((Get-FileHash $sponsorDownloadPath -Algorithm SHA256).Hash -eq
        (Get-FileHash $pngPath -Algorithm SHA256).Hash) 'Sponsor PNG butunlugu'
    $sponsorStorageState = Invoke-E2EDatabaseScalar "
        select (image_storage_key is not null and image_data is null)::text
          from company_sponsors where id = '$sponsorId'::uuid"
    Assert-True ($sponsorStorageState -eq 'true') 'Sponsor PNG binary verisinin yalniz FTPde tutulmasi'

    $newPasswordB = 'CompanyB!NewPassword456'
    $passwordChange = Invoke-CadApi -Method POST -Path '/api/profile/password' -CookieJar $jarB `
        -Headers @{ Authorization = "Bearer $($sessionB.AccessToken)"; 'X-XSRF-TOKEN' = $csrfB } `
        -JsonBody @{ currentPassword = $passwordB; newPassword = $newPasswordB }
    Assert-Status $passwordChange @(200) 'Parola degistirme'
    $oldLoginJar = Join-Path $tempRoot 'old-password.cookies'
    $oldLogin = Login-TestUser 'company-b-manager' $passwordB $oldLoginJar
    Assert-Status $oldLogin.Response @(401) 'Eski parola reddi'
    $newLoginJar = Join-Path $tempRoot 'new-password.cookies'
    $newLogin = Login-TestUser 'company-b-manager' $newPasswordB $newLoginJar
    Assert-Status $newLogin.Response @(200) 'Yeni parola ile giris'
    $csrfRevokedByPassword = Get-CsrfToken $jarB
    $revokedByPassword = Invoke-CadApi -Method POST -Path '/api/auth/refresh' -CookieJar $jarB `
        -Headers @{ 'X-XSRF-TOKEN' = $csrfRevokedByPassword } -JsonBody @{}
    Assert-Status $revokedByPassword @(401) 'Parola degisiminde eski oturumlari kapatma'

    $deleteProject = Invoke-CadApi -Method DELETE -Path "/api/projects/$projectId" -CookieJar $jarA `
        -Headers @{ Authorization = "Bearer $rotatedAccessA"; 'X-XSRF-TOKEN' = $csrfNewFamily }
    Assert-Status $deleteProject @(204) 'Proje yumusak silme'
    $openDeleted = Invoke-CadApi -Path "/api/projects/$projectId" -Headers @{ Authorization = "Bearer $rotatedAccessA" }
    Assert-Status $openDeleted @(404) 'Silinen projenin erisime kapanmasi'

    $completed = $true
    Write-Host "`n$script:passed kara-kutu kontrolun tamami basarili." -ForegroundColor Green
}
finally {
    if (Get-Command docker -ErrorAction SilentlyContinue) {
        if (-not $completed) {
            Write-Host "`nE2E basarisiz. Son container loglari:" -ForegroundColor Red
            docker compose @composeArgs logs --tail 200 backend frontend postgres redis ftp
        }
        if (-not $KeepEnvironment) {
            docker compose @composeArgs down --volumes --remove-orphans
        }
        else {
            Write-Host "Izole test ortami korundu: docker compose -p $composeProject --env-file `"$envPath`" -f `"$composeFile`" -f `"$e2eComposeFile`" down -v" -ForegroundColor Yellow
        }
    }
    Pop-Location
    if (((-not $KeepEnvironment) -or $externalEnvironmentFile) -and (Test-Path $tempRoot)) {
        Remove-Item $tempRoot -Recurse -Force
    }
}
