param([int] $Port = 3003)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$file = Join-Path $root 'data/qie-mainnet/validator-worker.dpapi'
$encrypted = [Convert]::FromBase64String((Get-Content -Raw -LiteralPath $file).Trim())
$bytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
  $encrypted, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser
)
try { $key = [Text.Encoding]::ASCII.GetString($bytes) }
finally { [Array]::Clear($bytes) }
if ($key -cnotmatch '^[a-f0-9]{64}$') { throw 'The local worker credential is invalid.' }

$env:AGENTNEST_WORKER_KEY = $key
$env:AGENTCOURT_URL = "http://localhost:$Port"
$env:AGENTCOURT_DELIVERY_MODULE = './examples/qie-validator-analyst.ts'
Set-Location -LiteralPath $root
try {
  node --import tsx scripts/agentnest-worker.ts
  exit $LASTEXITCODE
} finally {
  Remove-Item Env:AGENTNEST_WORKER_KEY
}
