$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# Fixed read-only query. No command text or process IDs are accepted from callers.
try {
    $debugProcesses = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='cs2.exe' OR Name='hammer.exe' OR Name='csgocfg.exe'" -ErrorAction Stop |
        ForEach-Object {
            [ordered]@{
                pid = [int]$_.ProcessId
                name = [string]$_.Name
                executablePath = [string]$_.ExecutablePath
                commandLine = [string]$_.CommandLine
                createdAtUtc = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null }
            }
        })
    @{ processes = $debugProcesses } | ConvertTo-Json -Depth 4 -Compress
} catch {
    [Console]::Error.WriteLine('Cannot query CS2/Workshop processes; refusing to continue.')
    exit 1
}
