# ارتقای احراز هویت twenty روی D1 و Pages

این دستورها برای پایگاه موجود `twenty` و پروژهٔ `twenty-20` هستند. هر بخش را در همان پنجرهٔ PowerShell و از ریشهٔ پروژه اجرا کنید. ابتدا حساب Cloudflare، اتصال `DB` در `wrangler.toml` و شناسهٔ `94655c43-84de-436b-b5bc-a785d71a3343` را بررسی کنید. شمارهٔ آخرین انتشار سالم Pages را برای بازگشت نگه دارید. این راهنما فرض می‌کند مهاجرت‌های قبلی تا `20270106` اعمال شده‌اند. روی پایگاه موجود `schema.sql` اجرا نکنید.

## ۱. پشتیبان‌گیری و آزمون بازیابی

زمانی را انتخاب کنید که نوشتن در پایگاه متوقف باشد و تا پایان انتشار، دسترسی به مسیرهای بازیابی نسخهٔ قدیمی را ببندید. نسخهٔ پشتیبان حاوی داده‌های خصوصی است؛ آن را خارج از مخزن و پوشه‌های عمومی، روی فضای امن و با دسترسی محدود نگه دارید. فقط خروجی مورد اعتماد همین پایگاه را در مرحلهٔ بازیابی به SQLite بدهید. هر بلوک را یک‌جا اجرا کنید و با مشاهدهٔ هر خطایی متوقف شوید.

```powershell
$ErrorActionPreference = 'Stop'
$env:WRANGLER_HIDE_BANNER = 'true'
$backupOK = $false
$migrationOK = $false
$dir = Join-Path $env:LOCALAPPDATA 'twenty-private-backups'
$null = New-Item -ItemType Directory -Force -Path $dir
$backup = Join-Path $dir ("twenty-auth-$(Get-Date -Format yyyyMMdd-HHmmss)-$([guid]::NewGuid()).sql")
npx --yes wrangler@latest d1 export twenty --remote --output "$backup"
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $backup) -or !(Get-Item $backup).Length) { throw 'Backup failed' }
Get-FileHash -Algorithm SHA256 -LiteralPath $backup

function Read-Twenty([string]$sql) {
  $raw = npx --yes wrangler@latest d1 execute twenty --remote --json --command "$sql"
  if ($LASTEXITCODE -ne 0) { throw 'D1 read failed' }
  $response = @((($raw -join "`n") | ConvertFrom-Json))
  if ($response.Count -ne 1 -or !$response[0].success) { throw 'Unexpected D1 result' }
  $response[0].results
}

$restored = @'
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(':memory:');
try {
  // A dump can list child rows first. Validate the full in-memory copy below.
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(readFileSync(process.argv[2], 'utf8'));
  db.exec('PRAGMA foreign_keys = ON');
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) throw Error();
  const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name").all();
  const counts = names.map(({name}) => {
    if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)) throw Error();
    const bytes = ['uploads','upload_parts','link_icons'].includes(name) ? 'COALESCE(SUM(length(bytes)),0)' : '0';
    return db.prepare(`SELECT '${name}' AS tbl, COUNT(*) AS n, ${bytes} AS b FROM [${name}]`).get();
  });
  console.log(JSON.stringify(counts));
} catch {
  console.error('Local restore or integrity check failed. Stop here.');
  process.exitCode = 1;
} finally { db.close(); }
'@ | node --input-type=module - "$backup"
if ($LASTEXITCODE -ne 0) { throw 'Restore failed' }
$local = @(($restored | ConvertFrom-Json))
$names = @(Read-Twenty "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY name")
if (!$local.Count -or ($local.tbl -join ',') -cne ($names.name -join ',')) { throw 'Table list mismatch' }
foreach ($name in 'users','sessions','conversations','messages','message_attachments','uploads','upload_parts','window_entries','user_flowers','user_creator_settings') {
  if ($local.tbl -notcontains $name) { throw "Missing table: $name" }
}
# Keep compound SELECTs within the D1 limit.
for ($i = 0; $i -lt $local.Count; $i += 5) {
  $batch = @($local | Select-Object -Skip $i -First 5)
  $parts = foreach ($row in $batch) {
    $t = $row.tbl
    $bytes = if ($t -in 'uploads','upload_parts','link_icons') { 'COALESCE(SUM(length(bytes)),0)' } else { '0' }
    "SELECT '$t' AS tbl, COUNT(*) AS n, $bytes AS b FROM [$t]"
  }
  $live = @(Read-Twenty ($parts -join ' UNION ALL '))
  if ($live.Count -ne $batch.Count -or (Compare-Object $batch $live -Property tbl,n,b)) { throw 'Backup counts or media sizes differ' }
}
$backupOK = $true
Write-Host "Verified local restore: $backup"
```

این بررسی فهرست جدول‌ها، تعداد ردیف‌های هر جدول، مجموع حجم داده‌های باینری، کلیدهای خارجی و سلامت SQLite را می‌سنجد. نتیجهٔ آن تضمین تطابق تک‌تک بایت‌ها نیست. اگر داده‌ها حین بررسی تغییر کردند، فایل ناقص بود یا حافظه برای بازیابی کامل کافی نبود، متوقف شوید. فقط با نسخهٔ تازه و بازیابی تأییدشده ادامه دهید.

پیش از رفتن به مرحلهٔ دوم، در همان پنجره دستور `Read-Twenty 'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name;' | Format-List` را اجرا کنید و ساختار کامل پایگاه زنده را با نسخهٔ مستقر و مهاجرت‌های قبلی تطبیق دهید. به‌ویژه ستون‌های `users`، رابطهٔ `sessions` با `session_meta` و هر تریگر روی این جدول‌ها را بررسی کنید. اگر `auth_rate_limits` از قبل وجود دارد، کلید اصلی و ستون‌های آن باید با فایل `20270108_auth_rate_limits.sql` سازگار باشند. در صورت هرگونه مغایرتِ توضیح‌داده‌نشده، ادامه ندهید.

## ۲. مهاجرت‌ها به‌ترتیب

دستورهای زیر ابتدا وجود ستون بازیابی را بررسی می‌کنند. اگر ستون موجود باشد، فقط پاک‌سازی انجام می‌شود. **فایل SQL اول را به‌تنهایی دوباره اجرا نکنید.** پاک‌سازی به `reset_token` و `reset_expires` محدود است؛ رمزها، کدهای بازیابی موجود و نشست‌ها باقی می‌مانند. مهاجرت دوم جدول شمارنده‌ها و نمایهٔ انقضا را می‌سازد.

```powershell
if (!$backupOK) { throw 'Verify a fresh backup first' }
$migrationOK = $false
$columns = @(Read-Twenty 'PRAGMA table_info(users);')
foreach ($name in 'id','password_hash','reset_token','reset_expires') {
  if ($columns.name -notcontains $name) { throw "Unexpected users schema: $name" }
}
if ($columns.name -notcontains 'recovery_hash') {
  npx --yes wrangler@latest d1 execute twenty --remote --file=migrations/20270107_recovery_code.sql
} else {
  npx --yes wrangler@latest d1 execute twenty --remote --command "UPDATE users SET reset_token=NULL, reset_expires=NULL WHERE reset_token IS NOT NULL OR reset_expires IS NOT NULL;"
}
if ($LASTEXITCODE -ne 0) { throw 'Recovery migration failed' }
npx --yes wrangler@latest d1 execute twenty --remote --file=migrations/20270108_auth_rate_limits.sql
if ($LASTEXITCODE -ne 0) { throw 'Rate limit migration failed' }
$check = @(Read-Twenty 'SELECT COUNT(*) AS pending FROM users WHERE reset_token IS NOT NULL OR reset_expires IS NOT NULL;')
if ($check.Count -ne 1 -or $check[0].pending -ne 0) { throw 'Legacy reset data remains' }
$null = Read-Twenty 'SELECT u.recovery_hash, r.action, r.ip_hash, r.attempts, r.expires_at FROM users u, auth_rate_limits r LIMIT 0;'
if (@(Read-Twenty 'PRAGMA foreign_key_check;').Count) { throw 'Foreign key check failed' }
$migrationOK = $true
```

## ۳. انتشار و بازگشت

بعد از تأیید مهاجرت‌ها، همان نسخه‌ای را که آزموده‌اید منتشر کنید. پس از اطمینان از فعال شدن نسخهٔ جدید، دسترسی به مسیرهای جدید را برقرار کنید.

```powershell
if (!$migrationOK) { throw 'Migrations not verified' }
npx --yes wrangler@latest pages deploy public --project-name twenty-20 --branch main --commit-dirty=true
if ($LASTEXITCODE -ne 0) { throw 'Pages deployment failed' }
```

در صورت نیاز، از بخش Deployments در Pages نسخهٔ سالم و سازگار را برگردانید و مسیر قدیمی بازیابی را بسته نگه دارید. ستون و جدول افزوده‌شده می‌توانند باقی بمانند. پشتیبان قبلی را روی اطلاعات جدید کاربران بازنویسی نکنید. اگر نسخهٔ امن برای بازگشت ندارید، تا اصلاح و انتشار مجدد، دسترسی به مسیرهای معیوب را محدود کنید.
