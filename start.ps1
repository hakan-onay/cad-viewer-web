param(
    [ValidateSet('local', 'supabase')]
    [string] $DatabaseProvider
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function New-RandomBase64([int] $byteCount) {
    $bytes = New-Object byte[] $byteCount
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
    }
    finally {
        $generator.Dispose()
    }
    return [Convert]::ToBase64String($bytes)
}

function New-RandomPassword {
    $raw = New-RandomBase64 24
    return 'Cad!9' + $raw.Replace('+', 'A').Replace('/', 'b').TrimEnd('=')
}

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $projectRoot
try {
    Get-Command docker -ErrorAction Stop | Out-Null
    docker compose version | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw 'Docker Compose v2 bulunamadi. Docker Desktop kurulu ve calisir olmali.'
    }

    $envPath = Join-Path $projectRoot '.env'
    if (-not (Test-Path $envPath)) {
        $template = Get-Content (Join-Path $projectRoot '.env.example') -Raw
        if ($DatabaseProvider) {
            $template = $template -replace '(?m)^DATABASE_PROVIDER=.*$', ('DATABASE_PROVIDER=' + $DatabaseProvider)
        }
        $template = $template -replace '(?m)^POSTGRES_PASSWORD=.*$', ('POSTGRES_PASSWORD=' + (New-RandomBase64 36))
        $template = $template -replace '(?m)^REDIS_PASSWORD=.*$', ('REDIS_PASSWORD=' + (New-RandomBase64 36))
        $template = $template -replace '(?m)^JWT_SECRET_BASE64=.*$', ('JWT_SECRET_BASE64=' + (New-RandomBase64 64))
        $generatedSuperuserPassword = New-RandomPassword
        $template = $template -replace '(?m)^SUPERUSER_PASSWORD=.*$', ('SUPERUSER_PASSWORD=' + $generatedSuperuserPassword)
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($envPath, $template, $utf8NoBom)
        Write-Host 'Guclu yerel parolalarla .env olusturuldu.' -ForegroundColor Green
        Write-Host "Ilk giris: superuser / $generatedSuperuserPassword" -ForegroundColor Yellow
    }

    $envContent = Get-Content $envPath -Raw
    $envUpdated = $false
    if ($envContent -notmatch '(?m)^SUPERUSER_USERNAME=\S.+$') {
        $envContent = $envContent.TrimEnd() + "`r`nSUPERUSER_USERNAME=superuser`r`n"
        $envUpdated = $true
    }
    if ($envContent -notmatch '(?m)^SUPERUSER_PASSWORD=\S.+$') {
        $generatedSuperuserPassword = New-RandomPassword
        $envContent = $envContent.TrimEnd() + "`r`nSUPERUSER_PASSWORD=$generatedSuperuserPassword`r`n"
        $envUpdated = $true
        Write-Host "Yeni SuperUser girisi: superuser / $generatedSuperuserPassword" -ForegroundColor Yellow
    }
    if ($envContent -notmatch '(?m)^SUPERUSER_FULL_NAME=\S.+$') {
        $envContent = $envContent.TrimEnd() + "`r`nSUPERUSER_FULL_NAME=CAD Viewer SuperUser`r`n"
        $envUpdated = $true
    }

    $ftpDefaults = [ordered]@{
        FTP_HOST = ''
        FTP_PORT = '21'
        FTP_USERNAME = ''
        FTP_PASSWORD = ''
        FTP_BASE_PATH = 'cad-viewer'
        FTP_TLS_ENABLED = 'true'
        FTP_TLS_IMPLICIT = 'false'
        FTP_PASSIVE_MODE = 'true'
        FTP_ALLOW_PLAINTEXT = 'false'
        FTP_CONNECT_TIMEOUT = '10s'
        FTP_DATA_TIMEOUT = '10m'
        FTP_LEGACY_MIGRATION_ENABLED = 'true'
        FTP_MIGRATION_BATCH_SIZE = '5'
    }
    foreach ($entry in $ftpDefaults.GetEnumerator()) {
        if ($envContent -notmatch "(?m)^$($entry.Key)=") {
            $envContent = $envContent.TrimEnd() + "`r`n$($entry.Key)=$($entry.Value)`r`n"
            $envUpdated = $true
        }
    }
    if ($envUpdated) {
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($envPath, $envContent, $utf8NoBom)
    }
    if ($DatabaseProvider) {
        if ($envContent -match '(?m)^DATABASE_PROVIDER=.*$') {
            $envContent = $envContent -replace '(?m)^DATABASE_PROVIDER=.*$', ('DATABASE_PROVIDER=' + $DatabaseProvider)
        }
        else {
            $envContent = "DATABASE_PROVIDER=$DatabaseProvider`r`n" + $envContent
        }
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($envPath, $envContent, $utf8NoBom)
    }

    if ($envContent -match 'BURAYA_') {
        throw '.env icinde ornek/placeholder sir kaldi. Degerleri degistirip tekrar calistirin.'
    }

    foreach ($requiredKey in @('FTP_HOST', 'FTP_USERNAME', 'FTP_PASSWORD')) {
        if ($envContent -notmatch "(?m)^$requiredKey=\S.+$") {
            throw ".env icindeki $requiredKey alanini FTP/FTPS hesap bilginizle doldurun. Ayrintilar: FTP_KURULUM.md"
        }
    }
    $ftpPortMatch = [regex]::Match($envContent, '(?m)^FTP_PORT=(\d+)\s*$')
    if (-not $ftpPortMatch.Success) {
        throw 'FTP_PORT 1-65535 arasinda sayisal bir port olmalidir.'
    }
    $ftpPort = [int] $ftpPortMatch.Groups[1].Value
    if ($ftpPort -lt 1 -or $ftpPort -gt 65535) {
        throw 'FTP_PORT 1-65535 arasinda sayisal bir port olmalidir.'
    }
    foreach ($booleanKey in @('FTP_TLS_ENABLED', 'FTP_TLS_IMPLICIT', 'FTP_PASSIVE_MODE', 'FTP_ALLOW_PLAINTEXT', 'FTP_LEGACY_MIGRATION_ENABLED')) {
        if ($envContent -notmatch "(?mi)^$booleanKey=(true|false)\s*$") {
            throw "$booleanKey yalniz true veya false olabilir."
        }
    }
    $ftpTlsEnabled = $envContent -match '(?mi)^FTP_TLS_ENABLED=true\s*$'
    $ftpImplicitTls = $envContent -match '(?mi)^FTP_TLS_IMPLICIT=true\s*$'
    $ftpPlaintextAllowed = $envContent -match '(?mi)^FTP_ALLOW_PLAINTEXT=true\s*$'
    if ($ftpImplicitTls -and -not $ftpTlsEnabled) {
        throw 'FTP_TLS_IMPLICIT=true icin FTP_TLS_ENABLED=true olmalidir.'
    }
    if (-not $ftpTlsEnabled -and -not $ftpPlaintextAllowed) {
        throw 'Duz FTP sifreyi ve dosyayi korumaz. FTPS kullanin veya riski kabul ederek FTP_ALLOW_PLAINTEXT=true yapin.'
    }

    $provider = if ($envContent -match '(?m)^DATABASE_PROVIDER=(local|supabase)\s*$') {
        $Matches[1].ToLowerInvariant()
    }
    else {
        'local'
    }

    if ($provider -eq 'supabase') {
        $envWasExpanded = $false
        foreach ($requiredKey in @('SUPABASE_DB_URL', 'SUPABASE_DB_USERNAME', 'SUPABASE_DB_PASSWORD')) {
            if ($envContent -notmatch "(?m)^$requiredKey=") {
                $envContent = $envContent.TrimEnd() + "`r`n$requiredKey=`r`n"
                $envWasExpanded = $true
            }
        }
        if ($envWasExpanded) {
            $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::WriteAllText($envPath, $envContent, $utf8NoBom)
        }

        foreach ($requiredKey in @('SUPABASE_DB_URL', 'SUPABASE_DB_USERNAME', 'SUPABASE_DB_PASSWORD')) {
            if ($envContent -notmatch "(?m)^$requiredKey=\S.+$") {
                throw ".env icindeki $requiredKey alanini Supabase Session pooler bilgisiyle doldurun."
            }
        }
        if ($envContent -notmatch '(?m)^SUPABASE_DB_URL=jdbc:postgresql://.+sslmode=require\s*$') {
            throw 'SUPABASE_DB_URL jdbc:postgresql:// ile baslamali ve sslmode=require icermeli.'
        }
        $composeFile = Join-Path $projectRoot 'docker-compose.supabase.yml'
    }
    else {
        $composeFile = Join-Path $projectRoot 'docker-compose.yml'
    }

    $composeArgs = @('--env-file', $envPath, '-f', $composeFile)
    docker compose @composeArgs config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose veya .env dogrulanamadi.' }

    docker compose @composeArgs up --build -d --remove-orphans
    if ($LASTEXITCODE -ne 0) { throw 'Containerlar baslatilamadi.' }

    $port = if ($envContent -match '(?m)^WEB_PORT=(\d+)\s*$') { $Matches[1] } else { '8080' }
    $address = "http://localhost:$port"
    Write-Host "Servisler $provider veritabaniyla baslatildi. Saglik kontrolleri tamamlandiginda acin: $address" -ForegroundColor Cyan
    Write-Host "Durum: docker compose --env-file .env -f $(Split-Path -Leaf $composeFile) ps"
    Write-Host "Log:   docker compose --env-file .env -f $(Split-Path -Leaf $composeFile) logs -f backend frontend"
}
finally {
    Pop-Location
}
