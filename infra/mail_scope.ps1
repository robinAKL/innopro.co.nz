# Let the Fly.io app read and send mail for the listed mailboxes only (Exchange "RBAC for Applications").
# Use this instead of the tenant-wide Microsoft Graph roles in mail_access.sh: anything not listed stays closed.
#
#   powershell -ExecutionPolicy Bypass -File infra\mail_scope.ps1 -AppId <client id> -ObjectId <service principal object id>
#
# Opens a Microsoft sign-in window; sign in as an Exchange administrator. Safe to run again.
param(
    [Parameter(Mandatory)] [string] $AppId,
    [Parameter(Mandatory)] [string] $ObjectId,
    [string[]] $Mailboxes = @('hello@innopro.co.nz'),
    [string] $Admin = 'hello@innopro.co.nz',
    [string] $Name = 'innopro-fly',
    [string] $Log = (Join-Path $env:TEMP 'mail_scope.log')
)
$ErrorActionPreference = 'Stop'
Start-Transcript -Path $Log -Force | Out-Null
try {
    Import-Module ExchangeOnlineManagement
    Connect-ExchangeOnline -UserPrincipalName $Admin -ShowBanner:$false

    $scope = "$Name mailboxes"
    $filter = ($Mailboxes | ForEach-Object { "(PrimarySmtpAddress -eq '$_')" }) -join ' -or '
    $found = @(Get-Recipient -Filter $filter -ResultSize Unlimited | ForEach-Object { "$($_.PrimarySmtpAddress)" })
    Write-Host "Scope covers: $($found -join ', ')"
    if ($found.Count -ne $Mailboxes.Count -or (Compare-Object $found $Mailboxes)) { throw 'The scope does not match the mailbox list exactly; nothing was changed.' }

    if (-not (Get-ServicePrincipal | Where-Object { $_.AppId -eq $AppId })) {
        New-ServicePrincipal -AppId $AppId -ObjectId $ObjectId -DisplayName $Name | Out-Null
        Write-Host 'Registered the app in Exchange'
    }
    if (Get-ManagementScope | Where-Object { $_.Name -eq $scope }) { Set-ManagementScope $scope -RecipientRestrictionFilter $filter }
    else { New-ManagementScope -Name $scope -RecipientRestrictionFilter $filter | Out-Null }
    foreach ($role in 'Application Mail.ReadWrite', 'Application Mail.Send') {
        $assignment = "$Name $($role -replace '^Application ', '')"
        if (-not (Get-ManagementRoleAssignment | Where-Object { $_.Name -eq $assignment })) {
            New-ManagementRoleAssignment -Name $assignment -App $ObjectId -Role $role -CustomResourceScope $scope | Out-Null
            Write-Host "Granted $role"
        }
    }

    Write-Host 'Check:'
    $others = @(Get-Mailbox -ResultSize 5 | ForEach-Object { "$($_.PrimarySmtpAddress)" } | Where-Object { $Mailboxes -notcontains $_ } | Select-Object -First 1)
    foreach ($box in $Mailboxes + $others) {
        Test-ServicePrincipalAuthorization -Identity $ObjectId -Resource $box | ForEach-Object { Write-Host "  $box  $($_.RoleName)  InScope=$($_.InScope)" }
    }
    Write-Host 'DONE'
}
catch { Write-Host "FAILED: $($_.Exception.Message)" }
finally {
    Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue
    Stop-Transcript | Out-Null
}
