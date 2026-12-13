import { test, expect, openApp, gotoTab } from './fixtures.mjs';

// A freshly flashed board (no saved settings; the firmware reports
// `configured: false`) opens a guided connection setup over the Dashboard.
// Boards with saved settings, updates from older versions and the live demo
// never see it.

const settingsOf = (mock) => fetch(mock.url + '/settings').then(r => r.json());
const card = (page) => page.locator('#setup-modal-overlay');

test.describe('First-run connection setup', () => {
  test('a board with saved settings opens straight to the Dashboard', async ({ page, mock }) => {
    await openApp(page, mock);
    await expect(page.locator('#dashboard .hero-state')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test('UART: pick the Wemos preset, save and check the inverter answers', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText('Connect to your inverter');
    await expect(page.locator('#setup-uart')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#setup-next').click();
    // Next without a board asks for one
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText('Pick your board, or Custom pins.');
    await page.locator('#setup-b-wemos-oi').click();
    await expect(card(page).locator('.auth-err')).toHaveCount(0);
    await page.locator('#setup-next').click();
    await expect(card(page)).toContainText('Wemos + OpenInverter (TX3 / RX1): RX 1 · TX 3');
    await page.locator('#setup-run').click();
    await expect(card(page).locator('.setup-result.ok')).toContainText('The inverter answered');
    // The starter access point's default password is pointed out, with where to change it
    await expect(card(page).locator('.setup-wifi')).toContainText('ESP_A1B2C3');
    await expect(card(page).locator('.setup-wifi')).toContainText('inverter123');
    const s = await settingsOf(mock);
    expect(s).toMatchObject({ configured: true, can_mode: false, uart_rx_pin: 1, uart_tx_pin: 3 });
    await page.locator('#setup-done').click();
    await expect(card(page)).toHaveCount(0);
    // Saved: the next visit goes straight to the Dashboard
    await page.reload();
    await expect(page.locator('#dashboard .hero-state')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  test('CAN: the CanLite preset sets its pins and LED, scans and keeps the found node', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-can').click();
    await page.locator('#setup-next').click();
    // Classic ESP32 board: the ESP32-S3 boards aren't offered
    await expect(card(page).locator('.setup-opt', { hasText: 'T-2CAN' })).toHaveCount(0);
    await page.locator('#setup-b-esp32-canlite').click();
    await page.locator('#setup-next').click();
    await page.locator('#setup-speed button', { hasText: '250 kbps' }).click();
    await page.locator('#setup-run').click();
    await expect(card(page).locator('.setup-result.ok')).toContainText('Found 1 device on the bus');
    const s = await settingsOf(mock);
    expect(s).toMatchObject({ configured: true, can_mode: true, can_speed: 1, can_rx_pin: 26, can_tx_pin: 25, can_led_pin: 5, can_pwr_pin: -1, can_en_pin: -1, can_node_id: 1 });
    const nodes = typeof s.can_nodes === 'string' ? JSON.parse(s.can_nodes) : s.can_nodes;
    expect(nodes).toEqual([expect.objectContaining({ nodeId: 1, default: true })]);
  });

  test('custom pins are checked before moving on, as the firmware would', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-custom').click();
    const err = card(page).locator('.auth-err');
    const tryPins = async (rx, tx) => {
      await page.locator('#setup-rx-pin').fill(rx);
      await page.locator('#setup-tx-pin').fill(tx);
      await page.locator('#setup-next').click();
    };
    await tryPins('3', '3');
    await expect(err).toHaveText("RX pin and TX pin can't both use GPIO 3.");
    await tryPins('3', '60');
    await expect(err).toHaveText('TX pin (GPIO 60) is not a GPIO number. Pick another pin.');
    await tryPins('3', '7'); // classic ESP32 flash pin: would crash the board
    await expect(err).toHaveText('TX pin (GPIO 7) is wired to the flash chip. Pick another pin.');
    await tryPins('3', '35'); // input-only: the firmware would swap in its default TX
    await expect(err).toHaveText('TX pin (GPIO 35) can only be an input on this chip. Pick another pin.');
    await tryPins('35', '1'); // fine as an input
    await expect(card(page)).toContainText('Custom pins: RX 35 · TX 1');
  });

  test('CAN custom pins include the transceiver pins and their invert flags', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-can').click();
    await page.locator('#setup-next').click();
    await expect(page.locator('#setup-pwr-pin')).toHaveCount(0); // presets set these themselves
    await page.locator('#setup-b-custom').click();
    await expect(page.locator('#setup-rx-pin')).toHaveValue('4');
    await expect(page.locator('#setup-pwr-pin')).toHaveValue(''); // fresh board: unused
    await page.locator('#setup-rx-pin').fill('26');
    await page.locator('#setup-tx-pin').fill('27');
    await page.locator('#setup-pwr-pin').fill('16');
    await page.locator('#setup-en-pin').fill('36'); // input-only: can't drive the standby line
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText('Enable pin (GPIO 36) can only be an input on this chip. Pick another pin.');
    await page.locator('#setup-en-pin').fill('23');
    await page.locator('#setup-en-inv').check();
    await page.locator('#setup-led-pin').fill('27');
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText("TX pin and Activity LED can't both use GPIO 27.");
    await page.locator('#setup-led-pin').fill('2');
    await page.locator('#setup-led-inv').check();
    await page.locator('#setup-next').click();
    await expect(card(page)).toContainText('Custom pins: RX 26 · TX 27 · power 16 · standby 23 · LED 2');
    await page.locator('#setup-run').click();
    await expect(card(page).locator('.setup-result.ok')).toBeVisible();
    expect(await settingsOf(mock)).toMatchObject({
      can_mode: true, can_rx_pin: 26, can_tx_pin: 27,
      can_pwr_pin: 16, can_pwr_inv: false, can_en_pin: 23, can_en_inv: true, can_led_pin: 2, can_led_inv: true,
    });
  });

  test('picking a preset, then Custom pins, starts from the preset', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-can').click();
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-t-can485').click();
    await page.locator('#setup-b-custom').click();
    await expect(page.locator('#setup-rx-pin')).toHaveValue('26');
    await expect(page.locator('#setup-pwr-pin')).toHaveValue('16');
    await expect(page.locator('#setup-en-pin')).toHaveValue('23');
    await expect(page.locator('#setup-en-inv')).toBeChecked();
  });

  test('an ESP32-S3 board gets its own pin rules', async ({ page, mock }) => {
    await mock.fresh();
    await fetch(mock.url + '/__test/set-arch?a=esp32s3'); // after fresh(), which resets the settings
    await openApp(page, mock);
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-custom').click();
    await page.locator('#setup-rx-pin').fill('23'); // no GPIO 22-25 on the S3
    await page.locator('#setup-tx-pin').fill('43');
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText("RX pin (GPIO 23) doesn't exist on this chip. Pick another pin.");
    await page.locator('#setup-rx-pin').fill('44');
    await page.locator('#setup-next').click();
    await expect(card(page)).toContainText('Custom pins: RX 44 · TX 43');
  });

  test('run from Settings: the form shows the new settings and Done opens the Dashboard', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await expect(page.locator('#can-led-pin')).toHaveCount(0); // UART board: no CAN fields
    await page.locator('#setup-open').click();
    await page.locator('#setup-can').click();
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-esp32-canlite').click();
    await page.locator('#setup-next').click();
    await page.locator('#setup-run').click();
    await expect(card(page).locator('.setup-result.ok')).toContainText('Found 1 device on the bus');
    await expect(card(page).locator('.setup-result')).not.toContainText('rename');
    // Settings reloaded what the setup saved, so its own Save can't put UART back
    await expect(page.locator('#can-led-pin')).toHaveValue('5');
    await page.locator('#setup-done').click();
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator('#dashboard .hero-state')).toBeVisible();
  });

  test('a rerun keeps the saved bus speed, transceiver pins and node names', async ({ page, mock }) => {
    const nodes = [{ nodeId: 1, serial: 3405691582, name: 'Front', default: true }];
    await fetch(mock.url + '/settings?can_mode=1&can_speed=1&can_rx_pin=4&can_tx_pin=5&can_pwr_pin=16&can_led_pin=2&can_node_id=1&can_nodes='
      + encodeURIComponent(JSON.stringify(nodes)), { method: 'POST' });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('#setup-open').click();
    await expect(page.locator('#setup-can')).toHaveAttribute('aria-pressed', 'true'); // starts from the saved interface
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-custom').click();
    // The saved transceiver pins are in the fields, ready to keep
    await expect(page.locator('#setup-pwr-pin')).toHaveValue('16');
    await expect(page.locator('#setup-led-pin')).toHaveValue('2');
    await page.locator('#setup-rx-pin').fill('26');
    await page.locator('#setup-tx-pin').fill('25');
    await page.locator('#setup-next').click();
    await expect(page.locator('#setup-speed button.sel')).toHaveText('250 kbps');
    await page.locator('#setup-run').click();
    await expect(card(page).locator('.setup-result.ok')).toContainText('Node 1 is the default.');
    const s = await settingsOf(mock);
    expect(s).toMatchObject({ can_speed: 1, can_rx_pin: 26, can_tx_pin: 25, can_pwr_pin: 16, can_led_pin: 2 });
    const saved = typeof s.can_nodes === 'string' ? JSON.parse(s.can_nodes) : s.can_nodes;
    expect(saved).toEqual([expect.objectContaining({ nodeId: 1, name: 'Front', default: true })]);
  });

  test('"Set up later" hides it for the session; Settings opens it again', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-skip').click();
    await expect(card(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#dashboard .hero-state')).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    expect((await settingsOf(mock)).configured).toBe(false); // nothing was saved
    await gotoTab(page, 'Settings');
    await page.locator('#setup-open').click();
    await expect(card(page)).toBeVisible();
    await expect(page.locator('#setup-uart')).toBeVisible();
  });
});
