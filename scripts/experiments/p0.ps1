[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('inspect', 'roundtrip', 'self-test')]
    [string]$Action = 'inspect',
    [string]$ConfigPath = 'config/p0.local.json'
)

$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$env:DOTNET_CLI_HOME = Join-Path $workspaceRoot '.local\dotnet-home'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'

Push-Location -LiteralPath $workspaceRoot
try {
    # Restore is explicit; ordinary reads never download dependencies.
    $buildOutput = & dotnet build 'src/MapAdapter/MapAdapter.csproj' --no-restore --verbosity quiet 2>&1
    $buildExitCode = $LASTEXITCODE
    foreach ($line in $buildOutput) { [Console]::Error.WriteLine($line.ToString()) }
    if ($buildExitCode -ne 0) { exit $buildExitCode }
    $adapterPath = Join-Path $workspaceRoot '.local\bin\MapAdapter\Debug\net10.0\MapAdapter.dll'
    $adapterArguments = @($adapterPath, $Action)
    if ($Action -ne 'self-test') { $adapterArguments += @('--config', $ConfigPath) }
    & dotnet @adapterArguments
    $adapterExitCode = $LASTEXITCODE
}
finally { Pop-Location }
exit $adapterExitCode
