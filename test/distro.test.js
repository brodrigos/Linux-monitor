const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { distroIcon, resolveDistroIcon, distroIcons } = require('../modules/status');

const ICON_DIR = path.join(__dirname, '..', 'public', 'distros');

function resolveId(id, extra = {}) {
  return resolveDistroIcon({ id, like: [], name: '', ...extra });
}

test('resolve distros com o próprio ID', () => {
  const expected = {
    ubuntu: 'ubuntu',
    debian: 'debian',
    fedora: 'fedora',
    opensuse: 'opensuse',
    archlinux: 'archlinux',
    alpinelinux: 'alpinelinux',
    centos: 'centos',
    redhat: 'redhat',
    rockylinux: 'rockylinux',
    almalinux: 'almalinux',
    linuxmint: 'linuxmint',
    manjaro: 'manjaro',
    kalilinux: 'kalilinux',
    raspberrypi: 'raspberrypi',
    gentoo: 'gentoo',
    nixos: 'nixos',
    voidlinux: 'voidlinux',
    slackware: 'slackware',
    zorin: 'zorin',
    elementary: 'elementary',
    popos: 'popos',
    deepin: 'deepin',
    endeavouros: 'endeavouros',
    solus: 'solus',
    linux: 'linux'
  };

  for (const [id, icon] of Object.entries(expected)) {
    assert.equal(resolveId(id), icon, `ID ${id}`);
  }
});

test('resolve aliases de derivados (arch, pop, centos-stream e rhel)', () => {
  assert.equal(resolveId('arch'), 'archlinux');
  assert.equal(resolveId('pop'), 'popos');
  assert.equal(resolveId('centos-stream'), 'centos');
  assert.equal(resolveId('rhel'), 'redhat');
  assert.equal(resolveId('ol'), 'redhat');
  assert.equal(resolveId('amzn'), 'redhat');
  assert.equal(resolveId('opensuse-leap'), 'opensuse');
  assert.equal(resolveId('opensuse-tumbleweed'), 'opensuse');
  assert.equal(resolveId('sles'), 'opensuse');
  assert.equal(resolveId('alpine'), 'alpinelinux');
  assert.equal(resolveId('void'), 'voidlinux');
  assert.equal(resolveId('raspbian'), 'raspberrypi');
  assert.equal(resolveId('garuda'), 'archlinux');
  assert.equal(resolveId('nobara'), 'fedora');
  assert.equal(resolveId('parrot'), 'debian');
});

test('usa ID_LIKE quando o ID não tem ícone próprio', () => {
  assert.equal(resolveDistroIcon({ id: 'desconhecida', like: ['debian'], name: '' }), 'debian');
  assert.equal(resolveDistroIcon({ id: 'minha-distro', like: ['rhel', 'fedora'], name: '' }), 'redhat');
  assert.equal(resolveDistroIcon({ id: 'outra', like: ['suse'], name: '' }), 'opensuse');
});

test('cai no nome da distro quando o ID e o ID_LIKE não ajudam', () => {
  assert.equal(resolveDistroIcon({ id: 'x', like: [], name: 'openSUSE Leap' }), 'opensuse');
  assert.equal(resolveDistroIcon({ id: 'x', like: [], name: 'openSUSE Tumbleweed' }), 'opensuse');
  assert.equal(resolveDistroIcon({ id: 'x', like: [], name: 'Fedora Linux' }), 'fedora');
});

test('usa o nome reportado pelo systeminformation como última pista', () => {
  assert.equal(resolveDistroIcon({ id: 'zzz', like: [], name: '' }, 'Fedora Linux 41'), 'fedora');
  assert.equal(resolveDistroIcon({ id: 'zzz', like: [], name: '' }, 'Ubuntu 24.04.5 LTS'), 'ubuntu');
});

test('distro desconhecida e os-release vazio caem no Tux', () => {
  assert.equal(resolveDistroIcon({ id: 'minha-distro', like: [], name: 'Minha Distro' }), 'linux');
  assert.equal(resolveDistroIcon({}, ''), 'linux');
  assert.equal(resolveDistroIcon(null), 'linux');
});

test('todos os ícones têm arquivo SVG em public/distros', () => {
  assert.ok(distroIcons.length >= 25);
  assert.equal(new Set(distroIcons).size, distroIcons.length, 'não deve haver ícone duplicado');

  for (const icon of distroIcons) {
    assert.ok(fs.existsSync(path.join(ICON_DIR, `${icon}.svg`)), `falta public/distros/${icon}.svg`);
  }
});

test('distroIcon lê o sistema atual e devolve um ícone existente', () => {
  const icon = distroIcon();
  assert.ok(distroIcons.includes(icon), `ícone ${icon} não está em public/distros`);
  assert.ok(fs.existsSync(path.join(ICON_DIR, `${icon}.svg`)));
});
