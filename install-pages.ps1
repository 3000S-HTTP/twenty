<#
.SYNOPSIS
  One-command installer for twenty on Cloudflare Pages.

.DESCRIPTION
  Automates the whole Cloudflare setup on the Workers Free plan (no card):
    1. checks Node.js and signs in with Wrangler,
    2. creates (or reuses) the D1 database,
    3. applies schema.sql and loads the seed data only for a newly created D1,
    4. creates (or reuses) the Pages project,
    5. writes the D1 binding into wrangler.toml,
    6. deploys and prints the pages.dev URL.

  Images are stored in D1, so no R2 bucket (and no credit card) is needed.
  Run it from the twenty project folder. Nothing is changed with -DryRun.

.PARAMETER ProjectName
  Pages project name. Must be unique on pages.dev. Default: twenty

.PARAMETER DbName
  D1 database name. Default: twenty

.PARAMETER Branch
  Production branch. Default: main

.PARAMETER SkipSchema
  Required for existing databases. Apply migrations separately before deploying.

.PARAMETER SkipDeploy
  Do the setup but do not deploy.

.PARAMETER DryRun
  Print what would happen without creating resources or writing files.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-pages.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -ProjectName twenty-saber

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install-pages.ps1 -DryRun
#>
[CmdletBinding()]
param(
  [string]$ProjectName = 'twenty',
  [string]$DbName = 'twenty',
  [string]$Branch = 'main',
  [switch]$SkipSchema,
  [switch]$SkipDeploy,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

trap {
  Write-Host ""
  Write-Host "  Installer stopped:" -ForegroundColor Red
  Write-Host ("  " + $_.Exception.Message) -ForegroundColor Red
  Write-Host ""
  exit 1
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

function Write-Step([string]$Message) { Write-Host "`n==> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message)   { Write-Host "  [ok] $Message" -ForegroundColor Green }
function Write-Note([string]$Message) { Write-Host "  [!!] $Message" -ForegroundColor Yellow }
function Write-Info([string]$Message) { Write-Host "       $Message" -ForegroundColor DarkGray }

$script:WranglerPrefix = @('--yes', 'wrangler@4')

function Invoke-Wrangler {
  param([string[]]$WranglerArgs)
  $code = 1
  $prefix = $script:WranglerPrefix
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & npx @prefix @WranglerArgs | Out-Host
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
  }
  return $code
}

function Invoke-WranglerCapture {
  param([string[]]$WranglerArgs, [switch]$MergeStderr)
  $output = @()
  $code = 1
  $prefix = $script:WranglerPrefix
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    if ($MergeStderr) {
      $output = & npx @prefix @WranglerArgs 2>&1
    } else {
      $output = & npx @prefix @WranglerArgs 2>$null
    }
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
  }
  return [pscustomobject]@{ Code = $code; Output = ($output | Out-String) }
}

function ConvertFrom-WranglerJson {
  param([string]$Text)
  if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
  $bracket = $Text.IndexOf('[')
  $brace = $Text.IndexOf('{')
  $start = -1
  if ($bracket -ge 0 -and ($brace -lt 0 -or $bracket -lt $brace)) { $start = $bracket }
  elseif ($brace -ge 0) { $start = $brace }
  if ($start -lt 0) { return $null }
  $json = $Text.Substring($start)
  try { return ($json | ConvertFrom-Json) } catch { }
  $end = [Math]::Max($json.LastIndexOf(']'), $json.LastIndexOf('}'))
  if ($end -ge 0) {
    try { return ($json.Substring(0, $end + 1) | ConvertFrom-Json) } catch { }
  }
  return $null
}

function Get-D1Id {
  param([string]$Name)
  $res = Invoke-WranglerCapture -WranglerArgs @('d1', 'list', '--json')
  if ($res.Code -ne 0) { return $null }
  $data = ConvertFrom-WranglerJson $res.Output
  if (-not $data) { return $null }
  $match = @($data) | Where-Object { $_.name -eq $Name } | Select-Object -First 1
  if (-not $match) { return $null }
  if ($match.uuid) { return [string]$match.uuid }
  if ($match.id) { return [string]$match.id }
  return $null
}

function Get-PagesProjectNames {
  $res = Invoke-WranglerCapture -WranglerArgs @('pages', 'project', 'list', '--json')
  if ($res.Code -ne 0) { return @() }
  $data = ConvertFrom-WranglerJson $res.Output
  if (-not $data) { return @() }
  return @($data | ForEach-Object {
    if ($_.'Project Name') { [string]$_.'Project Name' }
    elseif ($_.name) { [string]$_.name }
  })
}

function Set-TomlValue {
  param([string]$Text, [string]$Key, [string]$Value)
  $pattern = '(?m)^' + [regex]::Escape($Key) + '\s*=\s*"[^"]*"'
  return [regex]::Replace($Text, $pattern, ($Key + ' = "' + $Value + '"'))
}

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------

$ProjectRoot = $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) { $ProjectRoot = (Get-Location).Path }
Set-Location $ProjectRoot

$ProjectName = $ProjectName.ToLowerInvariant()
$DbName = $DbName.ToLowerInvariant()

Write-Host ""
Write-Host "  twenty - Cloudflare Pages installer" -ForegroundColor Magenta
Write-Host "  ===================================" -ForegroundColor Magenta
if ($DryRun) { Write-Host "  DRY RUN - nothing will be created or written" -ForegroundColor Yellow }

foreach ($required in @('public', 'functions', 'wrangler.toml', 'schema.sql')) {
  if (-not (Test-Path (Join-Path $ProjectRoot $required))) {
    throw "Missing '$required' in $ProjectRoot. Run this installer from the twenty project folder."
  }
}

if ($ProjectName -notmatch '^[a-z0-9][a-z0-9-]*$') {
  throw "ProjectName '$ProjectName' is invalid. Use lowercase letters, numbers and hyphens."
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "Node.js is required. Install Node 18 or newer from https://nodejs.org" }
$nodeVersion = (& node --version) 2>$null
$nodeMajor = 0
if ($nodeVersion -match '^v(\d+)') { $nodeMajor = [int]$Matches[1] }
if ($nodeMajor -lt 18) { throw "Node.js 18 or newer is required (found $nodeVersion)." }
Write-Ok "Node.js $nodeVersion"

$npx = Get-Command npx -ErrorAction SilentlyContinue
if (-not $npx) { throw "npx was not found. Reinstall Node.js to get npm and npx." }
Write-Ok "npx available"

# ---------------------------------------------------------------------------
# Cloudflare sign-in
# ---------------------------------------------------------------------------

Write-Step "Checking Cloudflare sign-in"
$who = Invoke-WranglerCapture -WranglerArgs @('whoami') -MergeStderr
if ($who.Code -ne 0 -or $who.Output -notmatch 'logged in') {
  if ($DryRun) {
    Write-Note "Not signed in. The real run would open 'npx wrangler login'."
  } else {
    Write-Info "Opening the Cloudflare login page in your browser..."
    $code = Invoke-Wrangler -WranglerArgs @('login')
    if ($code -ne 0) { throw "Cloudflare login failed. Run 'npx wrangler login' manually and try again." }
    $who = Invoke-WranglerCapture -WranglerArgs @('whoami') -MergeStderr
    if ($who.Code -ne 0 -or $who.Output -notmatch 'logged in') { throw "Still not signed in to Cloudflare." }
    Write-Ok "Signed in"
  }
} else {
  Write-Ok "Signed in to Cloudflare"
}

# ---------------------------------------------------------------------------
# D1
# ---------------------------------------------------------------------------

Write-Step "Preparing D1 database '$DbName'"
$dbId = Get-D1Id -Name $DbName
if ($dbId) {
  if (-not $SkipSchema) {
    throw "Existing D1: this installer only seeds new databases. Verify a backup and apply migrations separately, then use -SkipSchema."
  }
  Write-Ok "Using existing D1 database ($dbId)"
} elseif ($SkipSchema) {
  throw "Could not confirm an existing D1 database for -SkipSchema. Check the account and database name."
} elseif ($DryRun) {
  Write-Info "Would create D1 database '$DbName'"
  $dbId = '<dry-run-database-id>'
} else {
  $code = Invoke-Wrangler -WranglerArgs @('d1', 'create', $DbName)
  if ($code -ne 0) { throw "D1 creation failed. No schema will be applied." }
  $dbId = Get-D1Id -Name $DbName
  if (-not $dbId) {
    throw "Could not create or find D1 database '$DbName'. Check the Wrangler error above."
  }
  Write-Ok "Created D1 database ($dbId)"
}

# ---------------------------------------------------------------------------
# Pages project
# ---------------------------------------------------------------------------

Write-Step "Preparing Pages project '$ProjectName'"
$projects = Get-PagesProjectNames
if ($projects -contains $ProjectName) {
  Write-Ok "Using existing Pages project"
} elseif ($DryRun) {
  Write-Info "Would create Pages project '$ProjectName'"
} else {
  $code = Invoke-Wrangler -WranglerArgs @('pages', 'project', 'create', $ProjectName, '--production-branch', $Branch)
  if ($code -ne 0) {
    $projects = Get-PagesProjectNames
    if ($projects -contains $ProjectName) {
      Write-Ok "Using existing Pages project"
    } else {
      throw "Could not create Pages project '$ProjectName'. The name may be taken on pages.dev. Try: -ProjectName $ProjectName-2"
    }
  } else {
    Write-Ok "Created Pages project"
  }
}

# ---------------------------------------------------------------------------
# wrangler.toml bindings
# ---------------------------------------------------------------------------

Write-Step "Writing bindings into wrangler.toml"
$configPath = Join-Path $ProjectRoot 'wrangler.toml'
$config = Get-Content -Path $configPath -Raw
$config = Set-TomlValue -Text $config -Key 'name' -Value $ProjectName
$config = Set-TomlValue -Text $config -Key 'database_name' -Value $DbName
$config = Set-TomlValue -Text $config -Key 'database_id' -Value $dbId

if ($config -notmatch 'binding\s*=\s*"DB"') { Write-Note "wrangler.toml is missing the DB binding." }

if ($DryRun) {
  Write-Info "Would write: project='$ProjectName', DB='$DbName' ($dbId)"
} else {
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($configPath, $config, $utf8)
  Write-Ok "Bindings written"
}

# ---------------------------------------------------------------------------
# Schema + seed data
# ---------------------------------------------------------------------------

if ($SkipSchema) {
  Write-Step "Skipping schema.sql (requested)"
  if (-not $SkipDeploy -and -not $DryRun) {
    $check = 'SELECT u.recovery_hash, r.action, r.ip_hash, r.attempts, r.expires_at FROM users u, auth_rate_limits r LIMIT 0'
    $code = Invoke-Wrangler -WranglerArgs @('d1', 'execute', $DbName, '--remote', '--command', $check)
    if ($code -ne 0) { throw "Could not verify the recovery and auth rate-limit migrations. See README before deployment." }
  }
} else {
  Write-Step "Applying schema.sql and seed data"
  if ($DryRun) {
    Write-Info "Would run: npx wrangler d1 execute $DbName --remote --file=schema.sql -y"
  } else {
    $code = Invoke-Wrangler -WranglerArgs @('d1', 'execute', $DbName, '--remote', '--file=schema.sql', '-y')
    if ($code -ne 0) { throw "Applying schema.sql failed. Check the Wrangler error above." }
    Write-Ok "Schema applied"
  }
}

# ---------------------------------------------------------------------------
# Deploy
# ---------------------------------------------------------------------------

if ($SkipDeploy) {
  Write-Step "Skipping deploy (requested)"
} else {
  Write-Step "Deploying to Cloudflare Pages"
  if ($DryRun) {
    Write-Info "Would run: npx wrangler pages deploy --project-name $ProjectName --branch $Branch --commit-dirty=true"
  } else {
    $code = Invoke-Wrangler -WranglerArgs @('pages', 'deploy', '--project-name', $ProjectName, '--branch', $Branch, '--commit-dirty=true')
    if ($code -ne 0) { throw "Deployment failed. Check the Wrangler error above." }
    Write-Ok "Deployed"
  }
}

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------

Write-Host ""
if ($DryRun) {
  Write-Host "  Dry run complete. Nothing was created or changed." -ForegroundColor Yellow
  Write-Host ""
} else {
  if (-not $SkipDeploy) {
    Write-Host "  twenty is live:" -ForegroundColor Green
    Write-Host "  https://$ProjectName.pages.dev" -ForegroundColor Cyan
  }
  Write-Host ""
  if (-not $SkipSchema) {
    Write-Host "  New installs: Saber has no usable password. Run privately: node scripts/recovery-code.mjs Saber" -ForegroundColor Gray
    Write-Host "  Apply only its SQL in the D1 console, then use Forgot your password? and save the replacement code." -ForegroundColor Gray
  }
  Write-Host "  Dashboard:     https://dash.cloudflare.com/?to=/:account/pages/view/$ProjectName" -ForegroundColor DarkGray
  Write-Host ""
}
