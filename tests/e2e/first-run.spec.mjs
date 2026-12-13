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

  test('custom pins are checked before moving on', async ({ page, mock }) => {
    await mock.fresh();
    await openApp(page, mock);
    await page.locator('#setup-next').click();
    await page.locator('#setup-b-custom').click();
    await page.locator('#setup-rx').fill('3');
    await page.locator('#setup-tx').fill('3');
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText('RX and TX must be different pins.');
    await page.locator('#setup-tx').fill('60');
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText('Enter RX and TX GPIO numbers from 0 to 48.');
    await page.locator('#setup-tx').fill('7'); // classic ESP32 flash pin: would crash the board
    await page.locator('#setup-next').click();
    await expect(card(page).locator('.auth-err')).toHaveText('GPIO 6–11 are wired to the flash chip on this board. Pick other pins.');
    await page.locator('#setup-tx').fill('1');
    await page.locator('#setup-next').click();
    await expect(card(page)).toContainText('Custom pins: RX 3 · TX 1');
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
    await page.locator('#setup-rx').fill('26');
    await page.locator('#setup-tx').fill('25');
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
