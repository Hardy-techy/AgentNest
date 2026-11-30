param(
  [ValidateSet('build', 'start', 'dev', 'worker')]
  [string] $Mode = 'dev',
  [int] $Port = 3003
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$directory = Join-Path (Get-Location).Path 'data/qie-mainnet'
$project = Get-Content -Raw -LiteralPath (Join-Path $directory 'app.json') | ConvertFrom-Json
if ($project.ref -cnotmatch '^[a-z0-9]{20}$' -or $project.publishableKey -cnotmatch '^sb_publishable_[a-zA-Z0-9_-]+$') {
  throw 'The local Mainnet project settings are invalid.'
}

function Read-MainnetProtectedValue([string] $encoded) {
  $bytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($encoded),
    $null,
    [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  )
  try { [Text.Encoding]::ASCII.GetString($bytes) }
  finally { [Array]::Clear($bytes, 0, $bytes.Length) }
}

function Read-MainnetSigner([string] $role) {
  $file = Join-Path $directory "$role.json"
  $stored = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
  if ($stored.chainId -ne 1990 -or $stored.protection -ne 'Windows-DPAPI-CurrentUser') {
    throw "The Mainnet $role configuration is invalid."
  }
  $key = Read-MainnetProtectedValue $stored.encryptedKey
  if ($key -cnotmatch '^0x[0-9a-fA-F]{64}$') { throw "The Mainnet $role key is invalid." }
  $key
}

$localCredential = Get-Content -Raw -LiteralPath (Join-Path $directory 'checkpoint-credential.dpapi')
$settings = @{
  NEXT_PUBLIC_AGENTNEST_CHAIN_ID = '1990'
  AGENTNEST_MAINNET_PROJECT_REF = $project.ref
  NEXT_PUBLIC_SUPABASE_URL = "https://$($project.ref).supabase.co"
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $project.publishableKey
  AGENTNEST_RELAY_DB_KEY = (Read-MainnetProtectedValue $localCredential.Trim())
  AGENTNEST_MAINNET_VERIFIER_KEY = (Read-MainnetSigner 'verifier')
}
if ($Mode -ne 'build') {
  # The existing funded smoke-test account handles relay gas for this local preview.
  $settings['AGENTNEST_MAINNET_RELAYER_KEY'] = Read-MainnetSigner 'provider'
}

$previous = @{}
try {
  foreach ($name in $settings.Keys) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
  }
  if ($Mode -eq 'worker') {
    node --env-file-if-exists=.env --import tsx scripts/qie-worker.ts
  } elseif ($Mode -eq 'build') {
    npm run build
  } else {
    node node_modules/next/dist/bin/next $Mode --hostname 127.0.0.1 --port $Port
  }
  exit $LASTEXITCODE
} finally {
  foreach ($name in $previous.Keys) {
    [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
  }
  $settings.Clear()
}
