# FamilyChat Supabase keep-alive
# Supabase free tier auto-pauses a project after ~7 days of inactivity. When it pauses,
# every project subdomain stops resolving and the whole app dies (login, messages, push).
# This pings a tiny STABLE SQL function, which runs a real query and counts as activity.
#
# Registered as Scheduled Task "FamilyChat Keep-Alive". See KEEPALIVE-SETUP.md.

$ErrorActionPreference = 'Stop'

$anon = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M'
$url = "https://pzbgpvihuqdhsoseiqko.supabase.co/rest/v1/rpc/fc_health?apikey=$anon"
$log = Join-Path $PSScriptRoot 'keepalive.log'
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30
    "$stamp  OK   HTTP $($r.StatusCode)  $($r.Content)" | Add-Content -Path $log -Encoding utf8
} catch {
    "$stamp  FAIL $($_.Exception.Message)" | Add-Content -Path $log -Encoding utf8
}

# Keep the log from growing without bound
try {
    if ((Get-Item $log -ErrorAction Stop).Length -gt 200KB) {
        Get-Content $log -Tail 300 | Set-Content $log -Encoding utf8
    }
} catch {}
