# Get the directory of the script
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# Define the base directory
$infoDir = Join-Path $scriptDir "personal_automation_info"

# Ensure base directory exists
if (-Not (Test-Path $infoDir)) {
    New-Item -ItemType Directory -Path $infoDir | Out-Null
}

# Define required subdirectories
$subDirs = @(
    "apps",
    "web",
    "file_and_directory",
    "time_manager"
)

# Create each subdirectory if it doesn't exist
foreach ($sub in $subDirs) {
    $fullPath = Join-Path $infoDir $sub
    if (-Not (Test-Path $fullPath)) {
        New-Item -ItemType Directory -Path $fullPath | Out-Null
    }
}
