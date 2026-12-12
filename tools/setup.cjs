const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

async function buildSetup(root, full, inventory, engine) {
  const { version } = inventory;
  engine.validateInventory(inventory, version);
  const exe = path.join(root, 'release', 'MSGHub-' + version + '-Setup-x64.exe');
  const metadata = path.join(root, '.build', 'Package.cs');
  const hash = await engine.hashFile(full);
  fs.writeFileSync(metadata, `[assembly: System.Reflection.AssemblyVersion("${version}.0")]
[assembly: System.Reflection.AssemblyProduct("MSG Hub")]
internal static class Package {
    internal const string Version = "${version}";
    internal const string Sha256 = "${hash}";
}`);
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/reference:System.IO.Compression.dll', '/reference:System.IO.Compression.FileSystem.dll',
    '/win32icon:' + path.join(root, 'assets', 'msghub.ico'), '/resource:' + full + ',MSGHub.zip',
    '/out:' + exe, metadata, path.join(__dirname, 'Setup.cs')], { stdio: 'inherit', windowsHide: true });

  const destination = path.join(fs.mkdtempSync(path.join(root, '.build', 'setup-')), 'MSG Hub á');
  const args = ['--test-extract', destination];
  const options = { timeout: 90000, windowsHide: true };
  execFileSync(exe, args, options);
  assert.equal(spawnSync(exe, args, options).status, 1, 'No debe sobrescribir una instalación');
  await engine.verifyInventory(destination, inventory);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(destination, 'assets/msghub-installation.json'))), inventory);
  console.log('PASS: instalador x64, extracción exacta y protección de instalación existente.');
  return exe;
}
module.exports = { buildSetup };
