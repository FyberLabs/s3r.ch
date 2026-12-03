import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceTransferScenario } from './device-transfer-scenario.mjs';

for (const method of ['qr', 'copy-paste']) {
  test(`owner scenario exchanges the direct ${method} invitation and recovers the acknowledgement`, async () => {
    const calls = [], filled = new Map();
    const messages = {
      'Invitation for sending device': 'invitation',
      'Offer for receiving device': 'offer',
      'Wallet authorization for sending device': 'wallet-proof',
      'Encrypted transfer for receiving device': 'ciphertext',
      'Saved transfer acknowledgement': 'acknowledgement',
    };
    function page(name) {
      const locator = label => ({
        click: async () => calls.push(name + ':' + label),
        waitFor: async () => {},
        fill: async value => filled.set(name + ':' + label, value),
        inputValue: async () => messages[label],
        textContent: async () => Array(8).fill('1234abcd').join('-'),
      });
      return {
        url: () => name === 'source' ? 'https://example.test/identity/devices' : 'about:blank',
        goto: async () => calls.push(name + ':goto'),
        getByRole: (_role, options) => locator(options.name),
        getByLabel: locator,
        getByText: locator,
        reload: async () => calls.push(name + ':reload'),
      };
    }
    const checkpoints = [];
    let imported = false;
    await deviceTransferScenario({
      source: page('source'),
      receiver: page('receiver'),
      origin: 'https://example.test',
      authenticate: async () => {},
      unlockSource: async () => {},
      completePrf: async () => {},
      scanQr: async () => calls.push('scan'),
      assertIdentityAndAccess: async value => { imported = value.imported; },
    }, { method, cancelFirst: false, checkpoint: async name => checkpoints.push(name) });

    assert.equal(imported, true);
    assert.equal(calls.includes('source:goto'), false);
    assert.deepEqual(checkpoints, ['invited', 'confirmed', 'sent']);
    assert.equal(calls.includes('scan'), method === 'qr');
    assert.equal(filled.get('source:Invitation from receiving device'), method === 'copy-paste' ? 'invitation' : undefined);
    assert.equal(filled.get('receiver:Offer from sending device'), 'offer');
    assert.equal(filled.get('source:Wallet authorization from receiving device'), 'wallet-proof');
    assert.equal(filled.get('receiver:Encrypted transfer from sending device'), 'ciphertext');
    assert.equal(filled.get('source:Acknowledgement from receiving device'), 'acknowledgement');
    assert.ok(calls.indexOf('receiver:reload') < calls.indexOf('receiver:Show saved acknowledgement'));
    assert.ok(calls.includes('source:Verify acknowledgement'));
  });
}
