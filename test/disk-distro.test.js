const test = require('node:test');
const assert = require('node:assert/strict');

const { _internals } = require('../modules/disk');
const { isRoot } = require('../modules/privileges');

const { pickPackageManager, packageManagers } = _internals;

test('detecta o gerenciador de pacotes da distro', () => {
  assert.deepEqual(
    packageManagers.map(manager => manager.id),
    ['apt', 'dnf', 'zypper', 'pacman', 'apk']
  );

  assert.equal(pickPackageManager(name => name === 'apt-get').id, 'apt');
  assert.equal(pickPackageManager(name => name === 'dnf').id, 'dnf');
  assert.equal(pickPackageManager(name => name === 'zypper').id, 'zypper');
  assert.equal(pickPackageManager(name => name === 'pacman').id, 'pacman');
  assert.equal(pickPackageManager(name => name === 'apk').id, 'apk');
});

test('sem gerenciador conhecido não inventa cache de pacotes', () => {
  assert.equal(pickPackageManager(() => false), null);
});

test('usa o primeiro gerenciador encontrado quando há mais de um', () => {
  assert.equal(
    pickPackageManager(name => name === 'dnf' || name === 'apt-get').id,
    'apt'
  );
});

test('cada gerenciador tem cache e comando de limpeza próprios', () => {
  for (const manager of packageManagers) {
    assert.match(manager.cachePath, /^\/var\/cache\//);
    assert.ok(Array.isArray(manager.args) && manager.args.length > 0);
    assert.equal(typeof manager.title, 'string');
  }
});

test('isRoot acompanha o uid do processo', () => {
  const expected = typeof process.getuid !== 'function' || process.getuid() === 0;
  assert.equal(isRoot(), expected);
});
