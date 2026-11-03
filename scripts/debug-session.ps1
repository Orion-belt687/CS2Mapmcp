[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('preview', 'launch', 'status', 'archive', 'close')]
    [string]$Action = 'preview',
    [string]$ProfileId,
    [string]$SessionId,
    [string]$ConfigPath = 'config/debug.local.json',
    [switch]$ConfirmEnded
)
$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path -Parent $PSScriptRoot
if (-not $PSBoundParameters.ContainsKey('ConfigPath') -and $env:CS2_MCP_DEBUG_CONFIG) { $ConfigPath = $env:CS2_MCP_DEBUG_CONFIG }
$cliPath = Join-Path $workspaceRoot '.local/dist/src/debug-session/cli.js'
if (-not (Test-Path -LiteralPath $cliPath -PathType Leaf)) {
    throw 'Run npm.cmd run build:ts in the workspace first.'
}
$configFile = if ([System.IO.Path]::IsPathRooted($ConfigPath)) { $ConfigPath } else { Join-Path $workspaceRoot $ConfigPath }
if (-not (Test-Path -LiteralPath $configFile -PathType Leaf)) {
    throw 'Copy config/debug.example.json to config/debug.local.json and verify paths first.'
}
$debugArguments = @($cliPath, $Action, '--config', $configFile)
if ($ProfileId) { $debugArguments += @('--profile', $ProfileId) }
if ($SessionId) { $debugArguments += @('--session', $SessionId) }
if ($ConfirmEnded) { $debugArguments += '--confirm-ended' }
& node @debugArguments
exit $LASTEXITCODE
