# Flash Clipper - Photoshop bridge
# Loads a combined ExtendScript file (library + one dispatcher call) and
# executes it inside the running Adobe Photoshop instance via COM.
# All structured data is exchanged through files, not through this script's
# stdout, so no escaping of image paths ever happens here.

param(
    [Parameter(Mandatory = $true)]
    [string]$JsxPath
)

$ErrorActionPreference = "Stop"

try {
    if (-not (Test-Path -LiteralPath $JsxPath)) {
        Write-Output "ERROR|JSX file not found: $JsxPath"
        exit 1
    }

    $code = [System.IO.File]::ReadAllText($JsxPath, [System.Text.Encoding]::UTF8)

    $ps = $null
    try {
        $ps = New-Object -ComObject "Photoshop.Application"
    } catch {
        Write-Output "ERROR|Adobe Photoshop is not installed or could not be started (COM registration missing)."
        exit 1
    }

    try {
        $result = $ps.DoJavaScript($code)
        Write-Output "OK|$result"
        exit 0
    } catch {
        Write-Output "ERROR|Photoshop COM call failed: $($_.Exception.Message)"
        exit 1
    }
} catch {
    Write-Output "ERROR|Unexpected bridge failure: $($_.Exception.Message)"
    exit 1
}
