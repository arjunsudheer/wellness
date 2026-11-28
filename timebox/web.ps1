# Store the script's directory
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition

# Open a URL in the specified browser (if any)
function Open-WebPage {
    param (
        [string]$Url,
        [string]$Browser = $null
    )

    if ([string]::IsNullOrWhiteSpace($Browser)) {
        Start-Process $Url
    }
    else {
        Start-Process $Browser -ArgumentList $Url
    }
}

# Open all web pages listed in a selected CSV file
function Open-AllWebPages {
    $webDir = Join-Path $scriptDir "personal_automation_info\web"

    if (-Not (Test-Path $webDir)) {
        Write-Host "The web directory does not exist. Please create it first."
        return
    }

    $files = Get-ChildItem -Path $webDir -Filter *.csv -File
    if ($files.Count -eq 0) {
        Write-Host "The web directory is empty. Please create a web list file first."
        return
    }

    Write-Host "Select a web page list to open:"
    for ($i = 0; $i -lt $files.Count; $i++) {
        Write-Host "$($i + 1): $($files[$i].Name)"
    }

    $selection = Read-Host "Enter a number (1-$($files.Count))"
    if ($selection -match '^\d+$' -and $selection -ge 1 -and $selection -le $files.Count) {
        $webFile = $files[$selection - 1].FullName
    }
    else {
        Write-Host "Invalid selection."
        return
    }

    Import-Csv -Path $webFile -Header "URL", "Browser" | ForEach-Object {
        if (-Not [string]::IsNullOrWhiteSpace($_.URL)) {
            Open-WebPage -Url $_.URL -Browser $_.Browser
            Start-Sleep -Seconds 1
        }
    }
}

# Create a new CSV file with URL + browser pairs
function Create-WebPageList {
    $webDir = Join-Path $scriptDir "personal_automation_info\web"
    if (-Not (Test-Path $webDir)) {
        New-Item -ItemType Directory -Path $webDir -Force | Out-Null
    }

    $webListFile = Read-Host "Please enter the name of your web page list file (omit extension) [web_page_list]"
    if ([string]::IsNullOrWhiteSpace($webListFile)) {
        $webListFile = "web_page_list"
    }

    $fullPath = Join-Path $webDir "$webListFile.csv"

    if (Test-Path $fullPath) {
        $overwrite = Read-Host "$webListFile.csv already exists. Overwrite? (y/n)"
        if ($overwrite -ne "y") {
            return
        }
        Clear-Content $fullPath
    }

    do {
        $webPage = Read-Host "Enter the URL of the web page (or leave blank to quit)"
        if ([string]::IsNullOrWhiteSpace($webPage)) {
            break
        }

        $webBrowser = Read-Host "Enter the browser (e.g., chrome, firefox) or type 'quit' to finish"
        if ($webBrowser -eq 'quit') {
            break
        }

        "$webPage,$webBrowser" | Out-File -FilePath $fullPath -Append -Encoding UTF8

    } while ($true)
}
