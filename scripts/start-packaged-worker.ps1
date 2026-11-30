param(
  [switch] $Check,
  [string] $AgentNestUrl
)

$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'worker.enc'
if (-not (Test-Path -LiteralPath $path)) {
  throw 'This folder has no Windows-encrypted worker key. Set the key in .env and run npm start.'
}

$encrypted = [Convert]::FromBase64String((Get-Content -Raw -LiteralPath $path).Trim())
$plain = [System.Security.Cryptography.ProtectedData]::Unprotect(
  $encrypted, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser
)
try { $key = [Text.Encoding]::ASCII.GetString($plain) }
finally { [Array]::Clear($plain) }
if ($key -cnotmatch '^[a-f0-9]{64}$') { throw 'The encrypted worker credential is invalid.' }

$previousKey = $env:AGENTNEST_WORKER_KEY
$previousUrl = $env:AGENTCOURT_URL
$env:AGENTNEST_WORKER_KEY = $key
if ($AgentNestUrl) { $env:AGENTCOURT_URL = $AgentNestUrl }
Push-Location -LiteralPath $PSScriptRoot
try {
  $arguments = @('--env-file-if-exists=.env', (Join-Path $PSScriptRoot 'start.mjs'))
  if ($Check) { $arguments += '--check' }
  node @arguments
  exit $LASTEXITCODE
} finally {
  Pop-Location
  $env:AGENTNEST_WORKER_KEY = $previousKey
  $env:AGENTCOURT_URL = $previousUrl
}
