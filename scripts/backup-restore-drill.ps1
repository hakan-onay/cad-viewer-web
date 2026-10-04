param(
    [Parameter(Mandatory = $true)] [string] $EnvironmentFile,
    [Parameter(Mandatory = $true)] [string] $ReportDirectory
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$composeFile = Join-Path $projectRoot 'docker-compose.yml'
$composeProject = 'cad-viewer-e2e'
$envPath = [System.IO.Path]::GetFullPath($EnvironmentFile)
$reportPath = [System.IO.Path]::GetFullPath($ReportDirectory)
$restoreDatabase = 'cadviewer_restore_test'
$containerBackup = '/tmp/cadviewer-e2e-backup.sql'
$localBackup = Join-Path $reportPath 'postgres-e2e-backup.sql'
$restoreCreated = $false

function Get-EnvValue([string] $Name) {
    foreach ($line in (Get-Content $envPath)) {
        if ($line -match ('^' + [regex]::Escape($Name) + '=(.*)$')) {
            return [string] $Matches[1]
        }
    }
    throw "$Name E2E ortam dosyasinda bulunamadi."
}

function Invoke-DockerChecked([string[]] $Arguments, [string] $FailureMessage) {
    & docker @Arguments
    if ($LASTEXITCODE -ne 0) { throw $FailureMessage }
}

function Invoke-PsqlScalar([string] $ContainerId, [string] $User, [string] $Database, [string] $Query) {
    $result = & docker exec $ContainerId psql -v ON_ERROR_STOP=1 -At -U $User -d $Database -c $Query
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL sorgusu basarisiz: $Database" }
    return (($result | Out-String).Trim())
}

if (-not (Test-Path $envPath)) { throw "E2E ortam dosyasi bulunamadi: $envPath" }
New-Item -ItemType Directory -Path $reportPath -Force | Out-Null

$database = Get-EnvValue 'POSTGRES_DB'
$databaseUser = Get-EnvValue 'POSTGRES_USER'
if ($database -ne 'cadviewer_e2e') {
    throw "Guvenlik nedeniyle yalnizca cadviewer_e2e veritabaniyla prova yapilir; gelen: $database"
}

$composeArgs = @('compose', '-p', $composeProject, '--env-file', $envPath, '-f', $composeFile)
$containerId = ((& docker @composeArgs ps -q postgres) | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($containerId)) {
    throw 'Izole E2E PostgreSQL containeri calismiyor.'
}

$tables = @(
    'companies', 'user_accounts', 'refresh_tokens', 'audit_logs',
    'cad_file_blobs', 'cad_file_chunks', 'cad_projects', 'cad_project_revisions',
    'measurements', 'material_estimates', 'material_items', 'project_shares'
)

try {
    Write-Host 'Izole E2E veritabani yedegi aliniyor...' -ForegroundColor Cyan
    Invoke-DockerChecked @('exec', $containerId, 'pg_dump', '-U', $databaseUser, '-d', $database,
        '--clean', '--if-exists', '--no-owner', '--no-privileges', '-f', $containerBackup) `
        'pg_dump yedegi olusturulamadi.'
    Invoke-DockerChecked @('cp', "${containerId}:$containerBackup", $localBackup) `
        'Yedek dosyasi rapor klasorune kopyalanamadi.'

    Write-Host 'Yedek yeni ve bos bir veritabanina geri yukleniyor...' -ForegroundColor Cyan
    Invoke-DockerChecked @('exec', $containerId, 'dropdb', '-U', $databaseUser, '--if-exists', $restoreDatabase) `
        'Onceki prova veritabani temizlenemedi.'
    Invoke-DockerChecked @('exec', $containerId, 'createdb', '-U', $databaseUser, $restoreDatabase) `
        'Prova veritabani olusturulamadi.'
    $restoreCreated = $true
    Invoke-DockerChecked @('exec', $containerId, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', $databaseUser,
        '-d', $restoreDatabase, '-f', $containerBackup) 'Yedekten donus basarisiz.'

    $comparisons = @()
    foreach ($table in $tables) {
        $original = Invoke-PsqlScalar $containerId $databaseUser $database "select count(*) from $table;"
        $restored = Invoke-PsqlScalar $containerId $databaseUser $restoreDatabase "select count(*) from $table;"
        $matches = $original -eq $restored
        $comparisons += [PSCustomObject]@{
            table = $table
            originalCount = [long] $original
            restoredCount = [long] $restored
            matches = $matches
        }
        if (-not $matches) { throw "Yedekten donus satir sayisi uyusmuyor: $table" }
    }

    $migrationQuery = 'select coalesce(max(installed_rank),0)::text || ''/'' || count(*)::text from flyway_schema_history where success=true;'
    $originalMigration = Invoke-PsqlScalar $containerId $databaseUser $database $migrationQuery
    $restoredMigration = Invoke-PsqlScalar $containerId $databaseUser $restoreDatabase $migrationQuery
    if ($originalMigration -ne $restoredMigration) { throw 'Flyway migration gecmisi yedekten ayni donmedi.' }

    $backupHash = (Get-FileHash $localBackup -Algorithm SHA256).Hash.ToLowerInvariant()
    $result = [PSCustomObject]@{
        generatedAtUtc = [DateTime]::UtcNow.ToString('o')
        source = 'isolated cad-viewer-e2e PostgreSQL container'
        productionDataUsed = $false
        backupFile = [System.IO.Path]::GetFileName($localBackup)
        backupSha256 = $backupHash
        flywayOriginal = $originalMigration
        flywayRestored = $restoredMigration
        tables = $comparisons
        status = 'PASS'
    }
    $result | ConvertTo-Json -Depth 10 | Set-Content (Join-Path $reportPath 'backup-restore-result.json') -Encoding UTF8
    Write-Host "[PASS] Yedek ve geri donus provasi: $($tables.Count) tablo, SHA-256 $backupHash" -ForegroundColor Green
}
finally {
    if ($restoreCreated) {
        & docker exec $containerId dropdb -U $databaseUser --if-exists $restoreDatabase | Out-Null
    }
    & docker exec $containerId rm -f $containerBackup | Out-Null
}
