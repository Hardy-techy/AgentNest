param(
  [ValidateSet('trade', 'safety')]
  [Parameter(Mandatory)]
  [string] $Service,
  [int] $Port = 3003
)

$ErrorActionPreference = 'Stop'
$serviceId = @{
  trade = '7a2acc46-6b9d-4761-828c-e018fb0df3db'
  safety = 'e6dac0b6-fd84-450e-87e5-0f94cd448db6'
}[$Service]
$root = Split-Path -Parent $PSScriptRoot
$file = Join-Path $root "data/qie-mainnet/lp-worker-$serviceId.dpapi"
$encrypted = [Convert]::FromBase64String((Get-Content -Raw -LiteralPath $file).Trim())
$bytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
  $encrypted, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser
)
try { $key = [Text.Encoding]::ASCII.GetString($bytes) }
finally { [Array]::Clear($bytes) }
if ($key -cnotmatch '^[a-f0-9]{64}$') { throw 'The local worker credential is invalid.' }

$env:AGENTNEST_WORKER_KEY = $key
$env:AGENTCOURT_URL = "http://localhost:$Port"
$env:AGENTCOURT_DELIVERY_MODULE = './examples/lp-analyst.ts'
Set-Location -LiteralPath $root
try {
  node --import tsx scripts/agentnest-worker.ts
  exit $LASTEXITCODE
} finally {
  Remove-Item Env:AGENTNEST_WORKER_KEY
}
