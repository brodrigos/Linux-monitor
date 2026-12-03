const test = require('node:test');
const assert = require('node:assert/strict');

const { _internals } = require('../modules/apps');

const {
  managers,
  pickManager,
  parseSnapList,
  parseDpkgList,
  parseRpmList,
  parsePacmanList,
  parseApkList,
  isProtected
} = _internals;

test('detecta os gerenciadores de pacotes de cada distro', () => {
  assert.deepEqual(
    managers.map(manager => manager.id),
    ['snap', 'dpkg', 'rpm', 'pacman', 'apk']
  );

  assert.equal(pickManager(name => name === 'snap').id, 'snap');
  assert.equal(pickManager(name => name === 'dpkg-query').id, 'dpkg');
  assert.equal(pickManager(name => name === 'rpm').id, 'rpm');
  assert.equal(pickManager(name => name === 'pacman').id, 'pacman');
  assert.equal(pickManager(name => name === 'apk').id, 'apk');
});

test('sem gerenciador conhecido não inventa lista de pacotes', () => {
  assert.equal(pickManager(() => false), null);
});

test('cada gerenciador tem comando de lista e de remoção próprios', async () => {
  for (const manager of managers) {
    assert.equal(typeof manager.listBinary, 'string');
    assert.ok(Array.isArray(manager.listArgs) && manager.listArgs.length > 0);
    assert.equal(typeof manager.parse, 'function');

    const removal = await manager.remove('pacote-de-teste');
    assert.equal(typeof removal.command, 'string');
    assert.ok(Array.isArray(removal.args));
    assert.ok(removal.args.includes('pacote-de-teste'));
  }
});

test('protege systemd, glibc, sudo e pacotes de kernel', () => {
  const proibidos = [
    'systemd', 'systemd-sysv', 'libsystemd0',
    'glibc', 'glibc-common', 'libc6', 'libc6-dev', 'musl', 'musl-dev',
    'sudo', 'doas',
    'snapd', 'core',
    'grub', 'grub2', 'grub-pc', 'grub-efi-amd64', 'grub2-efi-x64', 'shim', 'shim-signed',
    'linux', 'linux-lts', 'linux-zen', 'linux-edge', 'linux-virt',
    'linux-image-6.8.0-31-generic', 'linux-headers-6.8.0-31',
    'kernel', 'kernel-core', 'kernel-default', 'kernel-modules'
  ];
  for (const name of proibidos) {
    assert.equal(isProtected(name), true, `${name} deveria ser protegido`);
  }

  // O caso não muda a decisão.
  assert.equal(isProtected('SystemD'), true);
  assert.equal(isProtected('SUDO'), true);
  assert.equal(isProtected('Core'), true);

  for (const name of ['git', 'vim', 'nodejs', 'htop', 'curl', 'firefox']) {
    assert.equal(isProtected(name), false, `${name} pode ser removido`);
  }
});

test('parser do snap remove cabeçalho, colchetes e lê notas', () => {
  const apps = parseSnapList([
    'Name               Version           Rev    Tracking       Publisher   Notes',
    'core               16-2.61.1         17273  latest/stable  canonical**  core',
    'code               1.85.1            155    latest/stable  vscode**     classic'
  ].join('\n'));

  assert.deepEqual(apps.map(app => app.name), ['core', 'code']);
  assert.equal(apps[0].version, '16-2.61.1');
  assert.equal(apps[0].revision, '17273');
  assert.equal(apps[0].publisher, 'canonical**');
  assert.equal(apps[0].notes, 'core');
  assert.equal(apps[1].notes, 'classic');
  assert.equal(apps[1].manager, 'snap');
});

test('parser do dpkg lista só pacotes instalados', () => {
  const apps = parseDpkgList([
    'bash\t5.2.15-2\tii ',
    'vim\t2:9.0.2136-1\tii ',
    'pacote-antigo\t1.0\trc ',
    'linha-sem-tabs'
  ].join('\n'));

  assert.deepEqual(apps.map(app => app.name), ['bash', 'vim']);
  assert.equal(apps[0].version, '5.2.15-2');
  assert.equal(apps[0].manager, 'dpkg');
  assert.equal(apps[0].publisher, 'dpkg/apt');
});

test('parser do rpm usa versão-release e fornecedor', () => {
  const apps = parseRpmList([
    'bash\t5.2.15-1.fc39\tFedora Project',
    'zsh\t5.9-1\t(none)'
  ].join('\n'));

  assert.equal(apps[0].name, 'bash');
  assert.equal(apps[0].version, '5.2.15-1.fc39');
  assert.equal(apps[0].publisher, 'Fedora Project');
  assert.equal(apps[1].publisher, 'rpm');
  assert.equal(apps[0].manager, 'rpm');
});

test('parser do pacman exige nome e versão', () => {
  const apps = parsePacmanList([
    'bash 5.2.015-1',
    'linux 6.6.1.arch1-1',
    'sem-versao'
  ].join('\n'));

  assert.deepEqual(apps.map(app => app.name), ['bash', 'linux']);
  assert.equal(apps[1].version, '6.6.1.arch1-1');
  assert.equal(apps[0].manager, 'pacman');
});

test('parser do apk corta no primeiro hífen numérico do nome', () => {
  const apps = parseApkList([
    'musl-1.2.4-r0',
    'linux-lts-6.6.1-r0',
    'linha-invalida'
  ].join('\n'));

  assert.deepEqual(apps.map(app => app.name), ['musl', 'linux-lts']);
  assert.equal(apps[0].version, '1.2.4-r0');
  assert.equal(apps[1].version, '6.6.1-r0');
  assert.equal(apps[0].manager, 'apk');
});
