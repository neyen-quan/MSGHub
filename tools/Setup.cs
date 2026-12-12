using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Windows.Forms;

// The only payload is the exact, inventoried release ZIP embedded at build time.
internal static class Setup {
    static void Install(string target) {
        if (Directory.Exists(target) || File.Exists(target))
            throw new IOException("La carpeta ya existe. Si tenés MSG Hub, abrilo y elegí Actualizar programa.");
        string stage = target + ".tmp-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(stage);
        try {
            using (Stream zip = Assembly.GetExecutingAssembly().GetManifestResourceStream("MSGHub.zip"))
            using (SHA256 hash = SHA256.Create()) {
                string digest = BitConverter.ToString(hash.ComputeHash(zip)).Replace("-", "").ToLowerInvariant();
                if (digest != Package.Sha256) throw new InvalidDataException("El instalador está dañado. Volvé a descargarlo.");
                zip.Position = 0;
                using (var archive = new ZipArchive(zip, ZipArchiveMode.Read)) {
                    archive.ExtractToDirectory(stage);
                }
            }
            if (!File.Exists(Path.Combine(stage, "MSGHub.exe")) ||
                !File.Exists(Path.Combine(stage, "runtime", "MSGHubEngine.exe")))
                throw new InvalidDataException("Faltan archivos del programa.");
            Directory.Move(stage, target);
        } finally {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }

    [STAThread]
    static int Main(string[] args) {
        // Test extraction only. Never open the app or touch the user's shortcuts.
        if (args.Length == 2 && args[0] == "--test-extract") {
            try { Install(Path.GetFullPath(args[1])); return 0; }
            catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        }
        Application.EnableVisualStyles();
        string target = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "MSGHub");
        var form = new Form {
            Text = "Instalar MSG Hub", Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
            Font = new Font("Segoe UI", 10), BackColor = Color.White, ClientSize = new Size(510, 272),
            FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, StartPosition = FormStartPosition.CenterScreen
        };
        var title = new Label { Text = "MSG Hub  " + Package.Version, Font = new Font("Segoe UI", 16, FontStyle.Bold),
            ForeColor = Color.FromArgb(10, 120, 81), Bounds = new Rectangle(24, 18, 460, 40) };
        var text = new Label { Bounds = new Rectangle(24, 68, 462, 112),
            Text = "Se instalará para tu usuario de Windows en\n" + target +
                "\n\nAl abrirlo, vinculá WhatsApp y Telegram. Las sesiones y los datos quedan en cada equipo." };
        var progress = new ProgressBar { Bounds = new Rectangle(24, 183, 462, 10), Style = ProgressBarStyle.Marquee, Visible = false };
        var cancel = new Button { Text = "Cancelar", Bounds = new Rectangle(220, 214, 108, 36), DialogResult = DialogResult.Cancel };
        var install = new Button { Text = "Instalar y abrir", Bounds = new Rectangle(338, 214, 148, 36),
            FlatStyle = FlatStyle.Flat, BackColor = title.ForeColor, ForeColor = Color.White };
        form.Controls.AddRange(new Control[] { title, text, progress, cancel, install });
        form.AcceptButton = install;
        form.CancelButton = cancel;
        form.FormClosing += (sender, e) => { if (progress.Visible) e.Cancel = true; };
        install.Click += async (sender, e) => {
            install.Enabled = cancel.Enabled = false;
            progress.Visible = true;
            text.Text = "Verificando e instalando MSG Hub…";
            try {
                await Task.Run(() => Install(target));
                Process.Start(new ProcessStartInfo(Path.Combine(target, "MSGHub.exe")) { WorkingDirectory = target });
                progress.Visible = false;
                form.Close();
            } catch (Exception error) {
                progress.Visible = false;
                text.Text = error.Message + "\n\nCarpeta de instalación\n" + target;
                cancel.Enabled = true;
                cancel.Text = "Cerrar";
            }
        };
        Application.Run(form);
        return 0;
    }
}
