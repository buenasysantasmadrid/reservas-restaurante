# WhatsApp borradores (30/11/2026, Luciana: no quiere tener que intervenir)
# Programa que vigila en segundo plano (arranca solo con Windows: acceso directo en la carpeta Inicio).
# En la app de reservas: WhatsApp a todos -> Mediodia o Noche (se abre el primero). Este programa
# ve en el titulo de la pestana WA-PENDIENTE 3 de 14 y pulsa F9 (= Siguiente) con pausas al
# azar hasta el ultimo. Los mensajes quedan como borradores en WhatsApp de escritorio; no envia nada.

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Ventana {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);
  public delegate bool Cada(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Cada c, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder t, int n);
  public static IntPtr Buscar(string trozo, out string titulo) {
    IntPtr hallada = IntPtr.Zero; string tit = "";
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var t = new System.Text.StringBuilder(512); GetWindowText(h, t, 512);
      if (t.ToString().Contains(trozo)) { hallada = h; tit = t.ToString(); return false; }
      return true;
    }, IntPtr.Zero);
    titulo = tit; return hallada;
  }
}
"@

function Buscar-App {
  $t = ""
  $h = [Ventana]::Buscar("WA-PENDIENTE", [ref]$t)
  if ($h -eq [IntPtr]::Zero) { return $null }
  return @{ MainWindowHandle = $h; MainWindowTitle = $t }
}
function Pulsar([byte]$tecla) {
  [Ventana]::keybd_event($tecla, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 60
  [Ventana]::keybd_event($tecla, 0, 2, [UIntPtr]::Zero)
}
function Poner-Delante($h) {
  Pulsar 0x87   # F24, una tecla que no hace nada: Windows deja asi traer la ventana delante
  if ([Ventana]::IsIconic($h)) { [Ventana]::ShowWindow($h, 9) | Out-Null }
  [Ventana]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 500
  return ([Ventana]::GetForegroundWindow() -eq $h)
}

# Un solo programa vigilando a la vez
$mutex = New-Object System.Threading.Mutex($false, 'BysWhatsAppBorradores')
if (-not $mutex.WaitOne(0)) { exit }

# Vigila siempre en segundo plano (se arranca solo al encender el ordenador). Cuando en la app
# se pulsa Mediodia o Noche, el titulo de la pestana dice WA-PENDIENTE: entonces va pulsando
# F9 (= Siguiente) hasta que no queda ninguno. Si alguien pulsa Terminar, se para.
$rnd = New-Object System.Random
while ($true) {
  $p = Buscar-App
  if (-not $p) { Start-Sleep -Seconds 2; continue }
  # El primero lo abrio el clic: se le da tiempo a WhatsApp
  Start-Sleep -Milliseconds ($rnd.Next(3000, 6000))
  $fallos = 0
  while ($true) {
    $p = Buscar-App
    if (-not $p) { break }
    $antes = $p.MainWindowTitle
    if (-not (Poner-Delante $p.MainWindowHandle)) { Start-Sleep -Milliseconds 400; Poner-Delante $p.MainWindowHandle | Out-Null }
    Pulsar 0x78   # F9 = Siguiente
    # Espera al azar (3 a 6 segundos): WhatsApp tarda en abrir cada chat
    Start-Sleep -Milliseconds ($rnd.Next(3000, 6000))
    $p2 = Buscar-App
    if ($p2 -and $p2.MainWindowTitle -eq $antes) {
      $fallos++
      # No avanza: se deja de pulsar hasta que la cola cambie (Siguiente a mano o Terminar)
      if ($fallos -ge 3) { while ((Buscar-App) -and (Buscar-App).MainWindowTitle -eq $antes) { Start-Sleep -Seconds 2 }; $fallos = 0 }
    } else { $fallos = 0 }
  }
}
