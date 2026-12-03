import assert from 'node:assert/strict';

/** Infra owns the browser identities, camera and native PRF drivers. */
export async function deviceTransferScenario({
  source, receiver, origin, authenticate, unlockSource, completePrf, scanQr, assertIdentityAndAccess,
}, { method = 'copy-paste', cancelFirst = true, checkpoint = async () => {} } = {}) {
  assert.ok(['copy-paste', 'file', 'qr'].includes(method));
  const qr = method === 'qr';
  for (const page of [source, receiver]) {
    if (page.url() !== origin + '/identity/devices') await page.goto(origin + '/identity/devices');
    await authenticate(page);
  }
  await source.getByRole('button', { name: 'Send from this device', exact: true }).click();
  await unlockSource(source);

  const button = (page, name) => page.getByRole('button', { name, exact: true });
  async function invite() {
    await button(receiver, 'Create transfer invitation').click();
    await completePrf(receiver);
    await receiver.getByLabel('Invitation for sending device').waitFor();
  }

  async function begin(useCamera) {
    if (useCamera) {
      await receiver.getByRole('img', { name: 'Pairing QR for the source device' }).waitFor();
      await scanQr({ source, receiver });
      await button(source, 'Scan invitation QR code').click();
    } else {
      const invitation = await receiver.getByLabel('Invitation for sending device').inputValue();
      await source.getByLabel('Invitation from receiving device').fill(invitation);
      await button(source, 'Use invitation').click();
    }
    await completePrf(source);
    await source.getByLabel('Offer for receiving device').waitFor();
  }

  await invite();
  if (cancelFirst) {
    await begin(false);
    for (const page of [source, receiver]) await button(page, 'Start a new transfer').click();
    await assertIdentityAndAccess({ source, receiver, imported: false });
    await invite();
  }
  await checkpoint('invited', { source, receiver });
  await begin(qr);
  const offer = await source.getByLabel('Offer for receiving device').inputValue();
  await receiver.getByLabel('Offer from sending device').fill(offer);
  await button(receiver, 'Read transfer offer').click();
  const comparison = await source.getByLabel('Transfer comparison', { exact: true }).textContent();
  const other = await receiver.getByLabel('Transfer comparison', { exact: true }).textContent();
  assert.equal(comparison, other);
  assert.match(comparison, /^[a-f0-9]{8}(-[a-f0-9]{8}){7}$/);
  for (const page of [source, receiver]) {
    await page.getByLabel('Comparison from other device').fill(page === source ? other : comparison);
    await button(page, 'Confirm comparison').click();
  }
  await checkpoint('confirmed', { source, receiver });

  const authorization = await receiver.getByLabel('Wallet authorization for sending device').inputValue();
  await source.getByLabel('Wallet authorization from receiving device').fill(authorization);
  await button(source, 'Encrypt transfer').click();
  const encrypted = await source.getByLabel('Encrypted transfer for receiving device').inputValue();
  await receiver.getByLabel('Encrypted transfer from sending device').fill(encrypted);
  await checkpoint('sent', { source, receiver });
  await button(receiver, 'Import protected identity').click();
  await receiver.getByRole('heading', { name: 'Saved identity', exact: true }).waitFor();

  // Close the receiver view before returning the acknowledgement to the source.
  await receiver.reload();
  await authenticate(receiver);
  await button(receiver, 'Show saved acknowledgement').click();
  const acknowledgement = await receiver.getByLabel('Saved transfer acknowledgement').inputValue();
  await source.getByLabel('Acknowledgement from receiving device').fill(acknowledgement);
  await button(source, 'Verify acknowledgement').click();
  await source.getByText('The receiving device acknowledged the transfer.', { exact: true }).waitFor();

  await button(receiver, 'Unlock saved identity and sign in').click();
  await completePrf(receiver);
  await assertIdentityAndAccess({ source, receiver, imported: true });
}
