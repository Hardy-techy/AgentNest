param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('deploy', 'smoke')]
  [string] $Mode
)

$ErrorActionPreference = 'Stop'
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
$directory = Join-Path (Get-Location).Path 'data/qie-mainnet'
$generator = @'
const { Wallet } = require("ethers");
const wallet = Wallet.createRandom();
process.stdout.write(JSON.stringify({ address: wallet.address, key: wallet.privateKey }));
'@

$walletKeys = @{}
foreach ($role in @('deployer', 'verifier', 'provider')) {
  $walletFile = Join-Path $directory "$role.json"
  if (-not (Test-Path -LiteralPath $walletFile)) {
    if ($role -eq 'deployer') { throw 'The funded Mainnet deployer file is missing.' }
    $walletOutput = $generator | node --input-type=commonjs -
    if ($LASTEXITCODE -ne 0) { throw "Could not generate the Mainnet $role wallet." }
    $walletData = $walletOutput | ConvertFrom-Json
    $plain = [Text.Encoding]::ASCII.GetBytes($walletData.key)
    try {
      $protected = [System.Security.Cryptography.ProtectedData]::Protect($plain, $null, $scope)
      $record = @{
        version = 1; network = 'QIE Mainnet'; chainId = 1990
        address = $walletData.address; protection = 'Windows-DPAPI-CurrentUser'
        encryptedKey = [Convert]::ToBase64String($protected)
      } | ConvertTo-Json
      $recordBytes = [Text.Encoding]::UTF8.GetBytes($record)
      $walletStream = [IO.File]::Open($walletFile, 'CreateNew', 'Write', 'None')
      try { $walletStream.Write($recordBytes, 0, $recordBytes.Length); $walletStream.Flush($true) }
      finally { $walletStream.Dispose() }
    } finally {
      [Array]::Clear($plain)
      $walletData = $null
      $walletOutput = $null
    }
  }
  $stored = Get-Content -LiteralPath $walletFile -Raw | ConvertFrom-Json
  if ($stored.chainId -ne 1990 -or $stored.protection -ne 'Windows-DPAPI-CurrentUser') {
    throw "The saved $role wallet is not configured for QIE Mainnet."
  }
  $plain = [System.Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($stored.encryptedKey), $null, $scope
  )
  try {
    $walletKey = [Text.Encoding]::ASCII.GetString($plain)
    if ($walletKey -cnotmatch '^0x[0-9a-fA-F]{64}$') { throw "The saved $role key is invalid." }
    $walletKeys[$role] = $walletKey
  } finally {
    [Array]::Clear($plain)
    $walletKey = $null
  }
}
try {
  $walletKeys | ConvertTo-Json -Compress | node --import tsx scripts/qie-mainnet-escrow.ts $Mode
  exit $LASTEXITCODE
} finally {
  $walletKeys.Clear()
}
